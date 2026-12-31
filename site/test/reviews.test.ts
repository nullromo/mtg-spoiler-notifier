import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { setTimeout } from 'node:timers/promises';
import { sql } from 'kysely';
import type {
    Deck,
    Dismissed,
    Filed,
    InboxCard,
    Session,
} from '../shared/types.ts';
import { saveCards, toRow } from '../server/cards.ts';
import { migrate } from '../server/database.ts';
import { MOST_ADDED } from '../server/limits.ts';
import { countAll } from '../server/reviews.ts';
import type { Visitor } from './support.ts';
import { content, createDatabase, scryfallCard, startSite } from './support.ts';

const box = async (person: Visitor, name = 'inbox') => {
    const cards = await person.ok<InboxCard[]>('GET', `/api/boxes/${name}`);
    return cards.map((card) => {
        return card.name;
    });
};

const newDeck = async (person: Visitor, name: string) => {
    const { id } = await person.ok<{ id: string }>('POST', '/api/decks', {
        candidates: [],
        content: content({ name }),
    });
    return id;
};

const dismiss = async (person: Visitor, names: string[], from = 'inbox') => {
    return person.ok<Dismissed>('POST', '/api/reviews/dismiss', {
        box: from,
        names,
    });
};

const file = async (person: Visitor, name: string, deckIDs: string[]) => {
    return person.ok<Filed>('POST', '/api/reviews/file', { deckIDs, name });
};

const undo = async (
    person: Visitor,
    action: 'dismiss' | 'file' | 'move',
    names: string[],
    deckIDs: string[] = [],
) => {
    await person.ok('POST', '/api/reviews/undo', { action, deckIDs, names });
};

const candidates = async (person: Visitor, id: string) => {
    return (await person.ok<Deck>('GET', `/api/decks/${id}`)).candidates;
};

describe('deliveries', async () => {
    const site = await startSite();
    const person = await site.signUp('ana');

    test('a delivery needs the token and is confirmed by name', async () => {
        assert.equal((await site.deliver('Alpha', {}, 'wrong')).status, 401);
        assert.deepEqual(await box(person), []);
        const answer = await site.deliver('Alpha');
        assert.deepEqual(answer.body, { stored: 'Alpha' });
        assert.deepEqual(await box(person), ['Alpha']);
    });

    test('a card that Scryfall sent incomplete is not confirmed', async () => {
        const answer = await site
            .visitor()
            .send(
                'POST',
                '/api/deliveries',
                { card: { name: 'Odd' }, name: 'Odd' },
                { Authorization: 'Bearer delivery-token' },
            );
        assert.equal(answer.status, 400);
    });

    test('a repeated delivery does not bring a reviewed card back', async () => {
        await dismiss(person, ['Alpha']);
        await site.deliver('Alpha');
        assert.deepEqual(await box(person), []);
    });

    test('every account gets the card, starting from its date', async () => {
        await site.deliver('Beta');
        const early = await site.signUp('bob');
        const late = await site.signUp('cat', '2999-01-01');
        assert.deepEqual(await box(early), ['Alpha', 'Beta']);
        assert.deepEqual(await box(late), []);
        await late.ok('PUT', '/api/account', {
            inboxStart: '2020-01-01',
            username: 'cat',
        });
        assert.deepEqual(await box(late), ['Alpha', 'Beta']);
    });
});

