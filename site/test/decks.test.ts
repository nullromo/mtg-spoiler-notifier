import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { sql } from 'kysely';
import {
    deckChanges,
    deckSize,
    fits,
    whereIn,
    withDefaultSections,
} from '../shared/decks.ts';
import { parseDeckText } from '../shared/deckText.ts';
import { FORMAT_IDS } from '../shared/formats.ts';
import type {
    Deck,
    DeckContent,
    DeckSummary,
    ParsedDeck,
    Profile,
    Session,
    VersionSummary,
} from '../shared/types.ts';
import type { Database } from '../server/database.ts';
import { migrate } from '../server/database.ts';
import { listDecks } from '../server/decks.ts';
import type { Visitor } from './support.ts';
import { content, createDatabase, startSite } from './support.ts';

const section = (id: string, ...cards: Array<[number, string]>) => {
    return {
        cards: cards.map(([quantity, name]) => {
            return { name, quantity };
        }),
        id,
        inDeck: true,
        name: id,
    };
};

const outside = (id: string, ...cards: Array<[number, string]>) => {
    return { ...section(id, ...cards), inDeck: false };
};

describe('deck rules', () => {
    test('a card fits when the deck has all of its colors', () => {
        assert.equal(fits(['U'], ['U', 'G']), true);
        assert.equal(fits(['U', 'R'], ['U', 'G']), false);
        assert.equal(fits([], []), true);
        assert.equal(fits(['U'], []), false);
    });

    test('moving a card between sections is not a change to the deck', () => {
        const before = content({
            sections: [
                section('a', [2, 'Island'], [1, 'Negate']),
                section('b'),
            ],
        });
        const after = content({
            sections: [
                section('a', [5, 'Island']),
                section('b', [1, 'Negate']),
            ],
        });
        assert.deepEqual(deckChanges(before, after), { added: 3, cut: 0 });
        assert.deepEqual(deckChanges(after, before), { added: 0, cut: 3 });
    });

    test('cards in a section that is not in the deck do not count', () => {
        const before = content({
            commander: [{ name: 'Arixmethes', quantity: 1 }],
            sections: [section('a', [9, 'Island']), outside('b', [4, 'Shark'])],
        });
        assert.equal(deckSize(before), 10);
        const after = content({
            commander: before.commander,
            sections: [
                section('a', [7, 'Island']),
                outside('b', [2, 'Island']),
            ],
        });
        assert.deepEqual(deckChanges(before, after), { added: 0, cut: 2 });
    });

    test('every deck starts with a section on each side', () => {
        const names = (sections: Parameters<typeof withDefaultSections>[0]) => {
            return withDefaultSections(sections).map(({ inDeck, name }) => {
                return [name, inDeck];
            });
        };
        assert.deepEqual(names([]), [
            ['Main', true],
            ['Maybeboard', false],
        ]);
        assert.deepEqual(names([section('Lands')]), [
            ['Lands', true],
            ['Maybeboard', false],
        ]);
        assert.deepEqual(names([outside('Cuts')]), [
            ['Main', true],
            ['Cuts', false],
        ]);
    });
});

