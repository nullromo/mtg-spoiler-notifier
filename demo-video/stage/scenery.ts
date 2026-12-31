// Cards that fly around, the background, and the captions
import type { Shot, SpokenWord } from '../timeline.ts';
import {
    clamp,
    createRandom,
    mix,
    overshoot,
    part,
    speedUp,
} from './motion.ts';

export const find = (selector: string) => {
    const element = document.querySelector<HTMLElement>(selector);
    if (element === null) {
        throw new Error(`The stage has no ${selector}.`);
    }
    return element;
};

export const add = (parent: Element, className: string, tag = 'div') => {
    const element = document.createElement(tag);
    element.className = className;
    parent.append(element);
    return element;
};

// --- pictures ---

const pictures = new Map<string, string>();

// Loads every picture that a shot shows before it starts
export const loadPictures = async (addresses: string[]) => {
    await Promise.all(
        [...new Set(addresses)].map(async (address) => {
            const image = new Image();
            image.src = address;
            await image.decode();
            pictures.set(address, `url("${address}")`);
        }),
    );
};

// A blurred copy of the art of a card
export const loadBackgrounds = async (
    addresses: Array<{ card: string; url: string }>,
) => {
    await Promise.all(
        addresses.map(async ({ card, url }) => {
            const image = new Image();
            image.src = url;
            await image.decode();
            const canvas = document.createElement('canvas');
            canvas.width = 480;
            canvas.height = 270;
            const context = canvas.getContext('2d');
            if (context === null) {
                throw new Error('The browser cannot draw.');
            }
            context.filter = 'blur(26px) saturate(1.5) brightness(0.62)';
            context.drawImage(image, -40, -60, 560, 390);
            pictures.set(
                `background:${card}`,
                `url("${canvas.toDataURL('image/jpeg', 0.9)}")`,
            );
        }),
    );
};

const picture = (key: string) => {
    const found = pictures.get(key);
    if (found === undefined) {
        throw new Error(`${key} was not loaded.`);
    }
    return found;
};

export const addCard = (parent: Element, address: string) => {
    const card = add(parent, 'card');
    card.style.backgroundImage = picture(address);
    return card;
};

export const CARD = { height: 502, width: 360 };

export type Place = {
    opacity?: number;
    scale: number;
    turn: number;
    x: number;
    y: number;
};

export const place = (card: HTMLElement, at: Place) => {
    const opacity = at.opacity ?? 1;
    card.style.opacity = String(opacity);
    card.style.display = opacity <= 0 ? 'none' : '';
    card.style.transform = `translate(${at.x - CARD.width / 2}px, ${at.y - CARD.height / 2}px) rotate(${at.turn}deg) scale(${at.scale})`;
};

export const centerOf = (cover: DOMMatrix) => {
    const { w, x, y } = cover.transformPoint({
        x: CARD.width / 2,
        y: CARD.height / 2,
    });
    return { x: x / w, y: y / w };
};

// Puts a card exactly where something else is, and moves it away from there
export const placeOver = (
    card: HTMLElement,
    cover: DOMMatrix,
    away: {
        opacity?: number;
        scale: number;
        // from 0 to 1
        shadow: number;
        turn: number;
        x: number;
        y: number;
    },
) => {
    const center = centerOf(cover);
    card.style.boxShadow = `0 26px 60px rgb(0 0 0 / ${away.shadow * 60}%)`;
    card.style.display = '';
    card.style.opacity = String(away.opacity ?? 1);
    card.style.transformOrigin = '0 0';
    card.style.transform = new DOMMatrix()
        .translate(center.x + away.x, center.y + away.y)
        .rotate(away.turn)
        .scale(away.scale)
        .translate(-center.x, -center.y)
        .multiply(cover)
        .toString();
};

export const hide = (card: HTMLElement) => {
    card.style.display = 'none';
};

// --- the background ---

const random = createRandom(7);
const motes = Array.from({ length: 70 }, () => {
    return {
        light: 0.3 + random() * 0.7,
        phase: random() * 6.28,
        size: 0.6 + random() * 2.4,
        speed: 14 + random() * 46,
        x: random() * 1920,
        y: random() * 1080,
    };
});

