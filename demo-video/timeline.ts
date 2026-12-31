// Works out when everything in the video happens. The clicks wait for the words
// that they belong to, so a new recording of the narrator, or new lines, move
// the picture, the music, and the effects with them. Every time is in seconds
// from the start of the video.
import type { IntroCard } from './data/decks.ts';
import { ARRIVALS, MAIN_DECK, STAR } from './data/decks.ts';
import type { CaptionWord, LineID } from './script.ts';
import { LINES, captionWords } from './script.ts';
import type { Scene } from './seed.ts';

// How long each line lasts, and when each word that is said in it starts
export type Narration = Record<LineID, { length: number; starts: number[] }>;

export type SpokenWord = CaptionWord & { at: number };

export type SpokenLine = {
    at: number;
    // when the last word that is in the caption is over
    captionEnd: number;
    end: number;
    id: LineID;
    words: SpokenWord[];
};

export type Point = { x: number; y: number };

// Something on the site that the cursor goes to, by the text people see on it
export type Target =
    | { button: string }
    | { candidate: string }
    | { deckLink: string }
    | { fileButton: true }
    | { pick: string }
    | { point: Point }
    | { section: string };

type Range = { from: number; to: number };

export type Move = Range & { target: Target };

export type Press = { at: number; kind: 'click' | 'down' | 'tap' | 'up' };

export type Camera = { at: number; x: number; y: number; zoom: number };

export type Scroll = Range & {
    end: number;
    start: number;
    what: 'page' | 'pictures';
};

export type SiteShot = {
    camera: Camera[];
    // when the cursor can be seen
    cursor: Range;
    cursorStart: Point;
    device: 'browser' | 'phone';
    // when the mouse button is down
    held: Range | null;
    // when the site does not notice the mouse, so that nothing pops up under it
    // on the way
    hushed: Range[];
    moves: Move[];
    page: string;
    presses: Press[];
    scene: Scene;
    scrolls: Scroll[];
};

export type Captions = {
    // how long a caption stays after its last word
    hold: number;
    lines: SpokenLine[][];
    place: 'left' | 'middle' | 'pill';
    size: number;
};

type ShotBase = Range & {
    backgrounds: Array<{ at: number; card: string }>;
    captions: Captions;
};

export type Shot = ShotBase &
    (
        | {
              boom: number;
              cards: IntroCard[];
              name: 'intro';
          }
        | {
              boom: number;
              callToAction: number;
              cards: string[];
              gather: number;
              name: 'outro';
          }
        | {
              // when each new card gets to the phone, which shows it from then
              // on
              arrivals: Array<{ at: number; card: string }>;
              filed: number;
              flicks: Array<{ at: number; card: string }>;
              name: 'phone';
              site: SiteShot;
              star: string;
          }
        | { name: 'deck' | 'decks'; site: SiteShot }
    );

export type Sound = {
    at: number;
    gain: number;
    name:
        | 'chime'
        | 'click'
        | 'dismiss'
        | 'impact'
        | 'pop'
        | 'rise'
        | 'thwack'
        | 'whoosh';
    pan: number;
    // the pitch of a pop, or the length of a whoosh
    size?: number;
};

export type Timeline = {
    length: number;
    lines: SpokenLine[];
    music: Array<Range & { mood: 'calm' | 'end' | 'full' }>;
    shots: Shot[];
    sounds: Sound[];
};

// The music has 120 beats in a minute, and every shot starts on one
const BEAT = 0.5;

const captionOf = (id: LineID) => {
    return (
        LINES.find((line) => {
            return line.id === id;
        })?.caption ?? ''
    );
};

const nextBeat = (at: number) => {
    return Math.ceil(at / BEAT - 0.02) * BEAT;
};

// Lines that got much longer or shorter can push things past each other
const checkOrder = (shot: Shot) => {
    if (!('site' in shot)) {
        return;
    }
    const { camera, moves, presses } = shot.site;
    const inOrder = (times: number[]) => {
        return times.every((time, index) => {
            return index === 0 || time >= (times[index - 1] ?? 0);
        });
    };
    const steps = {
        arrivals:
            shot.name === 'phone'
                ? shot.arrivals.map(({ at }) => {
                      return at;
                  })
                : [],
        camera: camera.map(({ at }) => {
            return at;
        }),
        cursor: moves.flatMap(({ from, to }) => {
            return [from, to];
        }),
        presses: presses.map(({ at }) => {
            return at;
        }),
    };
    Object.entries(steps).forEach(([what, times]) => {
        if (!inOrder([shot.from, ...times, shot.to])) {
            throw new Error(
                `The ${what} of the ${shot.name} shot goes back in time.`,
            );
        }
    });
};

