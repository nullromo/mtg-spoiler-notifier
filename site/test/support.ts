import { randomBytes } from 'node:crypto';
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { after } from 'node:test';
import pg from 'pg';
import { createApp } from '../server/app.ts';
import type { ScryfallCard } from '../server/cards.ts';
import { saveCards, toRow } from '../server/cards.ts';
import type { Database } from '../server/database.ts';
import { connect, migrate } from '../server/database.ts';
import type { Mail } from '../server/mail.ts';
import type { DeckContent } from '../shared/types.ts';

export const DELIVERY_TOKEN = 'delivery-token';
export const PASSWORD = 'correct horse';

const serverURL = () => {
    const url = process.env.TEST_DATABASE_URL;
    if (url === undefined) {
        throw new Error('TEST_DATABASE_URL must be set. Use npm test.');
    }
    return url;
};

export const createDatabase = async (
    lastMigration?: Parameters<typeof migrate>[1],
): Promise<Database> => {
    const name = `test_${randomBytes(6).toString('hex')}`;
    const admin = new pg.Client({ connectionString: serverURL() });
    await admin.connect();
    await admin.query(`create database ${name}`);
    await admin.end();
    const url = new URL(serverURL());
    url.pathname = name;
    const database = connect(url.href);
    await migrate(database, lastMigration);
    after(async () => {
        await database.destroy();
    });
    return database;
};

// a card in the shape Scryfall uses
export const scryfallCard = (
    name: string,
    overrides: Partial<ScryfallCard> = {},
): ScryfallCard => {
    return {
        color_identity: [],
        image_uris: { grid: `https://cards.scryfall.io/grid/${name}.webp` },
        layout: 'normal',
        mana_cost: '{1}',
        name,
        oracle_text: 'Text.',
        scryfall_uri: `https://scryfall.example/${encodeURIComponent(name)}`,
        set: 'tst',
        set_name: 'Test Set',
        set_type: 'expansion',
        type_line: 'Creature',
        ...overrides,
    };
};

export const content = (overrides: Partial<DeckContent> = {}): DeckContent => {
    return {
        colors: [],
        commander: [],
        format: null,
        name: 'Deck',
        notes: '',
        picture: null,
        primer: '',
        sections: [],
        ...overrides,
    };
};

let visitors = 0;

type Answer = { body: unknown; cookie: string | null; status: number };

export class Visitor {
    public readonly address: string;

    public cookie = '';

    private readonly baseURL: string;

    public constructor(baseURL: string) {
        this.baseURL = baseURL;
        // each one has a different address, because limits are per address
        visitors += 1;
        this.address = `10.0.${Math.floor(visitors / 256)}.${visitors % 256}`;
    }

    public readonly send = async (
        method: string,
        path: string,
        body?: unknown,
        headers: Record<string, string> = {},
    ): Promise<Answer> => {
        const response = await fetch(`${this.baseURL}${path}`, {
            body: body === undefined ? undefined : JSON.stringify(body),
            headers: {
                'Content-Type': 'application/json',
                'X-Forwarded-For': this.address,
                ...(this.cookie === '' ? {} : { Cookie: this.cookie }),
                ...headers,
            },
            method,
        });
        const cookie = response.headers.get('set-cookie');
        if (cookie !== null) {
            this.cookie = cookie.split(';')[0] ?? '';
        }
        const text = await response.text();
        return {
            body: text === '' ? null : JSON.parse(text),
            cookie,
            status: response.status,
        };
    };

    // sends a request that has to work, and returns its answer
    public readonly ok = async <T>(
        method: string,
        path: string,
        body?: unknown,
    ): Promise<T> => {
        const answer = await this.send(method, path, body);
        if (answer.status >= 300) {
            throw new Error(
                `${method} ${path} answered with status code ${answer.status}: ${JSON.stringify(answer.body)}`,
            );
        }
        return answer.body as T;
    };
}

export const startSite = async (publicURL = 'http://site.example') => {
    const database = await createDatabase();
    const mail: Mail[] = [];
    const { accounts, app } = createApp({
        config: {
            databaseURL: '',
            deliveryToken: DELIVERY_TOKEN,
            mailFrom: 'site@example.com',
            port: 0,
            publicURL,
            smtpURL: null,
        },
        database,
        sendMail: (message) => {
            mail.push(message);
            return Promise.resolve();
        },
        webRoot: null,
    });
    const server = await new Promise<Server>((resolve) => {
        const listening = app.listen(0, '127.0.0.1', () => {
            resolve(listening);
        });
    });
    after(() => {
        server.closeAllConnections();
        server.close();
    });
    const { port } = server.address() as AddressInfo;
    const visitor = () => {
        return new Visitor(`http://127.0.0.1:${port}`);
    };
    const lastToken = () => {
        const token = /token=(\S+)/.exec(mail.at(-1)?.text ?? '')?.[1];
        if (token === undefined) {
            throw new Error('The last message has no link in it.');
        }
        return token;
    };
    return {
        accounts,
        addCards: async (...names: string[]) => {
            await saveCards(
                database,
                names.map((name) => {
                    return toRow(scryfallCard(name), new Date());
                }),
            );
        },
        database,
        deliver: async (
            name: string,
            overrides: Partial<ScryfallCard> = {},
            token = DELIVERY_TOKEN,
        ) => {
            return visitor().send(
                'POST',
                '/api/deliveries',
                { card: scryfallCard(name, overrides), name },
                { Authorization: `Bearer ${token}` },
            );
        },
        lastToken,
        mail,
        signUp: async (username: string, inboxStart = '2020-01-01') => {
            const person = visitor();
            await person.ok('POST', '/api/sign-up', {
                email: `${username}@example.com`,
            });
            await person.ok('POST', '/api/confirm', {
                inboxStart,
                password: PASSWORD,
                token: lastToken(),
                username,
            });
            return person;
        },
        visitor,
    };
};
