import { timingSafeEqual } from 'node:crypto';
import path from 'node:path';
import compression from 'compression';
import type { NextFunction, Request, Response } from 'express';
import express from 'express';
import { sql } from 'kysely';
import { z } from 'zod';
import { parseDeckText } from '../shared/deckText.ts';
import type { Session } from '../shared/types.ts';
import type { UserRow } from './accounts.ts';
import { Accounts, SESSION_MS } from './accounts.ts';
import {
    getCards,
    matchNames,
    resolveNames,
    scryfallCardSchema,
    searchCards,
} from './cards.ts';
import type { Config } from './config.ts';
import type { Database } from './database.ts';
import {
    contentSchema,
    createDeck,
    deleteDeck,
    listDecks,
    listVersions,
    matchDeckText,
    readDeck,
    readProfile,
    readVersion,
    restoreVersion,
    saveDeck,
} from './decks.ts';
import {
    HTTPError,
    Queue,
    RateLimiter,
    Turnstile,
    pathPart,
    readBody,
    visitorOf,
} from './http.ts';
import type { SendMail } from './mail.ts';
import {
    MOST_REPRINTS,
    countReprints,
    dismissReprints,
    listReprints,
    moveReprints,
    undoReprints,
} from './reprints.ts';
import {
    addToInbox,
    countAll,
    dismissCards,
    fileCards,
    fileFromInbox,
    listBox,
    moveToInbox,
    receiveDelivery,
    undoReviews,
} from './reviews.ts';

const MINUTE_MS = 60 * 1000;
const DAY_MS = 24 * 60 * MINUTE_MS;

