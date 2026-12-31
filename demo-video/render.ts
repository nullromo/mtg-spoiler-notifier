// Films the site and puts the video together. See README.md
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import {
    existsSync,
    mkdirSync,
    readFileSync,
    rmSync,
    writeFileSync,
} from 'node:fs';
import { availableParallelism } from 'node:os';
import path from 'node:path';
import { parseArgs } from 'node:util';
import type { Browser } from 'playwright';
import { chromium } from 'playwright';
import type { Deck, DeckSummary, InboxCard } from '../site/shared/types.ts';
import { MAIN_DECK, PICKS, STAR } from './data/decks.ts';
import type { Site } from './host.ts';
import {
    createDatabase,
    readPicture,
    startPostgres,
    startSite,
} from './host.ts';
import type { Account, Scene } from './seed.ts';
import { deliver, request, seed } from './seed.ts';
import type { Spot } from './stage/device.ts';
import type { Stage } from './stage/stage.ts';
import type { Narration, Point, Shot, Timeline } from './timeline.ts';
import { buildTimeline } from './timeline.ts';

const ROOT = import.meta.dirname;
const OUT = path.join(ROOT, 'out');
const SIZE = { height: 1080, width: 1920 };

const { values: options } = parseArgs({
    options: {
        // draws pictures of these moments instead of the video
        at: { type: 'string' },
        fps: { default: '60', type: 'string' },
        // how many browsers film at the same time
        jobs: { type: 'string' },
        python: { default: 'python3', type: 'string' },
    },
});
const fps = Number(options.fps);
const jobs = Number(options.jobs ?? Math.min(6, availableParallelism()));

const run = async (command: string, args: string[]) => {
    const child = spawn(command, args, { cwd: ROOT, stdio: 'inherit' });
    const [code] = (await once(child, 'close')) as [number | null];
    if (code !== 0) {
        throw new Error(`${command} stopped with code ${code}.`);
    }
};

// Part of a shot, which one browser films. The site starts over for each
// part, and everything that happens in the shot before the part is done again
type Part = { from: number; index: number; shot: Shot; to: number };

const PART_LENGTH = 3;

const split = (timeline: Timeline): Part[] => {
    return timeline.shots
        .flatMap((shot) => {
            const frames = Math.round((shot.to - shot.from) * fps);
            const count = Math.ceil(frames / (PART_LENGTH * fps));
            return Array.from({ length: count }, (_, index) => {
                const time = (place: number) => {
                    return (
                        shot.from + Math.round((frames * place) / count) / fps
                    );
                };
                return { from: time(index), shot, to: time(index + 1) };
            });
        })
        .map((part, index) => {
            return { ...part, index };
        });
};

// a corner of the stage where the site is not
const OFF_SITE = { x: 1, y: 1 };

// in pixels, more than what the site takes for an unsteady click
const NUDGE = 20;

const isLast = (part: Part) => {
    return part.to >= part.shot.to - 0.5 / fps;
};

// Checks that the clicks did what the narrator says
const check = async (part: Part, site: Site, account: Account) => {
    const get = async (address: string) => {
        const answer = await request(site, account.cookie, 'GET', address);
        return answer.body;
    };
    const expect = (worked: boolean, what: string) => {
        if (!worked) {
            throw new Error(
                `The clicks in the ${part.shot.name} shot did not work: ${what}. Update timeline.ts to match the site.`,
            );
        }
    };
    if (part.shot.name === 'phone') {
        const decks = (await get('/api/decks')) as DeckSummary[];
        const filed = decks.filter((deck) => {
            return deck.candidates.includes(STAR);
        });
        expect(
            filed.length === PICKS.filedUnder.length,
            `the card is in ${filed.length} decks`,
        );
        const inbox = (await get('/api/boxes/inbox')) as InboxCard[];
        const gone = part.shot.flicks.every(({ card }) => {
            return !inbox.some(({ name }) => {
                return name === card;
            });
        });
        expect(gone, 'a card that was dismissed is still in the inbox');
    }
    if (part.shot.name === 'deck') {
        const deck = (await get(`/api/decks/${account.deckID}`)) as Deck;
        const added = deck.content.sections.some((section) => {
            return (
                section.name === 'Creatures' &&
                section.cards.some(({ name }) => {
                    return name === STAR;
                })
            );
        });
        expect(added, `the card is not in ${MAIN_DECK}`);
    }
};

