import { randomInt } from 'node:crypto';
import type { Selectable } from 'kysely';
import { sql } from 'kysely';
import { z } from 'zod';
import {
    MOST_PICTURES,
    deckChanges,
    deckNames,
    deckSize,
    groupsOf,
    picturedCards,
    readPictures,
    readingOrder,
} from '../shared/decks.ts';
import { FORMAT_IDS } from '../shared/formats.ts';
import type { DeckText } from '../shared/deckText.ts';
import { MOST_COPIES, mergeCards } from '../shared/deckText.ts';
import type {
    Card,
    Deck,
    DeckCard,
    DeckContent,
    DeckSummary,
    ParsedDeck,
    Profile,
    VersionSummary,
} from '../shared/types.ts';
import { COLORS } from '../shared/types.ts';
import type { UserRow } from './accounts.ts';
import { getCards, resolveNames, suggestNames } from './cards.ts';
import type { AnyDatabase, Database, Tables } from './database.ts';
import { HTTPError } from './http.ts';
import { MOST_CARDS, checkLimits } from './limits.ts';

type DeckRow = Selectable<Tables['decks']>;

const deckCards = z
    .array(
        z.object({
            name: z.string().min(1).max(300),
            quantity: z.int().min(1).max(MOST_COPIES),
        }),
    )
    .max(MOST_CARDS);

// Pages that have been open for a long time do not know about these, so they
// send none
type Later = 'format' | 'pictures';
export type SentContent = Omit<DeckContent, Later> &
    Partial<Pick<DeckContent, Later>>;

const cardName = z.string().min(1).max(300);

export const contentSchema: z.ZodType<SentContent> = z
    .object({
        // pages that have been open for a long time send null for a deck without any
        colors: z
            .array(z.enum(COLORS))
            .max(5)
            .nullable()
            .transform((colors) => {
                return colors ?? [];
            }),
        commander: deckCards,
        format: z.enum(FORMAT_IDS).nullable().optional(),
        name: z
            .string()
            .trim()
            .min(1, 'Give the deck a name.')
            .max(100, 'That name is too long.'),
        notes: z.string().max(50000, 'Those notes are too long.'),
        picture: cardName.nullable().optional(),
        pictures: z.array(cardName).max(MOST_PICTURES).optional(),
        primer: z.string().max(100000, 'That primer is too long.'),
        sections: z
            .array(
                z.object({
                    cards: deckCards,
                    id: z.string().min(1).max(50),
                    inDeck: z.boolean().default(true),
                    name: z
                        .string()
                        .trim()
                        .max(100, 'A section name is too long.'),
                }),
            )
            .max(100),
    })
    .transform(({ picture, pictures, ...content }) => {
        return { ...content, pictures: readPictures({ picture, pictures }) };
    });

const requireSize = (content: DeckContent) => {
    if (groupsOf(content).flat().length > MOST_CARDS) {
        throw new HTTPError(
            400,
            `A deck list can have at most ${MOST_CARDS} lines.`,
        );
    }
};

// Without vowels, so a link does not spell anything
const ID_LETTERS = '23456789bcdfghjkmnpqrstvwxz';

const newID = () => {
    return Array.from({ length: 10 }, () => {
        return ID_LETTERS[randomInt(ID_LETTERS.length)] ?? '';
    }).join('');
};

const notFound = () => {
    return new HTTPError(404, 'That deck does not exist.');
};

// Replaces every name with the name of the card it means. A name that matches
// nothing stops the save, because storing the rest would lose it
const canonicalize = async (
    database: AnyDatabase,
    content: DeckContent,
    candidates: string[],
) => {
    requireSize(content);
    const resolved = await resolveNames(database, [
        ...deckNames(content),
        ...candidates,
        ...content.pictures,
    ]);
    const missing = [...resolved]
        .filter(([, name]) => {
            return name === null;
        })
        .map(([text]) => {
            return text;
        });
    if (missing.length > 0) {
        throw new HTTPError(422, `No card is called ${missing.join(', ')}.`, {
            missing,
        });
    }
    const unique = (names: string[]) => {
        return [
            ...new Set(
                names.map((name) => {
                    return resolved.get(name) ?? name;
                }),
            ),
        ];
    };
    const rename = (cards: DeckCard[]) => {
        return mergeCards(
            cards.map((card) => {
                return {
                    name: resolved.get(card.name) ?? card.name,
                    quantity: card.quantity,
                };
            }),
        );
    };
    return {
        candidates: unique(candidates),
        content: {
            ...content,
            // always in the same order, no matter how they were chosen
            colors: COLORS.filter((color) => {
                return content.colors.includes(color);
            }),
            commander: rename(content.commander),
            pictures: unique(content.pictures),
            sections: content.sections.map((section) => {
                return { ...section, cards: rename(section.cards) };
            }),
        },
    };
};