describe('decks', async () => {
    const site = await startSite();
    await site.addCards('Arixmethes', 'Island', 'Negate', 'Ponder', 'Shark');
    const person = await site.signUp('ana');

    const create = async (
        overrides: Partial<DeckContent> = {},
        candidates: string[] = [],
    ) => {
        const { id } = await person.ok<{ id: string }>('POST', '/api/decks', {
            candidates,
            content: content(overrides),
        });
        return id;
    };
    const read = async (id: string, visitor: Visitor = person) => {
        return visitor.ok<Deck>('GET', `/api/decks/${id}`);
    };
    const save = async (
        id: string,
        version: number,
        overrides: Partial<DeckContent>,
        candidates: { added?: string[]; removed?: string[] } = {},
        startedFrom = version,
    ) => {
        return person.send('PUT', `/api/decks/${id}`, {
            candidatesAdded: candidates.added ?? [],
            candidatesRemoved: candidates.removed ?? [],
            content: content(overrides),
            startedFrom,
            version,
        });
    };

    test('anybody can read a deck, and only its owner can change it', async () => {
        const id = await create({
            colors: ['G', 'U'],
            commander: [{ name: 'arixmethes', quantity: 1 }],
            sections: [section('Lands', [3, 'Island'], [2, 'island'])],
        });
        const deck = await read(id, site.visitor());
        assert.equal(deck.mine, false);
        assert.equal(deck.owner, 'ana');
        assert.deepEqual(deck.content.colors, ['U', 'G']);
        assert.deepEqual(deck.content.commander[0]?.name, 'Arixmethes');
        assert.deepEqual(deck.content.sections[0]?.cards, [
            { name: 'Island', quantity: 5 },
        ]);
        assert.ok(deck.cards.Island);
        assert.equal((await read(id)).mine, true);

        const other = await site.signUp('bob');
        const change = {
            candidatesAdded: [],
            candidatesRemoved: [],
            content: content(),
            startedFrom: 1,
            version: 1,
        };
        const paths = [
            ['PUT', `/api/decks/${id}`, change],
            ['DELETE', `/api/decks/${id}`],
            ['GET', `/api/decks/${id}/versions`],
            ['GET', `/api/decks/${id}/versions/1`],
            ['POST', `/api/decks/${id}/versions/1/restore`],
        ] as const;
        for (const [method, path, body] of paths) {
            assert.equal((await other.send(method, path, body)).status, 404);
            assert.equal(
                (await site.visitor().send(method, path, body)).status,
                401,
            );
        }
        assert.equal((await read(id)).version, 1);
    });

    test('a card filed while the deck is being edited survives the save', async () => {
        const id = await create({}, ['Negate', 'Ponder']);
        await person.ok('POST', '/api/cards/file', {
            deckIDs: [id],
            names: ['Shark'],
        });
        const answer = await save(
            id,
            1,
            { sections: [section('Spells', [1, 'Negate'])] },
            { added: ['Island'], removed: ['Negate'] },
        );
        assert.equal(answer.status, 200);
        assert.deepEqual((await read(id)).candidates.sort(), [
            'Island',
            'Ponder',
            'Shark',
        ]);
    });

    test('candidates stay in the order they were added in', async () => {
        const id = await create({}, ['Shark', 'Island', 'Ponder', 'Negate']);
        assert.deepEqual((await read(id)).candidates, [
            'Shark',
            'Island',
            'Ponder',
            'Negate',
        ]);
    });

    test('saving over a newer version is refused', async () => {
        const id = await create({}, ['Negate']);
        assert.equal((await save(id, 1, { name: 'First' })).status, 200);
        const late = await save(
            id,
            1,
            { name: 'Second' },
            { removed: ['Negate'] },
        );
        assert.equal(late.status, 409);
        const deck = await read(id);
        assert.equal(deck.content.name, 'First');
        assert.deepEqual(deck.candidates, ['Negate']);
    });

    test('saving over somewhere else keeps the candidates it used', async () => {
        const id = await create({}, ['Negate', 'Ponder', 'Shark']);
        // filed after this page was opened, so the page does not show it
        await person.ok('POST', '/api/cards/file', {
            deckIDs: [id],
            names: ['Island'],
        });
        await save(
            id,
            1,
            {
                sections: [
                    section(
                        'Other',
                        [1, 'Negate'],
                        [1, 'Ponder'],
                        [1, 'Island'],
                    ),
                ],
            },
            { removed: ['Negate', 'Ponder', 'Island'] },
        );
        const answer = await save(
            id,
            2,
            { sections: [section('Mine', [1, 'Ponder'])] },
            { removed: ['Ponder'] },
            1,
        );
        assert.equal(answer.status, 200);
        const deck = await read(id);
        assert.deepEqual(deck.candidates.sort(), ['Island', 'Negate', 'Shark']);
        assert.deepEqual(deck.content.sections[0]?.cards, [
            { name: 'Ponder', quantity: 1 },
        ]);
    });

    test('a name that is not a card stops the whole save', async () => {
        const id = await create({}, ['Negate']);
        const answer = await save(
            id,
            1,
            { sections: [section('Spells', [1, 'Nonsense'], [1, 'Ponder'])] },
            { removed: ['Negate'] },
        );
        assert.equal(answer.status, 422);
        assert.deepEqual((answer.body as { missing: string[] }).missing, [
            'Nonsense',
        ]);
        const deck = await read(id);
        assert.equal(deck.version, 1);
        assert.deepEqual(deck.candidates, ['Negate']);
    });

    test('restoring a version brings back the candidates used since', async () => {
        const id = await create({ name: 'Old' }, ['Negate', 'Ponder']);
        await save(
            id,
            1,
            { name: 'New', sections: [section('Spells', [1, 'Negate'])] },
            { removed: ['Negate'] },
        );
        const versions = await person.ok<VersionSummary[]>(
            'GET',
            `/api/decks/${id}/versions`,
        );
        assert.deepEqual(
            versions.map((version) => {
                return [version.number, version.size];
            }),
            [
                [2, 1],
                [1, 0],
            ],
        );
        await person.ok('POST', `/api/decks/${id}/versions/1/restore`);
        const deck = await read(id);
        assert.equal(deck.version, 3);
        assert.equal(deck.content.name, 'Old');
        assert.deepEqual(deck.candidates.sort(), ['Negate', 'Ponder']);
        const { content: replaced } = await person.ok<{ content: DeckContent }>(
            'GET',
            `/api/decks/${id}/versions/2`,
        );
        assert.equal(replaced.name, 'New');
    });

    test('pasted text becomes a deck, and unknown names are reported', async () => {
        const parse = async (corrections: Record<string, string>) => {
            return person.ok<ParsedDeck>('POST', '/api/decks/parse', {
                corrections,
                text: '1 Arixmethes # !Commander\n//Spells\n1 Negate\n4 Pondr\n2 Junk\n//Maybeboard\n1 Shark',
            });
        };
        assert.deepEqual(await parse({}), {
            candidates: [],
            commander: [{ name: 'Arixmethes', quantity: 1 }],
            sections: [
                {
                    cards: [{ name: 'Negate', quantity: 1 }],
                    inDeck: true,
                    name: 'Spells',
                },
                {
                    cards: [{ name: 'Shark', quantity: 1 }],
                    inDeck: false,
                    name: 'Maybeboard',
                },
            ],
            unmatched: [
                { suggestion: 'Ponder', text: 'Pondr' },
                { suggestion: null, text: 'Junk' },
            ],
        });
        // a corrected line keeps its section and quantity
        const corrected = await parse({ Junk: '', Pondr: 'ponder' });
        assert.deepEqual(corrected.unmatched, []);
        assert.deepEqual(corrected.sections[0]?.cards, [
            { name: 'Negate', quantity: 1 },
            { name: 'Ponder', quantity: 4 },
        ]);
    });

    test('a deck without any colors is colorless', async () => {
        const { id } = await person.ok<{ id: string }>('POST', '/api/decks', {
            candidates: [],
            content: { ...content(), colors: null },
        });
        assert.deepEqual((await read(id)).content.colors, []);
    });

    test('a deck can have a format', async () => {
        const id = await create({ format: 'modern' });
        assert.equal((await read(id)).content.format, 'modern');
        // a page that does not know about formats leaves it alone
        const { format, ...older } = content();
        assert.equal(format, null);
        const answer = await person.send('PUT', `/api/decks/${id}`, {
            candidatesAdded: [],
            candidatesRemoved: [],
            content: older,
            startedFrom: 1,
            version: 1,
        });
        assert.equal(answer.status, 200);
        assert.equal((await read(id)).content.format, 'modern');
        await save(id, 2, { format: null });
        assert.equal((await read(id)).content.format, null);
        const unknown = await person.send('PUT', `/api/decks/${id}`, {
            candidatesAdded: [],
            candidatesRemoved: [],
            content: { ...older, format: 'brawl' },
            startedFrom: 3,
            version: 3,
        });
        assert.equal(unknown.status, 400);
        const made = await person.ok<{ id: string }>('POST', '/api/decks', {
            candidates: [],
            content: older,
        });
        assert.equal((await read(made.id)).content.format, null);
    });

    test('a profile lists the decks and hides the address', async () => {
        const profile = await site
            .visitor()
            .ok<Profile>('GET', '/api/users/ANA');
        assert.equal(profile.username, 'ana');
        assert.ok(!JSON.stringify(profile).includes('@example.com'));
        const deck = profile.decks.find((candidate) => {
            return candidate.pictures[0]?.name === 'Arixmethes';
        });
        assert.match(deck?.pictures[0]?.image ?? '', /Arixmethes/);
        assert.deepEqual(deck?.cards, ['Arixmethes', 'Island']);
    });

    test('a deck is pictured by the cards its owner picked', async () => {
        const commander = ['Negate', 'Arixmethes'].map((name) => {
            return { name, quantity: 1 };
        });
        const pictured = async (id: string) => {
            const decks = await person.ok<DeckSummary[]>('GET', '/api/decks');
            const deck = decks.find((candidate) => {
                return candidate.id === id;
            });
            assert.ok(deck);
            deck.pictures.forEach(({ image, name }) => {
                assert.ok(image?.includes(name));
            });
            return deck.pictures.map(({ name }) => {
                return name;
            });
        };
        assert.deepEqual(await pictured(await create()), []);
        const id = await create({ commander });
        assert.deepEqual(await pictured(id), ['Arixmethes', 'Negate']);

        // they do not have to be in the deck
        const pictures = ['shark', 'Arixmethes', 'Shark'];
        await save(id, 1, { commander, pictures });
        assert.deepEqual(await pictured(id), ['Shark', 'Arixmethes']);
        const deck = await read(id);
        assert.deepEqual(deck.content.pictures, ['Shark', 'Arixmethes']);
        assert.ok(deck.cards.Shark);

        const wrong = await save(id, 2, { commander, pictures: ['Nothing'] });
        assert.equal(wrong.status, 422);
        const many = ['Arixmethes', 'Island', 'Negate', 'Ponder'];
        const tooMany = await save(id, 2, { commander, pictures: many });
        assert.equal(tooMany.status, 400);

        // a page that has been open for a long time says it in another way, or
        // not at all, which keeps the ones that are there
        const older = async (version: number, picture?: string | null) => {
            const { pictures: none, ...rest } = content({ commander });
            assert.deepEqual(none, []);
            await person.ok('PUT', `/api/decks/${id}`, {
                candidatesAdded: [],
                candidatesRemoved: [],
                content: { ...rest, picture },
                startedFrom: version,
                version,
            });
            return pictured(id);
        };
        assert.deepEqual(await older(2), ['Shark', 'Arixmethes']);
        assert.deepEqual(await older(3, 'Ponder'), ['Ponder']);
        assert.deepEqual(await older(4, null), ['Arixmethes', 'Negate']);
    });

    test('only the cards in a deck change when it was updated', async () => {
        const started = new Date().toISOString();
        const cards = {
            commander: [{ name: 'Arixmethes', quantity: 1 }],
            sections: [
                section('Lands', [3, 'Island']),
                section('Spells', [1, 'Ponder']),
                outside('Maybeboard', [1, 'Shark']),
            ],
        };
        const id = await create(cards, ['Negate']);
        const find = async () => {
            const decks = await person.ok<DeckSummary[]>('GET', '/api/decks');
            const deck = decks.find((candidate) => {
                return candidate.id === id;
            });
            assert.ok(deck);
            return deck;
        };
        const { createdAt, updatedAt } = await find();
        assert.ok(createdAt >= started);
        assert.equal(updatedAt, createdAt);

        let version = 1;
        const change = async (
            overrides: Partial<DeckContent>,
            candidates?: Parameters<typeof save>[3],
        ) => {
            const before = await find();
            const answer = await save(
                id,
                version,
                { ...cards, ...overrides },
                candidates,
            );
            assert.equal(answer.status, 200);
            version += 1;
            const after = await find();
            assert.equal(after.createdAt, createdAt);
            return after.updatedAt > before.updatedAt;
        };
        assert.equal(await change({}), false);
        assert.equal(
            await change({
                colors: ['U'],
                format: 'commander',
                name: 'Other',
                notes: 'Other',
                pictures: ['Shark'],
                primer: 'Other',
            }),
            false,
        );
        assert.equal(
            await change({}, { added: ['Shark'], removed: ['Negate'] }),
            false,
        );
        // the maybeboard is empty now
        assert.equal(
            await change({ sections: cards.sections.slice(0, 2) }),
            false,
        );
        // the same cards in one section
        const together = [section('All', [1, 'Ponder'], [3, 'Island'])];
        assert.equal(await change({ sections: together }), false);

        const fewer = [section('All', [1, 'Ponder'], [2, 'Island'])];
        assert.equal(await change({ sections: fewer }), true);
        assert.equal(await change({ commander: [], sections: fewer }), true);
        const moved = [
            section('All', [2, 'Island']),
            outside('Maybeboard', [1, 'Ponder']),
        ];
        assert.equal(await change({ commander: [], sections: moved }), true);
        const before = await find();
        await person.ok('POST', `/api/decks/${id}/versions/1/restore`);
        assert.ok((await find()).updatedAt > before.updatedAt);
    });

    test('sections that are not in the deck are kept apart from it', async () => {
        const id = await create(
            {
                name: 'Two sides',
                sections: [
                    section('Main', [3, 'Island']),
                    outside('Maybeboard', [2, 'Negate'], [1, 'Island']),
                ],
            },
            ['Ponder', 'Negate'],
        );
        const deck = await read(id);
        assert.deepEqual(
            deck.content.sections.map((stored) => {
                return stored.inDeck;
            }),
            [true, false],
        );
        assert.deepEqual(deck.candidates, ['Ponder', 'Negate']);
        // their cards are looked up like any others
        assert.equal(deck.cards.Negate?.name, 'Negate');
        const [version] = await person.ok<VersionSummary[]>(
            'GET',
            `/api/decks/${id}/versions`,
        );
        assert.equal(version?.size, 3);
        const listed = (
            await person.ok<DeckSummary[]>('GET', '/api/decks')
        ).find((other) => {
            return other.id === id;
        });
        assert.ok(listed);
        assert.deepEqual(listed.cards, ['Island']);
        assert.deepEqual(listed.outside, [
            { cards: ['Negate', 'Island'], name: 'Maybeboard' },
        ]);
        assert.equal(whereIn(listed, 'Island'), 'In the deck, Maybeboard');
        assert.equal(
            whereIn(listed, 'Negate'),
            'In Maybeboard, the candidates',
        );
        assert.equal(whereIn(listed, 'Shark'), null);
    });

    test('a deleted deck is gone', async () => {
        const count = async () => {
            const session = await person.ok<Session>('GET', '/api/session');
            return session.counts.decks;
        };
        const before = await count();
        const id = await create({ name: 'Doomed' }, ['Negate']);
        assert.equal(await count(), before + 1);
        await person.ok('DELETE', `/api/decks/${id}`);
        assert.equal(await count(), before);
        const answer = await person.send('GET', `/api/decks/${id}`);
        assert.equal(answer.status, 404);
        const decks = await person.ok<DeckSummary[]>('GET', '/api/decks');
        assert.ok(
            decks.every((deck) => {
                return deck.name !== 'Doomed';
            }),
        );
    });
});

