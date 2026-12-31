import type { Transaction } from 'kysely';
import { sql } from 'kysely';
import type { Added, Box, InboxCard } from '../shared/types.ts';
import type { UserRow } from './accounts.ts';
import type { ScryfallCard } from './cards.ts';
import { catalogTime, saveCards, spamReason, toCard, toRow } from './cards.ts';
import type { AnyDatabase, Database, Tables } from './database.ts';
import { HTTPError } from './http.ts';
import { MOST_ADDED, checkLimits } from './limits.ts';

// Stores one card from the notifier. Delivering a card again changes nothing
// for anybody who has already reviewed it
export const receiveDelivery = async (
    database: Database,
    name: string,
    card: ScryfallCard,
) => {
    // the notifier identifies cards by their name in Scryfall's catalog, and
    // that name has to be the one stored for its records to agree with these
    const named = { ...card, name };
    await database.transaction().execute(async (transaction) => {
        await saveCards(transaction, [toRow(named, new Date())]);
        await transaction
            .insertInto('arrivals')
            .values({ card_name: name, spam_reason: spamReason(named) })
            .onConflict((conflict) => {
                return conflict.column('card_name').doNothing();
            })
            .execute();
    });
};

const waiting = (database: AnyDatabase, user: UserRow) => {
    const names = database
        .selectFrom('arrivals')
        .select('card_name')
        .where('arrived_at', '>=', user.inbox_start)
        .union(
            database
                .selectFrom('reviews')
                .select('card_name')
                .where('user_id', '=', user.id)
                .where('added_at', 'is not', null),
        )
        .as('names');
    return database
        .selectFrom(names)
        .innerJoin('cards', 'cards.name', 'names.card_name')
        .leftJoin('arrivals', 'arrivals.card_name', 'names.card_name')
        .leftJoin('reviews', (join) => {
            return join
                .onRef('reviews.card_name', '=', 'names.card_name')
                .on('reviews.user_id', '=', user.id);
        })
        .where('reviews.outcome', 'is', null);
};

const inSpam = sql<boolean>`(arrivals.spam_reason is not null and not coalesce(reviews.moved, false))`;

export const listBox = async (
    database: Database,
    user: UserRow,
    box: Box,
): Promise<InboxCard[]> => {
    const catalogAt = await catalogTime(database);
    const rows = await waiting(database, user)
        .leftJoin('reprints', 'reprints.id', 'reviews.reprint_id')
        .selectAll('cards')
        .select([
            'arrivals.spam_reason',
            'reprints.back as reprint_back',
            'reprints.front as reprint_front',
            'reprints.set_name as reprint_set',
            'reprints.url as reprint_url',
        ])
        .where(inSpam, '=', box === 'spam')
        .orderBy(sql`coalesce(reviews.added_at, arrivals.arrived_at)`)
        .orderBy('cards.name')
        .execute();
    return rows.map((row) => {
        const card = toCard(row, catalogAt);
        return {
            ...card,
            ...(row.reprint_url === null
                ? {}
                : {
                      back: row.reprint_back,
                      front: row.reprint_front,
                      set: row.reprint_set ?? card.set,
                      url: row.reprint_url,
                  }),
            spamReason: row.spam_reason,
        };
    });
};

// what the menu shows, apart from the reprints
export const countAll = async (database: Database, user: UserRow) => {
    const row = await waiting(database, user)
        .select([
            sql<number>`count(*) filter (where ${inSpam})::int`.as('spam'),
            sql<number>`count(*) filter (where not ${inSpam})::int`.as('inbox'),
        ])
        .executeTakeFirstOrThrow();
    const { decks } = await database
        .selectFrom('decks')
        .select(sql<number>`count(*)::int`.as('decks'))
        .where('user_id', '=', user.id)
        .executeTakeFirstOrThrow();
    return { decks, inbox: row.inbox, spam: row.spam };
};

// more than anybody files in one step, and few enough to store at once
const MOST_AT_ONCE = 10000;

