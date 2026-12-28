import { createHash, randomBytes } from 'node:crypto';
import type { Selectable } from 'kysely';
import { sql } from 'kysely';
import pg from 'pg';
import type { AnyDatabase, Database, Tables } from './database.ts';
import { HTTPError } from './http.ts';
import type { SendMail } from './mail.ts';
import { hashPassword, verifyPassword } from './passwords.ts';

export type UserRow = Selectable<Tables['users']>;

const HOUR_MS = 60 * 60 * 1000;
const DAY_MS = 24 * HOUR_MS;
export const SESSION_MS = 90 * DAY_MS;
const CONFIRM_MS = 7 * DAY_MS;
const RESET_MS = HOUR_MS;
// what Postgres calls a value that has to be unique and is not
const UNIQUE_VIOLATION = '23505';

type Purpose = 'confirm' | 'reset';

export type NewAccount = {
    inboxStart: Date;
    password: string;
    username: string;
};

// Only hashes of tokens are stored, so a copy of the database does not let
// anybody sign in
const hashToken = (token: string) => {
    return createHash('sha256').update(token).digest('hex');
};

const newToken = () => {
    return randomBytes(32).toString('base64url');
};

const USERNAME_TAKEN = 'That username is taken.';
const EMAIL_TAKEN = 'That e-mail address already has an account.';
const LINK_USED = 'That link has expired or was already used.';

export class Accounts {
    private readonly database: Database;

    // compared against when no account matches, so that answering takes as
    // long as it does for a wrong password
    private readonly decoyHash = hashPassword(newToken());

    private readonly publicURL: string;

    private readonly sendMail: SendMail;

    public constructor(
        database: Database,
        sendMail: SendMail,
        publicURL: string,
    ) {
        this.database = database;
        this.publicURL = publicURL;
        this.sendMail = sendMail;
    }

    // Only mails a link. The account is made by whoever opens it, so nobody can
    // choose the password of an account for an address that is not theirs. The
    // answer is the same for an address that already has an account, so it does
    // not reveal who has one
    public readonly signUp = async (email: string) => {
        const existing = await this.findByEmail(email);
        if (existing !== undefined) {
            await this.sendMail({
                subject: 'You already have an account',
                text: `Somebody tried to sign up with this e-mail address, which already has an account with the username ${existing.username}.\n\nSign in: ${this.publicURL}/sign-in\nReset your password: ${this.publicURL}/forgot\n\nIf it was not you, you can ignore this message.\n`,
                to: existing.email,
            });
            return;
        }
        const token = await this.createEmailToken(email, 'confirm', CONFIRM_MS);
        await this.sendMail({
            subject: 'Finish signing up',
            text: `Open this link to choose a username and a password:\n\n${this.publicURL}/confirm?token=${token}\n\nIf you did not sign up, you can ignore this message.\n`,
            to: email,
        });
    };

    public readonly confirm = async (token: string, account: NewAccount) => {
        const email = await this.findEmailToken(token, 'confirm');
        await this.requireUsernameFree(account.username, undefined);
        const passwordHash = await hashPassword(account.password);
        // the link still works if the account could not be made
        const user = await this.guardUnique(async () => {
            return this.database.transaction().execute(async (transaction) => {
                await this.useEmailToken(transaction, token, 'confirm');
                return transaction
                    .insertInto('users')
                    .values({
                        email,
                        inbox_start: account.inboxStart,
                        password_hash: passwordHash,
                        username: account.username,
                    })
                    .returning('id')
                    .executeTakeFirstOrThrow();
            });
        });
        return this.startSession(user.id);
    };

    public readonly signIn = async (login: string, password: string) => {
        const user = await this.database
            .selectFrom('users')
            .selectAll()
            .where((eb) => {
                return eb.or([
                    eb(sql`lower(email)`, '=', login.toLowerCase()),
                    eb(sql`lower(username)`, '=', login.toLowerCase()),
                ]);
            })
            .executeTakeFirst();
        const matches = await verifyPassword(
            password,
            user?.password_hash ?? (await this.decoyHash),
        );
        if (user === undefined || !matches) {
            throw new HTTPError(
                401,
                'The e-mail address or password is wrong.',
            );
        }
        return this.startSession(user.id);
    };

    public readonly signOut = async (token: string) => {
        await this.database
            .deleteFrom('sessions')
            .where('token_hash', '=', hashToken(token))
            .execute();
    };

    public readonly findBySession = async (token: string) => {
        return this.database
            .selectFrom('sessions')
            .innerJoin('users', 'users.id', 'sessions.user_id')
            .selectAll('users')
            .where('sessions.token_hash', '=', hashToken(token))
            .where('sessions.expires_at', '>', new Date())
            .executeTakeFirst();
    };

    public readonly requestReset = async (email: string) => {
        const user = await this.findByEmail(email);
        if (user === undefined) {
            return;
        }
        const token = await this.createEmailToken(
            user.email,
            'reset',
            RESET_MS,
        );
        await this.sendMail({
            subject: 'Reset your password',
            text: `Open this link within an hour to choose a new password:\n\n${this.publicURL}/reset?token=${token}\n\nIf you did not ask for this, you can ignore this message.\n`,
            to: user.email,
        });
    };

    public readonly reset = async (token: string, password: string) => {
        const email = await this.findEmailToken(token, 'reset');
        const user = await this.findByEmail(email);
        if (user === undefined) {
            throw new HTTPError(400, LINK_USED);
        }
        const passwordHash = await hashPassword(password);
        await this.database.transaction().execute(async (transaction) => {
            await this.useEmailToken(transaction, token, 'reset');
            await this.setPassword(transaction, user, passwordHash);
        });
        return this.startSession(user.id);
    };

