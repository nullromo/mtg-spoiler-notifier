import type {
    Generated,
    GeneratedAlways,
    JSONColumnType,
    Transaction,
} from 'kysely';
import { Kysely, PostgresDialect, sql } from 'kysely';
import { Migrator } from 'kysely/migration';
import pg from 'pg';
import type { Color, DeckContent, Section } from '../shared/types.ts';

export type Tables = {
    // every card the notifier has delivered, once each. An account's inbox is
    // these and the cards it has added, minus its reviews, so a delivery is
    // stored in exactly one place
    arrivals: {
        arrived_at: Generated<Date>;
        card_name: string;
        spam_reason: string | null;
    };
    candidates: {
        card_name: string;
        deck_id: string;
        filed_at: Generated<Date>;
    };
    // rows are not deleted, because decks and candidates refer to cards by
    // name even after Scryfall has withdrawn the name
    cards: {
        back: string | null;
        banned_in: string[];
        colors: Color[];
        cost: string;
        face_names: string[];
        front: string | null;
        // Scryfall's number. The cost alone does not tell, because only some
        // cards with two costs add them up
        mana_value: number;
        name: string;
        search_name: string;
        seen_at: Date;
        set_name: string;
        text: string;
        type_line: string;
        url: string;
    };
    decks: {
        // the names in the sections that are in the deck
        card_names: GeneratedAlways<string[]>;
        colors: GeneratedAlways<Color[]>;
        commanders: GeneratedAlways<string[]>;
        content: JSONColumnType<DeckContent>;
        created_at: Generated<Date>;
        id: string;
        name: GeneratedAlways<string>;
        // the sections that are not in the deck
        outside: GeneratedAlways<Section[]>;
        pictures: GeneratedAlways<string[]>;
        // when the cards that are in the deck changed. Its versions have the
        // times of all saves
        updated_at: Generated<Date>;
        user_id: number;
        version: Generated<number>;
    };
    email_tokens: {
        email: string;
        expires_at: Date;
        purpose: 'confirm' | 'reset';
        token_hash: string;
    };
    // every printing of every card that the site has seen in Scryfall's file, by
    // Scryfall's id. The ones that are not here are new
    printings: { id: string };
    // the reprints that a user has dismissed or moved to the inbox
    reprint_reviews: {
        reprint_id: string;
        reviewed_at: Generated<Date>;
        user_id: number;
    };
    // printings of cards that existed before, with art or a look that their
    // card did not have
    reprints: {
        // null for the ones from before the site looked for reprints
        arrived_at: Date | null;
        back: string | null;
        card_name: string;
        front: string | null;
        id: string;
        reason: string;
        // in the form 2026-12-31, which sorts by time
        released_at: string;
        set_name: string;
        url: string;
    };
    reviews: {
        // when the user put the card in the inbox to look at it later, which
        // can be any card. Null for cards that are only there because they
        // arrived
        added_at: Date | null;
        card_name: string;
        // to be shown in the inbox even if it is a kind of card that is spam
        moved: Generated<boolean>;
        // null while the card is still waiting for a review
        outcome: 'dismissed' | 'filed' | null;
        // the reprint whose picture the inbox shows, or null for the usual one
        reprint_id: string | null;
        reviewed_at: Generated<Date>;
        user_id: number;
    };
    sessions: { expires_at: Date; token_hash: string; user_id: number };
    settings: { key: string; value: string };
    users: {
        created_at: Generated<Date>;
        email: string;
        // to be shown the reprints from before the site looked for them
        has_first_reprints: Generated<boolean>;
        id: Generated<number>;
        inbox_start: Date;
        password_hash: string;
        username: string;
    };
    versions: {
        content: JSONColumnType<DeckContent>;
        deck_id: string;
        number: number;
        // candidates that this save took off the list, which restoring an
        // earlier version puts back
        removed_candidates: Generated<string[]>;
        saved_at: Generated<Date>;
        // how many cards are in the deck
        size: number;
    };
};

export type Database = Kysely<Tables>;