const addCandidates = async (
    database: AnyDatabase,
    deckID: string,
    names: string[],
) => {
    if (names.length === 0) {
        return;
    }
    await database
        .insertInto('candidates')
        .values(
            names.map((name, index) => {
                return {
                    card_name: name,
                    deck_id: deckID,
                    // a microsecond apart, which keeps them in this order
                    filed_at: sql<Date>`now() + ${index} * interval '1 microsecond'`,
                };
            }),
        )
        .onConflict((conflict) => {
            return conflict.columns(['deck_id', 'card_name']).doNothing();
        })
        .execute();
};

const listCandidates = async (database: AnyDatabase, deckID: string) => {
    const rows = await database
        .selectFrom('candidates')
        .select('card_name')
        .where('deck_id', '=', deckID)
        .orderBy('filed_at')
        .orderBy('card_name')
        .execute();
    return rows.map((row) => {
        return row.card_name;
    });
};

const cardsByName = async (database: AnyDatabase, names: string[]) => {
    const cards = await getCards(database, names);
    return Object.fromEntries(
        cards.map((card): [string, Card] => {
            return [card.name, card];
        }),
    );
};

export const readDeck = async (
    database: AnyDatabase,
    deckID: string,
    viewer: UserRow | null,
): Promise<Deck> => {
    const row = await database
        .selectFrom('decks')
        .innerJoin('users', 'users.id', 'decks.user_id')
        .selectAll('decks')
        .select('users.username')
        .where('decks.id', '=', deckID)
        .executeTakeFirst();
    if (row === undefined) {
        throw notFound();
    }
    const candidates = await listCandidates(database, deckID);
    return {
        candidates,
        cards: await cardsByName(database, [
            ...new Set([
                ...deckNames(row.content),
                ...candidates,
                ...row.content.pictures,
            ]),
        ]),
        content: row.content,
        id: row.id,
        mine: viewer?.id === row.user_id,
        owner: row.username,
        version: row.version,
    };
};

export const createDeck = async (
    database: Database,
    user: UserRow,
    draft: { candidates: string[]; content: SentContent },
) => {
    const { candidates, content } = await canonicalize(
        database,
        {
            ...draft.content,
            format: draft.content.format ?? null,
            pictures: draft.content.pictures ?? [],
        },
        draft.candidates,
    );
    const id = newID();
    await database.transaction().execute(async (transaction) => {
        await transaction
            .insertInto('decks')
            .values({ content: JSON.stringify(content), id, user_id: user.id })
            .execute();
        await transaction
            .insertInto('versions')
            .values({
                content: JSON.stringify(content),
                deck_id: id,
                number: 1,
                size: deckSize(content),
            })
            .execute();
        await addCandidates(transaction, id, candidates);
        await checkLimits(transaction, user.id);
    });
    return id;
};

const lockDeck = async (
    database: AnyDatabase,
    user: UserRow,
    deckID: string,
): Promise<DeckRow> => {
    const row = await database
        .selectFrom('decks')
        .selectAll()
        .where('id', '=', deckID)
        .where('user_id', '=', user.id)
        .forUpdate()
        .executeTakeFirst();
    if (row === undefined) {
        throw notFound();
    }
    return row;
};

const storeVersion = async (
    database: AnyDatabase,
    deck: DeckRow,
    content: DeckContent,
    removedCandidates: string[],
) => {
    const number = deck.version + 1;
    const now = new Date();
    const { added, cut } = deckChanges(deck.content, content);
    await database
        .updateTable('decks')
        .set({
            content: JSON.stringify(content),
            version: number,
            ...(added + cut > 0 && { updated_at: now }),
        })
        .where('id', '=', deck.id)
        .execute();
    await database
        .insertInto('versions')
        .values({
            content: JSON.stringify(content),
            deck_id: deck.id,
            number,
            removed_candidates: removedCandidates,
            saved_at: now,
            size: deckSize(content),
        })
        .execute();
    await checkLimits(database, deck.user_id);
};

export type DeckChange = {
    candidatesAdded: string[];
    candidatesRemoved: string[];
    content: SentContent;
    // the version that was opened for editing
    startedFrom: number;
    // the version that this replaces. It is a later one when somebody chose to
    // save over changes that were made somewhere else
    version: number;
};

