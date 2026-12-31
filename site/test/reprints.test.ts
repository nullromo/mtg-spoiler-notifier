import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import type { ScryfallCard } from '../server/cards.ts';
import type { AnyDatabase, Database } from '../server/database.ts';
import { migrate } from '../server/database.ts';
import { ReprintFinder } from '../server/reprints.ts';
import type {
    Deck,
    Dismissed,
    InboxCard,
    Moved,
    Reprint,
    Session,
} from '../shared/types.ts';
import type { Visitor } from './support.ts';
import { content, createDatabase, scryfallCard, startSite } from './support.ts';

// a printing of a card that is not new, with art that is called like its id
const printing = (
    name: string,
    id: string,
    overrides: Partial<ScryfallCard> = {},
) => {
    return scryfallCard(name, {
        border_color: 'black',
        frame: '2015',
        id,
        illustration_id: id,
        image_uris: { grid: `https://cards.scryfall.io/grid/${id}.webp` },
        released_at: '2026-10-01',
        reprint: true,
        ...overrides,
    });
};

const original = (name: string) => {
    return printing(name, `${name} 1`, {
        released_at: '2010-01-01',
        reprint: false,
    });
};

const NOW = new Date('2026-11-01T00:00:00Z');

// what happens to the printings when the site reads a file with all of them
const readFile = async (
    database: Database,
    cards: ScryfallCard[],
    now = NOW,
) => {
    const finder = await ReprintFinder.start(database, now);
    cards.forEach(finder.see);
    return database.transaction().execute(finder.store);
};

const stored = async (database: AnyDatabase) => {
    const rows = await database
        .selectFrom('reprints')
        .select(['card_name', 'id', 'reason'])
        .orderBy('id')
        .execute();
    return rows.map((row) => {
        return `${row.id}: ${row.reason}`;
    });
};

const find = async (known: ScryfallCard[], added: ScryfallCard[]) => {
    const site = await startSite();
    await site.addCards('Bolt', 'Elf', 'Ice // Fire');
    await readFile(site.database, known);
    await readFile(site.database, [...known, ...added]);
    return stored(site.database);
};

describe('finding reprints', () => {
    const bolt = original('Bolt');

    test('new art is found, and so is the same art with a new look', async () => {
        const same = { illustration_id: 'Bolt 1' };
        assert.deepEqual(
            await find(
                [bolt],
                [
                    printing('Bolt', 'art'),
                    printing('Bolt', 'plain', same),
                    printing('Bolt', 'border', {
                        ...same,
                        border_color: 'borderless',
                    }),
                    printing('Bolt', 'frame', { ...same, frame: '1997' }),
                    printing('Bolt', 'full', { ...same, full_art: true }),
                    printing('Bolt', 'showcase', {
                        ...same,
                        frame_effects: ['showcase'],
                    }),
                    printing('Bolt', 'crown', {
                        ...same,
                        frame_effects: ['legendary'],
                    }),
                ],
            ),
            [
                'art: New art',
                'border: New look',
                'frame: New look',
                'full: New look',
                'showcase: New look',
            ],
        );
    });

    test('only the first of several printings with the same art is new', async () => {
        const art = { illustration_id: 'new', set: 'sld' };
        assert.deepEqual(
            await find(
                [bolt],
                [
                    printing('Bolt', 'foil', {
                        ...art,
                        collector_number: '10',
                    }),
                    printing('Bolt', 'first', {
                        ...art,
                        collector_number: '9',
                    }),
                    printing('Bolt', 'later', {
                        ...art,
                        released_at: '2026-10-02',
                    }),
                ],
            ),
            ['first: New art'],
        );
    });

    test('art that another card had is new for this one', async () => {
        assert.deepEqual(
            await find(
                [bolt, original('Elf')],
                [printing('Elf', 'shared', { illustration_id: 'Bolt 1' })],
            ),
            ['shared: New art'],
        );
    });

    test('new cards and what nobody can hold are left out', async () => {
        assert.deepEqual(
            await find(
                [bolt],
                [
                    printing('Bolt', 'debut', { reprint: false }),
                    printing('Bolt', 'digital', { digital: true }),
                    printing('Bolt', 'huge', { oversized: true }),
                    printing('Bolt', 'playtest', { promo_types: ['playtest'] }),
                    printing('Bolt', 'alchemy', { set_type: 'alchemy' }),
                    printing('Bolt', 'ancient', { released_at: '2009-01-01' }),
                    printing('Unknown', 'unknown'),
                ],
            ),
            [],
        );
    });

    test('both sides of a reversible card are printings of its card', async () => {
        const site = await startSite();
        await site.addCards('Bolt', 'Ice // Fire');
        await readFile(site.database, [bolt, original('Ice // Fire')]);
        const sides = (name: string) => {
            return {
                card_faces: ['front', 'back'].map((side) => {
                    return {
                        illustration_id: `${name} ${side}`,
                        image_uris: { grid: `${name} ${side}.webp` },
                        name,
                    };
                }),
                illustration_id: undefined,
                image_uris: undefined,
                layout: 'reversible_card',
            };
        };
        await readFile(site.database, [
            printing('Bolt // Bolt', 'bolts', sides('Bolt')),
            printing('Ice // Fire // Ice', 'ices', sides('Ice')),
        ]);
        const rows = await site.database
            .selectFrom('reprints')
            .select(['back', 'card_name', 'front'])
            .orderBy('id')
            .execute();
        assert.deepEqual(rows, [
            {
                back: 'Bolt back.webp',
                card_name: 'Bolt',
                front: 'Bolt front.webp',
            },
            {
                back: 'Ice back.webp',
                card_name: 'Ice // Fire',
                front: 'Ice front.webp',
            },
        ]);
    });

    test('a printing without a picture is found once it has one', async () => {
        const site = await startSite();
        await site.addCards('Bolt');
        const soon = printing('Bolt', 'soon', { image_status: 'placeholder' });
        await readFile(site.database, [bolt]);
        assert.equal(await readFile(site.database, [bolt, soon]), 0);
        const ready = { ...soon, image_status: 'lowres' };
        assert.equal(await readFile(site.database, [bolt, ready]), 1);
        assert.equal(await readFile(site.database, [bolt, ready]), 0);
        assert.deepEqual(await stored(site.database), ['soon: New art']);
    });

    test('the first file gives only what came out lately', async () => {
        const site = await startSite();
        await site.addCards('Bolt');
        const count = await readFile(site.database, [
            bolt,
            printing('Bolt', 'august', { released_at: '2026-08-31' }),
            printing('Bolt', 'september', { released_at: '2026-09-01' }),
            printing('Bolt', 'upcoming', { released_at: '2027-04-01' }),
        ]);
        assert.equal(count, 2);
        assert.deepEqual(await stored(site.database), [
            'september: New art',
            'upcoming: New art',
        ]);
    });
});