export type AnyDatabase = Database | Transaction<Tables>;

const initial = `
    create extension if not exists pg_trgm;

    create table users (
        id integer generated always as identity primary key,
        email text not null,
        username text not null,
        password_hash text not null,
        inbox_start timestamptz not null,
        created_at timestamptz not null default now()
    );
    create unique index users_email on users (lower(email));
    create unique index users_username on users (lower(username));

    create table sessions (
        token_hash text primary key,
        user_id integer not null references users on delete cascade,
        expires_at timestamptz not null
    );
    create index sessions_user on sessions (user_id);

    create table email_tokens (
        token_hash text primary key,
        email text not null,
        purpose text not null check (purpose in ('confirm', 'reset')),
        expires_at timestamptz not null
    );
    create index email_tokens_email on email_tokens (lower(email));

    create table cards (
        name text primary key,
        search_name text not null,
        face_names text[] not null,
        colors text[] not null,
        cost text not null,
        type_line text not null,
        text text not null,
        set_name text not null,
        front text,
        back text,
        url text not null,
        seen_at timestamptz not null
    );
    create index cards_search on cards using gin (search_name gin_trgm_ops);
    create index cards_search_exact on cards (search_name);
    create index cards_faces on cards using gin (face_names);

    create table arrivals (
        card_name text primary key references cards,
        spam_reason text,
        arrived_at timestamptz not null default now()
    );
    create index arrivals_at on arrivals (arrived_at);

    create table reviews (
        user_id integer not null references users on delete cascade,
        card_name text not null references arrivals,
        moved boolean not null default false,
        outcome text check (outcome in ('dismissed', 'filed')),
        reviewed_at timestamptz not null default now(),
        primary key (user_id, card_name)
    );

    create table decks (
        id text primary key,
        user_id integer not null references users on delete cascade,
        content jsonb not null,
        version integer not null default 1,
        saved_at timestamptz not null default now(),
        created_at timestamptz not null default now(),
        -- what lists of decks show, kept apart so that making one does not read
        -- every note and primer
        name text not null generated always as (content ->> 'name') stored,
        colors jsonb generated always as (nullif(content -> 'colors', 'null'))
            stored,
        commanders jsonb not null generated always as
            (jsonb_path_query_array(content, '$.commander[*].name')) stored,
        card_names jsonb not null generated always as
            (jsonb_path_query_array(content, '$.sections[*].cards[*].name'))
            stored
    );
    create index decks_user on decks (user_id);

    create table candidates (
        deck_id text not null references decks on delete cascade,
        card_name text not null references cards,
        filed_at timestamptz not null default now(),
        primary key (deck_id, card_name)
    );

    create table versions (
        deck_id text not null references decks on delete cascade,
        number integer not null,
        content jsonb not null,
        size integer not null,
        removed_candidates text[] not null default '{}',
        saved_at timestamptz not null default now(),
        primary key (deck_id, number)
    );

    create table settings (key text primary key, value text not null);
`;

const markSections = (table: 'decks' | 'versions') => {
    return `
        update ${table} set content = jsonb_set(content, '{sections}', (
            select coalesce(
                jsonb_agg('{"inDeck": true}'::jsonb || section order by position),
                '[]'
            )
            from jsonb_array_elements(content -> 'sections')
                with ordinality as listed (section, position)
        ));
    `;
};

const sectionsOutside = `
    ${markSections('decks')}
    ${markSections('versions')}
    alter table decks
        alter column card_names set expression as (jsonb_path_query_array(
            content, '$.sections[*] ? (@.inDeck == true).cards[*].name'
        )),
        add column outside jsonb not null generated always as (
            jsonb_path_query_array(
                content, '$.sections[*] ? (@.inDeck == false)'
            )
        ) stored;
`;

