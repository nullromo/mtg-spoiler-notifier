import type { Insertable, Selectable } from 'kysely';
import { sql } from 'kysely';
import { z } from 'zod';
import { editDistance, normalizeName } from '../shared/cardNames.ts';
import type { Card, MatchResult } from '../shared/types.ts';
import { COLORS } from '../shared/types.ts';
import type { AnyDatabase, Tables } from './database.ts';

type CardRow = Selectable<Tables['cards']>;

const imagesSchema = z.object({ grid: z.string() }).optional();

const faceSchema = z.object({
    illustration_id: z.string().optional(),
    image_uris: imagesSchema,
    mana_cost: z.string().optional(),
    name: z.string(),
    oracle_text: z.string().optional(),
    type_line: z.string().optional(),
});

// The parts of Scryfall's card object that the site uses. Both the daily file
// and the notifier's deliveries contain cards in this shape
export const scryfallCardSchema = z.object({
    border_color: z.string().optional(),
    card_faces: z.array(faceSchema).optional(),
    cmc: z.number().optional(),
    collector_number: z.string().optional(),
    color_identity: z.array(z.enum(COLORS)),
    digital: z.boolean().optional(),
    frame: z.string().optional(),
    frame_effects: z.array(z.string()).optional(),
    full_art: z.boolean().optional(),
    id: z.string().optional(),
    illustration_id: z.string().optional(),
    image_status: z.string().optional(),
    image_uris: imagesSchema,
    lang: z.string().optional(),
    layout: z.string(),
    // only the formats that ban the card, because the site keeps many cards in
    // memory while it reads the daily file
    legalities: z
        .record(z.string(), z.string())
        .transform((legalities) => {
            return Object.fromEntries(
                Object.entries(legalities).filter(([, legality]) => {
                    return legality === 'banned';
                }),
            );
        })
        .optional(),
    mana_cost: z.string().optional(),
    name: z.string().min(1),
    oracle_text: z.string().optional(),
    oversized: z.boolean().optional(),
    promo_types: z.array(z.string()).optional(),
    released_at: z.string().optional(),
    reprint: z.boolean().optional(),
    scryfall_uri: z.string(),
    set: z.string(),
    set_name: z.string(),
    set_type: z.string(),
    textless: z.boolean().optional(),
    type_line: z.string().optional(),
});

export type ScryfallCard = z.infer<typeof scryfallCardSchema>;

const PLAYTEST_SETS = new Set(['ounk', 'unk']);

export const isPlaytest = (card: ScryfallCard) => {
    return (
        PLAYTEST_SETS.has(card.set) ||
        (card.promo_types ?? []).includes('playtest')
    );
};

// Why a card belongs in spam, or null for the inbox. Only kinds that can be
// recognized with certainty are listed, because a real card that ends up in
// spam can be missed
export const spamReason = (card: ScryfallCard) => {
    if (card.layout === 'planar') {
        return 'Planechase card';
    }
    if (isPlaytest(card)) {
        return 'Playtest card';
    }
    if (card.set_type === 'alchemy') {
        return 'Alchemy card';
    }
    const names = card.name.split(' // ');
    const placeholder = names.every((name) => {
        return /^["\u201c].*["\u201d]$/.test(name);
    });
    if (placeholder) {
        return 'Placeholder name';
    }
    // a promo of a card that also exists with one side
    return names.length > 1 && new Set(names).size === 1
        ? 'Same card on both sides'
        : null;
};

// a card with one picture for all of its faces has no back
export const imagesOf = (card: ScryfallCard) => {
    const [front, back] = card.card_faces ?? [];
    return card.image_uris === undefined
        ? {
              back: back?.image_uris?.grid ?? null,
              front: front?.image_uris?.grid ?? null,
          }
        : { back: null, front: card.image_uris.grid };
};

