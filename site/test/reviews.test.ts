import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { setTimeout } from 'node:timers/promises';
import type {
    Deck,
    Dismissed,
    Filed,
    InboxCard,
    Session,
} from '../shared/types.ts';
import type { Visitor } from './support.ts';
import { content, startSite } from './support.ts';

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
    action: 'dismiss' | 'file' | 'move' | 'skip',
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

describe('skipping', async () => {
    const site = await startSite();
    const person = await site.signUp('ana');
    await site.deliver('Alpha');
    await site.deliver('Beta');
    await site.deliver('Gamma');
    const skip = async (name: string) => {
        return person.ok<Session>('POST', '/api/reviews/skip', { name });
    };

    test('a skipped card stays in the inbox, after the others', async () => {
        const { counts } = await skip('Alpha');
        assert.equal(counts.inbox, 3);
        await skip('Beta');
        assert.deepEqual(await box(person), ['Gamma', 'Alpha', 'Beta']);
        // it goes behind the ones that were skipped before it
        await skip('Alpha');
        assert.deepEqual(await box(person), ['Gamma', 'Beta', 'Alpha']);
        // and new cards go ahead of all of them
        await site.deliver('Delta');
        const cards = await person.ok<InboxCard[]>('GET', '/api/boxes/inbox');
        assert.deepEqual(
            cards.map((card) => {
                return [card.name, card.skipped];
            }),
            [
                ['Gamma', false],
                ['Delta', false],
                ['Beta', true],
                ['Alpha', true],
            ],
        );
        // nobody else's inbox changes
        const other = await site.signUp('bob');
        assert.deepEqual(await box(other), ['Alpha', 'Beta', 'Gamma', 'Delta']);
    });

    test('a skipped card can be reviewed like any other', async () => {
        await dismiss(person, ['Beta']);
        assert.deepEqual(await box(person), ['Gamma', 'Delta', 'Alpha']);
        await undo(person, 'dismiss', ['Beta']);
        assert.deepEqual(await box(person), [
            'Gamma',
            'Delta',
            'Beta',
            'Alpha',
        ]);
    });

    test('skipping can be undone', async () => {
        await undo(person, 'skip', ['Alpha']);
        await undo(person, 'skip', ['Beta']);
        assert.deepEqual(await box(person), [
            'Alpha',
            'Beta',
            'Gamma',
            'Delta',
        ]);
    });

    test('skipping does not bring back a card that was reviewed elsewhere', async () => {
        await dismiss(person, ['Gamma']);
        await skip('Gamma');
        await undo(person, 'skip', ['Gamma']);
        assert.deepEqual(await box(person), ['Alpha', 'Beta', 'Delta']);
    });

    test('only cards that were delivered can be skipped', async () => {
        const answer = await person.send('POST', '/api/reviews/skip', {
            name: 'Missing',
        });
        assert.equal(answer.status, 404);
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
        assert.deepEqual(counts, { inbox: 2, spam: 2 });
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