// The candidates that saves after a version took off the list
const removedSince = async (
    database: AnyDatabase,
    deckID: string,
    number: number,
) => {
    const later = await database
        .selectFrom('versions')
        .select('removed_candidates')
        .where('deck_id', '=', deckID)
        .where('number', '>', number)
        .execute();
    return [
        ...new Set(
            later.flatMap((version) => {
                return version.removed_candidates;
            }),
        ),
    ];
};

// Candidates are saved as the changes made to them rather than as a list, so a
// card that was filed while the deck was open for editing is kept
export const saveDeck = async (
    database: Database,
    user: UserRow,
    deckID: string,
    change: DeckChange,
) => {
    await database.transaction().execute(async (transaction) => {
        const deck = await lockDeck(transaction, user, deckID);
        if (deck.version !== change.version) {
            throw new HTTPError(
                409,
                'This deck was saved somewhere else while you were editing it.',
                { version: deck.version },
            );
        }
        const {
            format = deck.content.format,
            pictures = deck.content.pictures,
        } = change.content;
        const { candidates, content } = await canonicalize(
            transaction,
            { ...change.content, format, pictures },
            change.candidatesAdded,
        );
        const removed =
            change.candidatesRemoved.length === 0
                ? []
                : await transaction
                      .deleteFrom('candidates')
                      .where('deck_id', '=', deckID)
                      .where(
                          'card_name',
                          '=',
                          sql<string>`any(${change.candidatesRemoved})`,
                      )
                      .returning('card_name')
                      .execute();
        // The saves that this replaces may have moved candidates into the deck.
        // Those cards are not in this deck, so they are candidates again
        const returning = await removedSince(
            transaction,
            deckID,
            change.startedFrom,
        );
        await addCandidates(transaction, deckID, [
            ...new Set([
                ...returning.filter((name) => {
                    return !change.candidatesRemoved.includes(name);
                }),
                ...candidates,
            ]),
        ]);
        await storeVersion(
            transaction,
            deck,
            content,
            removed.map((candidate) => {
                return candidate.card_name;
            }),
        );
    });
};

export const deleteDeck = async (
    database: Database,
    user: UserRow,
    deckID: string,
) => {
    const deleted = await database
        .deleteFrom('decks')
        .where('id', '=', deckID)
        .where('user_id', '=', user.id)
        .returning('id')
        .executeTakeFirst();
    if (deleted === undefined) {
        throw notFound();
    }
};

const requireOwner = async (
    database: Database,
    user: UserRow,
    deckID: string,
) => {
    const deck = await database
        .selectFrom('decks')
        .select('id')
        .where('id', '=', deckID)
        .where('user_id', '=', user.id)
        .executeTakeFirst();
    if (deck === undefined) {
        throw notFound();
    }
};

export const listVersions = async (
    database: Database,
    user: UserRow,
    deckID: string,
): Promise<VersionSummary[]> => {
    await requireOwner(database, user, deckID);
    const rows = await database
        .selectFrom('versions')
        .select(['number', 'saved_at', 'size'])
        .where('deck_id', '=', deckID)
        .orderBy('number', 'desc')
        .execute();
    return rows.map((row) => {
        return {
            number: row.number,
            savedAt: row.saved_at.toISOString(),
            size: row.size,
        };
    });
};

const findVersion = async (
    database: AnyDatabase,
    deckID: string,
    number: number,
) => {
    const row = await database
        .selectFrom('versions')
        .selectAll()
        .where('deck_id', '=', deckID)
        .where('number', '=', number)
        .executeTakeFirst();
    if (row === undefined) {
        throw new HTTPError(404, 'That version does not exist.');
    }
    return row;
};

export const readVersion = async (
    database: Database,
    user: UserRow,
    deckID: string,
    number: number,
) => {
    await requireOwner(database, user, deckID);
    const { content } = await findVersion(database, deckID, number);
    return { cards: await cardsByName(database, deckNames(content)), content };
};

// Saves an earlier version again as the newest one. Candidates that later
// saves took off the list come back, because the cards they turned into are not
// in the restored deck
export const restoreVersion = async (
    database: Database,
    user: UserRow,
    deckID: string,
    number: number,
) => {
    await database.transaction().execute(async (transaction) => {
        const deck = await lockDeck(transaction, user, deckID);
        const { content } = await findVersion(transaction, deckID, number);
        await addCandidates(
            transaction,
            deckID,
            await removedSince(transaction, deckID, number),
        );
        await storeVersion(transaction, deck, content, []);
    });
};

