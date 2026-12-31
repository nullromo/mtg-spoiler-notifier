// The phone or the browser window with the site in it, and the cursor. This
// only finds out where the cursor is. The clicks are real ones, which
// render.ts sends to the browser
import type { Point, SiteShot, Target } from '../timeline.ts';
import { glide, mix, part, slowDown } from './motion.ts';
import { add, find } from './scenery.ts';

const ARROW = `<svg viewBox="0 0 17 21"><path d="M1 1v15.500l4-3.700 2.600 6.100 2.900-1.200-2.600-6h5.600z" fill="#111" stroke="#fff" stroke-width="1.300" stroke-linejoin="round"/></svg>`;

let frame: HTMLIFrameElement | null = null;

const siteFrame = () => {
    if (frame === null) {
        throw new Error('This shot does not show the site.');
    }
    return frame;
};

const page = () => {
    const document = siteFrame().contentDocument;
    if (document === null) {
        throw new Error('The stage cannot see into the site.');
    }
    return document;
};

export const addDevice = async (site: SiteShot) => {
    const device = add(find('#world'), `device ${site.device}`);
    if (site.device === 'browser') {
        add(device, 'bar').innerHTML = '<i></i><i></i><i></i><b></b>';
        find('.bar b').textContent = 'spoilerpile.com';
    }
    const screen = add(device, 'screen');
    const added = document.createElement('iframe');
    frame = added;
    const loaded = new Promise((resolve) => {
        added.addEventListener('load', resolve, { once: true });
    });
    added.src = site.page;
    screen.append(added);
    const cursor = add(
        screen,
        site.device === 'phone' ? 'cursor finger' : 'cursor',
    );
    if (site.device === 'browser') {
        cursor.innerHTML = ARROW;
    }
    await loaded;
};

const isShown = (element: HTMLElement) => {
    return element.offsetParent !== null;
};

const textOf = (element: Element) => {
    return element.textContent.replace(/\s+/g, ' ').trim();
};

const all = (selector: string) => {
    return [...page().querySelectorAll<HTMLElement>(selector)].filter(isShown);
};

const middle = (element: Element | undefined, across = 0.5): Point | null => {
    if (element === undefined) {
        return null;
    }
    const box = element.getBoundingClientRect();
    return {
        x: box.left + box.width * across,
        y: box.top + box.height / 2,
    };
};

// Things are found by the words that people see, so that the video keeps
// working when the site is built in another way
const locate = (target: Target): Point | null => {
    if ('point' in target) {
        return target.point;
    }
    if ('button' in target) {
        return middle(
            all('button').find((button) => {
                return textOf(button) === target.button;
            }),
        );
    }
    if ('deckLink' in target) {
        return middle(
            all('main a').find((link) => {
                return textOf(link) === target.deckLink;
            }),
        );
    }
    if ('pick' in target) {
        return middle(
            all('label')
                .find((label) => {
                    return textOf(label).includes(target.pick);
                })
                ?.querySelector('input') ?? undefined,
        );
    }
    if ('fileButton' in target) {
        return middle(
            all('button').find((button) => {
                return /^File (in|under|to)\b/.test(textOf(button));
            }),
        );
    }
    if ('candidate' in target) {
        return middle(
            all('[data-group="candidates"] *').find((element) => {
                return (
                    element.children.length === 0 &&
                    textOf(element) === target.candidate
                );
            }),
            0.3,
        );
    }
    const heading = middle(
        all('h2').find((title) => {
            return textOf(title) === target.section;
        }),
    );
    // among the cards that are under the heading
    return heading && { x: heading.x + 110, y: heading.y + 120 };
};

// --- the card on the phone ---

// on the screen of the phone, in the pixels of the site
export type Spot = { height: number; width: number; x: number; y: number };

// where the site shows a card, if it does
export const cardSpot = (): Spot | null => {
    const card = all('main img').find((image) => {
        // pictures that only decorate something have no text
        return image.getAttribute('alt') !== '';
    });
    if (card === undefined) {
        return null;
    }
    const { height, width, x, y } = card.getBoundingClientRect();
    return { height, width, x, y };
};

// Turns something of this size into something that covers a spot on the phone,
// no matter how the phone is turned
export const coverSpot = (
    { height, width, x, y }: Spot,
    size: { height: number; width: number },
) => {
    const device = find('.device');
    const screen = find('.screen');
    const across = device.offsetWidth / 2;
    const down = device.offsetHeight / 2;
    return new DOMMatrix(find('#world').style.transform)
        .translate(across, down)
        .multiply(new DOMMatrix(device.style.transform))
        .translate(screen.offsetLeft + x - across, screen.offsetTop + y - down)
        .scale(width / size.width, height / size.height);
};

let position: Point | null = null;
let leg = { from: { x: 0, y: 0 }, index: -1, to: null as Point | null };

const moveCursor = (site: SiteShot, time: number): Point => {
    position ??= site.cursorStart;
    const index = site.moves.findLastIndex((move) => {
        return move.from <= time;
    });
    const move = site.moves[index];
    if (move === undefined) {
        return position;
    }
    if (leg.index !== index) {
        leg = { from: position, index, to: null };
    }
    const done = part(time, move.from, move.to);
    if (leg.to === null || done < 1) {
        leg.to = locate(move.target) ?? leg.to;
    }
    if (leg.to === null) {
        if (done < 1) {
            return position;
        }
        throw new Error(
            `The video needs ${JSON.stringify(move.target)} at ${time.toFixed(2)} seconds, and the site does not show it. Update timeline.ts to match the site.`,
        );
    }
    const amount = glide(done);
    const way = { x: leg.to.x - leg.from.x, y: leg.to.y - leg.from.y };
    const distance = Math.hypot(way.x, way.y);
    // hands move in curves
    const curve =
        distance === 0
            ? 0
            : (Math.sin(Math.PI * amount) * Math.min(60, distance * 0.1)) /
              distance;
    position = {
        x: leg.from.x + way.x * amount - way.y * curve,
        y: leg.from.y + way.y * amount + way.x * curve,
    };
    return position;
};

