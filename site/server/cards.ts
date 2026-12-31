import { Readable } from 'node:stream';
import type { ReadableStream } from 'node:stream/web';
import { createInterface } from 'node:readline';
import { createGunzip } from 'node:zlib';
import type { Insertable, Selectable } from 'kysely';
import { sql } from 'kysely';
import { z } from 'zod';
import { editDistance, normalizeName } from '../shared/cardNames.ts';
import type { Card, MatchResult } from '../shared/types.ts';
import { COLORS } from '../shared/types.ts';
import type { AnyDatabase, Database, Tables } from './database.ts';

type CardRow = Selectable<Tables['cards']>;

const imagesSchema = z.object({ grid: z.string() }).optional();

const faceSchema = z.object({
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
    frame_effects: z.array(z.string()).optional(),
    image_status: z.string().optional(),
    image_uris: imagesSchema,
    lang: z.string().optional(),
    layout: z.string(),
    legalities: z.record(z.string(), z.string()).optional(),
    mana_cost: z.string().optional(),
    name: z.string().min(1),
    oracle_text: z.string().optional(),
    promo_types: z.array(z.string()).optional(),
    released_at: z.string().optional(),
    scryfall_uri: z.string(),
    set: z.string(),
    set_name: z.string(),
    set_type: z.string(),
    type_line: z.string().optional(),
});

export type ScryfallCard = z.infer<typeof scryfallCardSchema>;

// Objects in the daily file that are not cards anybody could put in a deck. A
// reversible card is a second object for a card that is also in the file under
// its usual name
const NOT_CARDS = new Set([
    'art_series',
    'double_faced_token',
    'emblem',
    'front_card',
    'reversible_card',
    'token',
]);

const PLAYTEST_SETS = new Set(['ounk', 'unk']);