const list = async (person: Visitor) => {
    const reprints = await person.ok<Reprint[]>('GET', '/api/reprints');
    return reprints.map((reprint) => {
        return reprint.id;
    });
};

const inbox = async (person: Visitor) => {
    const cards = await person.ok<InboxCard[]>('GET', '/api/boxes/inbox');
    return cards.map((card) => {
        return [card.name, card.front?.split('/').at(-1), card.set];
    });
};

const move = async (person: Visitor, ids: string[]) => {
    return person.ok<Moved>('POST', '/api/reprints/move', { ids });
};

describe('reviewing reprints', async () => {
    const site = await startSite();
    const person = await site.signUp('ana');
    const other = await site.signUp('bob');
    const known = [original('Bolt'), original('Elf')];
    await site.addCards('Bolt', 'Elf');
    await readFile(site.database, known);
    await readFile(site.database, [
        ...known,
        printing('Bolt', 'bolt a', { set_name: 'Drop' }),
        printing('Bolt', 'bolt b', { released_at: '2026-10-02' }),
        printing('Elf', 'elf', { released_at: '2026-10-03' }),
    ]);
    const dismiss = async (ids: string[]) => {
        return person.ok<Dismissed>('POST', '/api/reprints/dismiss', { ids });
    };
    const undo = async (ids: string[], added: Moved['added'] = []) => {
        return person.ok<Session>('POST', '/api/reprints/undo', { added, ids });
    };

    test('they are listed from the newest, and counted by themselves', async () => {
        assert.deepEqual(await list(person), ['elf', 'bolt b', 'bolt a']);
        const { counts } = await person.ok<Session>('GET', '/api/session');
        assert.deepEqual(counts, { decks: 0, inbox: 0, reprints: 3, spam: 0 });
        const [, , last] = await person.ok<Reprint[]>('GET', '/api/reprints');
        assert.deepEqual(
            [last?.name, last?.front, last?.set, last?.reason],
            [
                'Bolt',
                'https://cards.scryfall.io/grid/bolt a.webp',
                'Drop',
                'New art',
            ],
        );
    });

    test('each is dismissed by itself, for one account, and can come back', async () => {
        const answer = await dismiss(['bolt a', 'elf']);
        assert.deepEqual(answer.dismissed, ['bolt a', 'elf']);
        assert.equal(answer.session.counts.reprints, 1);
        assert.deepEqual(await list(person), ['bolt b']);
        assert.equal((await list(other)).length, 3);
        assert.deepEqual((await dismiss(['bolt a', 'bolt b'])).dismissed, [
            'bolt b',
        ]);
        const { counts } = await undo(['bolt a', 'bolt b', 'elf']);
        assert.equal(counts.reprints, 3);
    });

    test('one that is moved is in the inbox with its picture', async () => {
        const { added, session } = await move(person, ['bolt a']);
        assert.deepEqual(added, [{ name: 'Bolt', outcome: null }]);
        assert.deepEqual(
            [session.counts.inbox, session.counts.reprints],
            [1, 2],
        );
        assert.deepEqual(await inbox(person), [
            ['Bolt', 'bolt a.webp', 'Drop'],
        ]);
        await undo(['bolt a'], added);
        assert.deepEqual(await inbox(person), []);
        assert.equal((await list(person)).length, 3);
    });

    test('undoing a move leaves the review that the card had', async () => {
        const { id } = await person.ok<{ id: string }>('POST', '/api/decks', {
            candidates: [],
            content: content(),
        });
        await person.ok('POST', '/api/reviews/add', { name: 'Elf' });
        await person.ok('POST', '/api/reviews/file', {
            deckIDs: [id],
            name: 'Elf',
        });
        const { added } = await move(person, ['elf']);
        assert.deepEqual(added, [{ name: 'Elf', outcome: 'filed' }]);
        await undo(['elf'], added);
        assert.deepEqual(await inbox(person), []);
        const review = await site.database
            .selectFrom('reviews')
            .select('outcome')
            .where('card_name', '=', 'Elf')
            .executeTakeFirstOrThrow();
        assert.equal(review.outcome, 'filed');
        const deck = await person.ok<Deck>('GET', `/api/decks/${id}`);
        assert.deepEqual(deck.candidates, ['Elf']);
    });

    test('a card that is in the inbox stays as it is, and so does one that was reviewed there', async () => {
        await other.ok('POST', '/api/reviews/add', { name: 'Bolt' });
        const first = await move(other, ['bolt a', 'elf']);
        assert.deepEqual(first.added, [{ name: 'Elf', outcome: null }]);
        assert.deepEqual(await inbox(other), [
            ['Bolt', 'Bolt.webp', 'Test Set'],
            ['Elf', 'elf.webp', 'Test Set'],
        ]);
        await other.ok('POST', '/api/reviews/dismiss', {
            box: 'inbox',
            names: ['Elf'],
        });
        await other.ok('POST', '/api/reprints/undo', {
            added: first.added,
            ids: ['bolt a', 'elf'],
        });
        assert.deepEqual(await list(other), ['elf', 'bolt b', 'bolt a']);
        assert.deepEqual(await inbox(other), [
            ['Bolt', 'Bolt.webp', 'Test Set'],
        ]);
    });

    test('a card that is added by hand has its usual picture again', async () => {
        await move(person, ['bolt b']);
        await person.ok('POST', '/api/reviews/dismiss', {
            box: 'inbox',
            names: ['Bolt'],
        });
        await person.ok('POST', '/api/reviews/add', { name: 'Bolt' });
        assert.deepEqual(await inbox(person), [
            ['Bolt', 'Bolt.webp', 'Test Set'],
        ]);
    });

    test('only reprints that exist can be moved, by somebody signed in', async () => {
        const send = async (visitor: Visitor, ids: string[]) => {
            const answer = await visitor.send('POST', '/api/reprints/move', {
                ids,
            });
            return answer.status;
        };
        assert.equal(await send(person, ['missing']), 404);
        assert.equal(await send(person, []), 400);
        assert.equal(await send(site.visitor(), ['elf']), 401);
        const answer = await site.visitor().send('GET', '/api/reprints');
        assert.equal(answer.status, 401);
    });
});