// Run in order of name when the server starts. The name is what records that a
// migration has run, so one that has shipped cannot be renamed or edited
const migrations = {
    '0001-initial': {
        up: async (database: Kysely<unknown>) => {
            await sql.raw(initial).execute(database);
        },
    },
    '0002-sections-outside': {
        up: async (database: Kysely<unknown>) => {
            await sql.raw(sectionsOutside).execute(database);
        },
    },
    '0003-skipping': {
        up: async (database: Kysely<unknown>) => {
            await sql`
                alter table reviews add column skipped_at timestamptz
            `.execute(database);
        },
    },
    '0004-no-skipping': {
        up: async (database: Kysely<unknown>) => {
            await sql`
                alter table reviews drop column skipped_at
            `.execute(database);
        },
    },
    // the pictures come from other printings than the ones in the last file
    '0005-read-cards-again': {
        up: async (database: Kysely<unknown>) => {
            await sql`
                delete from settings where key = 'catalog_refreshed_at'
            `.execute(database);
        },
    },
    // a deck without any colors is colorless
    '0006-colors-required': {
        up: async (database: Kysely<unknown>) => {
            await sql
                .raw(
                    `
                    update decks set content = content || '{"colors": []}'
                    where content -> 'colors' = 'null';
                    update versions set content = content || '{"colors": []}'
                    where content -> 'colors' = 'null';
                    alter table decks alter column colors set not null;
                `,
                )
                .execute(database);
        },
    },
    // the numbers are in the file that the cards came from
    '0007-mana-values': {
        up: async (database: Kysely<unknown>) => {
            await sql`
                alter table cards add column mana_value real not null default 0
            `.execute(database);
            await sql`
                delete from settings where key = 'catalog_refreshed_at'
            `.execute(database);
        },
    },
    // A deck of 100 cards is taken to be for Commander, in its history too, so
    // that going back to an earlier version keeps the format
    '0008-formats': {
        up: async (database: Kysely<unknown>) => {
            await sql
                .raw(
                    `
                    alter table cards
                        add column banned_in text[] not null default '{}';
                    delete from settings where key = 'catalog_refreshed_at';

                    create temporary table formats on commit drop as
                        select decks.id, jsonb_build_object('format',
                            case when versions.size = 100 then 'commander' end
                        ) as format
                        from decks left join versions
                            on versions.deck_id = decks.id
                            and versions.number = decks.version;
                    update decks set content = content || formats.format
                    from formats where formats.id = decks.id;
                    update versions set content = content || formats.format
                    from formats where formats.id = versions.deck_id;
                `,
                )
                .execute(database);
        },
    },
    // a deck for any other format has none
    '0009-fewer-formats': {
        up: async (database: Kysely<unknown>) => {
            const clear = (table: 'decks' | 'versions') => {
                return `
                    update ${table} set content = content || '{"format": null}'
                    where content ->> 'format' not in (
                        'commander', 'legacy', 'modern', 'pauper', 'pioneer',
                        'standard', 'vintage'
                    );
                `;
            };
            await sql
                .raw(`${clear('decks')} ${clear('versions')}`)
                .execute(database);
        },
    },
    // Finds the last version of each deck with other cards than the version
    // before it. As in deckChanges(), it does not matter which section of the
    // deck a card is in
    '0010-when-cards-changed': {
        up: async (database: Kysely<unknown>) => {
            await sql
                .raw(
                    `
                    alter table decks rename column saved_at to updated_at;

                    with lists as (
                        select deck_id, number, saved_at, (
                            select jsonb_object_agg(name, quantity)
                            from (
                                select
                                    card ->> 'name' as name,
                                    sum((card ->> 'quantity')::int) as quantity
                                from (
                                    select jsonb_array_elements(
                                        content -> 'commander'
                                    )
                                    union all
                                    select jsonb_array_elements(
                                        section -> 'cards'
                                    )
                                    from jsonb_array_elements(
                                        content -> 'sections'
                                    ) as section
                                    where (section ->> 'inDeck')::boolean
                                ) as cards (card)
                                group by 1
                            ) as counts
                        ) as list
                        from versions
                    ), compared as (
                        select *, number = 1 or list is distinct from lag(list)
                            over (partition by deck_id order by number)
                            as changed
                        from lists
                    ), latest as (
                        select distinct on (deck_id) deck_id, saved_at
                        from compared
                        where changed
                        order by deck_id, number desc
                    )
                    update decks set updated_at = latest.saved_at
                    from latest where latest.deck_id = decks.id;
                `,
                )
                .execute(database);
        },
    },
    '0011-pictures': {
        up: async (database: Kysely<unknown>) => {
            await sql
                .raw(
                    `
                    update decks set content = '{"picture": null}' || content;
                    update versions
                        set content = '{"picture": null}' || content;
                    alter table decks add column picture text
                        generated always as (content ->> 'picture') stored;
                `,
                )
                .execute(database);
        },
    },
    '0012-several-pictures': {
        up: async (database: Kysely<unknown>) => {
            const makeList = (table: 'decks' | 'versions') => {
                return `
                    update ${table} set content = content - 'picture' ||
                        jsonb_build_object('pictures', case
                            when content ->> 'picture' is null then '[]'
                            else jsonb_build_array(content -> 'picture')
                        end);
                `;
            };
            await sql
                .raw(
                    `
                    alter table decks drop column picture;
                    ${makeList('decks')}
                    ${makeList('versions')}
                    alter table decks add column pictures jsonb not null
                        generated always as (content -> 'pictures') stored;
                `,
                )
                .execute(database);
        },
    },
    '0013-added-to-the-inbox': {
        up: async (database: Kysely<unknown>) => {
            await sql`
                alter table reviews
                    add column added_at timestamptz,
                    drop constraint reviews_card_name_fkey,
                    add foreign key (card_name) references cards
            `.execute(database);
        },
    },
    '0014-same-on-both-sides': {
        up: async (database: Kysely<unknown>) => {
            await sql`
                update arrivals set spam_reason = 'Same card on both sides'
                where spam_reason is null and card_name ~ ${'^(.+) // \\1$'}
            `.execute(database);
        },
    },
    '0015-reprints': {
        up: async (database: Kysely<unknown>) => {
            await sql
                .raw(
                    `
                    create table printings (id text primary key);
                    create table reprints (
                        id text primary key references printings,
                        card_name text not null references cards,
                        front text,
                        back text,
                        set_name text not null,
                        url text not null,
                        reason text not null,
                        released_at text not null,
                        arrived_at timestamptz
                    );
                    create table reprint_reviews (
                        user_id integer not null
                            references users on delete cascade,
                        reprint_id text not null references reprints,
                        reviewed_at timestamptz not null default now(),
                        primary key (user_id, reprint_id)
                    );
                    alter table reviews
                        add column reprint_id text references reprints;
                    -- the first account belongs to the owner of the site, who
                    -- is the only one that asked for them
                    alter table users add column
                        has_first_reprints boolean not null default false;
                    update users set has_first_reprints = true
                    where id = (select min(id) from users);
                    -- all printings have to be read
                    delete from settings where key = 'catalog_refreshed_at';
                `,
                )
                .execute(database);
        },
    },
};

export const connect = (databaseURL: string): Database => {
    const pool = new pg.Pool({
        connectionString: databaseURL,
        max: 20,
        // nothing the site does takes this long, so a query that does is
        // stopped before it holds up everybody else
        statement_timeout: 15000,
    });
    // an unused connection breaks when the database restarts. The pool replaces
    // it, but without a listener here the error would end the process
    pool.on('error', (error) => {
        console.error('Lost a database connection:', error.message);
    });
    return new Kysely<Tables>({ dialect: new PostgresDialect({ pool }) });
};

export const migrate = async (
    database: Database,
    last?: keyof typeof migrations,
) => {
    const migrator = new Migrator({
        db: database,
        provider: {
            getMigrations: () => {
                return Promise.resolve(migrations);
            },
        },
    });
    const { error, results } = await (last === undefined
        ? migrator.migrateToLatest()
        : migrator.migrateTo(last));
    if (error !== undefined) {
        throw error instanceof Error
            ? error
            : new Error('A database migration failed.', { cause: error });
    }
    return (results ?? []).map((result) => {
        return result.migrationName;
    });
};