declare const stage: Stage;

const openStage = async (
    browser: Browser,
    timeline: Timeline,
    shot: Shot,
    site: Site,
    cookie: string | null,
    spots: Spot[],
) => {
    const filmed = 'site' in shot ? shot.site : null;
    const context = await browser.newContext({
        hasTouch: filmed?.device === 'phone',
        viewport: SIZE,
    });
    if (cookie !== null) {
        const [name = '', value = ''] = cookie.split('=');
        await context.addCookies([{ name, url: site.url, value }]);
    }
    await context.route('https://cards.scryfall.io/**', async (route) => {
        await route.fulfill({
            body: await readPicture(route.request().url()),
            contentType: 'image/webp',
        });
    });
    const page = await context.newPage();
    const problems: Error[] = [];
    page.on('pageerror', (error) => {
        problems.push(error);
    });
    let waiting = 0;
    page.on('request', () => {
        waiting += 1;
    });
    ['requestfinished', 'requestfailed'].forEach((event) => {
        page.on(event as 'requestfinished', () => {
            waiting -= 1;
        });
    });
    // waits until the site has everything it asked for
    const settle = async () => {
        const deadline = Date.now() + 30000;
        for (let calm = 0; calm < 3;) {
            if (Date.now() > deadline) {
                throw new Error(
                    `The ${shot.name} shot did not finish loading.`,
                );
            }
            await page.waitForTimeout(20);
            const loaded =
                waiting <= 0 &&
                (await page.evaluate(() => {
                    return stage.isLoaded();
                }));
            calm = loaded ? calm + 1 : 0;
        }
    };
    await page.goto(`${site.url}/stage/index.html`);
    await page.waitForFunction(() => {
        return 'stage' in window;
    });
    await page.evaluate(
        async ([given, name, places]) => {
            await stage.setUp(given, name, places);
        },
        [timeline, shot.name, spots] as const,
    );
    await settle();

    const draw = async (time: number) => {
        const cursor = await page.evaluate((at) => {
            return stage.draw(at);
        }, time);
        if (problems[0] !== undefined) {
            throw problems[0];
        }
        return cursor;
    };
    // brings a new card into the inbox, and shows it
    const receive = async (card: string) => {
        await deliver(site, card);
        await page.evaluate(() => {
            stage.comeBack();
        });
        await settle();
        await page.evaluate((name) => {
            stage.goToCard(name);
        }, card);
        await settle();
        await page.evaluate((name) => {
            stage.checkCard(name);
        }, card);
    };
    const isWaiting = () => {
        return waiting > 0;
    };
    return { context, draw, isWaiting, page, receive, settle };
};

// Finds out where the site shows each card that comes in, so that the cards can
// fly there before it does. A card can move when the inbox gets another one
const rehearse = async (
    browser: Browser,
    timeline: Timeline,
    shot: Shot,
    site: Site,
    cookie: string,
) => {
    const { context, page, receive } = await openStage(
        browser,
        timeline,
        shot,
        site,
        cookie,
        [],
    );
    const spots: Spot[] = [];
    for (const { card } of shot.name === 'phone' ? shot.arrivals : []) {
        await receive(card);
        const spot = await page.evaluate(() => {
            return stage.cardSpot();
        });
        if (spot === null) {
            throw new Error(
                `The inbox has no picture of ${card}. Update cardSpot to match the site.`,
            );
        }
        spots.push(spot);
    }
    await context.close();
    return spots;
};

