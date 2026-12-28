import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { setTimeout } from 'node:timers/promises';
import { sql } from 'kysely';
import { hashPassword, verifyPassword } from '../server/passwords.ts';
import { Queue, RateLimiter, Turnstile, visitorOf } from '../server/http.ts';
import type { Session } from '../shared/types.ts';
import { PASSWORD, startSite } from './support.ts';

describe('passwords', () => {
    test('only the right password matches, and hashes are salted', async () => {
        const hash = await hashPassword('one');
        assert.equal(await verifyPassword('one', hash), true);
        assert.equal(await verifyPassword('two', hash), false);
        assert.notEqual(await hashPassword('one'), hash);
    });
});

describe('the rate limiter', () => {
    test('it refuses past the limit and forgives after the window', () => {
        const limiter = new RateLimiter(2, 1000);
        limiter.use('a', 0);
        limiter.use('a', 1);
        assert.throws(() => {
            limiter.use('a', 2);
        }, /Too many tries/);
        limiter.use('b', 2);
        limiter.use('a', 1000);
    });
});

describe('limits on visitors', () => {
    test('a block of IPv6 addresses is one visitor', () => {
        assert.equal(visitorOf('203.0.113.7'), '203.0.113.7');
        assert.equal(visitorOf('::ffff:203.0.113.7'), '::ffff:203.0.113.7');
        assert.equal(visitorOf('2001:db8:1:2:3:4:5:6'), '2001:db8:1:2');
        assert.equal(visitorOf('2001:0db8:1:2::9'), '2001:db8:1:2');
        assert.equal(visitorOf('2001:db8::9'), '2001:db8:0:0');
        assert.equal(visitorOf('::1'), '0:0:0:0');
    });

    test('requests at the same time are counted until they end', () => {
        const turnstile = new Turnstile(2);
        const leave = turnstile.enter('a');
        turnstile.enter('a');
        assert.throws(() => {
            turnstile.enter('a');
        }, /at once/);
        turnstile.enter('b');
        leave();
        turnstile.enter('a');
    });
});

describe('the queue', () => {
    test('it does so many things at once, and goes on after a failure', async () => {
        const queue = new Queue(2);
        let running = 0;
        let most = 0;
        const results = await Promise.allSettled(
            [1, 2, 3, 4, 5].map(async (number) => {
                return queue.run(async () => {
                    running += 1;
                    most = Math.max(most, running);
                    await setTimeout(5);
                    running -= 1;
                    if (number === 1) {
                        throw new Error('failed');
                    }
                    return number;
                });
            }),
        );
        assert.equal(most, 2);
        assert.deepEqual(
            results.map((result) => {
                return result.status;
            }),
            [
                'rejected',
                ...Array.from({ length: 4 }, () => {
                    return 'fulfilled';
                }),
            ],
        );
    });
});