export const toRow = (
    card: ScryfallCard,
    seenAt: Date,
): Insertable<Tables['cards']> => {
    const faces = card.card_faces ?? [];
    const join = (read: (face: z.infer<typeof faceSchema>) => string) => {
        return faces
            .map(read)
            .filter((text) => {
                return text !== '';
            })
            .join(' // ');
    };
    return {
        ...imagesOf(card),
        banned_in: Object.entries(card.legalities ?? {})
            .filter(([, legality]) => {
                return legality === 'banned';
            })
            .map(([format]) => {
                return format;
            }),
        colors: card.color_identity,
        cost:
            card.mana_cost ??
            join((face) => {
                return face.mana_cost ?? '';
            }),
        face_names: faces.map((face) => {
            return normalizeName(face.name);
        }),
        mana_value: card.cmc ?? 0,
        name: card.name,
        search_name: normalizeName(card.name),
        seen_at: seenAt,
        set_name: card.set_name,
        text:
            card.oracle_text ??
            join((face) => {
                return face.oracle_text ?? '';
            }),
        type_line:
            card.type_line ??
            join((face) => {
                return face.type_line ?? '';
            }),
        url: card.scryfall_uri,
    };
};

// Scryfall made the daily file at this time, so a card seen earlier than this
// was not in it
export const CATALOG_KEY = 'catalog_updated_at';

export const readSetting = async (database: AnyDatabase, key: string) => {
    const row = await database
        .selectFrom('settings')
        .select('value')
        .where('key', '=', key)
        .executeTakeFirst();
    return row === undefined ? null : new Date(row.value);
};

export const writeSetting = async (
    database: AnyDatabase,
    key: string,
    at: Date,
) => {
    await database
        .insertInto('settings')
        .values({ key, value: at.toISOString() })
        .onConflict((conflict) => {
            return conflict
                .column('key')
                .doUpdateSet({ value: at.toISOString() });
        })
        .execute();
};

export const toCard = (row: CardRow, catalogAt: Date | null): Card => {
    return {
        back: row.back,
        banned: row.banned_in,
        colors: row.colors,
        cost: row.cost,
        front: row.front,
        gone: catalogAt !== null && row.seen_at < catalogAt,
        manaValue: row.mana_value,
        name: row.name,
        set: row.set_name,
        text: row.text,
        typeLine: row.type_line,
        url: row.url,
    };
};

export const catalogTime = async (database: AnyDatabase) => {
    return readSetting(database, CATALOG_KEY);
};

export const getCards = async (database: AnyDatabase, names: string[]) => {
    if (names.length === 0) {
        return [];
    }
    const catalogAt = await catalogTime(database);
    const rows = await database
        .selectFrom('cards')
        .selectAll()
        .where('name', '=', sql<string>`any(${names})`)
        .execute();
    return rows.map((row) => {
        return toCard(row, catalogAt);
    });
};

export const saveCards = async (
    database: AnyDatabase,
    rows: Array<Insertable<Tables['cards']>>,
) => {
    const BATCH = 500;
    for (let start = 0; start < rows.length; start += BATCH) {
        await database
            .insertInto('cards')
            .values(rows.slice(start, start + BATCH))
            .onConflict((conflict) => {
                return conflict.column('name').doUpdateSet((eb) => {
                    return {
                        back: eb.ref('excluded.back'),
                        banned_in: eb.ref('excluded.banned_in'),
                        colors: eb.ref('excluded.colors'),
                        cost: eb.ref('excluded.cost'),
                        face_names: eb.ref('excluded.face_names'),
                        front: eb.ref('excluded.front'),
                        mana_value: eb.ref('excluded.mana_value'),
                        search_name: eb.ref('excluded.search_name'),
                        seen_at: sql<Date>`greatest(cards.seen_at, excluded.seen_at)`,
                        set_name: eb.ref('excluded.set_name'),
                        text: eb.ref('excluded.text'),
                        type_line: eb.ref('excluded.type_line'),
                        url: eb.ref('excluded.url'),
                    };
                });
            })
            .execute();
    }
};

// each word is looked for in every card, and no card needs more to be found
const MOST_WORDS = 10;

export const searchCards = async (database: AnyDatabase, query: string) => {
    const wanted = normalizeName(query);
    if (wanted === '') {
        return [];
    }
    const catalogAt = await catalogTime(database);
    // part of every word is enough, so "rhys stu" finds "Rhystic Study"
    const words = [...new Set(wanted.split(' '))].slice(0, MOST_WORDS);
    const patterns = words.map((word) => {
        return `%${word.replace(/[\\%_]/g, '\\$&')}%`;
    });
    const rows = await database
        .selectFrom('cards')
        .selectAll()
        .where('search_name', 'like', sql<string>`all(${patterns})`)
        .orderBy(sql`search_name = ${wanted}`, 'desc')
        .orderBy(sql`starts_with(search_name, ${wanted})`, 'desc')
        .orderBy(sql`strpos(search_name, ${wanted}) > 0`, 'desc')
        .orderBy(sql`length(search_name)`)
        .orderBy('search_name')
        .limit(40)
        .execute();
    return rows.map((row) => {
        return toCard(row, catalogAt);
    });
};