const film = async (
    browser: Browser,
    timeline: Timeline,
    part: Part,
    site: Site,
    cookie: string | null,
    spots: Spot[],
    stills: number[] | null,
) => {
    const { shot } = part;
    const filmed = 'site' in shot ? shot.site : null;
    const { context, draw, isWaiting, page, receive, settle } = await openStage(
        browser,
        timeline,
        shot,
        site,
        cookie,
        spots,
    );
    const arrivals = shot.name === 'phone' ? [...shot.arrivals] : [];
    const presses = [...(filmed?.presses ?? [])];
    let mouse = { x: -1, y: -1 };
    // Moves on to a moment, and does what the hand does there
    const goTo = async (time: number) => {
        const cursor = await draw(time);
        if (filmed === null || cursor === null) {
            return;
        }
        const { x, y } = cursor;
        const hushed = filmed.hushed.some((range) => {
            return time >= range.from && time < range.to;
        });
        const moveMouse = async (to: Point) => {
            if (Math.hypot(to.x - mouse.x, to.y - mouse.y) > 0.3) {
                await page.mouse.move(to.x, to.y);
                mouse = to;
            }
        };
        const mice = filmed.device === 'browser';
        if (mice && !hushed) {
            await moveMouse(cursor);
        }
        let acted = false;
        while (arrivals[0] !== undefined && arrivals[0].at <= time + 1e-6) {
            const { card } = arrivals.shift() ?? {};
            acted = true;
            await receive(card ?? '');
        }
        while (presses[0] !== undefined && presses[0].at <= time + 1e-6) {
            const { kind } = presses.shift() ?? {};
            acted = true;
            if (kind === 'tap') {
                await page.touchscreen.tap(x, y);
            } else if (kind === 'up') {
                await page.mouse.up();
            } else {
                await moveMouse(cursor);
                await page.mouse.down();
                if (kind === 'click') {
                    await page.mouse.up();
                } else {
                    // a small shake makes the site start dragging right away
                    await page.mouse.move(x - NUDGE, y);
                    await page.mouse.move(x, y);
                }
            }
        }
        if (mice && hushed) {
            await moveMouse(OFF_SITE);
        }
        if (acted || isWaiting()) {
            await settle();
        }
        if (acted) {
            await draw(time);
        }
    };

    const session = await context.newCDPSession(page);
    const takePicture = async () => {
        const { data } = await session.send('Page.captureScreenshot', {
            format: 'jpeg',
            optimizeForSpeed: true,
            quality: 96,
        });
        return Buffer.from(data, 'base64');
    };

    // the way to the start of this part does not need every frame
    const STEP = 0.1;
    for (let time = shot.from; time < part.from - 1e-6; time += STEP) {
        await goTo(time);
    }
    if (stills !== null) {
        const wanted = stills.filter((still) => {
            return still >= part.from && still < part.to;
        });
        const steps = Math.ceil((part.to - part.from) / STEP);
        const times = Array.from({ length: steps }, (_, index) => {
            return part.from + index * STEP;
        });
        for (const time of [...times, ...wanted].sort((x, y) => {
            return x - y;
        })) {
            await goTo(time);
            if (wanted.includes(time)) {
                writeFileSync(
                    path.join(OUT, `still-${time.toFixed(2)}.jpg`),
                    await takePicture(),
                );
            }
        }
    } else {
        const encoder = spawn(
            'ffmpeg',
            [
                ...['-y', '-loglevel', 'error', '-f', 'image2pipe'],
                ...['-c:v', 'mjpeg', '-r', String(fps), '-i', '-'],
                ...['-c:v', 'libx264', '-preset', 'medium', '-crf', '20'],
                ...['-vf', 'scale=out_color_matrix=bt709:out_range=tv'],
                ...['-colorspace', 'bt709', '-color_primaries', 'bt709'],
                ...['-color_trc', 'bt709', '-pix_fmt', 'yuv420p'],
                ...['-threads', '2', partFile(part)],
            ],
            { stdio: ['pipe', 'inherit', 'inherit'] },
        );
        const frames = Math.round((part.to - part.from) * fps);
        for (let index = 0; index < frames; index += 1) {
            await goTo(part.from + index / fps);
            if (!encoder.stdin.write(await takePicture())) {
                await once(encoder.stdin, 'drain');
            }
        }
        encoder.stdin.end();
        const [code] = (await once(encoder, 'close')) as [number | null];
        if (code !== 0) {
            throw new Error(`ffmpeg stopped with code ${code}.`);
        }
    }
    await context.close();
};

const partFile = (part: Part) => {
    return path.join(OUT, `part-${String(part.index).padStart(2, '0')}.mp4`);
};

const makeSoundtrack = async (timeline: Timeline) => {
    const file = path.join(OUT, 'timeline.json');
    writeFileSync(file, JSON.stringify(timeline, null, 4));
    await run(options.python, [
        'soundtrack.py',
        file,
        path.join(OUT, 'soundtrack.wav'),
    ]);
};

const join = async (parts: Part[]) => {
    const list = path.join(OUT, 'parts.txt');
    writeFileSync(
        list,
        parts
            .map((part) => {
                return `file '${partFile(part)}'\n`;
            })
            .join(''),
    );
    const video = path.join(OUT, 'spoilerpile-demo.mp4');
    await run('ffmpeg', [
        ...['-y', '-loglevel', 'error', '-f', 'concat', '-safe', '0'],
        ...['-i', list, '-i', path.join(OUT, 'soundtrack.wav')],
        ...['-map', '0:v', '-map', '1:a', '-c:v', 'copy'],
        ...['-c:a', 'aac', '-b:a', '256k', '-movflags', '+faststart', video],
    ]);
    return video;
};

