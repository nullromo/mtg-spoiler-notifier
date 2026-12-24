// Tests for the run loop's limits and housekeeping.
//
// Importing src/main.ts runs the notifier, so each test starts it as a child
// process in a throwaway directory with test/mock-services.js standing in for
// Scryfall, Gmail, and Discord. test/regression.sh drives the program the same
// way, but across several runs, to prove that nothing is lost or duplicated.

import assert from 'assert';
import { spawnSync } from 'child_process';
import fs from 'fs';
import os from 'os';
import path from 'path';
import type { Ledger } from '../src/deliveryLedger';
import { DeliveryLedger } from '../src/deliveryLedger';
import { run, section, test } from './harness';

const REPO = path.resolve(__dirname, '..');
const EMAIL = 'email:someone***AT***example.com';
const QUOYLES = 'discord:quoyles-quarters';
const EAST_BAY = 'discord:east-bay-magic';

type Scenario = {
    args?: string[];
    broken?: string[];
    catalog: string[];
    discordFailsOn?: string;
    known: string[];
    // what the two settings for the site are, when it is turned on
    site?: { token: string; url: string };
};

const names = (count: number) => {
    return Array.from({ length: count }, (_, index) => {
        return `Card ${index}`;
    });
};

const runNotifier = (scenario: Scenario) => {
    const sandbox = fs.mkdtempSync(path.join(os.tmpdir(), 'main-test-'));
    const inSandbox = (name: string) => {
        return path.join(sandbox, name);
    };
    try {
        fs.mkdirSync(inSandbox('images'));
        fs.writeFileSync(inSandbox('images/.gitkeep'), '');
        fs.writeFileSync(inSandbox('notified.txt'), '');
        fs.writeFileSync(inSandbox('downloaded.txt'), '');
        fs.writeFileSync(
            inSandbox('catalog.json'),
            JSON.stringify(scenario.catalog),
        );
        fs.writeFileSync(
            inSandbox('previous-results.json'),
            JSON.stringify(scenario.known),
        );
        fs.writeFileSync(
            inSandbox('recipients.json'),
            '["someone***AT***example.com"]',
        );
        const child = spawnSync(
            process.execPath,
            [
                '-r',
                require.resolve('ts-node/register/transpile-only'),
                '-r',
                path.join(REPO, 'test/mock-services.js'),
                path.join(REPO, 'src/main.ts'),
                ...(scenario.args ?? []),
            ],
            {
                cwd: sandbox,
                encoding: 'utf8',
                env: {
                    ...process.env,
                    HARNESS_BROKEN: JSON.stringify(scenario.broken ?? []),
                    HARNESS_CATALOG: inSandbox('catalog.json'),
                    HARNESS_DISCORD_FAILS_ON: scenario.discordFailsOn ?? '',
                    HARNESS_IMAGE_LOG: inSandbox('downloaded.txt'),
                    NOTIFY_LOG: inSandbox('notified.txt'),
                    SECRET_EAST_BAY_MAGIC_DISCORD_WEBHOOK:
                        'https://discord.invalid/b',
                    SECRET_GMAIL_APP_PASSWORD: 'test',
                    SECRET_QUOYLES_QUARTERS_DISCORD_WEBHOOK:
                        'https://discord.invalid/a',
                    SECRET_SITE_TOKEN: scenario.site?.token ?? '',
                    SITE_URL: scenario.site?.url ?? '',
                    TS_NODE_PROJECT: path.join(REPO, 'tsconfig.json'),
                },
            },
        );
        const notified = fs
            .readFileSync(inSandbox('notified.txt'), 'utf8')
            .split('\n');
        return {
            deliveredTo: (destination: string) => {
                return notified.filter((line) => {
                    return line.startsWith(`${destination}|`);
                }).length;
            },
            downloads: fs
                .readFileSync(inSandbox('downloaded.txt'), 'utf8')
                .split('\n')
                .filter(Boolean).length,
            exitCode: child.status,
            images: fs.readdirSync(inSandbox('images')),
            // a run that refuses to start leaves no ledger behind
            ledger: fs.existsSync(inSandbox('results.json'))
                ? (JSON.parse(
                      fs.readFileSync(inSandbox('results.json'), 'utf8'),
                  ) as Ledger)
                : DeliveryLedger.empty(),
            output: `${child.stdout}${child.stderr}`,
        };
    } finally {
        fs.rmSync(sandbox, { recursive: true });
    }
};

// ---------------------------------------------------------------------------
section('limits on a single run');

