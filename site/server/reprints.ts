import type { Insertable, Transaction } from 'kysely';
import { sql } from 'kysely';
import type { Added, Reprint } from '../shared/types.ts';
import type { UserRow } from './accounts.ts';
import type { ScryfallCard } from './cards.ts';
import { catalogTime, imagesOf, spamReason, toCard } from './cards.ts';
import type { AnyDatabase, Database, Tables } from './database.ts';
import { HTTPError } from './http.ts';
import { putInInbox } from './reviews.ts';

// When the site looks for reprints for the first time, all of them are new to
// it, and it takes the ones that came out from this day on
const FIRST_DAY = '2026-09-01';

// Scryfall also adds printings that came out long ago, which nobody is waiting
// to see. This leaves enough time for the ones that people only find in
// products weeks after they came out
const OLDEST_MS = 365 * 24 * 60 * 60 * 1000;

// frame effects that come from how a card was decorated. The others, such as
// the crown of a legendary card, come from what the card is
const DECORATIONS = new Set([
    'etched',
    'extendedart',
    'fullart',
    'inverted',
    'shatteredglass',
    'showcase',
]);

// what a printing looks like apart from its art
const lookOf = (card: ScryfallCard) => {
    const decorations = (card.frame_effects ?? []).filter((effect) => {
        return DECORATIONS.has(effect);
    });
    return [
        card.border_color,
        card.frame,
        card.full_art === true ? 'full' : '',
        card.textless === true ? 'textless' : '',
        ...decorations.sort(),
    ].join(' ');
};

// A reversible card has the same card on each of its sides, and its name
// repeats the name of that card
const cardName = (card: ScryfallCard) => {
    const names = card.name.split(' // ');
    const length = names.findIndex((_, start) => {
        return (
            start > 0 &&
            names.every((name, index) => {
                return name === names[index % start];
            })
        );
    });
    return card.layout === 'reversible_card' && length > 0
        ? names.slice(0, length).join(' // ')
        : card.name;
};

type Printing = {
    arts: string[];
    card: ScryfallCard;
    id: string;
    look: string;
    name: string;
    released: string;
};

// Null for what is not a card to hold, and for a printing without a picture,
// which is looked at again once it has one
const toPrinting = (card: ScryfallCard): Printing | null => {
    const name = cardName(card);
    if (
        card.id === undefined ||
        card.digital === true ||
        card.oversized === true ||
        ['missing', 'placeholder'].includes(card.image_status ?? '') ||
        imagesOf(card).front === null ||
        spamReason({ ...card, name }) !== null
    ) {
        return null;
    }
    return {
        arts: [card, ...(card.card_faces ?? [])].flatMap((face) => {
            return face.illustration_id ?? [];
        }),
        card,
        id: card.id,
        look: lookOf(card),
        name,
        released: card.released_at ?? '',
    };
};

const byCollectorNumber = new Intl.Collator('en', { numeric: true });

const compareReleases = (a: Printing, b: Printing) => {
    return (
        a.released.localeCompare(b.released) ||
        a.card.set.localeCompare(b.card.set) ||
        byCollectorNumber.compare(
            a.card.collector_number ?? '',
            b.card.collector_number ?? '',
        )
    );
};

// Finds the reprints in a file of every printing. The printings that the site
// has seen before tell which art and looks each card already had
export class ReprintFinder {
    private readonly fresh: Printing[] = [];

    // the art and the looks that each card has had
    private readonly had = new Set<string>();

    private readonly seen: ReadonlySet<string>;

    private readonly since: string;

    private readonly unseen: string[] = [];

    private constructor(seen: ReadonlySet<string>, now: Date) {
        this.seen = seen;
        this.since =
            seen.size === 0
                ? FIRST_DAY
                : new Date(now.getTime() - OLDEST_MS).toISOString();
    }