export const drawBackground = (shot: Shot, time: number) => {
    const index = Math.max(
        0,
        shot.backgrounds.findLastIndex((background) => {
            return background.at <= time;
        }),
    );
    const now = shot.backgrounds[index];
    const before = shot.backgrounds[index - 1] ?? now;
    if (now === undefined || before === undefined) {
        return;
    }
    const layers = { new: find('#background'), old: find('#background-old') };
    layers.old.style.backgroundImage = picture(`background:${before.card}`);
    layers.new.style.backgroundImage = picture(`background:${now.card}`);
    layers.new.style.opacity = String(
        index === 0 ? 1 : part(time, now.at, now.at + 0.7),
    );
    const drift = `scale(${1.18 + 0.05 * Math.sin(time * 0.35)}) translate(${22 * Math.sin(time * 0.5)}px, ${16 * Math.cos(time * 0.42)}px)`;
    layers.old.style.transform = drift;
    layers.new.style.transform = drift;

    const canvas = document.querySelector<HTMLCanvasElement>('#motes');
    const context = canvas?.getContext('2d');
    if (context === null || context === undefined) {
        return;
    }
    context.clearRect(0, 0, 1920, 1080);
    context.fillStyle = '#cfe0ff';
    motes.forEach((mote) => {
        const y = ((((mote.y - mote.speed * time) % 1120) + 1120) % 1120) - 20;
        const x = mote.x + 26 * Math.sin(time * 0.7 + mote.phase);
        context.globalAlpha =
            mote.light * (0.45 + 0.35 * Math.sin(time * 2 + mote.phase));
        context.beginPath();
        context.arc(x, y, mote.size, 0, 7);
        context.fill();
    });
};

// --- captions ---

const MIDDLE_TOP = 846;

export const drawCaptions = (shot: Shot, time: number) => {
    const box = find('#captions');
    box.replaceChildren();
    const { hold, lines, place: where, size } = shot.captions;
    const starts = lines.map((group) => {
        return (group[0]?.at ?? 0) - 0.08;
    });
    const current = starts.findLastIndex((start) => {
        return start <= time;
    });
    const group = lines[current];
    if (group === undefined) {
        return;
    }
    const lastLine = group.at(-1);
    if (lastLine === undefined) {
        return;
    }
    const over = Math.min(
        starts[current + 1] ?? Infinity,
        lastLine.captionEnd + hold,
    );
    if (time > over) {
        return;
    }
    const fade = part(time, over - 0.16, over);

    // the rows of the lines follow each other
    const rows: SpokenWord[][] = [];
    group.forEach((line) => {
        const first = rows.length;
        line.words.forEach((word) => {
            (rows[first + word.row] ??= []).push(word);
        });
    });

    const addWord = (parent: Element, word: SpokenWord) => {
        const element = add(parent, word.strong ? 'word strong' : 'word');
        element.textContent = word.text;
        const shown = part(time, word.at - 0.05, word.at + 0.2);
        const jump = overshoot(shown, 2.4);
        if (where === 'pill') {
            const moving = shown > 0 && shown < 1;
            element.style.opacity = shown > 0 ? '1' : '0.28';
            element.style.transform = `scale(${moving ? mix(0.9, 1, jump) : 1})`;
        } else {
            element.style.opacity = String(clamp(shown * 3));
            element.style.transform = `translateY(${mix(34, 0, jump)}px) scale(${mix(0.7, 1, jump)}) rotate(${mix(-5, 0, jump)}deg)`;
        }
    };

    const caption = add(box, `caption caption-${where}`);
    caption.style.fontSize = `${size}px`;
    if (where === 'pill') {
        // one row at a time
        const row =
            rows.findLast((candidate) => {
                return (candidate[0]?.at ?? 0) - 0.1 <= time;
            }) ?? rows[0];
        const start = rows[0]?.[0]?.at ?? 0;
        const shown = part(time, start - 0.1, start + 0.18);
        const pill = add(caption, '');
        pill.style.transform = `scale(${mix(0.8, 1, overshoot(shown))})`;
        pill.style.opacity = String(shown * (1 - fade));
        row?.forEach((word) => {
            addWord(pill, word);
        });
        return;
    }
    rows.forEach((row) => {
        const line = add(caption, '');
        row.forEach((word) => {
            addWord(line, word);
        });
    });
    caption.style.opacity = String(1 - fade);
    if (where === 'left') {
        caption.style.top = `${540 - (rows.length * size * 1.06) / 2}px`;
        caption.style.transform = `translateX(${-60 * speedUp(fade)}px)`;
    } else {
        caption.style.top = `${MIDDLE_TOP}px`;
    }
};
