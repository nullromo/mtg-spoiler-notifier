import { sql } from 'kysely';
import type { AnyDatabase } from './database.ts';
import { HTTPError } from './http.ts';

// Anybody can sign up, and these stop one account from filling the disk or
// making its lists too large for the server to put together. Keeping decks for
// many years does not come near them

// lines in the list of one deck, and in all the decks of an account
export const MOST_CARDS = 1000;
const MOST_CARDS_IN_ALL = 50000;
const MOST_CANDIDATES = 30000;
const MOST_DECKS = 300;
// cards that wait in an inbox because its owner put them there
export const MOST_ADDED = 5000;
const MOST_HISTORY_BYTES = 100 * 1024 * 1024;

// Called at the end of a transaction, which is undone if the account is over a
// limit
export const checkLimits = async (transaction: AnyDatabase, userID: number) => {
    const { rows } = await sql<{
        candidates: number;
        cards: number;
        decks: number;
        history: number;
    }>`
        select
            (select count(*) from decks where user_id = ${userID})::int
                as decks,
            (
                select coalesce(sum(jsonb_array_length(
                    jsonb_path_query_array(content, '$.sections[*].cards[*]')
                )), 0)
                from decks
                where user_id = ${userID}
            )::int as cards,
            (
                select count(*)
                from candidates
                join decks on decks.id = candidates.deck_id
                where decks.user_id = ${userID}
            )::int as candidates,
            (
                select coalesce(sum(pg_column_size(versions.content)), 0)
                from versions
                join decks on decks.id = versions.deck_id
                where decks.user_id = ${userID}
            )::float8 as history
    `.execute(transaction);
    const [used] = rows;
    if (used === undefined) {
        return;
    }
    if (used.decks > MOST_DECKS) {
        throw new HTTPError(
            409,
            `An account can have at most ${MOST_DECKS} decks.`,
        );
    }
    if (used.cards > MOST_CARDS_IN_ALL) {
        throw new HTTPError(
            409,
            `The decks in an account can have at most ${MOST_CARDS_IN_ALL} lines in all.`,
        );
    }
    if (used.candidates > MOST_CANDIDATES) {
        throw new HTTPError(
            409,
            `An account can have at most ${MOST_CANDIDATES} candidates in all of its decks.`,
        );
    }
    if (used.history > MOST_HISTORY_BYTES) {
        throw new HTTPError(
            409,
            'The decks in this account and their history take up too much space. Delete a deck to save this.',
        );
    }
};