describe('decks from before the first migrations', async () => {
    const database = await createDatabase('0001-initial');

    test('all of their sections are in the deck, and all have colors', async () => {
        await sql`
            insert into users (email, username, password_hash, inbox_start)
            values ('ana@example.com', 'ana', '', now())
        `.execute(database);
        const old = JSON.stringify({
            colors: null,
            commander: [],
            name: 'Old',
            notes: '',
            primer: '',
            sections: [
                {
                    cards: [{ name: 'Island', quantity: 9 }],
                    id: 's1',
                    name: 'Lands',
                },
                { cards: [], id: 's2', name: 'Spells' },
            ],
        });
        const empty = JSON.stringify(content({ name: 'Empty' }));
        await sql`
            insert into decks (id, user_id, content)
            values ('old', 1, ${old}), ('empty', 1, ${empty})
        `.execute(database);
        await sql`
            insert into versions (deck_id, number, content, size)
            values ('old', 1, ${old}, 9)
        `.execute(database);
        await migrate(database);
        const decks = await database
            .selectFrom('decks')
            .select(['card_names', 'colors', 'content', 'outside'])
            .orderBy('id', 'desc')
            .execute();
        assert.deepEqual(decks[0]?.card_names, ['Island']);
        assert.deepEqual(decks[0].outside, []);
        assert.deepEqual(decks[0].colors, []);
        assert.deepEqual(decks[1]?.content.sections, []);
        const version = await database
            .selectFrom('versions')
            .select('content')
            .executeTakeFirstOrThrow();
        [decks[0].content, version.content].forEach(({ colors, sections }) => {
            assert.deepEqual(colors, []);
            assert.deepEqual(sections, [
                {
                    cards: [{ name: 'Island', quantity: 9 }],
                    id: 's1',
                    inDeck: true,
                    name: 'Lands',
                },
                { cards: [], id: 's2', inDeck: true, name: 'Spells' },
            ]);
        });
    });
});