const email = z
    .string()
    .trim()
    .max(254)
    // the excluded characters can be used to write several addresses as one
    .regex(
        /^[^\s@,;:<>()[\]"\\]+@[^\s@,;:<>()[\]"\\]+\.[^\s@,;:<>()[\]"\\]+$/,
        'Enter an e-mail address.',
    );
const password = z
    .string()
    .min(8, 'Use a password with at least 8 characters.')
    .max(200, 'That password is too long.');
const username = z
    .string()
    .trim()
    .regex(
        /^[A-Za-z0-9_-]{2,30}$/,
        'Use 2 to 30 letters, numbers, dashes, or underscores for the username.',
    );
const inboxStart = z.coerce.date('Pick a date.');
const anyNames = z.array(z.string().min(1).max(300)).max(5000);
const names = anyNames.min(1);
const anyDeckIDs = z.array(z.string().max(50)).max(1000);
const deckIDs = anyDeckIDs.min(1);
const box = z.enum(['inbox', 'spam']);
const reprintIDs = z.array(z.string().min(1).max(50)).min(1).max(MOST_REPRINTS);
const token = z.string().min(1).max(200);

const readCookie = (request: Request, name: string) => {
    const pair = (request.headers.cookie ?? '').split(/;\s*/).find((part) => {
        return part.startsWith(`${name}=`);
    });
    return pair === undefined ? null : pair.slice(name.length + 1);
};

const sameSecret = (given: string, expected: string) => {
    const a = Buffer.from(given);
    const b = Buffer.from(expected);
    return a.length === b.length && timingSafeEqual(a, b);
};

const CONTENT_SECURITY_POLICY = [
    "default-src 'self'",
    "base-uri 'none'",
    "form-action 'self'",
    "frame-ancestors 'none'",
    "img-src 'self' data: https://cards.scryfall.io",
    "object-src 'none'",
].join('; ');

export type AppDependencies = {
    config: Config;
    database: Database;
    sendMail: SendMail;
    // the directory with the built pages, or null to serve only the API
    webRoot: string | null;
};

export const createApp = ({
    config,
    database,
    sendMail,
    webRoot,
}: AppDependencies) => {
    const accounts = new Accounts(database, sendMail, config.publicURL);
    const secure = config.publicURL.startsWith('https://');
    // Browsers refuse a cookie with this prefix from any other host, so a site
    // on a neighboring address cannot sign somebody in to its account here
    const sessionCookie = secure ? '__Host-session' : 'session';

    const requests = new RateLimiter(600, MINUTE_MS);
    const requestsAtOnce = new Turnstile(8);
    // Answers that can be large take turns, because putting many together at
    // once would need more memory than the server has
    const large = new Queue(3);
    // pasted text is slower, and does not hold up the pages of decks
    const pasted = new Queue(2);
    const sendLarge = async (
        response: Response,
        read: () => Promise<unknown>,
        queue = large,
    ) => {
        // the text is made before the next one gets its turn
        const text = await queue.run(async () => {
            return JSON.stringify(await read());
        });
        response.type('json').send(text);
    };
    const signInTries = new RateLimiter(20, 10 * MINUTE_MS);
    // Higher than what one visitor can use up, so that guessing at somebody's
    // password does not lock them out
    const accountTries = new RateLimiter(60, 10 * MINUTE_MS);
    const mailByVisitor = new RateLimiter(20, DAY_MS);
    const mailByAddress = new RateLimiter(5, DAY_MS);
    // Mail providers block an account that sends much more than this in a day
    const mailBySite = new RateLimiter(200, DAY_MS);

    const app = express();
    app.disable('x-powered-by');
    // the proxy in front of the site reports the address of the visitor
    app.set('trust proxy', 1);
    app.use(compression());
    app.use((_request, response, next) => {
        response.set({
            'Content-Security-Policy': CONTENT_SECURITY_POLICY,
            'Referrer-Policy': 'same-origin',
            'X-Content-Type-Options': 'nosniff',
            ...(secure
                ? { 'Strict-Transport-Security': 'max-age=31536000' }
                : {}),
        });
        next();
    });

    app.get('/healthz', async (_request, response) => {
        await sql`select 1`.execute(database);
        response.type('text/plain').send('ok');
    });

    const api = express.Router();
    app.use('/api', api);
    const visitor = (request: Request) => {
        return visitorOf(request.ip ?? '');
    };
    api.use((request, response, next) => {
        requests.use(visitor(request));
        response.once('close', requestsAtOnce.enter(visitor(request)));
        next();
    });
    api.use(express.json({ limit: '1mb' }));
    api.use((_request, response, next) => {
        response.set('Cache-Control', 'no-store');
        next();
    });
    // a page on another site cannot act as somebody who is signed in here
    api.use((request, _response, next) => {
        const { origin } = request.headers;
        if (
            request.method !== 'GET' &&
            origin !== undefined &&
            origin !== new URL(config.publicURL).origin &&
            URL.parse(origin)?.host !== request.headers.host
        ) {
            throw new HTTPError(403, 'That request came from another site.');
        }
        next();
    });

    const setSession = (response: Response, value: string) => {
        response.cookie(sessionCookie, value, {
            httpOnly: true,
            maxAge: SESSION_MS,
            path: '/',
            sameSite: 'lax',
            secure,
        });
    };
    const clearSession = (response: Response) => {
        response.clearCookie(sessionCookie, { path: '/', secure });
    };
    const findUser = async (request: Request): Promise<UserRow | null> => {
        const value = readCookie(request, sessionCookie);
        return value === null
            ? null
            : ((await accounts.findBySession(value)) ?? null);
    };
    const requireUser = async (request: Request) => {
        const user = await findUser(request);
        if (user === null) {
            throw new HTTPError(401, 'Sign in first.');
        }
        return user;
    };
    const session = async (user: UserRow | null): Promise<Session> => {
        return user === null
            ? {
                  counts: { decks: 0, inbox: 0, reprints: 0, spam: 0 },
                  user: null,
              }
            : {
                  counts: {
                      ...(await countAll(database, user)),
                      reprints: await countReprints(database, user),
                  },
                  user: {
                      email: user.email,
                      inboxStart: user.inbox_start.toISOString(),
                      username: user.username,
                  },
              };
    };

    // --- the notifier ---

    const delivery = z.object({
        card: scryfallCardSchema,
        name: z.string().min(1),
    });
    api.post('/deliveries', async (request, response) => {
        const given = (request.headers.authorization ?? '').replace(
            /^Bearer /,
            '',
        );
        if (
            config.deliveryToken === null ||
            !sameSecret(given, config.deliveryToken)
        ) {
            throw new HTTPError(401, 'The delivery token is wrong.');
        }
        const { card, name } = readBody(delivery, request);
        await receiveDelivery(database, name, card);
        // the notifier takes this as proof that the card is stored
        response.json({ stored: name });
    });

    // --- accounts ---

    api.get('/session', async (request, response) => {
        response.json(await session(await findUser(request)));
    });
    // the visitor is counted first, so that somebody who is refused does not
    // use up what an address or everybody else has left
    const countMail = (request: Request, address: string) => {
        mailByVisitor.use(visitor(request));
        mailByAddress.use(address.toLowerCase());
        mailBySite.use('everybody');
    };
    api.post('/sign-up', async (request, response) => {
        const body = readBody(z.object({ email }), request);
        countMail(request, body.email);
        await accounts.signUp(body.email);
        response.json({});
    });
    api.post('/confirm', async (request, response) => {
        const body = readBody(
            z.object({ inboxStart, password, token, username }),
            request,
        );
        setSession(response, await accounts.confirm(body.token, body));
        response.json({});
    });
    api.post('/sign-in', async (request, response) => {
        const body = readBody(
            z.object({
                login: z.string().trim().min(1).max(254),
                password: z.string().max(200),
            }),
            request,
        );
        signInTries.use(visitor(request));
        accountTries.use(`sign-in ${body.login.toLowerCase()}`);
        setSession(response, await accounts.signIn(body.login, body.password));
        response.json({});
    });
    api.post('/sign-out', async (request, response) => {
        const value = readCookie(request, sessionCookie);
        if (value !== null) {
            await accounts.signOut(value);
        }
        clearSession(response);
        response.json({});
    });
    api.post('/forgot', (request, response) => {
        const body = readBody(z.object({ email }), request);
        countMail(request, body.email);
        // answered without waiting, because how long it takes would reveal
        // whether the address has an account
        accounts.requestReset(body.email).catch((error: unknown) => {
            console.error('A link to reset a password was not sent:', error);
        });
        response.json({});
    });
    api.post('/reset', async (request, response) => {
        const body = readBody(z.object({ password, token }), request);
        setSession(response, await accounts.reset(body.token, body.password));
        response.json({});
    });
    api.put('/account', async (request, response) => {
        const user = await requireUser(request);
        const changes = readBody(z.object({ inboxStart, username }), request);
        response.json(await session(await accounts.update(user, changes)));
    });
    api.put('/account/password', async (request, response) => {
        const user = await requireUser(request);
        const body = readBody(
            z.object({ current: z.string().max(200), password }),
            request,
        );
        signInTries.use(`password ${user.id}`);
        setSession(
            response,
            await accounts.changePassword(user, body.current, body.password),
        );
        response.json({});
    });
    api.post('/account/delete', async (request, response) => {
        const user = await requireUser(request);
        const body = readBody(
            z.object({ password: z.string().max(200) }),
            request,
        );
        signInTries.use(`password ${user.id}`);
        await accounts.remove(user, body.password);
        clearSession(response);
        response.json({});
    });

    // --- reviewing ---

    api.get('/boxes/:box', async (request, response) => {
        const user = await requireUser(request);
        const wanted = box.safeParse(request.params.box);
        if (!wanted.success) {
            throw new HTTPError(404, 'Not found.');
        }
        await sendLarge(response, async () => {
            return listBox(database, user, wanted.data);
        });
    });
    api.post('/reviews/dismiss', async (request, response) => {
        const user = await requireUser(request);
        const body = readBody(z.object({ box, names }), request);
        const dismissed = await dismissCards(
            database,
            user,
            body.box,
            body.names,
        );
        response.json({ dismissed, session: await session(user) });
    });
    api.post('/reviews/move', async (request, response) => {
        const user = await requireUser(request);
        const body = readBody(z.object({ names }), request);
        await moveToInbox(database, user, body.names);
        response.json(await session(user));
    });
    api.post('/reviews/add', async (request, response) => {
        const user = await requireUser(request);
        const body = readBody(z.object({ name: z.string().min(1) }), request);
        await addToInbox(database, user, body.name);
        response.json(await session(user));
    });
    api.post('/reviews/file', async (request, response) => {
        const user = await requireUser(request);
        const body = readBody(
            z.object({ deckIDs, name: z.string().min(1) }),
            request,
        );
        const deckIDsCreated = await fileFromInbox(
            database,
            user,
            body.name,
            body.deckIDs,
        );
        response.json({
            deckIDs: deckIDsCreated,
            session: await session(user),
        });
    });
    api.post('/reviews/undo', async (request, response) => {
        const user = await requireUser(request);
        const body = readBody(
            z.object({
                action: z.enum(['dismiss', 'file', 'move']),
                deckIDs: anyDeckIDs,
                names,
            }),
            request,
        );
        await undoReviews(database, user, body);
        response.json(await session(user));
    });
    api.get('/reprints', async (request, response) => {
        const user = await requireUser(request);
        await sendLarge(response, async () => {
            return listReprints(database, user);
        });
    });
    api.post('/reprints/dismiss', async (request, response) => {
        const user = await requireUser(request);
        const body = readBody(z.object({ ids: reprintIDs }), request);
        const dismissed = await dismissReprints(database, user, body.ids);
        response.json({ dismissed, session: await session(user) });
    });
    api.post('/reprints/move', async (request, response) => {
        const user = await requireUser(request);
        const body = readBody(z.object({ ids: reprintIDs }), request);
        const added = await moveReprints(database, user, body.ids);
        response.json({ added, session: await session(user) });
    });
    api.post('/reprints/undo', async (request, response) => {
        const user = await requireUser(request);
        const body = readBody(
            z.object({
                added: z
                    .array(
                        z.object({
                            name: z.string().min(1).max(300),
                            outcome: z.enum(['dismissed', 'filed']).nullable(),
                        }),
                    )
                    .max(MOST_REPRINTS),
                ids: reprintIDs,
            }),
            request,
        );
        await undoReprints(database, user, body.ids, body.added);
        response.json(await session(user));
    });

    // --- cards ---

    api.get('/cards', async (request, response) => {
        const { q } = request.query;
        response.json(
            await searchCards(
                database,
                typeof q === 'string' ? q.slice(0, 200) : '',
            ),
        );
    });
    api.get('/cards/named', async (request, response) => {
        const { name } = request.query;
        const wanted = typeof name === 'string' ? name.slice(0, 300) : '';
        const found = (await resolveNames(database, [wanted])).get(wanted);
        const [card] = await getCards(database, found ? [found] : []);
        if (card === undefined) {
            throw new HTTPError(404, 'No card has that name.');
        }
        response.json(card);
    });
    api.post('/cards/match', async (request, response) => {
        await requireUser(request);
        const body = readBody(
            z.object({ names: names.max(1000, 'Paste fewer names at once.') }),
            request,
        );
        await sendLarge(
            response,
            async () => {
                return matchNames(database, body.names);
            },
            pasted,
        );
    });
    api.post('/cards/file', async (request, response) => {
        const user = await requireUser(request);
        const body = readBody(z.object({ deckIDs, names }), request);
        const created = await database.transaction().execute((transaction) => {
            return fileCards(transaction, user, body.names, body.deckIDs);
        });
        response.json({ created: created.length });
    });

    // --- decks ---

    api.get('/decks', async (request, response) => {
        const user = await requireUser(request);
        await sendLarge(response, async () => {
            return listDecks(database, user.id);
        });
    });
    api.post('/decks', async (request, response) => {
        const user = await requireUser(request);
        const body = readBody(
            z.object({
                candidates: anyNames,
                content: contentSchema,
            }),
            request,
        );
        response
            .status(201)
            .json({ id: await createDeck(database, user, body) });
    });
    api.post('/decks/parse', async (request, response) => {
        await requireUser(request);
        const { corrections, text } = readBody(
            z.object({
                corrections: z.record(z.string(), z.string().max(300)),
                text: z.string().max(100000, 'That text is too long.'),
            }),
            request,
        );
        await sendLarge(
            response,
            async () => {
                return matchDeckText(
                    database,
                    parseDeckText(text),
                    corrections,
                );
            },
            pasted,
        );
    });
    api.get('/decks/:id', async (request, response) => {
        const user = await findUser(request);
        await sendLarge(response, async () => {
            return readDeck(database, pathPart(request, 'id'), user);
        });
    });
    api.put('/decks/:id', async (request, response) => {
        const user = await requireUser(request);
        const id = pathPart(request, 'id');
        const change = readBody(
            z.object({
                candidatesAdded: anyNames,
                candidatesRemoved: anyNames,
                content: contentSchema,
                startedFrom: z.int(),
                version: z.int(),
            }),
            request,
        );
        await saveDeck(database, user, id, change);
        await sendLarge(response, async () => {
            return readDeck(database, id, user);
        });
    });
    api.delete('/decks/:id', async (request, response) => {
        const user = await requireUser(request);
        await deleteDeck(database, user, pathPart(request, 'id'));
        response.json({});
    });
    api.get('/decks/:id/versions', async (request, response) => {
        const user = await requireUser(request);
        response.json(
            await listVersions(database, user, pathPart(request, 'id')),
        );
    });
    const versionNumber = (request: Request) => {
        const number = Number(pathPart(request, 'number'));
        if (!Number.isInteger(number) || number < 1 || number > 1e9) {
            throw new HTTPError(404, 'That version does not exist.');
        }
        return number;
    };
    api.get('/decks/:id/versions/:number', async (request, response) => {
        const user = await requireUser(request);
        const number = versionNumber(request);
        await sendLarge(response, async () => {
            return readVersion(database, user, pathPart(request, 'id'), number);
        });
    });
    api.post(
        '/decks/:id/versions/:number/restore',
        async (request, response) => {
            const user = await requireUser(request);
            await restoreVersion(
                database,
                user,
                pathPart(request, 'id'),
                versionNumber(request),
            );
            response.json({});
        },
    );
    api.get('/users/:username', async (request, response) => {
        await sendLarge(response, async () => {
            return readProfile(database, pathPart(request, 'username'));
        });
    });

    api.use(() => {
        throw new HTTPError(404, 'Not found.');
    });

    // --- the pages ---

    if (webRoot !== null) {
        app.use(
            '/assets',
            // the build puts a hash of the contents in these file names
            express.static(path.join(webRoot, 'assets'), {
                fallthrough: false,
                immutable: true,
                maxAge: '1y',
            }),
        );
        app.use(express.static(webRoot, { index: false }));
        app.get('/{*page}', (_request, response) => {
            response.set('Cache-Control', 'no-cache');
            response.sendFile('index.html', { root: webRoot });
        });
    }

    app.use(
        (
            error: unknown,
            _request: Request,
            response: Response,
            next: NextFunction,
        ) => {
            if (response.headersSent) {
                next(error);
                return;
            }
            if (error instanceof HTTPError) {
                response
                    .status(error.status)
                    .json({ ...error.data, error: error.message });
                return;
            }
            // express reports a malformed or oversized body this way
            const status =
                error instanceof Error && 'status' in error
                    ? Number(error.status)
                    : 500;
            if (status >= 400 && status < 500) {
                response
                    .status(status)
                    .json({ error: 'That request is invalid.' });
                return;
            }
            console.error(error);
            response.status(500).json({
                error: 'Something went wrong on the server. Try again.',
            });
        },
    );

    return { accounts, app };
};
