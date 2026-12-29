import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import type { DeckSummary } from '../shared/types.ts';
import type { DeckListView, Sort } from '../web/parts/deckListView.ts';
import {
    START,
    chooseColor,
    findView,
    keepView,
    listDecks,
    startSort,
} from '../web/parts/deckListView.ts';

const deck = (name: string, overrides: Partial<DeckSummary>): DeckSummary => {
    return {
        candidates: [],
        cards: [],
        colors: [],
        commander: null,
        commanderImage: null,
        createdAt: '2020-01-01T00:00:00.000Z',
        filedAt: null,
        id: name,
        name,
        outside: [],
        updatedAt: '2026-01-01T00:00:00.000Z',
        ...overrides,
    };
};

const decks = [
    deck('Krakens', {
        cards: ['Island'],
        colors: ['U', 'G'],
        createdAt: '2018-01-01T00:00:00.000Z',
        updatedAt: '2026-01-03T00:00:00.000Z',
    }),
    deck('Artifacts', {
        createdAt: '2021-01-01T00:00:00.000Z',
        updatedAt: '2026-01-02T00:00:00.000Z',
    }),
    deck('Burn', { candidates: ['Shock', 'Shark'], colors: ['R'] }),
    deck('Birds', {
        colors: ['W', 'U'],
        createdAt: '2019-01-01T00:00:00.000Z',
        outside: [{ cards: ['Island'], name: 'Maybeboard' }],
        updatedAt: '2026-01-04T00:00:00.000Z',
    }),
];

const names = (view: Partial<DeckListView>) => {
    return listDecks(decks, { ...START, ...view }).map(({ name }) => {
        return name;
    });
};

describe('looking at a list of decks', () => {
    test('it can be sorted in both directions', () => {
        const orders: Array<[Sort, string[]]> = [
            ['name', ['Artifacts', 'Birds', 'Burn', 'Krakens']],
            ['updated', ['Burn', 'Artifacts', 'Krakens', 'Birds']],
            ['created', ['Krakens', 'Birds', 'Burn', 'Artifacts']],
            // fewer colors first, and then in the usual order of the colors
            ['color', ['Artifacts', 'Burn', 'Birds', 'Krakens']],
        ];
        orders.forEach(([sort, order]) => {
            assert.deepEqual(names({ descending: false, sort }), order);
            assert.deepEqual(
                names({ descending: true, sort }),
                order.toReversed(),
            );
        });
    });

    test('decks that are tied stay in order of name', () => {
        const tied = ['Artifacts', 'Birds', 'Krakens'];
        assert.deepEqual(names({ descending: true, sort: 'candidates' }), [
            'Burn',
            ...tied,
        ]);
        assert.deepEqual(names({ descending: false, sort: 'candidates' }), [
            ...tied,
            'Burn',
        ]);
    });

    test('a list starts with the deck that was updated last', () => {
        assert.deepEqual(names({}), ['Birds', 'Krakens', 'Artifacts', 'Burn']);
    });

    test('each way of sorting starts in its most useful direction', () => {
        assert.equal(names(startSort('candidates'))[0], 'Burn');
        assert.equal(names(startSort('updated'))[0], 'Birds');
        assert.equal(names(startSort('created'))[0], 'Artifacts');
        assert.equal(names(startSort('name'))[0], 'Artifacts');
        assert.equal(names(startSort('color'))[0], 'Artifacts');
    });

    test('decks need all of the chosen colors', () => {
        assert.deepEqual(names({ colors: ['U'] }), ['Birds', 'Krakens']);
        assert.deepEqual(names({ colors: ['G', 'U'] }), ['Krakens']);
        assert.deepEqual(names({ colors: ['B'] }), []);
        assert.deepEqual(names({ colors: ['C'] }), ['Artifacts']);
    });

    test('colorless and the colors replace each other', () => {
        assert.deepEqual(chooseColor([], 'U'), ['U']);
        assert.deepEqual(chooseColor(['U'], 'G'), ['U', 'G']);
        assert.deepEqual(chooseColor(['U', 'G'], 'U'), ['G']);
        assert.deepEqual(chooseColor(['U', 'G'], 'C'), ['C']);
        assert.deepEqual(chooseColor(['C'], 'R'), ['R']);
        assert.deepEqual(chooseColor(['C'], 'C'), []);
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
