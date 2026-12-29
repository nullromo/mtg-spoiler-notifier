import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import type { Card, DeckContent } from '../shared/types.ts';
import { findWarnings } from '../web/parts/cardWarnings.ts';
import { content } from './support.ts';

const card = (name: string, overrides: Partial<Card> = {}): [string, Card] => {
    return [
        name,
        {
            back: null,
            banned: [],
            colors: [],
            cost: '',
            front: null,
            gone: false,
            manaValue: 0,
            name,
            set: '',
            text: '',
            typeLine: 'Artifact',
            url: '',
            ...overrides,
        },
    ];
};

const cards = Object.fromEntries([
    card('Black Lotus', { banned: ['commander', 'legacy'] }),
    card('Forest', { typeLine: 'Basic Land \u2014 Forest' }),
    card('Nazgul', {
        text: 'Deathtouch\nA deck can have up to nine cards named Nazgul.',
    }),
    card('Rats', { text: 'A deck can have any number of cards named Rats.' }),
    card('Snow Forest', { typeLine: 'Basic Snow Land \u2014 Forest' }),
    card('Sol Ring'),
]);

const section = (id: string, inDeck: boolean, ...names: string[]) => {
    return {
        cards: names.map((name) => {
            return { name, quantity: 1 };
        }),
        id,
        inDeck,
        name: id.toUpperCase(),
    };
};

const warned = (
    overrides: Partial<DeckContent>,
    group: string,
    name: string,
    quantity = 1,
) => {
    const { forCandidate, forCard } = findWarnings(content(overrides), cards);
    const shown = { name, quantity };
    return (
        group === 'candidates' ? forCandidate(shown) : forCard(group, shown)
    ).map(({ detail, text }) => {
        return `${text}: ${detail}`;
    });
};

describe('warnings about the cards of a deck', () => {
    test('a card that is in the deck twice', () => {
        const sections = [
            section('rocks', true, 'Sol Ring', 'Forest', 'Unknown'),
            section('ramp', true, 'Sol Ring', 'Forest', 'Rats'),
            section('maybe', false, 'Sol Ring', 'Rats'),
        ];
        const commander = [{ name: 'Unknown', quantity: 1 }];
        const deck = { commander, sections };
        assert.deepEqual(warned(deck, 'rocks', 'Sol Ring'), [
            'Duplicate: Also in RAMP',
        ]);
        assert.deepEqual(warned(deck, 'ramp', 'Sol Ring'), [
            'Duplicate: Also in ROCKS',
        ]);
        assert.deepEqual(warned(deck, 'commander', 'Unknown'), [
            'Duplicate: Also in ROCKS',
        ]);
        // it is there once, and may be in a maybeboard too
        assert.deepEqual(warned(deck, 'ramp', 'Rats'), []);
        assert.deepEqual(warned(deck, 'maybe', 'Sol Ring'), []);
        assert.deepEqual(warned(deck, 'rocks', 'Forest'), []);
    });

    test('several copies, only where a deck normally has one', () => {
        const sections = [section('main', true, ...Object.keys(cards))];
        const copies = (format: DeckContent['format'], name: string) => {
            return warned({ format, sections }, 'main', name, 2);
        };
        assert.deepEqual(copies('commander', 'Sol Ring'), [
            'Duplicate: 2 copies',
        ]);
        assert.deepEqual(copies('modern', 'Sol Ring'), []);
        assert.deepEqual(copies(null, 'Sol Ring'), []);
        ['Forest', 'Nazgul', 'Rats', 'Snow Forest'].forEach((name) => {
            assert.deepEqual(copies('commander', name), []);
        });
    });

    test('a candidate that is in the deck already', () => {
        const sections = [
            section('rocks', true, 'Sol Ring'),
            section('maybe', false, 'Rats'),
        ];
        assert.deepEqual(warned({ sections }, 'candidates', 'Sol Ring'), [
            'In deck: Already in ROCKS',
        ]);
        assert.deepEqual(warned({ sections }, 'candidates', 'Rats'), []);
    });

    test('a card that is banned in the format of the deck', () => {
        const sections = [
            section('main', true, 'Black Lotus'),
            section('maybe', false, 'Black Lotus'),
        ];
        const banned = (format: DeckContent['format'], group: string) => {
            return warned({ format, sections }, group, 'Black Lotus');
        };
        assert.deepEqual(banned('commander', 'main'), [
            'Banned: Banned in Commander',
        ]);
        assert.deepEqual(banned('legacy', 'maybe'), [
            'Banned: Banned in Legacy',
        ]);
        assert.deepEqual(banned('commander', 'candidates'), [
            'Banned: Banned in Commander',
            'In deck: Already in MAIN',
        ]);
        assert.deepEqual(banned('vintage', 'main'), []);
        assert.deepEqual(banned(null, 'main'), []);
    });
});