export const buildTimeline = (
    narration: Narration,
    intro: IntroCard[],
): Timeline => {
    const lines: SpokenLine[] = [];
    const sounds: Sound[] = [];

    const say = (id: LineID, at: number): SpokenLine => {
        const { length, starts } = narration[id];
        const before = lines.at(-1);
        if (before !== undefined && at < before.end) {
            throw new Error(`"${id}" starts before "${before.id}" is over.`);
        }
        const words = captionWords(captionOf(id)).map((word, index) => {
            return { ...word, at: at + (starts[index] ?? 0) };
        });
        const line = {
            at,
            captionEnd: at + (starts[words.length] ?? length),
            end: at + length,
            id,
            words,
        };
        lines.push(line);
        return line;
    };
    const sound = (
        name: Sound['name'],
        at: number,
        gain: number,
        options: { pan?: number; size?: number } = {},
    ) => {
        sounds.push({ at, gain, name, pan: 0, ...options });
    };
    const side = (index: number, much: number) => {
        return index % 2 === 0 ? much : -much;
    };

    const makeIntro = (): Shot => {
        const boom = 2;
        // the name is said as the logo shows up, and it has no caption
        const captioned = captionWords(captionOf('hook')).length;
        const nameAt = narration.hook.starts[captioned] ?? 0;
        const hook = say('hook', Math.max(0.1, boom - nameAt));
        intro.forEach((_card, index) => {
            sound('thwack', 0.36 + index * 0.165, 0.24, {
                pan: side(index, 0.3),
            });
        });
        sound('rise', boom - 1.2, 0.35, { size: 1.2 });
        sound('impact', boom, 0.62);
        const to = nextBeat(Math.max(boom + 1.8, hook.end + 0.3));
        sound('rise', to - 0.85, 0.5, { size: 0.9 });
        return {
            backgrounds: [
                { at: 0, card: STAR },
                { at: boom, card: 'Salinae, the Ocean Mother' },
            ],
            boom,
            captions: {
                hold: 0.02,
                lines: [[hook]],
                place: 'middle',
                size: 100,
            },
            cards: intro,
            from: 0,
            name: 'intro',
            to,
        };
    };

    const makePhone = (from: number): Shot => {
        const inbox = say('inbox', from + 0.35);
        // the last card gets there with the last word, which is "inbox"
        const first = from + 0.8;
        const full = (inbox.words.at(-1)?.at ?? inbox.end) + 0.1;
        const arrivals = ARRIVALS.map((card, index) => {
            const way = index / (ARRIVALS.length - 1);
            return { at: first + (full - first) * way, card };
        });
        sound('impact', from, 0.3);
        arrivals.forEach(({ at }, index) => {
            sound('whoosh', at - 0.43, 0.17, {
                pan: side(index, 0.5),
                size: 0.42,
            });
            sound('pop', at, 0.12, { size: 520 + index * 45 });
        });

        const like = say('like', Math.max(inbox.end + 0.4, from + 3.2));
        const select = say('select', like.end + 0.3);
        // the finger opens the list of decks just as the word is said
        const choose = select.at + 0.05;
        const picks = ['Zombie Buffet', "Devil's Bargain", 'Graveyard Shift'];
        const pickAt = picks.map((_name, index) => {
            return choose + 0.64 + index * 0.41;
        });
        const file = choose + 2.2;
        const filed = file + 0.11;

        const feeling = say(
            'feeling',
            Math.max(select.end + 0.45, filed + 0.35),
        );
        const dismiss1 = say('dismiss1', feeling.end + 0.25);
        const dismiss2 = say(
            'dismiss2',
            Math.max(dismiss1.at + 0.75, dismiss1.end),
        );
        const next = say('next', Math.max(dismiss2.at + 0.75, dismiss2.end));
        const flicks = [dismiss1, dismiss2, next].map((line, index) => {
            return { at: line.at + 0.05, card: ARRIVALS[index] ?? STAR };
        });
        const last = flicks.at(-1)?.at ?? 0;
        const to = nextBeat(Math.max(next.end + 0.3, last + 0.85));

        sound('click', choose, 0.5);
        pickAt.forEach((at, index) => {
            sound('click', at, 0.3);
            sound('pop', at, 0.36, { size: 620 + index * 130 });
        });
        sound('click', file, 0.5);
        sound('chime', file + 0.05, 0.17);
        sound('whoosh', file + 0.1, 0.4, { size: 0.7 });
        flicks.forEach(({ at }) => {
            sound('dismiss', at, 0.4);
            sound('whoosh', at, 0.42, { pan: -0.3, size: 0.5 });
        });
        sound('whoosh', to - 0.45, 0.5, { size: 0.8 });

        const wide = { x: 960, y: 540, zoom: 1 };
        const near = { x: 980, y: 570, zoom: 1.06 };
        return {
            arrivals,
            backgrounds: [
                { at: from, card: 'Salinae, the Ocean Mother' },
                { at: full, card: STAR },
                { at: filed, card: ARRIVALS[0] ?? STAR },
                ...flicks.map(({ at }, index) => {
                    return { at, card: ARRIVALS[index + 1] ?? STAR };
                }),
            ],
            captions: {
                hold: 0.6,
                lines: [
                    [inbox],
                    [like, select],
                    [feeling, dismiss1, dismiss2, next],
                ],
                place: 'left',
                size: 92,
            },
            filed,
            flicks,
            from,
            name: 'phone',
            site: {
                camera: [
                    { at: from, ...wide },
                    // the cards fly to where the phone is without the camera
                    { at: full, ...wide },
                    { at: like.at + 0.2, x: 1010, y: 560, zoom: 1.14 },
                    { at: choose - 0.1, ...wide },
                    { at: choose + 0.5, ...near },
                    { at: file - 0.3, ...near },
                    { at: file + 0.5, ...wide },
                ],
                cursor: { from: choose - 0.85, to: last + 0.45 },
                cursorStart: { x: 330, y: 900 },
                device: 'phone',
                held: null,
                hushed: [],
                moves: [
                    {
                        from: choose - 0.85,
                        target: { button: 'Choose decks' },
                        to: choose - 0.15,
                    },
                    ...pickAt.map((at, index) => {
                        return {
                            from: at - (index === 0 ? 0.5 : 0.34),
                            target: { pick: picks[index] ?? '' },
                            to: at - 0.08,
                        };
                    }),
                    {
                        from: file - 0.7,
                        target: { fileButton: true },
                        to: file - 0.15,
                    },
                    {
                        from: feeling.at - 0.1,
                        target: { button: 'Dismiss' },
                        to: dismiss1.at - 0.15,
                    },
                ],
                page: '/',
                presses: [
                    choose,
                    ...pickAt,
                    file,
                    ...flicks.map(({ at }) => {
                        return at;
                    }),
                ].map((at) => {
                    return { at, kind: 'tap' };
                }),
                scene: 'inbox',
                scrolls: [],
            },
            star: STAR,
            to,
        };
    };

    const makeDeck = (from: number): Shot => {
        const openLine = say('open', from + 0.4);
        const open = Math.max(from + 1.35, openLine.end - 0.25);
        const waiting = say('waiting', Math.max(openLine.end + 0.25, open));
        const edit = Math.max(waiting.end - 0.35, open + 2.3);
        const grab = edit + 0.7;
        const drag = say('drag', Math.max(waiting.end + 0.2, grab - 0.15));
        const drop = grab + 1.35;
        const saveLine = say('save', Math.max(drag.end + 0.3, drop + 0.4));
        const save = Math.max(saveLine.at + 0.5, drop + 0.95);
        const done = say('done', Math.max(saveLine.end + 0.2, save + 0.35));
        const to = nextBeat(done.end + 0.6);

        sound('click', open, 0.5);
        sound('whoosh', open + 0.15, 0.18, { size: 0.8 });
        sound('click', edit, 0.5);
        sound('pop', grab, 0.3, { size: 420 });
        sound('whoosh', grab + 0.25, 0.2, { size: 1 });
        sound('thwack', drop, 0.6);
        sound('click', save, 0.55);
        sound('chime', save + 0.05, 0.2, { size: 3 });
        sound('whoosh', to - 0.4, 0.5, { size: 0.8 });

        const wide = { x: 960, y: 500, zoom: 1.06 };
        const candidates = { x: 1130, y: 552, zoom: 1.22 };
        const buttons = { x: 1180, y: 380, zoom: 1.35 };
        const sections = { x: 900, y: 440, zoom: 1.22 };
        return {
            backgrounds: [
                { at: from, card: 'Salinae, the Ocean Mother' },
                { at: open + 0.05, card: STAR },
            ],
            captions: {
                hold: 0.5,
                lines: [[openLine], [waiting], [drag], [saveLine], [done]],
                place: 'pill',
                size: 58,
            },
            from,
            name: 'deck',
            site: {
                camera: [
                    { at: from, ...wide },
                    { at: open + 0.05, ...wide },
                    { at: open + 0.95, ...candidates },
                    { at: edit - 0.55, ...candidates },
                    { at: edit + 0.05, ...buttons },
                    { at: grab, ...buttons },
                    { at: grab + 1, ...sections },
                    { at: drop + 0.2, ...sections },
                    { at: save - 0.1, ...buttons },
                    { at: save + 0.6, x: 1150, y: 380, zoom: 1.3 },
                    { at: to - 0.5, ...wide },
                ],
                cursor: { from: from + 0.4, to: to - 0.4 },
                cursorStart: { x: 900, y: 700 },
                device: 'browser',
                held: { from: grab, to: drop },
                hushed: [
                    { from: open, to: open + 1.12 },
                    { from: edit, to: grab },
                    { from: drop, to: save - 0.05 },
                    { from: save, to },
                ],
                moves: [
                    {
                        from: from + 0.45,
                        target: { deckLink: MAIN_DECK },
                        to: open - 0.15,
                    },
                    {
                        from: open + 0.4,
                        target: { candidate: STAR },
                        to: open + 1.15,
                    },
                    {
                        from: edit - 0.65,
                        target: { button: 'Edit' },
                        to: edit - 0.1,
                    },
                    {
                        from: edit + 0.1,
                        target: { candidate: STAR },
                        to: grab - 0.1,
                    },
                    {
                        from: grab + 0.02,
                        target: { section: 'Creatures' },
                        to: drop - 0.15,
                    },
                    {
                        from: Math.max(drop + 0.12, save - 0.85),
                        target: { button: 'Save' },
                        to: save - 0.15,
                    },
                    {
                        from: save + 0.5,
                        target: { point: { x: 1050, y: 560 } },
                        to: Math.min(save + 1.3, to - 0.5),
                    },
                ],
                page: '/decks',
                presses: [
                    { at: open, kind: 'click' },
                    { at: edit, kind: 'click' },
                    { at: grab, kind: 'down' },
                    { at: drop, kind: 'up' },
                    { at: save, kind: 'click' },
                ],
                scene: 'candidate',
                scrolls: [],
            },
            to,
        };
    };

    const makeDecks = (from: number): Shot => {
        const place = say('place', from + 0.1);
        const open = Math.max(from + 1.75, place.end - 0.4);
        const lists = say('lists', Math.max(open + 0.25, place.end + 0.2));
        const pictures = Math.max(open + 1.2, lists.end + 0.35);
        const images = say('images', pictures + 0.05);
        const notes = say('notes', Math.max(pictures + 1.55, images.end + 0.2));
        const primer = Math.max(notes.at + 0.85, notes.end + 0.25);
        const primers = say('primers', primer + 0.1);
        const to = nextBeat(primers.end + 0.7);

        [open, pictures, primer].forEach((at) => {
            sound('click', at, 0.5);
            sound('whoosh', at + 0.02, 0.2, { size: 0.4 });
        });
        sound('whoosh', notes.at - 0.2, 0.18, { size: 0.6 });
        sound('whoosh', to - 0.4, 0.5, { size: 0.8 });

        const wide = { x: 960, y: 500, zoom: 1.06 };
        const notesView = { x: 1370, y: 330, zoom: 1.75 };
        return {
            backgrounds: [
                { at: from, card: STAR },
                { at: open + 0.25, card: 'The Darkhold' },
                {
                    at: pictures,
                    card: 'Magik, Illyana Rasputin // Darkchild, Demon Uncaged',
                },
                { at: notes.at, card: 'Salinae, the Ocean Mother' },
                { at: primer, card: 'Gargantos, the Endbringer' },
            ],
            captions: {
                hold: 0.35,
                lines: [[place], [lists], [images], [notes], [primers]],
                place: 'pill',
                size: 58,
            },
            from,
            name: 'decks',
            site: {
                camera: [
                    { at: from, ...wide },
                    { at: open - 0.35, ...wide },
                    { at: open + 0.35, x: 880, y: 440, zoom: 1.22 },
                    { at: pictures - 0.25, x: 900, y: 440, zoom: 1.22 },
                    { at: pictures + 0.45, x: 900, y: 480, zoom: 1.12 },
                    { at: notes.at - 0.35, x: 900, y: 480, zoom: 1.12 },
                    { at: notes.at + 0.1, ...notesView },
                    { at: primer - 0.2, ...notesView },
                    { at: primer + 0.3, x: 960, y: 450, zoom: 1.22 },
                    { at: to, x: 960, y: 450, zoom: 1.26 },
                ],
                cursor: { from: from + 0.3, to: to - 0.5 },
                cursorStart: { x: 1000, y: 820 },
                device: 'browser',
                held: null,
                hushed: [
                    { from: open, to: pictures - 0.05 },
                    { from: pictures, to: primer - 0.05 },
                ],
                moves: [
                    {
                        from: open - 0.85,
                        target: { deckLink: MAIN_DECK },
                        to: open - 0.15,
                    },
                    {
                        from: pictures - 0.8,
                        target: { button: 'Images' },
                        to: pictures - 0.15,
                    },
                    {
                        from: pictures + 0.15,
                        target: { point: { x: 976, y: 520 } },
                        to: pictures + 0.65,
                    },
                    {
                        from: primer - 0.75,
                        target: { button: 'Primer' },
                        to: primer - 0.1,
                    },
                    {
                        from: primer + 0.25,
                        target: { point: { x: 1130, y: 600 } },
                        to: primer + 1,
                    },
                ],
                page: '/decks',
                presses: [open, pictures, primer].map((at) => {
                    return { at, kind: 'click' };
                }),
                scene: 'inDeck',
                scrolls: [
                    {
                        end: 150,
                        from: from + 0.35,
                        start: 0,
                        to: open - 0.75,
                        what: 'page',
                    },
                    {
                        end: 0,
                        from: open - 0.75,
                        start: 150,
                        to: open - 0.25,
                        what: 'page',
                    },
                    {
                        end: 760,
                        from: pictures + 0.4,
                        start: 0,
                        to: notes.at - 0.15,
                        what: 'pictures',
                    },
                ],
            },
            to,
        };
    };

    const makeOutro = (from: number): Shot => {
        const cards = [
            'Goramou the Coral-Taken',
            'Temple of Khonshu',
            'Rise from the Nether',
            'Calmwater Mentor',
            'Tecton, Malignant Ruin',
            'Penance Stare',
            "Hela's Arcanum",
            'Shimmering Citadel',
            'Abyssal Lotus',
            'Ring of Unity',
            'Magik, Illyana Rasputin // Darkchild, Demon Uncaged',
            'Gargantos, the Endbringer',
            'The Darkhold',
            'Salinae, the Ocean Mother',
            STAR,
        ];
        const piling = say('piling', from + 0.2);
        const boom = nextBeat(Math.max(from + 3.5, piling.end + 0.3));
        // the last card of the pile falls just before the logo shows up
        const gather = boom - 1.8;
        const name = say('name', boom);
        const go = say('go', name.end + 0.12);
        const to = Math.max(nextBeat(go.end) + 1.5, boom + 4);

        sound('rise', boom - 1.6, 0.5, { size: 1.6 });
        cards.forEach((_card, index) => {
            sound('thwack', gather + 0.38 + index * 0.08, 0.2, {
                pan: side(index, 0.3),
            });
        });
        sound('impact', boom, 0.7);
        sound('chime', boom + 0.05, 0.13);
        return {
            backgrounds: [
                { at: from, card: 'Gargantos, the Endbringer' },
                { at: boom, card: 'Salinae, the Ocean Mother' },
            ],
            boom,
            callToAction: go.at,
            captions: {
                hold: 0.2,
                lines: [[piling]],
                place: 'pill',
                size: 66,
            },
            cards,
            from,
            gather,
            name: 'outro',
            to,
        };
    };

    const introShot = makeIntro();
    const phone = makePhone(introShot.to);
    const deck = makeDeck(phone.to);
    const decks = makeDecks(deck.to);
    const outro = makeOutro(decks.to);
    const shots = [introShot, phone, deck, decks, outro];
    shots.forEach(checkOrder);
    const boom = outro.name === 'outro' ? outro.boom : outro.to;
    return {
        length: outro.to,
        lines,
        music: [
            { from: 0, mood: 'calm', to: introShot.to },
            { from: phone.from, mood: 'full', to: phone.to },
            { from: deck.from, mood: 'full', to: deck.to },
            { from: decks.from, mood: 'full', to: decks.to },
            { from: outro.from, mood: 'calm', to: boom },
            { from: boom, mood: 'end', to: outro.to },
        ],
        shots,
        sounds: sounds.sort((a, b) => {
            return a.at - b.at;
        }),
    };
};