const ripples = new Map<number, Point>();

// Draws the cursor, and returns where it is on the screen
export const drawCursor = (site: SiteShot, time: number): Point => {
    const at = moveCursor(site, time);
    const cursor = find('.cursor');
    const touch = site.device === 'phone';
    const presses = site.presses.filter((press) => {
        return press.kind === 'click' || press.kind === 'tap';
    });
    const pressed = presses.find((press) => {
        return time >= press.at - 0.12 && time < press.at + 0.18;
    });
    const squeeze =
        pressed === undefined
            ? 0
            : Math.sin(
                  Math.PI * part(time, pressed.at - 0.12, pressed.at + 0.18),
              );
    const held =
        site.held !== null && time >= site.held.from && time < site.held.to;
    const scale = mix(1, 0.74, squeeze) * (held ? 0.84 : 1);
    const { from, to } = site.cursor;
    cursor.style.opacity = String(
        part(time, from, from + 0.2) * (1 - part(time, to, to + 0.2)),
    );
    cursor.style.transform = `translate(${at.x}px, ${at.y}px) scale(${scale})`;

    document.querySelectorAll('.ripple').forEach((ripple) => {
        ripple.remove();
    });
    presses.forEach((press) => {
        const grown = part(time, press.at, press.at + 0.5);
        if (grown <= 0 || grown >= 1) {
            return;
        }
        const center = ripples.get(press.at) ?? at;
        ripples.set(press.at, center);
        const size = mix(20, touch ? 130 : 90, slowDown(grown));
        Object.assign(add(find('.screen'), 'ripple').style, {
            height: `${size}px`,
            opacity: String(1 - grown),
            transform: `translate(${center.x - size / 2}px, ${center.y - size / 2}px)`,
            width: `${size}px`,
        });
    });

    const outer = siteFrame();
    const box = outer.getBoundingClientRect();
    return {
        x: box.left + (at.x * box.width) / outer.offsetWidth,
        y: box.top + (at.y * box.height) / outer.offsetHeight,
    };
};

export const moveCamera = (site: SiteShot, time: number) => {
    const { camera } = site;
    const index = Math.max(
        0,
        camera.findLastIndex((view) => {
            return view.at <= time;
        }),
    );
    const from = camera[index];
    const to = camera[index + 1] ?? from;
    if (from === undefined || to === undefined) {
        return;
    }
    const amount = from === to ? 0 : glide(part(time, from.at, to.at));
    const zoom = mix(from.zoom, to.zoom, amount);
    const x = mix(from.x, to.x, amount);
    const y = mix(from.y, to.y, amount);
    find('#world').style.transform =
        `translate(960px, 540px) scale(${zoom}) translate(${-x}px, ${-y}px)`;
};

const scrollerOf = (what: 'page' | 'pictures') => {
    const document = page();
    const whole = document.scrollingElement;
    if (what === 'page') {
        return whole;
    }
    return (
        all('.deck-body, .deck-body *').find((element) => {
            const { overflowY } =
                document.defaultView?.getComputedStyle(element) ?? {};
            return (
                element.scrollHeight > element.clientHeight + 40 &&
                /auto|scroll/.test(overflowY ?? '')
            );
        }) ?? whole
    );
};

export const scrollSite = (site: SiteShot, time: number) => {
    site.scrolls.forEach((scroll) => {
        if (time < scroll.from || time > scroll.to + 0.05) {
            return;
        }
        const amount = glide(part(time, scroll.from, scroll.to));
        const scroller = scrollerOf(scroll.what);
        if (scroller !== null) {
            scroller.scrollTop = mix(scroll.start, scroll.end, amount);
        }
    });
};

const started = new Map<Animation, number>();

// The site's animations run on the time of the video, and not on how long it
// takes to draw a frame
export const stepAnimations = (time: number) => {
    page()
        .getAnimations()
        .forEach((animation) => {
            if (!started.has(animation)) {
                animation.pause();
                started.set(animation, time);
            }
            const passed = (time - (started.get(animation) ?? time)) * 1000;
            const end = Number(
                animation.effect?.getComputedTiming().endTime ?? 0,
            );
            if (passed >= end) {
                animation.finish();
            } else {
                animation.currentTime = passed;
            }
        });
};

// The site looks for new cards when somebody comes back to its page
export const comeBack = () => {
    page().dispatchEvent(new Event('visibilitychange'));
};

const isCardShown = (card: string) => {
    return all('main img').some((image) => {
        return image.getAttribute('alt') === card;
    });
};

// Goes on to a card that has just come into the inbox. The first one is there
// right away, and each of the others comes after the one that is shown
export const goToCard = (card: string) => {
    if (!isCardShown(card)) {
        all('button')
            .find((button) => {
                return button.getAttribute('aria-label') === card;
            })
            ?.click();
    }
};

export const checkCard = (card: string) => {
    if (!isCardShown(card)) {
        throw new Error(
            `The inbox does not show ${card} when it gets there. Update goToCard to match the site.`,
        );
    }
};

// whether every picture on the site has arrived
export const isLoaded = () => {
    return (
        frame === null ||
        [...page().images].every((image) => {
            return image.complete || image.loading === 'lazy';
        })
    );
};