describe('reviewing', async () => {
    const site = await startSite();
    const person = await site.signUp('ana');
    await site.deliver('Alpha');
    await site.deliver('Beta');
    await site.deliver('"Gamma"');
    await site.deliver('"Delta"');

    test('spam is kept apart and counted', async () => {
        assert.deepEqual(await box(person), ['Alpha', 'Beta']);
        assert.deepEqual(await box(person, 'spam'), ['"Gamma"', '"Delta"']);
        const { counts } = await person.ok<Session>('GET', '/api/session');
        assert.deepEqual(counts, { decks: 0, inbox: 2, reprints: 0, spam: 2 });
    });

    test('dismissing can be undone', async () => {
        const answer = await dismiss(person, ['Alpha']);
        assert.equal(answer.session.counts.inbox, 1);
        assert.deepEqual(answer.dismissed, ['Alpha']);
        await undo(person, 'dismiss', ['Alpha']);
        assert.deepEqual(await box(person), ['Alpha', 'Beta']);
    });

    test('a card moved from spam goes back there only by undoing the move', async () => {
        const names = ['"Gamma"'];
        await person.ok('POST', '/api/reviews/move', { names });
        assert.deepEqual(await box(person), ['Alpha', 'Beta', '"Gamma"']);
        await dismiss(person, names);
        await undo(person, 'dismiss', names);
        assert.deepEqual(await box(person), ['Alpha', 'Beta', '"Gamma"']);
        await undo(person, 'move', names);
        assert.deepEqual(await box(person, 'spam'), ['"Gamma"', '"Delta"']);
    });

    test('a page of spam that is out of date does not dismiss what was moved', async () => {
        const names = ['"Gamma"'];
        await person.ok('POST', '/api/reviews/move', { names });
        const answer = await dismiss(person, ['"Delta"', '"Gamma"'], 'spam');
        assert.deepEqual(answer.dismissed, ['"Delta"']);
        assert.ok((await box(person)).includes('"Gamma"'));
        await undo(person, 'dismiss', ['"Delta"']);
        await undo(person, 'move', names);
        assert.deepEqual(await box(person, 'spam'), ['"Gamma"', '"Delta"']);
    });

    test('a card that is moved shows up even if it was dismissed elsewhere', async () => {
        const names = ['"Gamma"'];
        await dismiss(person, names, 'spam');
        await person.ok('POST', '/api/reviews/move', { names });
        assert.ok((await box(person)).includes('"Gamma"'));
        await undo(person, 'move', names);
        assert.deepEqual(await box(person, 'spam'), ['"Gamma"', '"Delta"']);
    });

    test('filing makes candidates, and undoing it removes only those', async () => {
        const first = await newDeck(person, 'First');
        const second = await newDeck(person, 'Second');
        await person.ok('POST', '/api/cards/file', {
            deckIDs: [first],
            names: ['Alpha'],
        });
        const { deckIDs } = await file(person, 'Alpha', [first, second]);
        assert.deepEqual(deckIDs, [second]);
        assert.deepEqual(await box(person), ['Beta']);
        assert.deepEqual(await candidates(person, second), ['Alpha']);
        await undo(person, 'file', ['Alpha'], deckIDs);
        assert.deepEqual(await box(person), ['Alpha', 'Beta']);
        assert.deepEqual(await candidates(person, first), ['Alpha']);
        assert.deepEqual(await candidates(person, second), []);
    });

    test('undoing cannot touch the decks of somebody else', async () => {
        const id = await newDeck(person, 'Safe');
        await person.ok('POST', '/api/cards/file', {
            deckIDs: [id],
            names: ['Alpha'],
        });
        const other = await site.signUp('mal');
        await undo(other, 'file', ['Alpha'], [id]);
        assert.deepEqual(await candidates(person, id), ['Alpha']);
    });

    test('a card stays in the inbox when a deck is missing or belongs to somebody else', async () => {
        const mine = await newDeck(person, 'Mine');
        const other = await site.signUp('bob');
        const theirs = await newDeck(other, 'Theirs');
        for (const bad of [theirs, 'missing']) {
            const answer = await person.send('POST', '/api/reviews/file', {
                deckIDs: [mine, bad],
                name: 'Beta',
            });
            assert.equal(answer.status, 404);
        }
        assert.ok((await box(person)).includes('Beta'));
        assert.deepEqual(await candidates(person, mine), []);
        assert.deepEqual(await candidates(other, theirs), []);
    });

    test('a card that was filed elsewhere stays in its decks', async () => {
        const phone = await newDeck(person, 'Phone');
        const laptop = await newDeck(person, 'Laptop');
        await file(person, 'Beta', [phone]);
        // the laptop still shows the card
        assert.deepEqual((await dismiss(person, ['Beta'])).dismissed, []);
        assert.ok(!(await box(person)).includes('Beta'));
        await undo(person, 'dismiss', ['Beta']);
        assert.deepEqual(await candidates(person, phone), ['Beta']);
        const { deckIDs } = await file(person, 'Beta', [laptop]);
        await undo(person, 'file', ['Beta'], deckIDs);
        assert.deepEqual(await candidates(person, phone), ['Beta']);
        assert.deepEqual(await candidates(person, laptop), []);
        assert.ok((await box(person)).includes('Beta'));
    });

    test('filing while the same card is being undone does not lose it', async () => {
        const id = await newDeck(person, 'Race');
        await file(person, 'Beta', [id]);
        const filing = await site.database
            .transaction()
            .execute(async (transaction) => {
                // an undo that has started and not finished
                await transaction
                    .selectFrom('reviews')
                    .select('outcome')
                    .where('card_name', '=', 'Beta')
                    .forUpdate()
                    .execute();
                const answer = file(person, 'Beta', [id]);
                await setTimeout(200);
                await transaction
                    .deleteFrom('candidates')
                    .where('deck_id', '=', id)
                    .execute();
                await transaction
                    .updateTable('reviews')
                    .set({ outcome: null })
                    .where('card_name', '=', 'Beta')
                    .execute();
                return { answer };
            });
        assert.deepEqual((await filing.answer).deckIDs, [id]);
        assert.deepEqual(await candidates(person, id), ['Beta']);
    });

    test('nobody can review without signing in', async () => {
        const visitor = site.visitor();
        assert.equal(
            (await visitor.send('GET', '/api/boxes/inbox')).status,
            401,
        );
        const answer = await visitor.send('POST', '/api/reviews/dismiss', {
            box: 'inbox',
            names: ['Alpha'],
        });
        assert.equal(answer.status, 401);
    });
});

