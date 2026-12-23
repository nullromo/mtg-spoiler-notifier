import assert from 'assert';
import fs from 'fs';
import os from 'os';
import path from 'path';
import type { Ledger } from '../src/deliveryLedger';
import { DeliveryLedger } from '../src/deliveryLedger';
import { FileTools } from '../src/fileTools';
import { run, section, test } from './harness';

const LEDGER: Ledger = {
    known: ['Alpha', 'Bravo'],
    lastDeliveredAt: {},
    outstanding: { 'discord:somewhere': ['Bravo'] },
    unfetchableSince: {},
};

// FileTools works on fixed names in the working directory, so each test gets a
// throwaway one
const inSandbox = (body: () => void) => {
    return () => {
        const originalDirectory = process.cwd();
        const sandbox = fs.mkdtempSync(path.join(os.tmpdir(), 'files-test-'));
        process.chdir(sandbox);
        try {
            body();
        } finally {
            process.chdir(originalDirectory);
            fs.rmSync(sandbox, { recursive: true });
        }
    };
};

// ---------------------------------------------------------------------------
section('getPreviousLedger: what the last run handed over');

test(
    'a missing file is unreadable rather than an empty ledger',
    inSandbox(() => {
        const load = FileTools.getPreviousLedger();
        assert.ok(load.status === 'unreadable');
        assert.match(load.reason, /previous-results\.json/);
    }),
);

test(
    'a damaged file is unreadable',
    inSandbox(() => {
        fs.writeFileSync('previous-results.json', '{"known": [');
        assert.strictEqual(FileTools.getPreviousLedger().status, 'unreadable');
    }),
);

// ---------------------------------------------------------------------------
section('saveLedger: what this run hands over');

test(
    'a saved ledger reads back the same on the next run',
    inSandbox(() => {
        FileTools.saveLedger(LEDGER);
        fs.renameSync('results.json', 'previous-results.json');
        assert.deepStrictEqual(FileTools.getPreviousLedger(), {
            ledger: LEDGER,
            status: 'loaded',
        });
    }),
);

test(
    'an empty ledger does not overwrite a good one',
    inSandbox(() => {
        FileTools.saveLedger(LEDGER);
        const before = fs.readFileSync('results.json', 'utf8');
        FileTools.saveLedger(DeliveryLedger.empty());
        assert.strictEqual(fs.readFileSync('results.json', 'utf8'), before);
    }),
);

// ---------------------------------------------------------------------------
section('cleaning up card images');

test(
    'removeFiles reports a file it cannot remove and carries on',
    inSandbox(() => {
        fs.writeFileSync('a.png', '');
        fs.writeFileSync('c.png', '');
        const reported: string[] = [];
        const realError = console.error;
        console.error = (message: string) => {
            reported.push(message);
        };
        try {
            FileTools.removeFiles(['a.png', 'missing.png', 'c.png']);
        } finally {
            console.error = realError;
        }
        assert.deepStrictEqual(fs.readdirSync('.'), []);
        assert.deepStrictEqual(reported, ['Could not remove missing.png:']);
    }),
);

test(
    'removeImages empties the folder but keeps .gitkeep',
    inSandbox(() => {
        fs.mkdirSync('images');
        fs.writeFileSync('images/.gitkeep', '');
        fs.writeFileSync('images/Alpha.png', '');
        fs.writeFileSync('images/Alpha_face2.png', '');
        FileTools.removeImages();
        assert.deepStrictEqual(fs.readdirSync('images'), ['.gitkeep']);
    }),
);

run('fileTools');