describe('decks from before there were formats', async () => {
    const database = await createDatabase('0007-mana-values');

    test('the ones that have 100 cards are for Commander', async () => {
        await sql`
            insert into users (email, username, password_hash, inbox_start)
            values ('ana@example.com', 'ana', '', now())
        `.execute(database);
        const { format, ...before } = content({ notes: 'Kept' });
        assert.equal(format, null);
        const add = async (id: string, ...sizes: number[]) => {
            await sql`
                insert into decks (id, user_id, content, version)
                values (${id}, 1, ${JSON.stringify(before)}, ${sizes.length})
            `.execute(database);
            for (const [index, size] of sizes.entries()) {
                await sql`
                    insert into versions (deck_id, number, content, size)
                    values (
                        ${id}, ${index + 1}, ${JSON.stringify(before)}, ${size}
                    )
                `.execute(database);
            }
        };
        await add('a', 60, 100);
        await add('b', 100, 99);
        await add('c');
        await migrate(database);
        const decks = await database
            .selectFrom('decks')
            .select(['content', 'id'])
            .orderBy('id')
            .execute();
        assert.deepEqual(
            decks.map((deck) => {
                return deck.content;
            }),
            [
                { ...before, format: 'commander' },
                { ...before, format: null },
                { ...before, format: null },
            ],
        );
        const versions = await database
            .selectFrom('versions')
            .select(['content', 'deck_id', 'number'])
            .orderBy('deck_id')
            .orderBy('number')
            .execute();
        assert.deepEqual(
            versions.map((version) => {
                return version.content.format;
            }),
            ['commander', 'commander', null, null],
        );
    });
});

