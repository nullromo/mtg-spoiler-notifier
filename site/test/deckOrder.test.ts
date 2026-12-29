import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Card } from '../shared/types.ts';
import { sorted } from '../web/parts/deckOrder.ts';
import { content } from './support.ts';

const known = (values: Record<string, number>) => {
    return Object.fromEntries(
        Object.entries(values).map(([name, manaValue]): [string, Card] => {
            return [
                name,
                {
                    back: null,
                    banned: [],
                    colors: [],
                    cost: '',
                    front: null,
                    gone: false,
                    manaValue,
                    name,
                    set: '',
                    text: '',
                    typeLine: '',
                    url: '',
                },
            ];
        }),
    );
};

const group = (...names: string[]) => {
    return names.map((name) => {
        return { name, quantity: 1 };
    });
};

test('cards are in order of mana value, and then of name', () => {
    const cards = known({
        Counterspell: 2,
        Island: 0,
        'Little Girl': 0.5,
        'Mana Drain': 2,
        Ponder: 1,
        'Shark Typhoon': 6,
        Ulamog: 10,
    });
    const deck = content({
        commander: group('Ulamog', 'Shark Typhoon'),
        sections: [
            {
                cards: group(
                    'Ulamog',
                    'Mana Drain',
                    'Unheard Of',
                    'Counterspell',
                    'Ponder',
                    'Little Girl',
                    'Shark Typhoon',
                    'Island',
                ),
                id: 's1',
                inDeck: true,
                name: 'Main',
            },
        ],
    });
    const before = structuredClone(deck);
    const after = sorted(deck, cards);
    assert.deepEqual(after.commander, group('Shark Typhoon', 'Ulamog'));
    assert.deepEqual(
        after.sections[0]?.cards,
        group(
            'Island',
            'Little Girl',
            'Ponder',
            'Counterspell',
            'Mana Drain',
            'Shark Typhoon',
            'Ulamog',
            'Unheard Of',
        ),
    );
    // the deck itself stays the way it was saved
    assert.deepEqual(deck, before);
});
