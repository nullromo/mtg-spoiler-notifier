import { createInterface } from 'node:readline';
import { Readable } from 'node:stream';
import type { ReadableStream } from 'node:stream/web';
import { createGunzip } from 'node:zlib';
import { z } from 'zod';
import type { ScryfallCard } from './cards.ts';
import {
    CATALOG_KEY,
    isPlaytest,
    readSetting,
    saveCards,
    scryfallCardSchema,
    toRow,
    writeSetting,
} from './cards.ts';
import type { Database } from './database.ts';
import { ReprintFinder } from './reprints.ts';

// when the site last read the file successfully
const REFRESHED_KEY = 'catalog_refreshed_at';

const HEADERS = {
    Accept: '*/*',
    'User-Agent': 'mtg-spoiler-notifier-site/1.0',
};

const BULK_URL = 'https://api.scryfall.com/bulk-data/default_cards';

// far fewer cards than Scryfall has means that the download was cut short, and
// using it would mark every missing card as gone
const FEWEST_CARDS = 25000;

// objects in the daily file that are not cards anybody could put in a deck
const NOT_CARDS = new Set([
    'art_series',
    'double_faced_token',
    'emblem',
    'front_card',
    'token',
]);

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

// Reads one card for each name from a file that has every printing, and shows
// each printing to "visit"
export const readCatalog = async (
    lines: AsyncIterable<string>,
    visit: (card: ScryfallCard) => void = () => {
        // nobody has to look at them
    },
) => {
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
        visit(card);
        // a second object for a card that is also in the file under its usual
        // name
        if (card.layout === 'reversible_card') {
            continue;
        }
        const current = best.get(card.name);
        if (current === undefined || comparePrintings(card, current) < 0) {
            best.set(card.name, card);
        }
    }
    return { cards: [...best.values()], unreadable };
};

// Downloads Scryfall's daily file of every printing of every card, if there is
// one that the site has not read yet. Returns null if there is not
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
    const catalogAt = new Date(updatedAt);
    const last = await readSetting(database, CATALOG_KEY);
    if (
        last?.getTime() === catalogAt.getTime() &&
        (await readSetting(database, REFRESHED_KEY)) !== null
    ) {
        return null;
    }
    const finder = await ReprintFinder.start(database);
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
        finder.see,
    );
    if (cards.length < fewestCards) {
        throw new Error(
            `The card file has only ${cards.length} cards, so it was not used.`,
        );
    }
    const reprints = await database
        .transaction()
        .execute(async (transaction) => {
            // a few at a time, because all of the rows at once would take as
            // much memory again as the cards
            const BATCH = 500;
            for (let start = 0; start < cards.length; start += BATCH) {
                await saveCards(
                    transaction,
                    cards.slice(start, start + BATCH).map((card) => {
                        return toRow(card, catalogAt);
                    }),
                );
            }
            await writeSetting(transaction, CATALOG_KEY, catalogAt);
            await writeSetting(transaction, REFRESHED_KEY, new Date());
            return finder.store(transaction);
        });
    return { count: cards.length, reprints, unreadable };
};
