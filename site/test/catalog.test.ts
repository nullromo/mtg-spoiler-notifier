import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { getCards, saveCards, toRow } from '../server/cards.ts';
import { readCatalog, refreshCatalog } from '../server/catalog.ts';
import { migrate } from '../server/database.ts';
import { createDatabase, scryfallCard } from './support.ts';

const lines = async function* (...cards: unknown[]) {
    for (const card of cards) {
        yield await Promise.resolve(`${JSON.stringify(card)},`);
    }
};

describe('reading the file', () => {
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

    test('a file is read once, and again when more of it is needed', async (t) => {
        t.after(() => {
            globalThis.fetch = original;
        });
        const older = await createDatabase('0014-same-on-both-sides');
        serve('2026-01-01T00:00:00Z', 'Kept');
        await older
            .insertInto('settings')
            .values(
                ['catalog_refreshed_at', 'catalog_updated_at'].map((key) => {
                    return { key, value: '2026-01-01T00:00:00.000Z' };
                }),
            )
            .execute();
        assert.equal(await refreshCatalog(older, 1), null);
        await migrate(older);
        assert.equal((await refreshCatalog(older, 1))?.count, 1);
        const requests = serve('2026-01-01T00:00:00Z', 'Kept');
        assert.equal(await refreshCatalog(older, 1), null);
        assert.equal(requests.length, 1);
        serve('2026-01-02T00:00:00Z', 'Kept');
        assert.equal((await refreshCatalog(older, 1))?.count, 1);
    });
});