describe('decks from when there were more formats', async () => {
    const database = await createDatabase('0008-formats');

    test('only the formats that the site has are kept', async () => {
        await sql`
            insert into users (email, username, password_hash, inbox_start)
            values ('ana@example.com', 'ana', '', now())
        `.execute(database);
        const formats = [...FORMAT_IDS, null, 'brawl', 'paupercommander'];
        for (const [index, format] of formats.entries()) {
            const stored = JSON.stringify({ ...content(), format });
            await sql`
                insert into decks (id, user_id, content)
                values (${`deck ${index}`}, 1, ${stored})
            `.execute(database);
            await sql`
                insert into versions (deck_id, number, content, size)
                values (${`deck ${index}`}, 1, ${stored}, 0)
            `.execute(database);
        }
        await migrate(database);
        const decks = await database
            .selectFrom('decks')
            .select('content')
            .orderBy('id')
            .execute();
        const versions = await database
            .selectFrom('versions')
            .select('content')
            .orderBy('deck_id')
            .execute();
        [decks, versions].forEach((rows) => {
            assert.deepEqual(
                rows.map((row) => {
                    return row.content;
                }),
                [...FORMAT_IDS, null, null, null].map((format) => {
                    return content({ format });
                }),
            );
        });
    });
});

describe('decks from when every save was an update', async () => {
    const database = await createDatabase('0009-fewer-formats');

    test('they were updated when their cards last changed', async () => {
        await sql`
            insert into users (email, username, password_hash, inbox_start)
            values ('ana@example.com', 'ana', '', now())
        `.execute(database);
        const lands = section('Lands', [3, 'Island']);
        const spells = section('Spells', [1, 'Ponder']);
        const first = content({ sections: [lands, spells] });
        // the versions of each deck, and which one changed its cards last
        const decks: Array<[DeckContent[], number]> = [
            [[first], 1],
            [
                [
                    first,
                    { ...first, name: 'Other', notes: 'Other' },
                    { ...first, sections: [spells, lands] },
                    {
                        ...first,
                        sections: [
                            section('All', [1, 'Ponder'], [3, 'Island']),
                            outside('Maybeboard', [1, 'Shark']),
                        ],
                    },
                ],
                1,
            ],
            [
                [
                    first,
                    { ...first, sections: [lands] },
                    first,
                    { ...first, notes: 'Other' },
                ],
                3,
            ],
            [[content(), first, { ...first, name: 'Other' }], 2],
            [[first, content(), { ...content(), name: 'Other' }], 2],
            [[content(), { ...content(), name: 'Other' }], 1],
        ];
        const savedAt = (number: number) => {
            return `2026-01-0${number}T00:00:00.000Z`;
        };
        for (const [index, [versions]] of decks.entries()) {
            const id = `deck ${index}`;
            await sql`
                insert into decks (id, user_id, content, version)
                values (
                    ${id}, 1, ${JSON.stringify(versions.at(-1))},
                    ${versions.length}
                )
            `.execute(database);
            for (const [at, version] of versions.entries()) {
                await sql`
                    insert into versions
                        (deck_id, number, content, size, saved_at)
                    values (
                        ${id}, ${at + 1}, ${JSON.stringify(version)}, 0,
                        ${savedAt(at + 1)}
                    )
                `.execute(database);
            }
        }
        await migrate(database);
        const rows = await database
            .selectFrom('decks')
            .select('updated_at')
            .orderBy('id')
            .execute();
        assert.deepEqual(
            rows.map((row) => {
                return row.updated_at.toISOString();
            }),
            decks.map(([, last]) => {
                return savedAt(last);
            }),
        );
    });
});