export const listDecks = async (
    database: Database,
    userID: number,
): Promise<DeckSummary[]> => {
    const decks = await database
        .selectFrom('decks')
        .select([
            'card_names',
            'colors',
            'commanders',
            'created_at',
            'id',
            'name',
            'outside',
            'pictures',
            'updated_at',
        ])
        .where('user_id', '=', userID)
        .execute();
    const candidates = await database
        .selectFrom('candidates')
        .innerJoin('decks', 'decks.id', 'candidates.deck_id')
        .select(['card_name', 'deck_id', 'filed_at'])
        .where('decks.user_id', '=', userID)
        .orderBy('filed_at')
        .orderBy('card_name')
        .execute();
    const byDeck = Map.groupBy(candidates, (candidate) => {
        return candidate.deck_id;
    });
    const known = await cardsByName(
        database,
        decks.flatMap((deck) => {
            return [...deck.commanders, ...deck.pictures];
        }),
    );
    return decks
        .map((deck) => {
            const waiting = byDeck.get(deck.id) ?? [];
            return {
                candidates: waiting.map((candidate) => {
                    return candidate.card_name;
                }),
                cards: [...new Set([...deck.commanders, ...deck.card_names])],
                colors: deck.colors,
                createdAt: deck.created_at.toISOString(),
                filedAt: waiting.at(-1)?.filed_at.toISOString() ?? null,
                id: deck.id,
                name: deck.name,
                outside: deck.outside.map((section) => {
                    return {
                        cards: section.cards.map((card) => {
                            return card.name;
                        }),
                        name: section.name,
                    };
                }),
                pictures: picturedCards(
                    deck.commanders.toSorted(readingOrder(known)),
                    deck.pictures,
                ).map((name) => {
                    return { image: known[name]?.front ?? null, name };
                }),
                updatedAt: deck.updated_at.toISOString(),
            };
        })
        .sort((a, b) => {
            return a.name.localeCompare(b.name);
        });
};

export const readProfile = async (
    database: Database,
    username: string,
): Promise<Profile> => {
    const user = await database
        .selectFrom('users')
        .select(['id', 'username'])
        .where(sql`lower(username)`, '=', username.toLowerCase())
        .executeTakeFirst();
    if (user === undefined) {
        throw new HTTPError(404, 'Nobody has that username.');
    }
    return {
        decks: await listDecks(database, user.id),
        username: user.username,
    };
};

// Matches the names in pasted text to cards. Lines that match nothing are left
// out of the deck and returned separately so they can be corrected
export const matchDeckText = async (
    database: AnyDatabase,
    pasted: DeckText,
    // what to read instead of a name, with an empty string to leave it out
    corrections: Record<string, string>,
): Promise<ParsedDeck> => {
    const correct = (name: string) => {
        return Object.hasOwn(corrections, name)
            ? (corrections[name] ?? '').trim()
            : name;
    };
    const correctCards = (cards: DeckCard[]) => {
        return cards
            .map((card) => {
                return { ...card, name: correct(card.name) };
            })
            .filter((card) => {
                return card.name !== '';
            });
    };
    const text = {
        candidates: pasted.candidates.map(correct).filter((name) => {
            return name !== '';
        }),
        commander: correctCards(pasted.commander),
        sections: pasted.sections.map((section) => {
            return { ...section, cards: correctCards(section.cards) };
        }),
    };
    const all = [
        ...text.commander,
        ...text.sections.flatMap((section) => {
            return section.cards;
        }),
    ].map((card) => {
        return card.name;
    });
    const resolved = await resolveNames(database, [...all, ...text.candidates]);
    const missing = [...resolved]
        .filter(([, name]) => {
            return name === null;
        })
        .map(([name]) => {
            return name;
        });
    const suggestions = await suggestNames(database, missing);
    const match = (cards: DeckCard[]) => {
        return mergeCards(
            cards.flatMap((card) => {
                const name = resolved.get(card.name) ?? null;
                return name === null ? [] : [{ name, quantity: card.quantity }];
            }),
        );
    };
    return {
        candidates: [
            ...new Set(
                text.candidates.flatMap((name) => {
                    return resolved.get(name) ?? [];
                }),
            ),
        ],
        commander: match(text.commander),
        sections: text.sections.map((section) => {
            return { ...section, cards: match(section.cards) };
        }),
        unmatched: missing.map((name) => {
            return { suggestion: suggestions.get(name) ?? null, text: name };
        }),
    };
};
