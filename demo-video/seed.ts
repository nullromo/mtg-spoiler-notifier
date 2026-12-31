// Fills a database with an account, its decks, and the cards in its inbox
import pg from 'pg';
import type { ScryfallCard } from '../site/server/cards.ts';
import { saveCards, toRow } from '../site/server/cards.ts';
import { migrate } from '../site/server/database.ts';
import type { DeckCard, DeckContent } from '../site/shared/types.ts';
import type { SampleDeck } from './data/decks.ts';
import {
    BASICS,
    DECKS,
    DISMISSED,
    MAIN_DECK,
    MAYBEBOARD,
    NOTES,
    PICKS,
    primerOf,
    STAR,
    readCards,
} from './data/decks.ts';
import type { Site } from './host.ts';
import { DELIVERY_TOKEN, createDatabase, startSite } from './host.ts';

const USERNAME = 'zombie_chef';
const DECK_SIZE = 100;

// Where the star of the video is when a shot starts
export type Scene = 'candidate' | 'inbox' | 'inDeck';

export type Account = { cookie: string; database: string; deckID: string };

export const request = async (
    site: Site,
    cookie: string,
    method: string,
    address: string,
    body?: unknown,
    headers: Record<string, string> = {},
) => {
    const answer = await fetch(`${site.url}${address}`, {
        body: body === undefined ? null : JSON.stringify(body),
        headers: {
            'Content-Type': 'application/json',
            Cookie: cookie,
            ...headers,
        },
        method,
    });
    const text = await answer.text();
    if (!answer.ok) {
        throw new Error(
            `${method} ${address} answered with status code ${answer.status}: ${text}`,
        );
    }
    return {
        body: (text === '' ? null : JSON.parse(text)) as unknown,
        cookie: answer.headers.get('set-cookie')?.split(';')[0] ?? cookie,
    };
};

// Sends a new card to the site, in the way that the notifier does
export const deliver = async (site: Site, name: string) => {
    const card = readCards().find((candidate) => {
        return candidate.name === name;
    });
    await request(
        site,
        '',
        'POST',
        '/api/deliveries',
        { card, name },
        { Authorization: `Bearer ${DELIVERY_TOKEN}` },
    );
};

const single = (names: string[]): DeckCard[] => {
    return names.map((name) => {
        return { name, quantity: 1 };
    });
};

// Fills a deck up with basic lands. A sample deck without spells, artifacts,
// or lands takes them from the other decks
const contentOf = (
    deck: SampleDeck,
    cards: Map<string, ScryfallCard>,
    scene: Scene,
): DeckContent => {
    const main = deck.name === MAIN_DECK;
    const fits = (name: string) => {
        return (cards.get(name)?.color_identity ?? []).every((color) => {
            return deck.colors.includes(color);
        });
    };
    const list = (kind: 'artifacts' | 'lands' | 'spells', most: number) => {
        return deck[kind].length > 0
            ? deck[kind]
            : [
                  ...new Set(
                      DECKS.flatMap((other) => {
                          return other[kind];
                      }),
                  ),
              ]
                  .filter(fits)
                  .slice(0, most);
    };
    const creatures = deck.creatures.filter((name) => {
        return name !== deck.commander;
    });
    const spells = list('spells', 18);
    const artifacts = list('artifacts', 14);
    const lands = list('lands', 14);
    const inDeck = main && scene === 'inDeck';
    // the main deck has room for one more card until the star is in it
    const left =
        DECK_SIZE -
        1 -
        (main ? 1 : 0) -
        [creatures, spells, artifacts, lands].flat().length;
    const basics = deck.colors.map((color, index) => {
        const share = Math.floor(left / deck.colors.length);
        const extra = index < left % deck.colors.length ? 1 : 0;
        return { name: BASICS[color], quantity: share + extra };
    });
    return {
        colors: deck.colors,
        commander: single([deck.commander]),
        format: 'commander',
        name: deck.name,
        notes: main ? NOTES : '',
        pictures: [],
        primer: main ? primerOf(STAR) : '',
        sections: [
            {
                cards: single(inDeck ? [...creatures, STAR] : creatures),
                id: 'creatures',
                inDeck: true,
                name: 'Creatures',
            },
            {
                cards: single(spells),
                id: 'spells',
                inDeck: true,
                name: 'Spells',
            },
            {
                cards: single(artifacts),
                id: 'artifacts',
                inDeck: true,
                name: 'Artifacts and Enchantments',
            },
            {
                cards: [...single(lands), ...basics],
                id: 'lands',
                inDeck: true,
                name: 'Lands',
            },
            {
                cards: main ? single(MAYBEBOARD) : [],
                id: 'maybe',
                inDeck: false,
                name: 'Maybeboard',
            },
        ],
    };
};

export const seed = async (server: string, scene: Scene): Promise<Account> => {
    const database = `demo_${scene.toLowerCase()}`;
    const url = await createDatabase(server, database);
    const site = await startSite(url);
    await migrate(site.database);
    const cards = readCards();
    await saveCards(
        site.database,
        cards.map((card) => {
            return toRow(card, new Date());
        }),
    );
    const byName = new Map(
        cards.map((card) => {
            return [card.name, card];
        }),
    );
    // The inbox starts out empty, and is filled while it is filmed. After that,
    // it has the cards that were not filed or dismissed
    const waiting =
        scene === 'inbox' ? [] : PICKS.arrivals.slice(DISMISSED, -1);
    for (const name of waiting) {
        await deliver(site, name);
    }
    await request(site, '', 'POST', '/api/sign-up', {
        email: 'zombie_chef@example.com',
    });
    const { cookie } = await request(site, '', 'POST', '/api/confirm', {
        inboxStart: '2020-01-01',
        password: 'correct horse',
        token: site.lastToken(),
        username: USERNAME,
    });
    let deckID = '';
    for (const deck of DECKS) {
        const candidates = PICKS.candidates[deck.name] ?? [];
        const isFiled =
            scene !== 'inbox' &&
            PICKS.filedUnder.includes(deck.name) &&
            !(scene === 'inDeck' && deck.name === MAIN_DECK);
        const { body } = await request(site, cookie, 'POST', '/api/decks', {
            candidates: isFiled ? [STAR, ...candidates] : candidates,
            content: contentOf(deck, byName, scene),
        });
        if (deck.name === MAIN_DECK) {
            deckID = (body as { id: string }).id;
        }
    }
    await site.stop();

    // Decks that were made over two years, with the main one changed last
    const client = new pg.Client({ connectionString: url });
    await client.connect();
    for (const [index, deck] of DECKS.entries()) {
        const age = 40 + ((index * 263) % 700);
        const rest = deck.name === MAIN_DECK ? 0 : 1 + ((index * 17) % 39);
        await client.query(
            `update decks
            set created_at = now() - $2 * interval '1 day',
                updated_at = now() - $3 * interval '1 day'
            where name = $1`,
            [deck.name, age, rest],
        );
    }
    await client.end();
    return { cookie, database, deckID };
};