describe('adding cards to the inbox', async () => {
    const site = await startSite();
    const person = await site.signUp('ana');
    await site.addCards('Old', 'Older');
    await site.deliver('Alpha');
    await site.deliver('Beta');
    await site.deliver('"Gamma"');

    const add = async (name: string) => {
        const { counts } = await person.ok<Session>(
            'POST',
            '/api/reviews/add',
            { name },
        );
        return counts;
    };

    test('a card that was dismissed comes back after the others', async () => {
        await dismiss(person, ['Alpha']);
        assert.deepEqual(await add('Alpha'), {
            decks: 0,
            inbox: 2,
            reprints: 0,
            spam: 1,
        });
        assert.deepEqual(await box(person), ['Beta', 'Alpha']);
    });

    test('a card that is in the inbox stays where it is', async () => {
        await add('Beta');
        assert.deepEqual(await box(person), ['Beta', 'Alpha']);
        await add('Alpha');
        assert.deepEqual(await box(person), ['Beta', 'Alpha']);
    });

    test('a card that never arrived can be added and reviewed', async () => {
        await add('Old');
        await add('Older');
        const all = ['Beta', 'Alpha', 'Old', 'Older'];
        assert.deepEqual(await box(person), all);
        await dismiss(person, ['Old']);
        assert.deepEqual(await box(person), ['Beta', 'Alpha', 'Older']);
        await undo(person, 'dismiss', ['Old']);
        assert.deepEqual(await box(person), all);
        const id = await newDeck(person, 'Deck');
        const { deckIDs } = await file(person, 'Old', [id]);
        assert.deepEqual(await candidates(person, id), ['Old']);
        await undo(person, 'file', ['Old'], deckIDs);
        assert.deepEqual(await box(person), all);
        await dismiss(person, ['Old', 'Older']);
    });

    test('a card that was filed comes back and stays in its decks', async () => {
        const id = await newDeck(person, 'Filed');
        await file(person, 'Alpha', [id]);
        assert.deepEqual(await box(person), ['Beta']);
        await add('Alpha');
        assert.deepEqual(await box(person), ['Beta', 'Alpha']);
        assert.deepEqual(await candidates(person, id), ['Alpha']);
    });

    test('spam that is added is in the inbox', async () => {
        await add('"Gamma"');
        assert.deepEqual(await box(person), ['Beta', 'Alpha', '"Gamma"']);
        assert.deepEqual(await box(person, 'spam'), []);
        // and it is not dismissed with the rest of the spam
        const answer = await dismiss(person, ['"Gamma"'], 'spam');
        assert.deepEqual(answer.dismissed, []);
    });

    test('it does not matter when the card arrived', async () => {
        const late = await site.signUp('cat', '2999-01-01');
        assert.deepEqual(await box(late), []);
        await late.ok('POST', '/api/reviews/add', { name: 'Beta' });
        assert.deepEqual(await box(late), ['Beta']);
        // a card that is delivered after it was added is there once
        await late.ok('POST', '/api/reviews/add', { name: 'Older' });
        await site.deliver('Older');
        assert.deepEqual(await box(late), ['Beta', 'Older']);
    });

    test('nobody else gets the card', async () => {
        const other = await site.signUp('bob');
        await add('Old');
        assert.ok(!(await box(other)).includes('Old'));
        const answer = await other.send('POST', '/api/reviews/dismiss', {
            box: 'inbox',
            names: ['Old'],
        });
        assert.equal(answer.status, 404);
    });

    test('only cards that exist can be added, by somebody signed in', async () => {
        const wrong = { name: 'Nothing' };
        assert.equal(
            (await person.send('POST', '/api/reviews/add', wrong)).status,
            404,
        );
        const visitor = site.visitor();
        assert.equal(
            (await visitor.send('POST', '/api/reviews/add', { name: 'Old' }))
                .status,
            401,
        );
    });

    test('an inbox cannot be filled with every card', async () => {
        const full = await site.signUp('dan', '2999-01-01');
        const names = Array.from({ length: MOST_ADDED }, (_, index) => {
            return `Card ${index}`;
        });
        await site.addCards(...names);
        await sql`
            insert into reviews (user_id, card_name, added_at, moved)
            select users.id, cards.name, now(), true
            from users, cards
            where users.username = 'dan' and cards.name like 'Card %'
        `.execute(site.database);
        const send = async (name: string) => {
            return full.send('POST', '/api/reviews/add', { name });
        };
        assert.equal((await send('Old')).status, 409);
        assert.equal((await box(full)).length, MOST_ADDED);
        await dismiss(full, ['Card 0']);
        assert.equal((await send('Old')).status, 200);
    });
});

test('cards with the same name on both sides that are in an inbox go to spam', async () => {
    const database = await createDatabase('0013-added-to-the-inbox');
    const names = ['Elf // Elf', 'Elf // Elf Lord', 'Ox // Ox', 'Elf'];
    const inboxStart = new Date('2020-01-01');
    await sql`
        insert into users (email, username, password_hash, inbox_start)
        values ('ana@example.com', 'ana', '', ${inboxStart})
    `.execute(database);
    await saveCards(
        database,
        names.map((name) => {
            return toRow(scryfallCard(name), new Date());
        }),
    );
    await sql`
        insert into arrivals (card_name) select name from cards
    `.execute(database);
    await sql`
        insert into reviews (user_id, card_name, outcome)
        values (1, 'Ox // Ox', 'dismissed')
    `.execute(database);
    await migrate(database);
    const user = await database
        .selectFrom('users')
        .selectAll()
        .executeTakeFirstOrThrow();
    const { inbox, spam } = await countAll(database, user);
    assert.deepEqual({ inbox, spam }, { inbox: 2, spam: 1 });
});
