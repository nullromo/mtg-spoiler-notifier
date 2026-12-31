// Runs the site, and serves the stage that it is filmed on from the same
// address, so that the stage can see into the site
import { execFile, execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { createServer } from 'node:http';
import { stripTypeScriptTypes } from 'node:module';
import type { AddressInfo } from 'node:net';
import path from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { promisify } from 'node:util';
import pg from 'pg';
import { createApp } from '../site/server/app.ts';
import { connect } from '../site/server/database.ts';
import type { Mail } from '../site/server/mail.ts';
import { PICKS, readCards } from './data/decks.ts';

const ROOT = import.meta.dirname;
const PICTURES = path.join(ROOT, '.cache', 'pictures');

// Scryfall refuses programs that do not say what they are
const HEADERS = { 'User-Agent': 'SpoilerpileDemoVideo/1.0' };

export const DELIVERY_TOKEN = 'demo';

// The server in DATABASE_URL, or a throwaway one in Docker
export const startPostgres = async () => {
    const given = process.env.DATABASE_URL;
    if (given !== undefined && given !== '') {
        return {
            stop: () => {
                return Promise.resolve();
            },
            url: given,
        };
    }
    const docker = (...args: string[]) => {
        return execFileSync('docker', args, { encoding: 'utf8' }).trim();
    };
    const container = docker(
        ...['run', '--detach', '--rm', '--publish', '127.0.0.1::5432'],
        ...['--tmpfs', '/var/lib/postgresql/data'],
        ...['--env', 'POSTGRES_PASSWORD=demo', 'postgres:17-alpine'],
        ...['-c', 'fsync=off', '-c', 'max_connections=200'],
    );
    const stop = async () => {
        await promisify(execFile)('docker', ['stop', '-t', '1', container]);
    };
    const port = docker('port', container, '5432/tcp').split(':').at(-1) ?? '';
    // the server restarts once while it sets itself up, and only the second
    // start listens for connections from outside the container
    for (let attempt = 0; ; attempt += 1) {
        try {
            docker('exec', container, 'pg_isready', '-q', '-h', '127.0.0.1');
            break;
        } catch (error) {
            if (attempt === 100) {
                await stop();
                throw error;
            }
            await sleep(200);
        }
    }
    return {
        stop,
        url: `postgresql://postgres:demo@127.0.0.1:${port}/postgres`,
    };
};

// Makes an empty database, or a copy of one that nothing is connected to
export const createDatabase = async (
    server: string,
    name: string,
    original = 'template1',
) => {
    const admin = new pg.Client({ connectionString: server });
    await admin.connect();
    await admin.query(`drop database if exists ${name}`);
    await admin.query(`create database ${name} template ${original}`);
    await admin.end();
    const url = new URL(server);
    url.pathname = name;
    return url.href;
};

// Card pictures are kept between runs
export const readPicture = async (url: string) => {
    const { hostname, pathname } = new URL(url);
    if (hostname !== 'cards.scryfall.io') {
        throw new Error(`${url} is not a card picture.`);
    }
    const key = createHash('sha256').update(url).digest('hex').slice(0, 32);
    const file = path.join(PICTURES, key + path.extname(pathname));
    if (!existsSync(file)) {
        for (let attempt = 1; ; attempt += 1) {
            const answer = await fetch(url, { headers: HEADERS }).catch(() => {
                return null;
            });
            if (answer?.ok === true) {
                mkdirSync(PICTURES, { recursive: true });
                writeFileSync(file, Buffer.from(await answer.arrayBuffer()));
                break;
            }
            if (attempt === 4) {
                throw new Error(
                    `${url} answered with status code ${answer?.status ?? 'none'}.`,
                );
            }
            await sleep(1000 * attempt);
        }
    }
    return readFileSync(file);
};

// where the picture of each card that the video needs is
const readAddresses = () => {
    const pictures = new Map(
        [...PICKS.intro, ...PICKS.outro].map((card) => {
            return [card.name, card.image];
        }),
    );
    readCards().forEach((card) => {
        const grid =
            card.image_uris?.grid ?? card.card_faces?.[0]?.image_uris?.grid;
        if (grid !== undefined && !pictures.has(card.name)) {
            pictures.set(card.name, grid);
        }
    });
    return pictures;
};

const addresses = readAddresses();

// answers /picture/<size>/<card name>
const sendPicture = async (address: string, response: ServerResponse) => {
    const [size = '', name = ''] = address.split('/').map(decodeURIComponent);
    const grid = addresses.get(name);
    if (grid === undefined || !['art', 'display'].includes(size)) {
        response.writeHead(404).end();
        return;
    }
    const picture = await readPicture(grid.replace('/grid/', `/${size}/`));
    response.writeHead(200, { 'Content-Type': 'image/webp' }).end(picture);
};

const TYPES: Record<string, string> = {
    '.css': 'text/css',
    '.html': 'text/html; charset=utf-8',
    '.svg': 'image/svg+xml',
    '.ts': 'text/javascript',
    '.woff2': 'font/woff2',
};

const FONT = path.join(
    ROOT,
    '../site/node_modules/@fontsource-variable/figtree/files',
    'figtree-latin-wght-normal.woff2',
);

const sendStage = (name: string, response: ServerResponse) => {
    const file = name === 'font.woff2' ? FONT : path.join(ROOT, 'stage', name);
    if (!/^[\w.-]+$/.test(name) || !existsSync(file)) {
        response.writeHead(404).end();
        return;
    }
    const type = path.extname(name);
    response.writeHead(200, {
        'Cache-Control': 'no-store',
        'Content-Type': TYPES[type] ?? 'application/octet-stream',
    });
    response.end(
        type === '.ts'
            ? stripTypeScriptTypes(readFileSync(file, 'utf8'))
            : readFileSync(file),
    );
};

// The site forbids pages from framing it, which is what the stage does
const FORBIDS_FRAMES = 'content-security-policy';

export const startSite = async (databaseURL: string) => {
    const database = connect(databaseURL);
    const mail: Mail[] = [];
    const { app } = createApp({
        config: {
            databaseURL,
            deliveryToken: DELIVERY_TOKEN,
            mailFrom: 'site@example.com',
            port: 0,
            publicURL: 'http://localhost',
            smtpURL: null,
        },
        database,
        sendMail: (message) => {
            mail.push(message);
            return Promise.resolve();
        },
        webRoot: path.join(ROOT, '../site/dist'),
    });
    const answer = (request: IncomingMessage, response: ServerResponse) => {
        const address = request.url ?? '/';
        if (address.startsWith('/stage/')) {
            sendStage(address.slice('/stage/'.length), response);
            return;
        }
        if (address.startsWith('/picture/')) {
            sendPicture(address.slice('/picture/'.length), response).catch(
                (error: unknown) => {
                    console.error(error);
                    response.writeHead(502).end();
                },
            );
            return;
        }
        const setHeader = response.setHeader.bind(response);
        response.setHeader = (name, value) => {
            return name.toLowerCase() === FORBIDS_FRAMES
                ? response
                : setHeader(name, value);
        };
        app(request, response);
    };
    const server = createServer(answer);
    await new Promise<void>((resolve) => {
        server.listen(0, '127.0.0.1', resolve);
    });
    const { port } = server.address() as AddressInfo;
    return {
        database,
        lastToken: () => {
            const token = /token=(\S+)/.exec(mail.at(-1)?.text ?? '')?.[1];
            if (token === undefined) {
                throw new Error('The site did not mail a link for signing up.');
            }
            return token;
        },
        stop: async () => {
            server.closeAllConnections();
            server.close();
            await database.destroy();
        },
        url: `http://127.0.0.1:${port}`,
    };
};

export type Site = Awaited<ReturnType<typeof startSite>>;
