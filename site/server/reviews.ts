import type { Transaction } from 'kysely';
import { sql } from 'kysely';
import type { Box, InboxCard } from '../shared/types.ts';
import type { UserRow } from './accounts.ts';
import type { ScryfallCard } from './cards.ts';
import { catalogTime, saveCards, spamReason, toCard, toRow } from './cards.ts';
import type { AnyDatabase, Database, Tables } from './database.ts';
import { HTTPError } from './http.ts';
import { checkLimits } from './limits.ts';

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
    return database
        .selectFrom('arrivals')
        .innerJoin('cards', 'cards.name', 'arrivals.card_name')
        .leftJoin('reviews', (join) => {
            return join
                .onRef('reviews.card_name', '=', 'arrivals.card_name')
                .on('reviews.user_id', '=', user.id);
        })
        .where('arrivals.arrived_at', '>=', user.inbox_start)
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
        .selectAll('cards')
        .select(['arrivals.spam_reason', 'reviews.skipped_at'])
        .where(inSpam, '=', box === 'spam')
        // a card that is skipped again goes behind the ones skipped before
        .orderBy('reviews.skipped_at', (order) => {
            return order.asc().nullsFirst();
        })
        .orderBy('arrivals.arrived_at')
        .orderBy('cards.name')
        .execute();
    return rows.map((row) => {
        return {
            ...toCard(row, catalogAt),
            skipped: row.skipped_at !== null,
            spamReason: row.spam_reason,
        };
    });
};

export const countBoxes = async (database: Database, user: UserRow) => {
    const row = await waiting(database, user)
        .select([
            sql<number>`count(*) filter (where ${inSpam})::int`.as('spam'),
            sql<number>`count(*) filter (where not ${inSpam})::int`.as('inbox'),
        ])
        .executeTakeFirstOrThrow();
    return { inbox: row.inbox, spam: row.spam };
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

const requireArrivals = async (database: AnyDatabase, names: string[]) => {
    const found = await database
        .selectFrom('arrivals')
        .select('card_name')
        .where('card_name', '=', sql<string>`any(${names})`)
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
    await requireArrivals(database, names);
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

// Moves a card to the end of the inbox. One that was reviewed on another device
// stays reviewed
export const skipCard = async (
    database: Database,
    user: UserRow,
    name: string,
) => {
    await requireArrivals(database, [name]);
    await database
        .insertInto('reviews')
        .values({ card_name: name, skipped_at: sql`now()`, user_id: user.id })
        .onConflict((conflict) => {
            return conflict
                .columns(['user_id', 'card_name'])
                .doUpdateSet({ skipped_at: sql`now()` })
                .where('reviews.outcome', 'is', null);
        })
        .execute();
};

// A card that was dismissed on another device comes back, because it was just
// asked for. One that was filed is already where it should be
export const moveToInbox = async (
    database: Database,
    user: UserRow,
    names: string[],
) => {
    await requireArrivals(database, names);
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

// Returns the decks where the card was not a candidate before
export const fileFromInbox = async (
    database: Database,
    user: UserRow,
    name: string,
    deckIDs: string[],
) => {
    await requireArrivals(database, [name]);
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
    action: 'dismiss' | 'file' | 'move' | 'skip';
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
            .set(
                action === 'skip'
                    ? { skipped_at: null }
                    : {
                          moved: sql`moved and card_name <> all(${cardNames(moved)})`,
                          outcome: null,
                      },
            )
            .where('user_id', '=', user.id)
            .where('card_name', '=', sql<string>`any(${cardNames(reviews)})`)
            .execute();
    });
};