const main = async () => {
    const began = Date.now();
    const log = (text: string) => {
        const seconds = ((Date.now() - began) / 1000).toFixed(0);
        console.log(`[${seconds.padStart(3)} s] ${text}`);
    };
    if (!existsSync(path.join(ROOT, '../site/dist/index.html'))) {
        throw new Error('Run "npm ci" and "npm run build" in site/ first.');
    }
    const narration = JSON.parse(
        readFileSync(path.join(ROOT, 'narration/lines.json'), 'utf8'),
    ) as Narration;
    const timeline = buildTimeline(narration, PICKS);
    const stills = options.at?.split(',').map(Number) ?? null;
    if (stills === null) {
        rmSync(OUT, { force: true, recursive: true });
    }
    mkdirSync(OUT, { recursive: true });
    const all = split(timeline);
    const parts = all.filter((part) => {
        return (
            stills === null ||
            stills.some((still) => {
                return still >= part.from - 1e-6 && still < part.to - 1e-6;
            })
        );
    });

    const postgres = await startPostgres();
    // a run that is stopped early does not leave its database behind
    (['SIGINT', 'SIGTERM'] as const).forEach((signal) => {
        process.once(signal, () => {
            void postgres.stop().finally(() => {
                process.exit(1);
            });
        });
    });
    try {
        const scenes = new Set(
            parts.flatMap(({ shot }) => {
                return 'site' in shot ? [shot.site.scene] : [];
            }),
        );
        const accounts = new Map<Scene, Account>();
        // the pages of the stage need a site to come from, even in the shots
        // that do not show it
        const empty = await createDatabase(postgres.url, 'demo_empty');
        for (const scene of scenes) {
            accounts.set(scene, await seed(postgres.url, scene));
        }
        log(
            `The site is ready. Filming ${timeline.length} seconds in ${parts.length} parts.`,
        );

        // gives a browser and a separate copy of the site to something that
        // changes what is in it
        const onSite = async <T>(
            name: string,
            shot: Shot,
            action: (
                browser: Browser,
                site: Site,
                account: Account | undefined,
            ) => Promise<T>,
        ) => {
            const account =
                'site' in shot ? accounts.get(shot.site.scene) : undefined;
            const site = await startSite(
                account === undefined
                    ? empty
                    : await createDatabase(
                          postgres.url,
                          name,
                          account.database,
                      ),
            );
            const browser = await chromium.launch();
            try {
                return await action(browser, site, account);
            } finally {
                await browser.close();
                await site.stop();
            }
        };
        const phone = parts.find(({ shot }) => {
            return shot.name === 'phone';
        })?.shot;
        const spots =
            phone === undefined
                ? []
                : await onSite(
                      'demo_rehearsal',
                      phone,
                      async (browser, site, account) => {
                          return rehearse(
                              browser,
                              timeline,
                              phone,
                              site,
                              account?.cookie ?? '',
                          );
                      },
                  );

        const filmPart = async (part: Part) => {
            await onSite(
                `demo_part_${part.index}`,
                part.shot,
                async (browser, site, account) => {
                    await film(
                        browser,
                        timeline,
                        part,
                        site,
                        account?.cookie ?? null,
                        spots,
                        stills,
                    );
                    if (account !== undefined && isLast(part)) {
                        await check(part, site, account);
                    }
                },
            );
            log(`Filmed ${part.from.toFixed(1)} to ${part.to.toFixed(1)}.`);
        };
        // The parts later in a shot take longer, because of the way there
        const queue = [...parts].sort((a, b) => {
            return b.to - b.shot.from - (a.to - a.shot.from);
        });
        const work = async () => {
            for (let part = queue.shift(); part; part = queue.shift()) {
                await filmPart(part);
            }
        };
        const filming = Array.from({ length: jobs }, work);
        await Promise.all(
            stills === null ? [makeSoundtrack(timeline), ...filming] : filming,
        );
        if (stills === null) {
            log(`Wrote ${await join(parts)}.`);
        }
    } finally {
        await postgres.stop();
    }
};

await main();