test('delivery stops at the per-run limit and the rest stays owed', () => {
    const result = runNotifier({
        catalog: ['Old Card', ...names(25)],
        known: ['Old Card'],
    });
    assert.strictEqual(result.exitCode, 0, result.output);
    assert.strictEqual(result.deliveredTo('email:someone@example.com'), 20);
    assert.strictEqual(
        result.deliveredTo('discord:https://discord.invalid/a'),
        20,
    );
    [EMAIL, QUOYLES, EAST_BAY].forEach((id) => {
        assert.strictEqual(result.ledger.outstanding[id]?.length, 5, id);
    });
});

test('fetching stops at the per-run limit, and failing that often is unhealthy', () => {
    const broken = names(105);
    const result = runNotifier({
        broken,
        catalog: ['Old Card', ...broken],
        known: ['Old Card'],
    });
    assert.ok(result.output.includes('Reached the per-run fetch limit.'));
    assert.strictEqual(
        result.output.split('Could not fetch card').length - 1,
        100,
    );
    assert.notStrictEqual(result.exitCode, 0);
    // failing the run must not lose what is owed
    assert.strictEqual(result.ledger.outstanding[EMAIL]?.length, 105);
});

test('a destination that keeps failing is skipped without holding up others', () => {
    const result = runNotifier({
        catalog: ['Old Card', ...names(6)],
        discordFailsOn: 'discord.invalid/a',
        known: ['Old Card'],
    });
    assert.strictEqual(result.exitCode, 0, result.output);
    assert.strictEqual(
        result.output.split("to Quoyle's Quarters, so it stays owed").length -
            1,
        3,
    );
    assert.strictEqual(result.ledger.outstanding[QUOYLES]?.length, 6);
    assert.strictEqual(
        result.deliveredTo('discord:https://discord.invalid/b'),
        6,
    );
    assert.strictEqual(result.deliveredTo('email:someone@example.com'), 6);
});

// ---------------------------------------------------------------------------
section('the site');

const SITE = { token: 'site-token', url: 'https://site.invalid/' };

test('the site gets every card, even past the limit for the others', () => {
    const result = runNotifier({
        catalog: ['Old Card', ...names(25)],
        known: ['Old Card'],
        site: SITE,
    });
    assert.strictEqual(result.exitCode, 0, result.output);
    assert.strictEqual(result.deliveredTo('site'), 25);
    assert.strictEqual(result.deliveredTo('email:someone@example.com'), 20);
    assert.deepStrictEqual(result.ledger.outstanding.site, []);
    assert.strictEqual(result.ledger.outstanding[EMAIL]?.length, 5);
    // the cards that only the site was sent did not need their images
    assert.strictEqual(result.downloads, 20);
});

test('the site is caught up at first instead of getting every old card', () => {
    const result = runNotifier({
        catalog: ['Old Card', 'Older Card', 'New Card'],
        known: ['Old Card', 'Older Card'],
        site: SITE,
    });
    assert.strictEqual(result.exitCode, 0, result.output);
    assert.strictEqual(result.deliveredTo('site'), 1);
});

test('a site that refuses cards stays owed them and holds up nobody', () => {
    const result = runNotifier({
        catalog: ['Old Card', ...names(5)],
        known: ['Old Card'],
        site: { ...SITE, token: 'wrong' },
    });
    assert.strictEqual(result.exitCode, 0, result.output);
    assert.strictEqual(result.deliveredTo('site'), 0);
    assert.strictEqual(result.ledger.outstanding.site?.length, 5);
    assert.strictEqual(result.deliveredTo('email:someone@example.com'), 5);
    assert.ok(!result.output.includes('Bearer'), 'the token was printed');
});

test('half of the settings stops the run before anything is recorded', () => {
    const result = runNotifier({
        catalog: ['Old Card', 'New Card'],
        known: ['Old Card'],
        site: { ...SITE, token: '' },
    });
    assert.notStrictEqual(result.exitCode, 0);
    assert.ok(result.output.includes('have to be set together'));
    assert.deepStrictEqual(result.ledger, DeliveryLedger.empty());
    assert.strictEqual(result.deliveredTo('email:someone@example.com'), 0);
});

// ---------------------------------------------------------------------------
section('housekeeping');

test('a card with slashes in its name is delivered and its image removed', () => {
    const result = runNotifier({
        catalog: ['Old Card', 'Fire // Ice'],
        known: ['Old Card'],
    });
    assert.strictEqual(result.exitCode, 0, result.output);
    assert.strictEqual(result.deliveredTo('email:someone@example.com'), 1);
    assert.deepStrictEqual(result.images, ['.gitkeep']);
});

test('-n forgets that many cards, so they are sent again', () => {
    const result = runNotifier({
        args: ['-n', '2'],
        catalog: names(5),
        known: names(5),
    });
    assert.strictEqual(result.exitCode, 0, result.output);
    assert.strictEqual(result.deliveredTo('email:someone@example.com'), 2);
});

run('main');