    public static readonly start = async (
        database: AnyDatabase,
        now = new Date(),
    ) => {
        const rows = await database
            .selectFrom('printings')
            .select('id')
            .execute();
        return new ReprintFinder(
            new Set(
                rows.map((row) => {
                    return row.id;
                }),
            ),
            now,
        );
    };

    public readonly see = (card: ScryfallCard) => {
        const printing = toPrinting(card);
        if (printing === null) {
            return;
        }
        const seen = this.seen.has(printing.id);
        if (!seen) {
            this.unseen.push(printing.id);
        }
        if (seen || printing.released < this.since) {
            this.compare(printing);
        } else {
            this.fresh.push(printing);
        }
    };

    // Called after every printing has been seen. Returns how many reprints
    // there are
    public readonly store = async (transaction: Transaction<Tables>) => {
        const BATCH = 20000;
        for (let start = 0; start < this.unseen.length; start += BATCH) {
            const ids = this.unseen.slice(start, start + BATCH);
            await sql`
                insert into printings (id) select unnest(${ids}::text[])
                on conflict do nothing
            `.execute(transaction);
        }
        const found = this.find();
        const known = await transaction
            .selectFrom('cards')
            .select('name')
            .where(
                'name',
                '=',
                sql<string>`any(${found.map((row) => {
                    return row.card_name;
                })})`,
            )
            .execute();
        const names = new Set(
            known.map((card) => {
                return card.name;
            }),
        );
        const rows = found.filter((row) => {
            return names.has(row.card_name);
        });
        const ROWS = 500;
        for (let start = 0; start < rows.length; start += ROWS) {
            await transaction
                .insertInto('reprints')
                .values(rows.slice(start, start + ROWS))
                .onConflict((conflict) => {
                    return conflict.column('id').doNothing();
                })
                .execute();
        }
        return rows.length;
    };

    // What a printing has that its card did not have before, or null. From then
    // on the card has it
    private readonly compare = ({ arts, look, name }: Printing) => {
        const isNew = (key: string) => {
            const before = this.had.size;
            this.had.add(`${name}\n${key}`);
            return this.had.size > before;
        };
        const newArt = arts.map(isNew).includes(true);
        const newLook = isNew(look);
        if (newArt) {
            return 'New art';
        }
        return newLook ? 'New look' : null;
    };

    // Several printings can come out together with the same new art, and only
    // the first one of them has it as something new
    private readonly find = () => {
        // nothing had been seen before the first time, so there is no telling
        // when these came
        const arrivedAt = this.seen.size === 0 ? null : new Date();
        return this.fresh
            .sort(compareReleases)
            .flatMap((printing): Array<Insertable<Tables['reprints']>> => {
                const reason = this.compare(printing);
                const { card, id, name, released } = printing;
                // the first printing of a card is a new card, and so are the
                // other versions that come out with it
                if (reason === null || card.reprint !== true) {
                    return [];
                }
                return [
                    {
                        ...imagesOf(card),
                        arrived_at: arrivedAt,
                        card_name: name,
                        id,
                        reason,
                        released_at: released,
                        set_name: card.set_name,
                        url: card.scryfall_uri,
                    },
                ];
            });
    };
}

const waitingReprints = (database: AnyDatabase, user: UserRow) => {
    return database
        .selectFrom('reprints')
        .leftJoin('reprint_reviews', (join) => {
            return join
                .onRef('reprint_reviews.reprint_id', '=', 'reprints.id')
                .on('reprint_reviews.user_id', '=', user.id);
        })
        .where('reprint_reviews.user_id', 'is', null)
        .where((eb) => {
            const arrived = eb('arrived_at', '>=', user.inbox_start);
            return user.has_first_reprints
                ? eb.or([arrived, eb('arrived_at', 'is', null)])
                : arrived;
        });
};

export const countReprints = async (database: AnyDatabase, user: UserRow) => {
    const { count } = await waitingReprints(database, user)
        .select(sql<number>`count(*)::int`.as('count'))
        .executeTakeFirstOrThrow();
    return count;
};

