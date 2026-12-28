import type { Color, DeckSummary } from '../../shared/types.ts';
import { COLORS } from '../../shared/types.ts';

// How a list of decks is being looked at. The tab keeps it, so that going back
// from a deck shows the same list again

export type Sort = keyof typeof SORTS;

export type DeckListView = {
    colors: Color[];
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
        return b.candidates.length - a.candidates.length;
    },
    color: (a: DeckSummary, b: DeckSummary) => {
        return colorKey(a).localeCompare(colorKey(b));
    },
    name: byName,
    newest: (a: DeckSummary, b: DeckSummary) => {
        return b.savedAt.localeCompare(a.savedAt);
    },
    oldest: (a: DeckSummary, b: DeckSummary) => {
        return a.savedAt.localeCompare(b.savedAt);
    },
};

export const SORT_NAMES: Array<[Sort, string]> = [
    ['candidates', 'Most candidates'],
    ['name', 'Name'],
    ['color', 'Color'],
    ['newest', 'Recently updated'],
    ['oldest', 'Longest since an update'],
];

export const START: DeckListView = {
    colors: [],
    query: '',
    sort: 'candidates',
};

// The decks that have all of the chosen colors, and the text in their name or
// in the name of one of their cards
export const listDecks = (
    decks: DeckSummary[],
    { colors, query, sort }: DeckListView,
) => {
    const wanted = query.trim().toLowerCase();
    return decks
        .filter((deck) => {
            return (
                colors.every((color) => {
                    return deck.colors.includes(color);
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
            return SORTS[sort](a, b) || byName(a, b);
        });
};

const KEY = 'deck-list';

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