describe('accounts', async () => {
    const site = await startSite();
    const details = (username: string, token = site.lastToken()) => {
        return {
            inboxStart: '2026-01-01',
            password: PASSWORD,
            token,
            username,
        };
    };
    const askForLink = async (email: string) => {
        return site.visitor().send('POST', '/api/sign-up', { email });
    };
    const confirm = async (body: object) => {
        return site.visitor().send('POST', '/api/confirm', body);
    };
    const signIn = async (login: string, password = PASSWORD) => {
        return site.visitor().send('POST', '/api/sign-in', { login, password });
    };
    // links for resetting are sent after the answer
    const askForReset = async (email: string) => {
        const before = site.mail.length;
        await site.visitor().ok('POST', '/api/forgot', { email });
        while (site.mail.length === before) {
            await setTimeout(5);
        }
        return site.lastToken();
    };

    test('an account is made by opening the link', async () => {
        await askForLink('ana@example.com');
        const token = site.lastToken();
        const person = site.visitor();
        await person.ok('POST', '/api/confirm', details('ana'));
        const session = await person.ok<Session>('GET', '/api/session');
        assert.equal(session.user?.username, 'ana');
        assert.equal(session.user.email, 'ana@example.com');
        assert.equal((await signIn('ANA@example.com')).status, 200);
        assert.equal((await signIn('Ana')).status, 200);
        assert.equal((await signIn('ana', 'wrong')).status, 401);
        // the link works once
        assert.equal((await confirm(details('ana2', token))).status, 400);
    });

    test('the session cookie is hidden from scripts', async () => {
        const answer = await signIn('ana');
        assert.match(answer.cookie ?? '', /HttpOnly/);
        assert.match(answer.cookie ?? '', /SameSite=Lax/);
    });

    test('signing up with a used address looks the same and changes nothing', async () => {
        const used = await askForLink('Ana@example.com');
        assert.match(site.mail.at(-1)?.subject ?? '', /already have/);
        assert.equal(site.mail.at(-1)?.to, 'ana@example.com');
        assert.doesNotMatch(site.mail.at(-1)?.text ?? '', /token=/);
        const unused = await askForLink('unused@example.com');
        assert.deepEqual(
            [used.status, used.body],
            [unused.status, unused.body],
        );
        assert.equal((await signIn('ana')).status, 200);
    });

    test('only one account comes from the links sent to an address', async () => {
        await askForLink('hal@example.com');
        const first = site.lastToken();
        await askForLink('HAL@example.com');
        const second = site.lastToken();
        const answers = await Promise.all([
            confirm(details('hal', first)),
            confirm(details('hal2', second)),
        ]);
        const statuses = answers
            .map((answer) => {
                return answer.status;
            })
            .sort();
        assert.equal(statuses[0], 200);
        assert.ok([400, 409].includes(statuses[1] ?? 0));
    });

    test('links for one address that are opened at once wait for each other', async () => {
        const tokens: string[] = [];
        for (let count = 0; count < 3; count += 1) {
            await askForLink('lou@example.com');
            tokens.push(site.lastToken());
        }
        // Holding the first link makes the other two wait for it at the same
        // time, each with its locks still in place
        const answers = await site.database
            .transaction()
            .execute(async (transaction) => {
                await transaction
                    .selectFrom('email_tokens')
                    .select('token_hash')
                    .where('email', '=', 'lou@example.com')
                    .orderBy('expires_at')
                    .limit(1)
                    .forUpdate()
                    .execute();
                const opened = Promise.all([
                    confirm(details('lou', tokens[1])),
                    confirm(details('lou2', tokens[2])),
                ]);
                // Asked outside of the transaction, because Postgres shows a
                // transaction the same activity until it ends
                let waiting = 0;
                for (let tries = 0; tries < 200 && waiting < 2; tries += 1) {
                    await setTimeout(25);
                    const { rows } = await sql<{ count: number }>`
                        select count(*)::int as count from pg_stat_activity
                        where datname = current_database()
                            and wait_event_type = 'Lock'`.execute(
                        site.database,
                    );
                    waiting = rows[0]?.count ?? 0;
                }
                assert.equal(waiting, 2);
                return { opened };
            });
        const statuses = (await answers.opened).map((answer) => {
            return answer.status;
        });
        assert.deepEqual(statuses.sort(), [200, 400]);
    });

    test('a taken username does not use up the link', async () => {
        await askForLink('ivy@example.com');
        assert.equal((await confirm(details('ANA'))).status, 409);
        assert.equal((await confirm(details('ivy'))).status, 200);
    });

    test('bad details are refused with a reason', async () => {
        await askForLink('bob@example.com');
        const refused = async (changes: object) => {
            const answer = await confirm({ ...details('bob'), ...changes });
            assert.equal(answer.status, 400);
            return (answer.body as { error: string }).error;
        };
        assert.match(await refused({ password: 'short' }), /8 characters/);
        assert.match(await refused({ username: 'a b' }), /username/);
        assert.match(await refused({ inboxStart: 'x' }), /date/);
    });

    test('text that is not exactly one address gets no mail', async () => {
        const sent = site.mail.length;
        for (const email of [
            'nope',
            'x,victim@example.com',
            '<victim@example.com>',
            'a@example.com,b@example.com',
        ]) {
            assert.equal((await askForLink(email)).status, 400);
        }
        assert.equal(site.mail.length, sent);
    });

    test('resetting a password signs out everybody else', async () => {
        const person = await site.signUp('cat');
        const other = await askForReset('cat@example.com');
        const token = await askForReset('CAT@example.com');
        const fresh = site.visitor();
        await fresh.ok('POST', '/api/reset', {
            password: 'a new password',
            token,
        });
        const user = async (visitor: typeof person) => {
            return (await visitor.ok<Session>('GET', '/api/session')).user;
        };
        assert.equal(await user(person), null);
        assert.equal((await user(fresh))?.username, 'cat');
        assert.equal((await signIn('cat')).status, 401);
        assert.equal((await signIn('cat', 'a new password')).status, 200);
        const again = await site.visitor().send('POST', '/api/reset', {
            password: 'yet another one',
            token: other,
        });
        assert.equal(again.status, 400);
    });

    test('changing a password cancels links for resetting it', async () => {
        const person = await site.signUp('jay');
        const token = await askForReset('jay@example.com');
        await person.ok('PUT', '/api/account/password', {
            current: PASSWORD,
            password: 'a new password',
        });
        const answer = await site.visitor().send('POST', '/api/reset', {
            password: 'yet another one',
            token,
        });
        assert.equal(answer.status, 400);
    });

    test('a reset for an unknown address looks the same and sends nothing', async () => {
        const sent = site.mail.length;
        await site
            .visitor()
            .ok('POST', '/api/forgot', { email: 'nobody@example.com' });
        await setTimeout(100);
        assert.equal(site.mail.length, sent);
    });

    test('one kind of link cannot be used as the other', async () => {
        await askForLink('dee@example.com');
        const answer = await site.visitor().send('POST', '/api/reset', {
            password: 'a new password',
            token: site.lastToken(),
        });
        assert.equal(answer.status, 400);
        await site.signUp('dee');
        const token = await askForReset('dee@example.com');
        assert.equal((await confirm(details('dee2', token))).status, 400);
    });

    test('deleting an account needs the password and frees everything', async () => {
        const person = await site.signUp('eve');
        await askForReset('eve@example.com');
        const wrong = await person.send('POST', '/api/account/delete', {
            password: 'wrong',
        });
        assert.equal(wrong.status, 400);
        await person.ok('POST', '/api/account/delete', { password: PASSWORD });
        const left = await site.database
            .selectFrom('email_tokens')
            .select('email')
            .where('email', '=', 'eve@example.com')
            .execute();
        assert.deepEqual(left, []);
        await site.signUp('eve');
    });

    test('requests from another site are refused', async () => {
        const person = await site.signUp('fay');
        const answer = await person.send('POST', '/api/sign-out', undefined, {
            Origin: 'https://evil.example',
        });
        assert.equal(answer.status, 403);
        const session = await person.ok<Session>('GET', '/api/session');
        assert.equal(session.user?.username, 'fay');
    });

    test('expired links stop working and are removed', async () => {
        await askForLink('gus@example.com');
        const later = new Date(Date.now() + 8 * 24 * 60 * 60 * 1000);
        await site.accounts.removeExpired(later);
        assert.equal((await confirm(details('gus'))).status, 400);
    });

    test('an address gets only so much mail', async () => {
        const statuses: number[] = [];
        for (let count = 0; count < 6; count += 1) {
            const answer = await askForLink('kim@example.com');
            statuses.push(answer.status);
        }
        assert.deepEqual(statuses, [200, 200, 200, 200, 200, 429]);
    });

    test('guessing passwords does not lock the owner out', async () => {
        await site.signUp('lea');
        const guesser = site.visitor();
        const statuses = [];
        for (let count = 0; count < 21; count += 1) {
            const answer = await guesser.send('POST', '/api/sign-in', {
                login: 'lea',
                password: 'a guess',
            });
            statuses.push(answer.status);
        }
        assert.equal(statuses.at(-2), 401);
        assert.equal(statuses.at(-1), 429);
        assert.equal((await signIn('lea')).status, 200);
    });
});

describe('a site with HTTPS', async () => {
    const site = await startSite('https://site.example');

    test('its cookie is safe from other hosts, and signing out clears it', async () => {
        const person = await site.signUp('ana');
        const answer = await person.send('POST', '/api/sign-in', {
            login: 'ana',
            password: PASSWORD,
        });
        assert.match(answer.cookie ?? '', /^__Host-session=.*; Secure/);
        await person.ok('POST', '/api/sign-out');
        assert.equal(person.cookie, '__Host-session=');
        const session = await person.ok<Session>('GET', '/api/session');
        assert.equal(session.user, null);
    });
});