describe('decks from when they had at most one picture', () => {
    const start = async (last: Parameters<typeof createDatabase>[0]) => {
        const database = await createDatabase(last);
        await sql`
            insert into users (email, username, password_hash, inbox_start)
            values ('ana@example.com', 'ana', '', now())
        `.execute(database);
        return database;
    };
    const { pictures, ...older } = content({
        commander: [{ name: 'Shark', quantity: 1 }],
    });
    assert.deepEqual(pictures, []);

    const add = async (database: Database, id: string, stored: unknown) => {
        await sql`
            insert into decks (id, user_id, content)
            values (${id}, 1, ${JSON.stringify(stored)})
        `.execute(database);
        await sql`
            insert into versions (deck_id, number, content, size)
            values (${id}, 1, ${JSON.stringify(stored)}, 1)
        `.execute(database);
    };
    const check = async (database: Database, expected: string[][]) => {
        const decks = await database
            .selectFrom('decks')
            .select('content')
            .orderBy('id')
            .execute();
        const versions = await database
            .selectFrom('versions')
            .select('content')
            .orderBy('deck_id')
            .execute();
        [decks, versions].forEach((rows) => {
            assert.deepEqual(
                rows.map((row) => {
                    return row.content;
                }),
                expected.map((names) => {
                    return { ...older, pictures: names };
                }),
            );
        });
    };

    test('the one that they had is kept', async () => {
        const database = await start('0011-pictures');
        await add(database, 'deck 0', { ...older, picture: 'Ponder' });
        await add(database, 'deck 1', { ...older, picture: null });
        await migrate(database);
        await check(database, [['Ponder'], []]);
        const listed = await listDecks(database, 1);
        assert.deepEqual(
            listed.map((deck) => {
                return deck.pictures;
            }),
            [
                [{ image: null, name: 'Ponder' }],
                [{ image: null, name: 'Shark' }],
            ],
        );
    });

    test('decks without the setting have none', async () => {
        const database = await start('0010-when-cards-changed');
        await add(database, 'deck 0', older);
        await migrate(database);
        await check(database, [[]]);
    });
});

