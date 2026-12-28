import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import type { DeckSummary } from '../shared/types.ts';
import type { DeckListView } from '../web/parts/deckListView.ts';
import {
    START,
    findView,
    keepView,
    listDecks,
} from '../web/parts/deckListView.ts';

const deck = (name: string, overrides: Partial<DeckSummary>): DeckSummary => {
    return {
        candidates: [],
        cards: [],
        colors: [],
        commander: null,
        commanderImage: null,
        filedAt: null,
        id: name,
        name,
        outside: [],
        savedAt: '2026-01-01T00:00:00.000Z',
        ...overrides,
    };
};

const decks = [
    deck('Krakens', {
        cards: ['Island'],
        colors: ['U', 'G'],
        savedAt: '2026-01-03T00:00:00.000Z',
    }),
    deck('Artifacts', { savedAt: '2026-01-02T00:00:00.000Z' }),
    deck('Burn', { candidates: ['Shock', 'Shark'], colors: ['R'] }),
    deck('Birds', {
        colors: ['W', 'U'],
        outside: [{ cards: ['Island'], name: 'Maybeboard' }],
        savedAt: '2026-01-04T00:00:00.000Z',
    }),
];

const names = (view: Partial<DeckListView>) => {
    return listDecks(decks, { ...START, ...view }).map(({ name }) => {
        return name;
    });
};

describe('looking at a list of decks', () => {
    test('it can be sorted', () => {
        assert.deepEqual(names({ sort: 'name' }), [
            'Artifacts',
            'Birds',
            'Burn',
            'Krakens',
        ]);
        assert.deepEqual(names({ sort: 'newest' }), [
            'Birds',
            'Krakens',
            'Artifacts',
            'Burn',
        ]);
        assert.deepEqual(names({ sort: 'oldest' }), [
            'Burn',
            'Artifacts',
            'Krakens',
            'Birds',
        ]);
        // fewer colors first, and then in the usual order of the colors
        assert.deepEqual(names({ sort: 'color' }), [
            'Artifacts',
            'Burn',
            'Birds',
            'Krakens',
        ]);
        // the ones that are tied are in order of name
        assert.deepEqual(names({ sort: 'candidates' }), [
            'Burn',
            'Artifacts',
            'Birds',
            'Krakens',
        ]);
    });

    test('decks need all of the chosen colors', () => {
        assert.deepEqual(names({ colors: ['U'] }), ['Birds', 'Krakens']);
        assert.deepEqual(names({ colors: ['G', 'U'] }), ['Krakens']);
        assert.deepEqual(names({ colors: ['B'] }), []);
    });

    test('text finds decks by name and by card, along with the colors', () => {
        assert.deepEqual(names({ query: ' bir' }), ['Birds']);
        assert.deepEqual(names({ query: 'island' }), ['Birds', 'Krakens']);
        assert.deepEqual(names({ query: 'shark' }), ['Burn']);
        assert.deepEqual(names({ colors: ['W'], query: 'island' }), ['Birds']);
    });

    test('the tab keeps it, unless storage is turned off', () => {
        const use = (value: unknown) => {
            Object.defineProperty(globalThis, 'sessionStorage', {
                configurable: true,
                value,
            });
        };
        const stored = new Map<string, string>();
        use({
            getItem: (key: string) => {
                return stored.get(key) ?? null;
            },
            setItem: (key: string, value: string) => {
                stored.set(key, value);
            },
        });
        assert.equal(findView(), null);
        const kept = { ...START, path: '/decks', query: 'shark', top: 120 };
        keepView(kept);
        assert.deepEqual(findView(), kept);
        use(undefined);
        keepView(kept);
        assert.equal(findView(), null);
    });
});
