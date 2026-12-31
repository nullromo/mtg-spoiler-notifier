// Picks the cards that the video shows, out of Scryfall's file of every
// printing, and writes down what the site has to know about them. The intro and
// the outro have expensive cards from the newest sets, and the inbox has the
// cards that were previewed lately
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
import { readCatalog } from '../site/server/catalog.ts';
import { fits } from '../site/shared/decks.ts';
import type { Color } from '../site/shared/types.ts';
import type { Picks, ShownCard } from './data/decks.ts';
import {
    DECKS,
    DISMISSED,
    HOMES,
    MAIN_DECK,
    neededNames,
} from './data/decks.ts';

const BULK_URL = 'https://api.scryfall.com/bulk-data/default-cards';
const HEADERS = {
    Accept: 'application/json;q=0.9,*/*;q=0.8',
    'User-Agent': 'SpoilerpileDemoVideo/1.0',
};

// how many sets the intro and the outro have cards from
const SETS = 10;

// how many cards come into the inbox
const ARRIVALS = 7;

// The inbox picks from this many new cards, or more. When fewer were previewed,
// the newest sets fill it up
const FEWEST_NEW = 16;
const MOST_NEW = 40;

type Face = { image_uris?: { grid?: string } };

// what it takes to pick a printing
type Printing = Face & {
    border_color: string;
    card_faces?: Face[];
    color_identity: Color[];
    digital: boolean;
    frame_effects?: string[];
    full_art: boolean;
    image_status: string;
    image_updated_at?: string | null;
    lang: string;
    name: string;
    preview?: { previewed_at?: string };
    prices: { usd: string | null };
    promo: boolean;
    promo_types?: string[];
    released_at: string;
    reprint: boolean;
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

const byPrice = (a: Printing, b: Printing) => {
    return priceOf(a) - priceOf(b);
};

const imageOf = (card: Printing) => {
    return card.image_uris?.grid ?? card.card_faces?.[0]?.image_uris?.grid;
};

// the cards of each set, with the newest set first
const groupBySet = (printings: Printing[]) => {
    return [
        ...Map.groupBy(printings, (card) => {
            return card.set;
        }).values(),
    ].sort((a, b) => {
        return (b[0]?.released_at ?? '').localeCompare(a[0]?.released_at ?? '');
    });
};

const show = (cards: Array<Printing | null>): ShownCard[] => {
    return cards
        .filter((card) => {
            return card !== null;
        })
        .sort(byPrice)
        .map((card) => {
            const image = imageOf(card);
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

// Two cards from each of the newest sets: the most expensive one for the intro,
// and the next one for the outro. If the intro has no land, the set with the
// most expensive land shows that there instead
const pickExpensive = (printings: Printing[], today: string) => {
    const newest = groupBySet(
        printings.filter((card) => {
            return (
                ['core', 'expansion'].includes(card.set_type) &&
                card.released_at <= today &&
                isBasePrinting(card)
            );
        }),
    ).slice(0, SETS);
    const first = newest.map(dearest);
    if (
        !first.some((card) => {
            return card !== null && isLand(card);
        })
    ) {
        const land = dearest(newest.flat().filter(isLand));
        const place = newest.findIndex((cards) => {
            return cards[0]?.set === land?.set;
        });
        first[place] = land;
    }
    const taken = new Set(
        first.map((card) => {
            return card?.name;
        }),
    );
    const second = newest.map((cards) => {
        const card = dearest(
            cards.filter(({ name }) => {
                return !taken.has(name);
            }),
        );
        taken.add(card?.name);
        return card;
    });
    return { intro: show(first), outro: show(second) };
};

const seenAt = (card: Printing) => {
    return (
        card.preview?.previewed_at ?? card.image_updated_at ?? card.released_at
    );
};

// One printing of every card that was previewed lately: the newest cards out of
// the sets that are not out yet, and after those the ones from the newest sets
const pickNew = (printings: Printing[], today: string, taken: Set<string>) => {
    const fresh = printings.filter((card) => {
        return (
            ['commander', 'core', 'expansion'].includes(card.set_type) &&
            !card.reprint &&
            !taken.has(card.name)
        );
    });
    // the most expensive printing says how wanted a card is
    const once = (cards: Printing[]) => {
        return [
            ...Map.groupBy(cards, (card) => {
                return card.name;
            }).values(),
        ]
            .map(dearest)
            .filter((card) => {
                return card !== null;
            });
    };
    const isOut = (card: Printing) => {
        return card.released_at <= today;
    };
    const picked = once(
        fresh.filter((card) => {
            return !isOut(card);
        }),
    )
        .sort((a, b) => {
            return seenAt(b).localeCompare(seenAt(a));
        })
        .slice(0, MOST_NEW);
    for (const cards of groupBySet(fresh.filter(isOut))) {
        if (picked.length >= FEWEST_NEW && picked.some(canBeStar)) {
            break;
        }
        picked.push(...once(cards).sort(byPrice).slice(-FEWEST_NEW));
    }
    return picked;
};

const colorsOf = (name: string) => {
    return (
        DECKS.find((deck) => {
            return deck.name === name;
        })?.colors ?? []
    );
};

const isCreature = (card: Printing) => {
    return /\bCreature\b/.test(card.type_line?.split(' // ')[0] ?? '');
};

// The star is filed under the main deck, and then dragged to its creatures
const canBeStar = (card: Printing) => {
    return (
        isCreature(card) &&
        card.color_identity.length > 0 &&
        fits(card.color_identity, colorsOf(MAIN_DECK))
    );
};

// Takes the most expensive card of every set, and then the next one of every
// set
const takeTurns = (cards: Printing[]) => {
    const sets = groupBySet(cards).map((group) => {
        return group.sort(byPrice).reverse();
    });
    const rounds = Math.max(
        0,
        ...sets.map((group) => {
            return group.length;
        }),
    );
    return Array.from({ length: rounds }, (_, round) => {
        return sets.flatMap((group) => {
            return group[round] ?? [];
        });
    }).flat();
};

// Cards that no shop sells yet come last. Scryfall can have those with a
// picture in another language, and does not say so
const mixSets = (cards: Printing[], count: number) => {
    const { priced = [], unpriced = [] } = Object.groupBy(cards, (card) => {
        return priceOf(card) > 0 ? 'priced' : 'unpriced';
    });
    return [...takeTurns(priced), ...takeTurns(unpriced)].slice(0, count);
};

const namesOf = (cards: Printing[]) => {
    return cards.map((card) => {
        return card.name;
    });
};

const pickSpoilers = (
    fresh: Printing[],
): Pick<Picks, 'arrivals' | 'candidates' | 'filedUnder'> => {
    const star = dearest(fresh.filter(canBeStar));
    if (star === null) {
        throw new Error(`There is no new creature for ${MAIN_DECK}.`);
    }
    const others = fresh.filter((card) => {
        return card !== star;
    });
    // the video dismisses the first ones, so those are the cheapest
    const arriving = mixSets(others, ARRIVALS - 1).sort(byPrice);
    if (arriving.length < ARRIVALS - 1 || arriving.length < DISMISSED) {
        throw new Error('There are not enough new cards for the inbox.');
    }
    const rest = others.filter((card) => {
        return !arriving.includes(card);
    });
    const candidates = DECKS.map((deck, index) => {
        const fitting = rest.filter((card) => {
            return (
                card.color_identity.length > 0 &&
                fits(card.color_identity, deck.colors)
            );
        });
        // the other decks have two, one, or none
        const count = deck.name === MAIN_DECK ? 3 : (index * 2) % 3;
        return [deck.name, namesOf(mixSets(fitting, count))] as const;
    });
    return {
        arrivals: namesOf([...arriving, star]),
        candidates: Object.fromEntries(candidates),
        filedUnder: HOMES.filter((name) => {
            return fits(star.color_identity, colorsOf(name));
        }).slice(0, 3),
    };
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

const readLines = async function* () {
    const lines = createInterface({
        crlfDelay: Infinity,
        input: createReadStream(file).pipe(createGunzip()),
    });
    for await (const line of lines) {
        const text = line.trim().replace(/,$/, '');
        if (text.startsWith('{')) {
            yield { card: JSON.parse(text) as Printing, text };
        }
    }
};

const printings: Printing[] = [];
for await (const { card } of readLines()) {
    if (
        !card.digital &&
        card.lang === 'en' &&
        ['highres_scan', 'lowres'].includes(card.image_status) &&
        ['commander', 'core', 'expansion'].includes(card.set_type)
    ) {
        printings.push(card);
    }
}
const { intro, outro } = pickExpensive(printings, today);
const taken = new Set([
    ...[...intro, ...outro].map((card) => {
        return card.name;
    }),
    ...DECKS.flatMap((deck) => {
        return [
            deck.commander,
            ...deck.creatures,
            ...deck.spells,
            ...deck.artifacts,
            ...deck.lands,
        ];
    }),
]);
const picks: Picks = {
    ...pickSpoilers(pickNew(printings, today, taken)),
    intro,
    outro,
};

const needed = neededNames(picks);
const neededLines = async function* () {
    for await (const { card, text } of readLines()) {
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
writeFileSync(
    path.join(data, 'picks.json'),
    `${JSON.stringify(picks, null, 4)}\n`,
);
console.log(`Wrote ${cards.length} cards.`);
Object.entries({ intro, outro }).forEach(([part, shown]) => {
    console.log(`\nThe ${part}:`);
    shown.forEach(({ name, price, set }) => {
        console.log(`- ${name} (${set}), $${price.toFixed(2)}`);
    });
});
console.log('\nThe inbox:');
picks.arrivals.forEach((name) => {
    const set = cards.find((card) => {
        return card.name === name;
    })?.set_name;
    console.log(`- ${name} (${set})`);
});
