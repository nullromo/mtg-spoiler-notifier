// Reads Scryfall's file of every printing, and writes down the cards that the
// video needs: the details of the cards in the sample decks and the inbox, and
// the cards that fall into a pile in the intro
import {
    createReadStream,
    createWriteStream,
    existsSync,
    mkdirSync,
    writeFileSync,
} from 'node:fs';
import path from 'node:path';
import { createInterface } from 'node:readline';
import { Readable } from 'node:stream';
import type { ReadableStream } from 'node:stream/web';
import { pipeline } from 'node:stream/promises';
import { createGunzip } from 'node:zlib';
import { readCatalog } from '../site/server/cards.ts';
import type { IntroCard } from './data/decks.ts';
import { neededNames } from './data/decks.ts';

const BULK_URL = 'https://api.scryfall.com/bulk-data/default-cards';
const HEADERS = {
    Accept: 'application/json;q=0.9,*/*;q=0.8',
    'User-Agent': 'SpoilerpileDemoVideo/1.0',
};
const SETS = 10;

type Face = { image_uris?: { grid?: string } };

// what the intro needs to know about a printing
type Printing = Face & {
    border_color: string;
    card_faces?: Face[];
    digital: boolean;
    frame_effects?: string[];
    full_art: boolean;
    lang: string;
    name: string;
    prices: { usd: string | null };
    promo: boolean;
    promo_types?: string[];
    released_at: string;
    set: string;
    set_name: string;
    set_type: string;
    type_line?: string;
};

const DECORATED = new Set(['etched', 'extendedart', 'inverted', 'showcase']);

// The version of a card that ordinary packs have: no special frame, art, or
// foil. Sets from other universes mark every card with the promo type below
const isBasePrinting = (card: Printing) => {
    return (
        card.border_color === 'black' &&
        !card.full_art &&
        !card.promo &&
        (card.frame_effects ?? []).every((effect) => {
            return !DECORATED.has(effect);
        }) &&
        (card.promo_types ?? []).every((type) => {
            return type === 'universesbeyond';
        })
    );
};

const priceOf = (card: Printing) => {
    return Number(card.prices.usd ?? 0);
};

const isLand = (card: Printing) => {
    return /\bLand\b/.test(card.type_line ?? '');
};

const dearest = (cards: Printing[]) => {
    return cards.reduce<Printing | null>((best, card) => {
        return best === null || priceOf(card) > priceOf(best) ? card : best;
    }, null);
};

// The most expensive card from each of the newest sets. If none of them is a
// land, the set with the most expensive land shows that instead
const pickIntro = (printings: Printing[], today: string): IntroCard[] => {
    const bySet = Map.groupBy(printings, (card) => {
        return card.set;
    });
    const newest = [...bySet.values()]
        .sort((a, b) => {
            return (b[0]?.released_at ?? '').localeCompare(
                a[0]?.released_at ?? '',
            );
        })
        .filter((cards) => {
            return (cards[0]?.released_at ?? '9999') <= today;
        })
        .slice(0, SETS);
    const picked = newest.map((cards) => {
        return dearest(cards);
    });
    if (
        !picked.some((card) => {
            return card !== null && isLand(card);
        })
    ) {
        const land = dearest(newest.flat().filter(isLand));
        const place = newest.findIndex((cards) => {
            return cards[0]?.set === land?.set;
        });
        picked[place] = land;
    }
    return picked
        .filter((card) => {
            return card !== null;
        })
        .sort((a, b) => {
            return priceOf(a) - priceOf(b);
        })
        .map((card) => {
            const image =
                card.image_uris?.grid ?? card.card_faces?.[0]?.image_uris?.grid;
            if (image === undefined) {
                throw new Error(`${card.name} has no picture.`);
            }
            return {
                image,
                name: card.name,
                price: priceOf(card),
                set: card.set_name,
            };
        });
};

const download = async (file: string) => {
    const about = await fetch(BULK_URL, { headers: HEADERS });
    if (!about.ok) {
        throw new Error(`Scryfall answered with status code ${about.status}.`);
    }
    const { jsonl_download_uri: url } = (await about.json()) as {
        jsonl_download_uri: string;
    };
    const answer = await fetch(url, { headers: HEADERS });
    if (!answer.ok || answer.body === null) {
        throw new Error(`The card file answered with ${answer.status}.`);
    }
    await pipeline(
        Readable.fromWeb(answer.body as ReadableStream),
        createWriteStream(file),
    );
};

const today = new Date().toISOString().slice(0, 10);
const cache = path.join(import.meta.dirname, '.cache');
mkdirSync(cache, { recursive: true });
const file = path.join(cache, `printings-${today}.jsonl.gz`);
if (!existsSync(file)) {
    console.log('Downloading every printing from Scryfall...');
    await download(file);
}

const needed = neededNames();
const printings: Printing[] = [];
const neededLines = async function* () {
    const lines = createInterface({
        crlfDelay: Infinity,
        input: createReadStream(file).pipe(createGunzip()),
    });
    for await (const line of lines) {
        const text = line.trim().replace(/,$/, '');
        if (!text.startsWith('{')) {
            continue;
        }
        const card = JSON.parse(text) as Printing;
        if (
            ['core', 'expansion'].includes(card.set_type) &&
            !card.digital &&
            card.lang === 'en' &&
            isBasePrinting(card)
        ) {
            printings.push(card);
        }
        if (needed.has(card.name)) {
            yield text;
        }
    }
};

const { cards } = await readCatalog(neededLines());
const found = new Set(
    cards.map((card) => {
        return card.name;
    }),
);
const missing = [...needed].filter((name) => {
    return (
        !found.has(name) &&
        !cards.some((card) => {
            return card.name.startsWith(`${name} // `);
        })
    );
});
if (missing.length > 0) {
    throw new Error(`Scryfall does not have: ${missing.join(', ')}`);
}

const data = path.join(import.meta.dirname, 'data');
// one card on each line, with only the bans out of all the legalities
const rows = cards
    .map((card) => {
        const bans = Object.entries(card.legalities ?? {}).filter(
            ([, legality]) => {
                return legality === 'banned';
            },
        );
        return { ...card, legalities: Object.fromEntries(bans) };
    })
    .sort((a, b) => {
        return a.name.localeCompare(b.name);
    })
    .map((card) => {
        return JSON.stringify(card);
    });
writeFileSync(path.join(data, 'cards.json'), `[\n${rows.join(',\n')}\n]\n`);
const intro = pickIntro(printings, today);
writeFileSync(
    path.join(data, 'intro.json'),
    `${JSON.stringify(intro, null, 4)}\n`,
);
console.log(`Wrote ${cards.length} cards for the decks and the inbox.`);
console.log('The intro has:');
intro.forEach((card) => {
    console.log(`- ${card.name} (${card.set}), $${card.price.toFixed(2)}`);
});
