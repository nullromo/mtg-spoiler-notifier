import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import {
    catalogIsStale,
    getCards,
    matchNames,
    readCatalog,
    refreshCatalog,
    saveCards,
    searchCards,
    spamReason,
    suggestNames,
    toRow,
} from '../server/cards.ts';
import { migrate } from '../server/database.ts';
import type { Card } from '../shared/types.ts';
import { createDatabase, scryfallCard, startSite } from './support.ts';

const grid = (name: string) => {
    return { image_uris: { grid: `${name}.webp` }, name };
};

const lines = async function* (...cards: unknown[]) {
    for (const card of cards) {
        yield await Promise.resolve(`${JSON.stringify(card)},`);
    }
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

    test('tokens are skipped, and the real card wins a shared name', async () => {
        const { cards, unreadable } = await readCatalog(
            lines(
                scryfallCard('Red Herring', { promo_types: ['playtest'] }),
                scryfallCard('Red Herring', { set_name: 'Real' }),
                scryfallCard('Savage Lands', { layout: 'planar' }),
                scryfallCard('Goblin', { layout: 'token' }),
                { name: 'Broken' },
            ),
        );
        assert.deepEqual(
            cards.map((card) => {
                return [card.name, card.set_name];
            }),
            [
                ['Red Herring', 'Real'],
                ['Savage Lands', 'Test Set'],
            ],
        );
        assert.equal(unreadable, 1);
    });
});

describe('choosing a printing', () => {
    const chosen = async (
        ...printings: Array<Parameters<typeof scryfallCard>[1]>
    ) => {
        const { cards } = await readCatalog(
            lines(
                ...printings.map((overrides) => {
                    return scryfallCard('Lightning Bolt', overrides);
                }),
            ),
        );
        assert.equal(cards.length, 1);
        return cards[0]?.set;
    };
    const original = { released_at: '1993-08-05', set: 'lea' };
    const later = { released_at: '2009-07-17', set: 'm10' };
    const marvel = {
        promo_types: ['universesbeyond'],
        released_at: '1990-01-01',
        set: 'msc',
    };

    test('the oldest one is used, in any order', async () => {
        assert.equal(await chosen(original, later), 'lea');
        assert.equal(await chosen(later, original), 'lea');
        assert.equal(await chosen({ set: 'undated' }, later), 'm10');
    });

    test('a lower collector number wins within a release', async () => {
        const released = { released_at: '1993-08-05' };
        assert.equal(
            await chosen(
                { ...released, collector_number: '161', set: 'high' },
                { ...released, collector_number: '29', set: 'low' },
            ),
            'low',
        );
    });

    test('an older one that is not ordinary is passed over', async () => {
        const older = { released_at: '1990-01-01', set: 'old' };
        for (const overrides of [
            { border_color: 'borderless' },
            { digital: true },
            { frame_effects: ['legendary', 'showcase'] },
            { image_status: 'placeholder' },
            { lang: 'ja' },
            { promo_types: ['boosterfun'] },
            { set_type: 'promo' },
        ]) {
            assert.equal(
                await chosen({ ...older, ...overrides }, later),
                'm10',
                JSON.stringify(overrides),
            );
            assert.equal(await chosen({ ...older, ...overrides }), 'old');
        }
    });

    test('Universes Beyond is used only when nothing else is', async () => {
        const showcase = { ...later, frame_effects: ['showcase'] };
        assert.equal(await chosen(marvel, later), 'm10');
        assert.equal(await chosen(marvel, showcase), 'm10');
        assert.equal(await chosen(marvel, { ...later, digital: true }), 'msc');
        assert.equal(await chosen(marvel), 'msc');
    });

    test('a reversible card does not become a card', async () => {
        const { cards } = await readCatalog(
            lines(
                scryfallCard('Bolt // Bolt', { layout: 'reversible_card' }),
                scryfallCard('Bolt'),
            ),
        );
        assert.deepEqual(
            cards.map((card) => {
                return card.name;
            }),
            ['Bolt'],
        );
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

describe('the daily file', async () => {
    const database = await createDatabase();
    const original = globalThis.fetch;
    const serve = (updatedAt: string, ...names: string[]) => {
        const requests: Headers[] = [];
        globalThis.fetch = (input, init) => {
            requests.push(new Headers(init?.headers));
            if (input === 'https://api.scryfall.com/bulk-data/default_cards') {
                return Promise.resolve(
                    Response.json({
                        jsonl_download_uri: 'https://data.example/file',
                        updated_at: updatedAt,
                    }),
                );
            }
            const text = names
                .map((name) => {
                    return JSON.stringify(scryfallCard(name));
                })
                .join('\n');
            return Promise.resolve(
                new Response(
                    new Blob([text])
                        .stream()
                        .pipeThrough(new CompressionStream('gzip')),
                ),
            );
        };
        return requests;
    };
    const gone = async () => {
        const cards = await getCards(database, ['Kept', 'Renamed', 'Newer']);
        return cards
            .filter((card) => {
                return card.gone;
            })
            .map((card) => {
                return card.name;
            });
    };

    test('a name that leaves the file is kept and marked as gone', async (t) => {
        t.after(() => {
            globalThis.fetch = original;
        });
        const requests = serve('2026-01-01T00:00:00Z', 'Kept', 'Renamed');
        await refreshCatalog(database, 1);
        assert.deepEqual(await gone(), []);
        requests.forEach((headers) => {
            assert.match(headers.get('User-Agent') ?? '', /^mtg-spoiler/);
        });

        // delivered after the next file was made, so it cannot be in it
        await saveCards(database, [
            toRow(scryfallCard('Newer'), new Date('2026-01-02T05:00:00Z')),
        ]);
        serve('2026-01-02T00:00:00Z', 'Kept');
        await refreshCatalog(database, 1);
        assert.deepEqual(await gone(), ['Renamed']);

        // a file that was cut short must not mark everything as gone
        serve('2026-01-03T00:00:00Z');
        await assert.rejects(refreshCatalog(database, 1), /only 0 cards/);
        assert.deepEqual(await gone(), ['Renamed']);
    });

    test('it is read once a day, and again for what is new in it', async () => {
        const older = await createDatabase('0007-mana-values');
        const at = new Date('2026-01-01T00:00:00Z');
        const later = (hours: number) => {
            return new Date(at.getTime() + hours * 60 * 60 * 1000);
        };
        assert.equal(await catalogIsStale(older, at), true);
        await older
            .insertInto('settings')
            .values({ key: 'catalog_refreshed_at', value: at.toISOString() })
            .execute();
        assert.equal(await catalogIsStale(older, later(23)), false);
        assert.equal(await catalogIsStale(older, later(25)), true);
        await migrate(older);
        assert.equal(await catalogIsStale(older, later(1)), true);
    });
});