// as many as can be dismissed in one step
export const MOST_REPRINTS = 5000;

// the newest ones first, so that they are not below everything that has not
// been dismissed
export const listReprints = async (
    database: Database,
    user: UserRow,
): Promise<Reprint[]> => {
    const catalogAt = await catalogTime(database);
    const rows = await waitingReprints(database, user)
        .innerJoin('cards', 'cards.name', 'reprints.card_name')
        .selectAll('cards')
        .select([
            'reprints.back',
            'reprints.front',
            'reprints.id',
            'reprints.reason',
            'reprints.set_name',
            'reprints.url',
        ])
        .orderBy(sql`arrived_at desc nulls last`)
        .orderBy('released_at', 'desc')
        .orderBy('reprints.set_name')
        .orderBy('cards.name')
        .orderBy('reprints.id')
        .limit(MOST_REPRINTS)
        .execute();
    return rows.map((row) => {
        return { ...toCard(row, catalogAt), id: row.id, reason: row.reason };
    });
};

// Returns the ones that were still waiting. The others were reviewed on another
// device
const review = async (database: AnyDatabase, user: UserRow, ids: string[]) => {
    const reviewed = await database
        .insertInto('reprint_reviews')
        .columns(['reprint_id', 'user_id'])
        .expression((eb) => {
            return (
                eb
                    .selectFrom('reprints')
                    .select(['id', sql<number>`${user.id}::integer`.as('user')])
                    .where('id', '=', sql<string>`any(${ids})`)
                    // always in the same order, so that two requests do not
                    // wait for each other
                    .orderBy('id')
            );
        })
        .onConflict((conflict) => {
            return conflict.columns(['user_id', 'reprint_id']).doNothing();
        })
        .returning('reprint_id')
        .execute();
    return reviewed.map((row) => {
        return row.reprint_id;
    });
};

export const dismissReprints = async (
    database: Database,
    user: UserRow,
    ids: string[],
) => {
    return review(database, user, ids);
};

// Puts the cards in the inbox with the pictures of their reprints. Returns the
// ones that were not there yet
export const moveReprints = async (
    database: Database,
    user: UserRow,
    ids: string[],
) => {
    return database.transaction().execute(async (transaction) => {
        const reprints = await transaction
            .selectFrom('reprints')
            .select(['card_name', 'id'])
            .where('id', '=', sql<string>`any(${ids})`)
            .orderBy('id')
            .execute();
        if (reprints.length !== new Set(ids).size) {
            throw new HTTPError(404, 'One of those reprints does not exist.');
        }
        await review(transaction, user, ids);
        return putInInbox(
            transaction,
            user,
            new Map(
                reprints.map((reprint) => {
                    return [reprint.card_name, reprint.id];
                }),
            ),
        );
    });
};

// Brings reprints back. The cards that moving them put in the inbox leave it
// again, unless they have been reviewed there
export const undoReprints = async (
    database: Database,
    user: UserRow,
    ids: string[],
    added: Added[],
) => {
    await database.transaction().execute(async (transaction) => {
        await transaction
            .deleteFrom('reprint_reviews')
            .where('user_id', '=', user.id)
            .where('reprint_id', '=', sql<string>`any(${ids})`)
            .execute();
        for (const outcome of ['dismissed', 'filed', null] as const) {
            const names = added
                .filter((card) => {
                    return card.outcome === outcome;
                })
                .map((card) => {
                    return card.name;
                })
                .sort();
            await transaction
                .updateTable('reviews')
                .set({
                    added_at: null,
                    moved: false,
                    outcome,
                    reprint_id: null,
                })
                .where('user_id', '=', user.id)
                .where('card_name', '=', sql<string>`any(${names})`)
                .where('reprint_id', '=', sql<string>`any(${ids})`)
                .where('outcome', 'is', null)
                .execute();
        }
    });
};
