import type { Color, DeckSummary } from '../../shared/types.ts';
import { COLORS } from '../../shared/types.ts';

// How a list of decks is being looked at. The tab keeps it, so that going back
// from a deck shows the same list again

export type Sort = keyof typeof SORTS;

// C is for decks without colors
export type ColorChoice = Color | 'C';

export type DeckListView = {
    colors: ColorChoice[];
    descending: boolean;
    query: string;
    sort: Sort;
};

type Kept = DeckListView & {
    // the address of the page with the list
    path: string;
    // how far down the page was scrolled
    top: number;
};

const byName = (a: DeckSummary, b: DeckSummary) => {
    return a.name.localeCompare(b.name);
};

// colorless first, then one color, then two, each in the usual order
const colorKey = (deck: DeckSummary) => {
    const places = COLORS.flatMap((color, index) => {
        return deck.colors.includes(color) ? [index] : [];
    });
    return [places.length, ...places].join('');
};

const SORTS = {
    candidates: (a: DeckSummary, b: DeckSummary) => {
        return a.candidates.length - b.candidates.length;
    },
    color: (a: DeckSummary, b: DeckSummary) => {
        return colorKey(a).localeCompare(colorKey(b));
    },
    created: (a: DeckSummary, b: DeckSummary) => {
        return a.createdAt.localeCompare(b.createdAt);
    },
    name: byName,
    updated: (a: DeckSummary, b: DeckSummary) => {
        return a.updatedAt.localeCompare(b.updatedAt);
    },
};

export const SORT_NAMES: Array<[Sort, string]> = [
    ['updated', 'Last updated'],
    ['created', 'Created'],
    ['name', 'Name'],
    ['color', 'Color'],
    ['candidates', 'Candidates'],
];

// Each way of sorting starts in the direction that is the most useful for it:
// the most candidates and the latest dates, but names from A to Z
export const startSort = (sort: Sort) => {
    return {
        descending: ['candidates', 'created', 'updated'].includes(sort),
        sort,
    };
};

export const START: DeckListView = {
    colors: [],
    query: '',
    ...startSort('updated'),
};

// Turns one choice on or off. No deck is colorless and also has a color, so
// those two kinds of choices replace each other
export const chooseColor = (
    chosen: ColorChoice[],
    choice: ColorChoice,
): ColorChoice[] => {
    if (chosen.includes(choice)) {
        return chosen.filter((other) => {
            return other !== choice;
        });
    }
    return choice === 'C'
        ? ['C']
        : [
              ...chosen.filter((other) => {
                  return other !== 'C';
              }),
              choice,
          ];
};

// The decks that have all of the chosen colors, and the text in their name or
// in the name of one of their cards. Decks that are tied are in order of name in
// both directions
export const listDecks = (
    decks: DeckSummary[],
    { colors, descending, query, sort }: DeckListView,
) => {
    const wanted = query.trim().toLowerCase();
    return decks
        .filter((deck) => {
            return (
                colors.every((color) => {
                    return color === 'C'
                        ? deck.colors.length === 0
                        : deck.colors.includes(color);
                }) &&
                [
                    deck.name,
                    ...deck.cards,
                    ...deck.outside.flatMap((section) => {
                        return section.cards;
                    }),
                    ...deck.candidates,
                ].some((name) => {
                    return name.toLowerCase().includes(wanted);
                })
            );
        })
        .sort((a, b) => {
            const order = SORTS[sort](a, b);
            return (descending ? -order : order) || byName(a, b);
        });
};

const KEY = 'decks-view';

export const keepView = (kept: Kept) => {
    try {
        sessionStorage.setItem(KEY, JSON.stringify(kept));
    } catch {
        // the list starts over when somebody comes back to it
    }
};

export const findView = (): Kept | null => {
    try {
        const text = sessionStorage.getItem(KEY);
        return text === null ? null : (JSON.parse(text) as Kept);
    } catch {
        return null;
    }
};
