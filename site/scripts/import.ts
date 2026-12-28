import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { createInterface } from 'node:readline/promises';
import { parseArgs } from 'node:util';
import { z } from 'zod';
import { COLORS } from '../shared/types.ts';
import type { Call } from './runImport.ts';
import { runImport } from './runImport.ts';
import { parseCSV, readSheet } from './sheet.ts';

const USAGE = `Copies decks and their candidates into an account on the site.

  npm run import -- --site <address> --user <username> --sheet <file.csv> [--decks <file.json>] [--corrections <file.json>] [--create]

  --sheet        the spreadsheet, downloaded as CSV
  --decks        a JSON list of decks from another site. Each one has a name,
                 and can have colors, a commander, notes, a primer, sections,
                 and the column of the deck if that has a different name
  --corrections  a file of misspelled entries and the cards they mean. It is
                 written with suggestions if it does not exist. Remove the wrong
                 ones, and run this again to use the rest
  --create       makes the decks. Without it, this only shows what would happen

The password is read from SITE_PASSWORD, or asked for.`;

const { values } = parseArgs({
    options: {
        corrections: { type: 'string' },
        create: { default: false, type: 'boolean' },
        decks: { type: 'string' },
        sheet: { type: 'string' },
        site: { type: 'string' },
        user: { type: 'string' },
    },
});
const { site, sheet, user } = values;
if (site === undefined || sheet === undefined || user === undefined) {
    console.log(USAGE);
    process.exit(1);
}

let cookie = '';
const call: Call = async <T>(method: string, route: string, body?: unknown) => {
    const response = await fetch(`${site.replace(/\/+$/, '')}/api${route}`, {
        body: body === undefined ? null : JSON.stringify(body),
        headers: { 'Content-Type': 'application/json', Cookie: cookie },
        method,
    });
    const received = response.headers.get('set-cookie');
    if (received !== null) {
        cookie = received.split(';')[0] ?? '';
    }
    const text = await response.text();
    if (!response.ok) {
        throw new Error(
            `${method} ${route} answered with status code ${response.status}: ${text}`,
        );
    }
    return JSON.parse(text) as T;
};

const askPassword = async () => {
    const terminal = createInterface({
        input: process.stdin,
        output: process.stdout,
    });
    const password = await terminal.question('Password (shown as you type): ');
    terminal.close();
    return password;
};

const readCorrections = () => {
    return values.corrections !== undefined && existsSync(values.corrections)
        ? (JSON.parse(readFileSync(values.corrections, 'utf8')) as Record<
              string,
              string
          >)
        : null;
};

const corrections = readCorrections();
const cards = z
    .array(z.object({ name: z.string(), quantity: z.int() }))
    .default([]);
const decks = z
    .array(
        z.strictObject({
            colors: z.array(z.enum(COLORS)).nullable().default(null),
            column: z.string().nullable().default(null),
            commander: cards,
            name: z.string(),
            notes: z.string().default(''),
            primer: z.string().default(''),
            sections: z
                .array(
                    z.strictObject({
                        cards,
                        inDeck: z.boolean(),
                        name: z.string(),
                    }),
                )
                .default([]),
        }),
    )
    .parse(
        values.decks === undefined
            ? []
            : JSON.parse(readFileSync(values.decks, 'utf8')),
    );

await call('POST', '/sign-in', {
    login: user,
    password: process.env.SITE_PASSWORD ?? (await askPassword()),
});
const { misspellings } = await runImport(call, {
    corrections: corrections ?? {},
    create: values.create,
    decks,
    log: console.log,
    sheet: readSheet(parseCSV(readFileSync(sheet, 'utf8'))),
});
if (values.corrections !== undefined && corrections === null) {
    writeFileSync(
        values.corrections,
        `${JSON.stringify(misspellings, null, 4)}\n`,
    );
    console.log(
        `Wrote ${Object.keys(misspellings).length} suggestions to ${values.corrections}.`,
    );
}