// Makes every card a candidate in every deck, and returns the pairs that were
// not candidates before. Runs in a transaction, because going over a limit has
// to undo it
export const fileCards = async (
    transaction: Transaction<Tables>,
    user: UserRow,
    names: string[],
    deckIDs: string[],
) => {
    const wanted = [...new Set(deckIDs)];
    if (names.length * wanted.length > MOST_AT_ONCE) {
        throw new HTTPError(400, 'File fewer cards at a time.');
    }
    const owned = await transaction
        .selectFrom('decks')
        .select('id')
        .where('user_id', '=', user.id)
        .where('id', '=', sql<string>`any(${wanted})`)
        // waits for a save of the deck to finish, and keeps the deck from
        // being deleted before its new candidates are stored
        .forKeyShare()
        .execute();
    if (wanted.length === 0 || owned.length !== wanted.length) {
        throw new HTTPError(404, 'One of those decks no longer exists.');
    }
    const cards = await transaction
        .selectFrom('cards')
        .select('name')
        .where('name', '=', sql<string>`any(${names})`)
        .execute();
    if (cards.length !== new Set(names).size) {
        throw new HTTPError(404, 'One of those cards does not exist.');
    }
    const created = await transaction
        .insertInto('candidates')
        .values(
            cards.flatMap((card) => {
                return wanted.map((deckID) => {
                    return { card_name: card.name, deck_id: deckID };
                });
            }),
        )
        .onConflict((conflict) => {
            return conflict.columns(['deck_id', 'card_name']).doNothing();
        })
        .returning(['card_name', 'deck_id'])
        .execute();
    await checkLimits(transaction, user.id);
    return created;
};

// Every card that has arrived can be reviewed, and so can the ones that the
// user has added
const requireReviewable = async (
    database: AnyDatabase,
    user: UserRow,
    names: string[],
) => {
    const found = await database
        .selectFrom('arrivals')
        .select('card_name')
        .where('card_name', '=', sql<string>`any(${names})`)
        .union(
            database
                .selectFrom('reviews')
                .select('card_name')
                .where('user_id', '=', user.id)
                .where('card_name', '=', sql<string>`any(${names})`),
        )
        .execute();
    if (found.length === 0 || found.length !== new Set(names).size) {
        throw new HTTPError(404, 'One of those cards is not in your inbox.');
    }
};

// always in the same order, so that two requests for the same cards wait for
// each other instead of each holding what the other one needs
const inOrder = (names: string[]) => {
    return [...new Set(names)].sort();
};

// Returns the cards that this dismissed. A page that has been open for a while
// can still show cards that were reviewed on another device, and those stay as
// they are
export const dismissCards = async (
    database: Database,
    user: UserRow,
    box: Box,
    names: string[],
) => {
    await requireReviewable(database, user, names);
    const dismissed = await database
        .insertInto('reviews')
        .values(
            inOrder(names).map((name) => {
                return {
                    card_name: name,
                    outcome: 'dismissed' as const,
                    user_id: user.id,
                };
            }),
        )
        .onConflict((conflict) => {
            const update = conflict
                .columns(['user_id', 'card_name'])
                .doUpdateSet({
                    outcome: 'dismissed',
                    reviewed_at: sql`now()`,
                })
                .where('reviews.outcome', 'is', null);
            // spam is dismissed in bulk, and a card that was moved to the
            // inbox has to be looked at there
            return box === 'spam'
                ? update.where('reviews.moved', '=', false)
                : update;
        })
        .returning('card_name')
        .execute();
    return dismissed.map((review) => {
        return review.card_name;
    });
};

// A card that was dismissed on another device comes back, because it was just
// asked for. One that was filed is already where it should be
export const moveToInbox = async (
    database: Database,
    user: UserRow,
    names: string[],
) => {
    await requireReviewable(database, user, names);
    await database
        .insertInto('reviews')
        .values(
            inOrder(names).map((name) => {
                return { card_name: name, moved: true, user_id: user.id };
            }),
        )
        .onConflict((conflict) => {
            return conflict.columns(['user_id', 'card_name']).doUpdateSet({
                moved: true,
                outcome: sql`nullif(reviews.outcome, 'dismissed')`,
            });
        })
        .execute();
};

