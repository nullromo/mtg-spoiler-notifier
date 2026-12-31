// Draws any moment of the video. render.ts asks for one moment after another,
// takes a picture of each, and passes the clicks on to the site
import type { Point, Shot, Timeline } from '../timeline.ts';
import type { Spot } from './device.ts';
import {
    addDevice,
    cardSpot,
    checkCard,
    comeBack,
    coverSpot,
    drawCursor,
    goToCard,
    isLoaded,
    moveCamera,
    scrollSite,
    stepAnimations,
} from './device.ts';
import {
    burst,
    clamp,
    createRandom,
    glide,
    mix,
    overshoot,
    part,
    slowDown,
    speedUp,
} from './motion.ts';
import {
    CARD,
    addCard,
    centerOf,
    drawBackground,
    drawCaptions,
    find,
    hide,
    loadBackgrounds,
    loadPictures,
    place,
    placeOver,
} from './scenery.ts';

type Draw = (time: number) => void;

type ShotOf<Name extends Shot['name']> = Extract<Shot, { name: Name }>;

const TURN = Math.PI * 2;

const cardPicture = (card: string) => {
    return `/picture/display/${encodeURIComponent(card)}`;
};

// --- the logo ---

const showLogo = (time: number, boom: number, beat = 0, leaving = 0) => {
    const arrived = part(time, boom, boom + 0.45);
    const written = part(time, boom + 0.06, boom + 0.5);
    const logo = find('#logo');
    logo.style.opacity = String(arrived > 0 ? 1 - leaving : 0);
    logo.style.transform = `scale(${mix(2.6, 1, burst(arrived)) * (1 + leaving * 2) + beat}) rotate(${mix(-24, 0, overshoot(arrived))}deg)`;
    const name = find('#name');
    name.style.opacity = String(clamp(written * 3) * (1 - leaving));
    name.style.transform = `scale(${mix(0.55, 1, overshoot(written, 1.6)) * (1 + leaving * 1.2) + beat})`;
    find('#flash').style.opacity = String(
        time >= boom ? 0.55 * (1 - part(time, boom, boom + 0.35)) : 0,
    );
};

const shake = (time: number, much: number) => {
    find('#root').style.transform =
        `translate(${Math.sin(time * 97) * much}px, ${Math.cos(time * 83) * much}px)`;
};

// how much of a shake that starts at a time is left
const shakeFrom = (time: number, start: number, length: number) => {
    const passed = time - start;
    return passed > 0 && passed < length ? 1 - passed / length : 0;
};

// --- the shots ---

const intro = (shot: ShotOf<'intro'>): Draw => {
    const random = createRandom(21);
    const pile = shot.cards.map((card, index) => {
        return {
            angle: random() * TURN,
            at: 0.12 + index * 0.165,
            card: addCard(find('#behind'), cardPicture(card.name)),
            out: (index / shot.cards.length) * TURN,
            rest: {
                turn: (random() - 0.5) * 34,
                x: 960 + (random() - 0.5) * 150,
                y: 430 + (random() - 0.5) * 70,
            },
            spin: (random() - 0.5) * 500,
        };
    });
    find('#brand').hidden = false;
    return (time) => {
        const leaving = speedUp(part(time, shot.to - 0.4, shot.to));
        const since = time - shot.boom;
        let shaking = shakeFrom(time, shot.boom, 0.45) * 20;
        pile.forEach(({ angle, at, card, out, rest, spin }) => {
            const landed = slowDown(part(time, at, at + 0.42));
            let turn = mix(spin, rest.turn, landed);
            let scale = mix(1.9, 1.12, landed);
            let x = mix(960 + Math.cos(angle) * 1500, rest.x, landed);
            let y = mix(440 + Math.sin(angle) * 1100, rest.y, landed);
            if (since >= 0) {
                const flown = burst(part(since, 0, 1));
                const drift = since * 8;
                x = mix(rest.x, 960 + Math.cos(out) * (850 + drift), flown);
                y = mix(rest.y, 540 + Math.sin(out) * (376 + drift), flown);
                turn =
                    mix(
                        rest.turn,
                        rest.turn * 0.5 + Math.cos(out) * 14,
                        flown,
                    ) +
                    since * 2;
                scale = mix(1.12, 0.7, flown);
            }
            place(card, {
                opacity: time > at ? 1 : 0,
                scale: scale * (1 + leaving * 1.4),
                turn,
                x: 960 + (x - 960) * (1 + leaving * 1.6),
                y: 540 + (y - 540) * (1 + leaving * 1.6),
            });
            shaking += shakeFrom(time, at + 0.3, 0.18) * 5;
        });
        shake(time, shaking);
        showLogo(time, shot.boom, 0, leaving);
    };
};

const PHONE = { x: 1335, y: 500 };

// how long a new card takes to get to the phone
const FLIGHT = 0.55;

// and how long it takes to fade once it is there
const REST = 0.12;

