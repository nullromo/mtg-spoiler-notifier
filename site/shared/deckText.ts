import type { DeckCard, DeckContent, Section } from './types.ts';

// The plain text that deckstats and most other deck sites read and write: one
// card to a line, with "//" in front of a heading

export type DeckText = {
    candidates: string[];
    commander: DeckCard[];
    sections: Array<Omit<Section, 'id'>>;
};

const DEFAULT_SECTION = 'Main';
const SIDEBOARD = 'Sideboard';
// headings that deck sites use for cards that are not in the deck
const OUTSIDE = /^(maybeboard|sideboard)$/i;
// what is written behind the other headings of that kind
const OUTSIDE_MARK = ' (not in the deck)';

const readLine = (raw: string) => {
    // one space at a time, because the patterns below would take very long on
    // a line with thousands of them
    const line = raw.replace(/\s+/g, ' ');
    const hash = line.search(/\s#/);
    const comment = hash === -1 ? '' : line.slice(hash);
    let text = hash === -1 ? line : line.slice(0, hash);
    const sideboard = /^SB:\s*/i.test(text);
    text = text.replace(/^SB:\s*/i, '').trim();
    const counted = /^(\d+)\s*x?\s+(.*)$/i.exec(text);
    const quantity = counted === null ? 1 : Number(counted[1]);
    const name = (counted?.[2] ?? text)
        // "[SET]" or "[SET#123]" in front, and "(SET) 123 *F*" behind
        .replace(/^\[[^\]]*\]\s*/, '')
        .replace(/\s+\*[A-Z]+\*$/i, '')
        .replace(/\s+\([A-Z0-9]{2,6}\)(\s+\S+)?$/, '')
        .trim();
    return {
        commander: /!commander/i.test(comment),
        name,
        quantity: Math.min(Math.max(quantity, 1), MOST_COPIES),
        sideboard,
    };
};

export const MOST_COPIES = 999;

// Adds up the quantities of cards that are listed more than once
export const mergeCards = (cards: DeckCard[]) => {
    const merged = new Map<string, DeckCard>();
    cards.forEach((card) => {
        const quantity = (merged.get(card.name)?.quantity ?? 0) + card.quantity;
        merged.set(card.name, {
            name: card.name,
            quantity: Math.min(quantity, MOST_COPIES),
        });
    });
    return [...merged.values()];
};

export const parseDeckText = (text: string): DeckText => {
    const candidates = new Set<string>();
    const commanders: DeckCard[] = [];
    const sections = new Map<string, Omit<Section, 'id'>>();
    const addToSection = (title: string, card: DeckCard) => {
        const key = title.toLowerCase();
        const marked = key.endsWith(OUTSIDE_MARK);
        const name = marked ? title.slice(0, -OUTSIDE_MARK.length) : title;
        const section = sections.get(key) ?? {
            cards: [],
            inDeck: !marked && !OUTSIDE.test(name),
            name,
        };
        section.cards.push(card);
        sections.set(key, section);
    };
    let heading = DEFAULT_SECTION;
    text.split(/\r?\n/).forEach((raw) => {
        const line = raw.trim();
        if (line === '' || line.startsWith('#')) {
            return;
        }
        // a card name can contain "//", but only a heading starts with it
        if (line.startsWith('//')) {
            heading = line.slice(2).trim() || DEFAULT_SECTION;
            return;
        }
        const { commander, name, quantity, sideboard } = readLine(line);
        if (name === '') {
            return;
        }
        if (commander || /^commanders?$/i.test(heading)) {
            commanders.push({ name, quantity });
        } else if (/^candidates$/i.test(heading)) {
            candidates.add(name);
        } else {
            addToSection(sideboard ? SIDEBOARD : heading, { name, quantity });
        }
    });
    return {
        candidates: [...candidates],
        commander: mergeCards(commanders),
        sections: [...sections.values()].map((section) => {
            return { ...section, cards: mergeCards(section.cards) };
        }),
    };
};

export const formatDeckText = (content: DeckContent, candidates: string[]) => {
    const lines = (cards: DeckCard[], suffix = '') => {
        return cards.map((card) => {
            return `${card.quantity} ${card.name}${suffix}`;
        });
    };
    const blocks = [
        ...(content.commander.length > 0
            ? [['//Commander', ...lines(content.commander, ' # !Commander')]]
            : []),
        ...content.sections
            .filter((section) => {
                return section.cards.length > 0;
            })
            .map((section) => {
                const mark =
                    section.inDeck || OUTSIDE.test(section.name)
                        ? ''
                        : OUTSIDE_MARK;
                return [`//${section.name}${mark}`, ...lines(section.cards)];
            }),
        ...(candidates.length > 0
            ? [
                  [
                      '//Candidates',
                      ...candidates.map((name) => {
                          return `1 ${name}`;
                      }),
                  ],
              ]
            : []),
    ];
    return `${blocks
        .map((block) => {
            return block.join('\n');
        })
        .join('\n\n')}\n`;
};
