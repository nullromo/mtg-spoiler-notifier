import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { editDistance, normalizeName } from '../shared/cardNames.ts';
import { formatDeckText, parseDeckText } from '../shared/deckText.ts';
import { content } from './support.ts';

const only = (line: string) => {
    return parseDeckText(line).sections[0]?.cards[0];
};

describe('reading deck text', () => {
    test('a deckstats export keeps its sections, commander, and maybeboard', () => {
        const deck = parseDeckText(
            [
                '//Main',
                '1 [TMP] Arixmethes, Slumbering Isle # !Commander',
                '',
                '//Lands',
                '19 Island',
                '2 Island',
                '//Sideboard',
                '1 Negate',
                '//Maybeboard',
                '1 Loch Mare',
                '1 Loch Mare',
            ].join('\r\n'),
        );
        assert.deepEqual(deck, {
            candidates: ['Loch Mare'],
            commander: [{ name: 'Arixmethes, Slumbering Isle', quantity: 1 }],
            sections: [
                { cards: [{ name: 'Island', quantity: 21 }], name: 'Lands' },
                { cards: [{ name: 'Negate', quantity: 1 }], name: 'Sideboard' },
            ],
        });
    });

    test('a line is read the same with any of the usual decorations', () => {
        [
            '2 Fire // Ice',
            '2x Fire // Ice',
            '2 [DMR#215] Fire // Ice',
            '2 Fire // Ice (DMR) 215',
            '2 Fire // Ice (DMR) 215 *F*',
            '2 Fire // Ice # good card',
        ].forEach((line) => {
            assert.deepEqual(
                only(line),
                { name: 'Fire // Ice', quantity: 2 },
                line,
            );
        });
    });

    test('a name with no number is one card', () => {
        assert.deepEqual(only('Sol Ring'), { name: 'Sol Ring', quantity: 1 });
    });

    test('names that look like decorations are left alone', () => {
        assert.equal(
            only('1 1996 World Champion')?.name,
            '1996 World Champion',
        );
        assert.equal(only('1 +2 Mace')?.name, '+2 Mace');
        assert.equal(
            only("1 Erase (Not the Urza's Legacy One)")?.name,
            "Erase (Not the Urza's Legacy One)",
        );
    });

    test('a sideboard line outside a sideboard goes to the sideboard', () => {
        assert.equal(
            parseDeckText('SB: 1 Negate').sections[0]?.name,
            'Sideboard',
        );
    });

    test('what is written can be read back', () => {
        const deck = {
            candidates: ['Loch Mare'],
            commander: [{ name: 'Fire // Ice', quantity: 1 }],
            sections: [
                { cards: [{ name: 'Island', quantity: 9 }], name: 'Lands' },
            ],
        };
        const text = formatDeckText(
            content({
                commander: deck.commander,
                sections: [
                    {
                        cards: deck.sections[0]?.cards ?? [],
                        id: 'a',
                        name: 'Lands',
                    },
                ],
            }),
            deck.candidates,
        );
        assert.deepEqual(parseDeckText(text), deck);
    });
});

describe('comparing names', () => {
    test('accents, case, and punctuation do not matter', () => {
        assert.equal(
            normalizeName('Lim-D\u00fbl\u2019s Vault'),
            normalizeName("lim dul's vault"),
        );
        assert.equal(normalizeName('Fire/Ice'), normalizeName('Fire // Ice'));
    });

    test('the distance between names counts the changes', () => {
        assert.equal(editDistance('', 'abc'), 3);
        assert.equal(editDistance('pondr', 'ponder'), 1);
        assert.equal(editDistance('hierling', 'hireling'), 2);
        assert.equal(editDistance('same', 'same'), 0);
    });

    test('a name made only of symbols is still a name', () => {
        assert.equal(normalizeName('_____'), '_____');
    });
});