// Puts cards in the inbox, after the ones that are there. The ones that have
// been reviewed come back, and stay candidates in the decks they were filed
// under. Each can have a reprint, whose picture is then shown in the inbox.
// Returns the cards that were not in the inbox yet
export const putInInbox = async (
    transaction: Transaction<Tables>,
    user: UserRow,
    reprints: ReadonlyMap<string, string | null>,
): Promise<Added[]> => {
    const names = inOrder([...reprints.keys()]);
    const there = await waiting(transaction, user)
        .select('cards.name')
        .where('cards.name', '=', sql<string>`any(${names})`)
        .where(inSpam, '=', false)
        .execute();
    const waitingNames = new Set(
        there.map((card) => {
            return card.name;
        }),
    );
    const missing = names.filter((name) => {
        return !waitingNames.has(name);
    });
    if (missing.length === 0) {
        return [];
    }
    const before = await transaction
        .selectFrom('reviews')
        .select(['card_name', 'outcome'])
        .where('user_id', '=', user.id)
        .where('card_name', '=', sql<string>`any(${missing})`)
        .execute();
    const outcomes = new Map(
        before.map((review) => {
            return [review.card_name, review.outcome];
        }),
    );
    await transaction
        .insertInto('reviews')
        .values(
            missing.map((name) => {
                return {
                    added_at: sql<Date>`clock_timestamp()`,
                    card_name: name,
                    moved: true,
                    outcome: null,
                    reprint_id: reprints.get(name) ?? null,
                    user_id: user.id,
                };
            }),
        )
        .onConflict((conflict) => {
            return conflict
                .columns(['user_id', 'card_name'])
                .doUpdateSet((eb) => {
                    return {
                        added_at: eb.ref('excluded.added_at'),
                        moved: true,
                        outcome: null,
                        reprint_id: eb.ref('excluded.reprint_id'),
                    };
                });
        })
        .execute();
    const { count } = await transaction
        .selectFrom('reviews')
        .select(sql<number>`count(*)::int`.as('count'))
        .where('user_id', '=', user.id)
        .where('added_at', 'is not', null)
        .where('outcome', 'is', null)
        .executeTakeFirstOrThrow();
    if (count > MOST_ADDED) {
        throw new HTTPError(
            409,
            `At most ${MOST_ADDED} cards can be added to an inbox. Review some of them first.`,
        );
    }
    return missing.map((name) => {
        return { name, outcome: outcomes.get(name) ?? null };
    });
};

export const addToInbox = async (
    database: Database,
    user: UserRow,
    name: string,
) => {
    await database.transaction().execute(async (transaction) => {
        const card = await transaction
            .selectFrom('cards')
            .select('name')
            .where('name', '=', name)
            .executeTakeFirst();
        if (card === undefined) {
            throw new HTTPError(404, 'That card does not exist.');
        }
        await putInInbox(transaction, user, new Map([[name, null]]));
    });
};

// Returns the decks where the card was not a candidate before
export const fileFromInbox = async (
    database: Database,
    user: UserRow,
    name: string,
    deckIDs: string[],
) => {
    await requireReviewable(database, user, [name]);
    // the candidates and the review are stored together or not at all, so a
    // card cannot leave the inbox without reaching its decks
    return database.transaction().execute(async (transaction) => {
        // The review comes first because storing it waits for an undo of the
        // same card to finish. Otherwise the undo could remove the candidates
        // that this relies on
        await transaction
            .insertInto('reviews')
            .values({ card_name: name, outcome: 'filed', user_id: user.id })
            .onConflict((conflict) => {
                return conflict.columns(['user_id', 'card_name']).doUpdateSet({
                    outcome: 'filed',
                    reviewed_at: sql`now()`,
                });
            })
            .execute();
        const created = await fileCards(transaction, user, [name], deckIDs);
        return created.map((candidate) => {
            return candidate.deck_id;
        });
    });
};

export type Undo = {
    action: 'dismiss' | 'file' | 'move';
    // the decks where the review created a candidate
    deckIDs: string[];
    names: string[];
};

// Puts reviewed cards back where they were. Only what the undone review did is
// taken back, so candidates that were filed on another device are kept
export const undoReviews = async (
    database: Database,
    user: UserRow,
    { action, deckIDs, names }: Undo,
) => {
    await database.transaction().execute(async (transaction) => {
        const reviews = await transaction
            .selectFrom('reviews')
            .select(['card_name', 'outcome'])
            .where('user_id', '=', user.id)
            .where('card_name', '=', sql<string>`any(${names})`)
            .orderBy('card_name')
            .forUpdate()
            .execute();
        if (action === 'file') {
            await transaction
                .deleteFrom('candidates')
                .using('decks')
                .whereRef('decks.id', '=', 'candidates.deck_id')
                .where('decks.user_id', '=', user.id)
                .where('candidates.deck_id', '=', sql<string>`any(${deckIDs})`)
                .where('candidates.card_name', '=', sql<string>`any(${names})`)
                .execute();
        }
        // a card that was reviewed after it was moved stays in the inbox
        const moved = reviews.filter((review) => {
            return action === 'move' && review.outcome === null;
        });
        const cardNames = (rows: typeof reviews) => {
            return rows.map((review) => {
                return review.card_name;
            });
        };
        await transaction
            .updateTable('reviews')
            .set({
                moved: sql`moved and card_name <> all(${cardNames(moved)})`,
                outcome: null,
            })
            .where('user_id', '=', user.id)
            .where('card_name', '=', sql<string>`any(${cardNames(reviews)})`)
            .execute();
    });
};