const phone = (shot: ShotOf<'phone'>, spots: Spot[]): Draw => {
    const random = createRandom(5);
    const front = find('#front');
    const arrivals = shot.arrivals.flatMap(({ at, card }, index) => {
        // from above or from the right, because the caption is at the left
        const angle = (index % 2 === 0 ? 4.5 : -0.5) + random() * 0.9;
        const turn = (random() - 0.5) * 120;
        const spot = spots[index];
        return spot === undefined
            ? []
            : {
                  angle,
                  at,
                  card: addCard(front, cardPicture(card)),
                  spot,
                  turn,
              };
    });
    const filed = [
        { turn: -26, x: -620 },
        { turn: -6, x: -40 },
        { turn: 22, x: 560 },
    ].map((way, index) => {
        return {
            at: shot.filed + index * 0.07,
            card: addCard(front, cardPicture(shot.star)),
            ...way,
        };
    });
    const flicks = shot.flicks.map(({ at, card }) => {
        return { at, card: addCard(front, cardPicture(card)) };
    });
    const { from: cursorFrom } = shot.site.cursor;
    return (time) => {
        const arrived = part(time, shot.from, shot.from + 0.65);
        const leaving = speedUp(part(time, shot.to - 0.38, shot.to));
        const bump = arrivals.reduce((sum, { at }) => {
            const hit = part(time, at, at + 0.2);
            return sum + Math.sin(hit * Math.PI) * 0.02;
        }, 0);
        // it stops swaying before anything on it is touched
        const sway =
            (-9 + 5 * Math.sin(time * 0.9)) *
            (1 - glide(part(time, cursorFrom - 0.8, cursorFrom)));
        const x = PHONE.x - 207;
        const y = mix(1500, 106, overshoot(arrived, 1.2)) - 1300 * leaving;
        const turn = mix(16, 0, slowDown(arrived)) - 10 * leaving;
        find('.device').style.transform =
            `translate(${x}px, ${y}px) perspective(1800px) rotateY(${sway}deg) rotateZ(${turn}deg) scale(${1.13 + bump})`;

        arrivals.forEach(({ angle, at, card, spot, turn: start }) => {
            const done = part(time, at - FLIGHT, at);
            if (done <= 0 || time >= at + REST) {
                hide(card);
                return;
            }
            const near = done ** 2;
            const cover = coverSpot(spot, CARD);
            const center = centerOf(cover);
            placeOver(card, cover, {
                scale: mix(1.2, 1, near),
                // it is exactly over the site's picture, so only its shadow
                // is seen to fade
                opacity: 1 - part(time, at, at + REST),
                shadow: 1,
                turn: mix(start, 0, near),
                x: mix(PHONE.x + Math.cos(angle) * 1250 - center.x, 0, near),
                y: mix(PHONE.y + Math.sin(angle) * 800 - center.y, 0, near),
            });
        });

        const spot = cardSpot();
        const cover = spot && coverSpot(spot, CARD);
        // the site shows the next card as soon as this one is filed or
        // dismissed, so its copies are in front of that from then on
        filed.forEach(({ at, card, turn: end, x: way }) => {
            const done = part(time, at, at + 0.89);
            if (cover === null || time < shot.file || done >= 1) {
                hide(card);
                return;
            }
            const far = slowDown(done);
            placeOver(card, cover, {
                scale: mix(1, 0.42, far),
                shadow: part(done, 0, 0.1),
                turn: mix(0, end, far),
                x: way * far,
                y: -900 * (glide(done) * 0.55 + far * 0.45),
            });
        });
        flicks.forEach(({ at, card }) => {
            const done = part(time, at, at + 0.62);
            if (cover === null || time < at || done >= 1) {
                hide(card);
                return;
            }
            const far = slowDown(done);
            placeOver(card, cover, {
                scale: 1,
                shadow: part(done, 0, 0.1),
                turn: -64 * far,
                x: -435 * far,
                y: 1050 * (speedUp(done) * 0.6 + done * 0.4),
            });
        });
    };
};

const browser = (shot: ShotOf<'deck' | 'decks'>): Draw => {
    // each one comes in from the side that the one before it left to
    const side = shot.name === 'deck' ? 1 : -1;
    return (time) => {
        const arrived = slowDown(part(time, shot.from, shot.from + 0.7));
        const leaving = speedUp(part(time, shot.to - 0.35, shot.to));
        const x = mix(1500 * side, 0, arrived) - 1900 * side * leaving;
        const y = mix(120, 0, arrived);
        const z = mix(-500, 0, arrived);
        const turn = mix(-38 * side, 0, arrived) + 24 * side * leaving;
        find('.device').style.transform =
            `translate(240px, 72px) perspective(2200px) translate3d(${x}px, ${y}px, ${z}px) rotateY(${turn}deg) rotateX(${mix(10, 0, arrived)}deg)`;
    };
};