const isPlaytest = (card: ScryfallCard) => {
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
    const oneImage = card.image_uris !== undefined;
    return {
        back: oneImage ? null : (faces[1]?.image_uris?.grid ?? null),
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
        front: card.image_uris?.grid ?? faces[0]?.image_uris?.grid ?? null,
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
const CATALOG_KEY = 'catalog_updated_at';
// when the site last read the file successfully
const REFRESHED_KEY = 'catalog_refreshed_at';

const readSetting = async (database: AnyDatabase, key: string) => {
    const row = await database
        .selectFrom('settings')
        .select('value')
        .where('key', '=', key)
        .executeTakeFirst();
    return row === undefined ? null : new Date(row.value);
};

const writeSetting = async (database: AnyDatabase, key: string, at: Date) => {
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

const HEADERS = {
    Accept: '*/*',
    'User-Agent': 'mtg-spoiler-notifier-site/1.0',
};

const BULK_URL = 'https://api.scryfall.com/bulk-data/default_cards';

// far fewer cards than Scryfall has means that the download was cut short, and
// using it would mark every missing card as gone
const FEWEST_CARDS = 25000;

// Several objects can share a name, such as a playtest card named after a card
// that is printed later. The lowest rank is the one people mean
const rank = (card: ScryfallCard) => {
    if (['planar', 'scheme', 'vanguard'].includes(card.layout)) {
        return 2;
    }
    return isPlaytest(card) || card.set_type === 'memorabilia' ? 1 : 0;
};

const SPECIAL_SETS = new Set(['masterpiece', 'memorabilia', 'promo']);
const SPECIAL_FRAMES = new Set([
    'etched',
    'extendedart',
    'inverted',
    'showcase',
]);

// a decorated or promotional version of a card
const isSpecial = (card: ScryfallCard) => {
    return (
        SPECIAL_SETS.has(card.set_type) ||
        card.border_color === 'borderless' ||
        (card.promo_types ?? []).includes('boosterfun') ||
        (card.frame_effects ?? []).some((effect) => {
            return SPECIAL_FRAMES.has(effect);
        })
    );
};

// a printing that nobody could hold and read in English, or that has no picture
const isUnsuitable = (card: ScryfallCard) => {
    return (
        card.digital === true ||
        (card.lang ?? 'en') !== 'en' ||
        ['missing', 'placeholder'].includes(card.image_status ?? '')
    );
};

// How far a printing is from being the one to show for its card. An ordinary
// printing beats a special one, any printing beats a Universes Beyond one, and
// an unsuitable one is used only when there is nothing else
const printingRank = (card: ScryfallCard) => {
    return (
        (isUnsuitable(card) ? 4 : 0) +
        ((card.promo_types ?? []).includes('universesbeyond') ? 2 : 0) +
        (isSpecial(card) ? 1 : 0)
    );
};

const byCollectorNumber = new Intl.Collator('en', { numeric: true });

// Negative when the first object is the better one to show for a name. Among
// equally good printings that is the oldest, which has the original art
const comparePrintings = (a: ScryfallCard, b: ScryfallCard) => {
    return (
        rank(a) - rank(b) ||
        printingRank(a) - printingRank(b) ||
        // a printing without a date sorts after all of the dated ones
        (a.released_at ?? '9999').localeCompare(b.released_at ?? '9999') ||
        byCollectorNumber.compare(
            a.collector_number ?? '',
            b.collector_number ?? '',
        )
    );
};

// Reads one card for each name from a file that has every printing
export const readCatalog = async (lines: AsyncIterable<string>) => {
    const best = new Map<string, ScryfallCard>();
    let unreadable = 0;
    for await (const line of lines) {
        const text = line.trim().replace(/,$/, '');
        if (!text.startsWith('{')) {
            continue;
        }
        const parsed = scryfallCardSchema.safeParse(JSON.parse(text));
        if (!parsed.success) {
            unreadable += 1;
            continue;
        }
        const card = parsed.data;
        if (NOT_CARDS.has(card.layout)) {
            continue;
        }
        const current = best.get(card.name);
        if (current === undefined || comparePrintings(card, current) < 0) {
            best.set(card.name, card);
        }
    }
    return { cards: [...best.values()], unreadable };
};

// Downloads Scryfall's daily file of every printing of every card
export const refreshCatalog = async (
    database: Database,
    fewestCards = FEWEST_CARDS,
) => {
    const about = await fetch(BULK_URL, { headers: HEADERS });
    if (!about.ok) {
        throw new Error(`Scryfall answered with status code ${about.status}.`);
    }
    const { jsonl_download_uri: downloadURL, updated_at: updatedAt } = z
        .object({ jsonl_download_uri: z.string(), updated_at: z.string() })
        .parse(await about.json());
    const file = await fetch(downloadURL, { headers: HEADERS });
    if (!file.ok || file.body === null) {
        throw new Error(`The card file answered with ${file.status}.`);
    }
    const { cards, unreadable } = await readCatalog(
        createInterface({
            crlfDelay: Infinity,
            input: Readable.fromWeb(file.body as ReadableStream).pipe(
                createGunzip(),
            ),
        }),
    );
    if (cards.length < fewestCards) {
        throw new Error(
            `The card file has only ${cards.length} cards, so it was not used.`,
        );
    }
    const catalogAt = new Date(updatedAt);
    await database.transaction().execute(async (transaction) => {
        await saveCards(
            transaction,
            cards.map((card) => {
                return toRow(card, catalogAt);
            }),
        );
        await writeSetting(transaction, CATALOG_KEY, catalogAt);
        await writeSetting(transaction, REFRESHED_KEY, new Date());
    });
    return { count: cards.length, unreadable };
};

export const catalogIsStale = async (database: Database, now: Date) => {
    const refreshedAt = await readSetting(database, REFRESHED_KEY);
    const DAY_MS = 24 * 60 * 60 * 1000;
    return (
        refreshedAt === null || now.getTime() - refreshedAt.getTime() > DAY_MS
    );
};
