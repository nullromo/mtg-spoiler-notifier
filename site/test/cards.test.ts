import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import {
    matchNames,
    saveCards,
    searchCards,
    spamReason,
    suggestNames,
    toRow,
} from '../server/cards.ts';
import type { Card } from '../shared/types.ts';
import { createDatabase, scryfallCard, startSite } from './support.ts';

const grid = (name: string) => {
    return { image_uris: { grid: `${name}.webp` }, name };
};

describe('sorting new cards', () => {
    test('only kinds that are certain go to spam', () => {
        const reason = (
            name: string,
            overrides: Parameters<typeof scryfallCard>[1] = {},
        ) => {
            return spamReason(scryfallCard(name, overrides));
        };
        assert.equal(reason('Plane', { layout: 'planar' }), 'Planechase card');
        assert.equal(
            reason('Test', { promo_types: ['playtest'] }),
            'Playtest card',
        );
        assert.equal(reason('Test', { set: 'unk' }), 'Playtest card');
        assert.equal(reason('Arena', { set_type: 'alchemy' }), 'Alchemy card');
        assert.equal(reason('"Big Fish"'), 'Placeholder name');
        assert.equal(reason('"A" // "B"'), 'Placeholder name');
        assert.equal(reason('Elf // Elf'), 'Same card on both sides');
        assert.equal(reason('Elf // Elf Lord'), null);
        assert.equal(reason('Real Card'), null);
        assert.equal(reason('Kongming, "Sleeping Dragon"'), null);
        assert.equal(reason('"A" // B'), null);
        assert.equal(reason('Joke', { set_type: 'funny' }), null);
    });
});

describe('reading Scryfall cards', () => {
    test('a double-faced card has two pictures and a split card has one', () => {
        const base = scryfallCard('A // B', {
            image_uris: undefined,
            mana_cost: undefined,
        });
        const double = toRow(
            {
                ...base,
                card_faces: [
                    { ...grid('A'), mana_cost: '{U}' },
                    { ...grid('B'), mana_cost: '' },
                ],
            },
            new Date(),
        );
        assert.deepEqual([double.front, double.back], ['A.webp', 'B.webp']);
        assert.equal(double.cost, '{U}');
        const split = toRow(
            scryfallCard('A // B', {
                card_faces: [{ name: 'A' }, { name: 'B' }],
                image_uris: { grid: 'one.webp' },
            }),
            new Date(),
        );
        assert.deepEqual([split.front, split.back], ['one.webp', null]);
    });

    test('only the formats where a card is banned are kept', () => {
        const legalities = {
            commander: 'banned',
            legacy: 'banned',
            modern: 'not_legal',
            standard: 'legal',
            vintage: 'restricted',
        };
        const row = toRow(scryfallCard('Power', { legalities }), new Date());
        assert.deepEqual(row.banned_in, ['commander', 'legacy']);
        assert.deepEqual(toRow(scryfallCard('New'), new Date()).banned_in, []);
    });

    test('the mana value is the one that Scryfall gives', () => {
        const value = (cmc?: number) => {
            const cost = { mana_cost: '{1}{U}{U} // {1}{U}' };
            return toRow(scryfallCard('A // B', { ...cost, cmc }), new Date())
                .mana_value;
        };
        assert.equal(value(3), 3);
        assert.equal(value(0.5), 0.5);
        assert.equal(value(), 0);
    });
});

describe('finding cards', async () => {
    const database = await createDatabase();
    await saveCards(
        database,
        [
            scryfallCard('Fire // Ice', {
                card_faces: [{ name: 'Fire' }, { name: 'Ice' }],
            }),
            scryfallCard('Fireball'),
            scryfallCard('Ball Lightning'),
            scryfallCard("Lim-D\u00fbl's Vault"),
            scryfallCard('Grim Hireling'),
        ].map((card) => {
            return toRow(card, new Date('2026-01-01'));
        }),
    );

    test('a search puts names that start with it first', async () => {
        const names = async (query: string) => {
            return (await searchCards(database, query)).map((card) => {
                return card.name;
            });
        };
        assert.deepEqual(await names('ball'), ['Ball Lightning', 'Fireball']);
        assert.deepEqual(await names('lim dul'), ["Lim-D\u00fbl's Vault"]);
        assert.deepEqual(await names('gri hire'), ['Grim Hireling']);
        assert.deepEqual(await names('hire gri'), ['Grim Hireling']);
        assert.deepEqual(await names('grim fire'), []);
        assert.deepEqual(await names('%'), []);
        assert.deepEqual(await names(' '), []);
    });

    test('anybody can look up one card by its name', async () => {
        const site = await startSite();
        await site.addCards('Fireball');
        const find = async (query: string) => {
            return site.visitor().send('GET', `/api/cards/named${query}`);
        };
        const found = await find('?name=fireball');
        assert.equal((found.body as Card).name, 'Fireball');
        assert.equal((await find('?name=fire')).status, 404);
        assert.equal((await find('')).status, 404);
    });

    test('looking for suggestions stops when it takes too long', async () => {
        const suggestions = await suggestNames(database, ['Pondr'], 0);
        assert.equal(suggestions.size, 0);
    });

    test('names match by face, and misspellings get a suggestion', async () => {
        const { cards, names, unmatched } = await matchNames(database, [
            'fire',
            'Fire/Ice',
            'Grim Hierling',
            'Need more card draw',
        ]);
        assert.deepEqual(
            cards.map((card) => {
                return card.name;
            }),
            ['Fire // Ice'],
        );
        assert.deepEqual(names, {
            'Fire/Ice': 'Fire // Ice',
            fire: 'Fire // Ice',
        });
        assert.deepEqual(unmatched, [
            { suggestion: 'Grim Hireling', text: 'Grim Hierling' },
            { suggestion: null, text: 'Need more card draw' },
        ]);
        const suggestions = await suggestNames(database, [
            'Ball',
            'Fireball or Ball Lightning',
            'Fir',
        ]);
        assert.deepEqual([...suggestions], [['Ball', 'Ball Lightning']]);
    });
});