const outro = (shot: ShotOf<'outro'>): Draw => {
    const random = createRandom(33);
    const count = shot.cards.length;
    const rain = shot.cards.map((card, index) => {
        return {
            at: shot.gathers[index] ?? shot.boom,
            card: addCard(find('#behind'), cardPicture(card.name)),
            out: (index / count) * TURN + 0.2,
            rest: {
                turn: (random() - 0.5) * 30,
                x: 960 + (random() - 0.5) * 130,
                y: 400 + (random() - 0.5) * 56,
            },
            spin: (random() - 0.5) * 130,
            turn: (random() - 0.5) * 80,
            // where it has fallen to when the pile starts
            reach: 220 + random() * 560,
            // Spread over the width, in an order that does not look like one.
            // Every card has its place as long as 7 does not divide the count
            x:
                140 +
                ((index * 7) % count) * (1640 / (count - 1)) +
                (random() - 0.5) * 90,
            y: -260 - random() * 420,
        };
    });
    find('#brand').hidden = false;
    return (time) => {
        const { boom, callToAction, from } = shot;
        let shaking = shakeFrom(time, boom, 0.5) * 22;
        rain.forEach((drop) => {
            const { at, out, reach, rest } = drop;
            const fall = (reach - drop.y) / ((shot.gathers[0] ?? boom) - from);
            const pulled = glide(part(time, at, at + 0.45));
            // it keeps falling while it is pulled to the pile
            const falling = Math.min(time, at + 0.45) - from;
            const spun = drop.turn + drop.spin * (Math.min(time, at) - from);
            let turn = mix(spun, rest.turn, pulled);
            let scale = mix(0.92, 1.1, pulled);
            let x = mix(drop.x, rest.x, pulled);
            let y = mix(drop.y + fall * falling, rest.y, pulled);
            if (time >= boom) {
                const since = time - boom;
                const flown = burst(part(since, 0, 1.1));
                const drift = since * 12;
                x = mix(rest.x, 960 + Math.cos(out) * (980 + drift), flown);
                y = mix(rest.y, 540 + Math.sin(out) * (560 + drift), flown);
                turn = rest.turn + Math.cos(out) * 22 * flown + since * 2;
                scale = mix(1.1, 0.8, flown);
            }
            place(drop.card, { scale, turn, x, y });
            shaking += shakeFrom(time, at + 0.4, 0.12) * 4;
        });
        shake(time, shaking);

        // the logo moves with the music
        const beat =
            time > boom + 1 ? 0.012 * Math.max(0, 1 - (time % 0.5) / 0.25) : 0;
        showLogo(time, boom, beat);
        find('#legal').style.opacity = String(part(time, boom + 0.5, boom + 1));
        const called = part(time, callToAction - 0.05, callToAction + 0.3);
        const jump = overshoot(called);
        const call = find('#call');
        call.style.opacity = String(clamp(called * 3));
        call.style.transform = `translateY(${mix(40, 0, jump)}px) scale(${mix(0.8, 1, jump) + beat})`;
        find('#black').style.opacity = String(
            part(time, shot.to - 0.5, shot.to - 0.05),
        );
    };
};

const start = (shot: Shot, spots: Spot[]): Draw => {
    switch (shot.name) {
        case 'intro':
            return intro(shot);
        case 'phone':
            return phone(shot, spots);
        case 'deck':
        case 'decks':
            return browser(shot);
        case 'outro':
            return outro(shot);
    }
};

const cardsOf = (shot: Shot): string[] => {
    switch (shot.name) {
        case 'intro':
        case 'outro':
            return shot.cards.map((card) => {
                return card.name;
            });
        case 'phone':
            return [
                shot.star,
                ...[...shot.arrivals, ...shot.flicks].map(({ card }) => {
                    return card;
                }),
            ];
        case 'deck':
        case 'decks':
            return [];
    }
};

const stage = {
    cardSpot,
    checkCard,
    comeBack,
    goToCard,
    isLoaded,
    // Draws one moment, and returns where the cursor is on the screen
    draw: async (time: number): Promise<Point | null> => {
        const { current } = stage;
        if (current === null) {
            throw new Error('No shot was set up.');
        }
        const { draw, shot } = current;
        drawBackground(shot, time);
        if ('site' in shot) {
            moveCamera(shot.site, time);
        }
        draw(time);
        let cursor: Point | null = null;
        if ('site' in shot) {
            scrollSite(shot.site, time);
            cursor = drawCursor(shot.site, time);
            stepAnimations(time);
        }
        drawCaptions(shot, time);
        await new Promise(requestAnimationFrame);
        return cursor;
    },
    current: null as { draw: Draw; shot: Shot } | null,
    // The spots are where the site is going to show each card that comes in
    setUp: async (timeline: Timeline, name: Shot['name'], spots: Spot[]) => {
        const shot = timeline.shots.find((candidate) => {
            return candidate.name === name;
        });
        if (shot === undefined) {
            throw new Error(`There is no shot called ${name}.`);
        }
        await Promise.all([
            document.fonts.load('900 100px Figtree'),
            loadPictures(cardsOf(shot).map(cardPicture)),
            loadBackgrounds(
                shot.backgrounds.map(({ card }) => {
                    return {
                        card,
                        url: `/picture/art/${encodeURIComponent(card)}`,
                    };
                }),
            ),
        ]);
        if ('site' in shot) {
            await addDevice(shot.site);
        }
        stage.current = { draw: start(shot, spots), shot };
    },
};

export type Stage = typeof stage;

Object.assign(window, { stage });