describe('limits on decks', async () => {
    const site = await startSite();
    const names = Array.from({ length: 1001 }, (_, index) => {
        return `Card ${index}`;
    });
    await site.addCards(...names);
    const person = await site.signUp('ana');

    test('a deck can only have so many cards', async () => {
        const answer = await person.send('POST', '/api/decks', {
            candidates: [],
            content: content({
                sections: [
                    section('a', [1, 'Card 0']),
                    {
                        cards: names.slice(1).map((name) => {
                            return { name, quantity: 1 };
                        }),
                        id: 'b',
                        inDeck: false,
                        name: 'b',
                    },
                ],
            }),
        });
        assert.equal(answer.status, 400);
    });

    test('an account can only have so many cards in all', async () => {
        const collector = await site.signUp('collector');
        const draft = {
            candidates: [],
            content: content({
                sections: [
                    outside(
                        'a',
                        ...names.slice(1).map((name): [number, string] => {
                            return [1, name];
                        }),
                    ),
                ],
            }),
        };
        const { id } = await collector.ok<{ id: string }>(
            'POST',
            '/api/decks',
            draft,
        );
        await sql`
            insert into decks (id, user_id, content)
            select 'full' || number, user_id, content
            from decks, generate_series(1, 49) as number
            where id = ${id}
        `.execute(site.database);
        const answer = await collector.send('POST', '/api/decks', draft);
        assert.equal(answer.status, 409);
    });

    test('an account can only have so many decks', async () => {
        const { id } = await person.ok<{ id: string }>('POST', '/api/decks', {
            candidates: [],
            content: content(),
        });
        await sql`
            insert into decks (id, user_id, content)
            select 'copy' || number, user_id, content
            from decks, generate_series(1, 299) as number
            where id = ${id}
        `.execute(site.database);
        const answer = await person.send('POST', '/api/decks', {
            candidates: [],
            content: content(),
        });
        assert.equal(answer.status, 409);
        const decks = await person.ok<DeckSummary[]>('GET', '/api/decks');
        assert.equal(decks.length, 300);
        // the decks that are there can still be changed
        const saved = await person.send('PUT', `/api/decks/${id}`, {
            candidatesAdded: ['Card 1'],
            candidatesRemoved: [],
            content: content({ name: 'Renamed' }),
            startedFrom: 1,
            version: 1,
        });
        assert.equal(saved.status, 200);
    });

    test('text made to be slow to read is read quickly', () => {
        const texts = [
            `x${' '.repeat(90000)}y`,
            '//a\n'.repeat(20000),
            Array.from({ length: 12000 }, (_, index) => {
                return `1 x${index}`;
            }).join('\n'),
        ];
        for (const text of texts) {
            const start = performance.now();
            parseDeckText(text);
            assert.ok(performance.now() - start < 500);
        }
    });
});