// Finds the card each name means. The full name wins over the name of one
// face, so a card called "Fire" is not confused with "Fire // Ice"
export const resolveNames = async (database: AnyDatabase, names: string[]) => {
    const wanted = [...new Set(names.map(normalizeName))];
    const rows =
        wanted.length === 0
            ? []
            : await database
                  .selectFrom('cards')
                  .select(['name', 'search_name', 'face_names'])
                  .where((eb) => {
                      return eb.or([
                          eb('search_name', '=', sql<string>`any(${wanted})`),
                          eb('face_names', '&&', sql<string[]>`${wanted}`),
                      ]);
                  })
                  .orderBy('name')
                  .execute();
    const full = new Map<string, string>();
    const face = new Map<string, string>();
    const exact = new Set<string>();
    rows.forEach((row) => {
        exact.add(row.name);
        if (!full.has(row.search_name)) {
            full.set(row.search_name, row.name);
        }
        row.face_names.forEach((name) => {
            if (!face.has(name)) {
                face.set(name, row.name);
            }
        });
    });
    return new Map(
        names.map((name): [string, string | null] => {
            if (exact.has(name)) {
                return [name, name];
            }
            const key = normalizeName(name);
            return [name, full.get(key) ?? face.get(key) ?? null];
        }),
    );
};

// The card a misspelled name most likely means. Text that only mentions a card
// gets no suggestion, because taking it would replace what somebody wrote
const suggestName = async (database: AnyDatabase, name: string) => {
    const key = normalizeName(name);
    const similar = await database
        .selectFrom('cards')
        .select(['name', 'search_name'])
        .where(sql<boolean>`search_name % ${key}`)
        .orderBy(sql`similarity(search_name, ${key})`, 'desc')
        .orderBy('name')
        .limit(5)
        .execute();
    const furthest = Math.max(1, Math.floor(key.length / 5));
    const closest = similar
        .map((card) => {
            return {
                distance: editDistance(key, card.search_name),
                name: card.name,
            };
        })
        .filter((card) => {
            return card.distance <= furthest;
        })
        .sort((a, b) => {
            return a.distance - b.distance;
        })[0];
    if (closest !== undefined) {
        return closest.name;
    }
    // the first part of a longer name, such as "Slinn Voda", if there is only
    // one card that it can be
    const longer = await database
        .selectFrom('cards')
        .select('name')
        .where(sql<boolean>`starts_with(search_name, ${`${key} `})`)
        .limit(2)
        .execute();
    return longer.length === 1 ? (longer[0]?.name ?? null) : null;
};

// longer than the name of any card
const LONGEST_NAME = 200;
const SUGGESTING_MS = 2000;

// Each name is a separate search through every card, so a text full of names
// that are not cards runs out of time, and the rest get no suggestion
export const suggestNames = async (
    database: AnyDatabase,
    names: string[],
    budgetMS = SUGGESTING_MS,
) => {
    const deadline = performance.now() + budgetMS;
    const suggestions = new Map<string, string>();
    for (const name of new Set(names)) {
        if (performance.now() >= deadline) {
            break;
        }
        const suggestion =
            name.length > LONGEST_NAME
                ? null
                : await suggestName(database, name);
        if (suggestion !== null) {
            suggestions.set(name, suggestion);
        }
    }
    return suggestions;
};

export const matchNames = async (
    database: AnyDatabase,
    names: string[],
): Promise<MatchResult> => {
    const resolved = await resolveNames(database, names);
    const missing = names.filter((name) => {
        return resolved.get(name) === null;
    });
    const suggestions = await suggestNames(database, missing);
    const found = [
        ...new Set(
            [...resolved.values()].filter((name) => {
                return name !== null;
            }),
        ),
    ];
    return {
        cards: await getCards(database, found),
        names: Object.fromEntries(
            [...resolved].filter((entry): entry is [string, string] => {
                return entry[1] !== null;
            }),
        ),
        unmatched: [...new Set(missing)].map((text) => {
            return { suggestion: suggestions.get(text) ?? null, text };
        }),
    };
};