    public readonly changePassword = async (
        user: UserRow,
        current: string,
        password: string,
    ) => {
        if (!(await verifyPassword(current, user.password_hash))) {
            throw new HTTPError(400, 'The current password is wrong.');
        }
        const passwordHash = await hashPassword(password);
        await this.database.transaction().execute(async (transaction) => {
            await this.setPassword(transaction, user, passwordHash);
        });
        return this.startSession(user.id);
    };

    public readonly update = async (
        user: UserRow,
        changes: { inboxStart: Date; username: string },
    ) => {
        await this.requireUsernameFree(changes.username, user.id);
        return this.guardUnique(async () => {
            return this.database
                .updateTable('users')
                .set({
                    inbox_start: changes.inboxStart,
                    username: changes.username,
                })
                .where('id', '=', user.id)
                .returningAll()
                .executeTakeFirstOrThrow();
        });
    };

    public readonly remove = async (user: UserRow, password: string) => {
        if (!(await verifyPassword(password, user.password_hash))) {
            throw new HTTPError(400, 'The password is wrong.');
        }
        await this.database
            .deleteFrom('users')
            .where('id', '=', user.id)
            .execute();
        await this.database
            .deleteFrom('email_tokens')
            .where(sql`lower(email)`, '=', user.email.toLowerCase())
            .execute();
    };

    public readonly removeExpired = async (now: Date) => {
        await this.database
            .deleteFrom('sessions')
            .where('expires_at', '<=', now)
            .execute();
        await this.database
            .deleteFrom('email_tokens')
            .where('expires_at', '<=', now)
            .execute();
    };

    private readonly findByEmail = async (email: string) => {
        return this.database
            .selectFrom('users')
            .selectAll()
            .where(sql`lower(email)`, '=', email.toLowerCase())
            .executeTakeFirst();
    };

    private readonly requireUsernameFree = async (
        username: string,
        userID: number | undefined,
    ) => {
        const other = await this.database
            .selectFrom('users')
            .select('id')
            .where(sql`lower(username)`, '=', username.toLowerCase())
            .executeTakeFirst();
        if (other !== undefined && other.id !== userID) {
            throw new HTTPError(409, USERNAME_TAKEN);
        }
    };

    // two people can pick the same username at the same moment, and then the
    // index is what stops the second one
    private readonly guardUnique = async <T>(write: () => Promise<T>) => {
        try {
            return await write();
        } catch (error) {
            if (
                error instanceof pg.DatabaseError &&
                error.code === UNIQUE_VIOLATION
            ) {
                throw new HTTPError(
                    409,
                    error.constraint === 'users_email'
                        ? EMAIL_TAKEN
                        : USERNAME_TAKEN,
                );
            }
            throw error;
        }
    };

    private readonly createEmailToken = async (
        email: string,
        purpose: Purpose,
        lifetimeMS: number,
    ) => {
        const token = newToken();
        await this.database
            .insertInto('email_tokens')
            .values({
                email,
                expires_at: new Date(Date.now() + lifetimeMS),
                purpose,
                token_hash: hashToken(token),
            })
            .execute();
        return token;
    };

    // the address that a link was sent to
    private readonly findEmailToken = async (
        token: string,
        purpose: Purpose,
    ) => {
        const row = await this.database
            .selectFrom('email_tokens')
            .select('email')
            .where('token_hash', '=', hashToken(token))
            .where('purpose', '=', purpose)
            .where('expires_at', '>', new Date())
            .executeTakeFirst();
        if (row === undefined) {
            throw new HTTPError(400, LINK_USED);
        }
        return row.email;
    };

    // A token works once, and using it cancels the others sent for the same
    // purpose
    private readonly useEmailToken = async (
        transaction: AnyDatabase,
        token: string,
        purpose: Purpose,
    ) => {
        const tokenHash = hashToken(token);
        // Two links for one address can be opened at the same moment. Locking
        // all of its tokens in the same order makes the second one wait, where
        // it could deadlock otherwise
        const tokens = await transaction
            .selectFrom('email_tokens')
            .select('token_hash')
            .where('purpose', '=', purpose)
            .where(
                sql<boolean>`lower(email) = (
                    select lower(used.email) from email_tokens as used
                    where used.token_hash = ${tokenHash}
                        and used.purpose = ${purpose}
                )`,
            )
            .orderBy('token_hash')
            .forUpdate()
            .execute();
        const hashes = tokens.map((row) => {
            return row.token_hash;
        });
        if (!hashes.includes(tokenHash)) {
            throw new HTTPError(400, LINK_USED);
        }
        await transaction
            .deleteFrom('email_tokens')
            .where('token_hash', 'in', hashes)
            .execute();
    };

    // everybody who was signed in with the old password is signed out, and
    // links for resetting it stop working
    private readonly setPassword = async (
        transaction: AnyDatabase,
        user: UserRow,
        passwordHash: string,
    ) => {
        await transaction
            .updateTable('users')
            .set({ password_hash: passwordHash })
            .where('id', '=', user.id)
            .execute();
        await transaction
            .deleteFrom('sessions')
            .where('user_id', '=', user.id)
            .execute();
        await transaction
            .deleteFrom('email_tokens')
            .where(sql`lower(email)`, '=', user.email.toLowerCase())
            .where('purpose', '=', 'reset')
            .execute();
    };

    private readonly startSession = async (userID: number) => {
        const token = newToken();
        await this.database
            .insertInto('sessions')
            .values({
                expires_at: new Date(Date.now() + SESSION_MS),
                token_hash: hashToken(token),
                user_id: userID,
            })
            .execute();
        return token;
    };
}