test('only the first account gets the reprints from before', async () => {
    const database = await createDatabase('0014-same-on-both-sides');
    const users = ['owner', 'guest'].map((username) => {
        return {
            email: `${username}@example.com`,
            inbox_start: new Date('2020-01-01'),
            password_hash: '',
            username,
        };
    });
    await database.insertInto('users').values(users).execute();
    await migrate(database);
    const rows = await database
        .selectFrom('users')
        .select(['has_first_reprints', 'username'])
        .orderBy('id')
        .execute();
    assert.deepEqual(rows, [
        { has_first_reprints: true, username: 'owner' },
        { has_first_reprints: false, username: 'guest' },
    ]);
});

test('reprints from before are shown to the accounts that get them', async () => {
    const site = await startSite();
    const owner = await site.signUp('owner', '2026-12-01');
    const guest = await site.signUp('guest');
    await site.database
        .updateTable('users')
        .set({ has_first_reprints: true })
        .where('username', '=', 'owner')
        .execute();
    await site.addCards('Bolt');
    const known = [original('Bolt'), printing('Bolt', 'before')];
    await readFile(site.database, known);
    assert.deepEqual(await list(owner), ['before']);
    assert.deepEqual(await list(guest), []);
    await readFile(site.database, [...known, printing('Bolt', 'after')]);
    assert.deepEqual(await list(owner), ['after', 'before']);
    assert.deepEqual(await list(guest), ['after']);
});
