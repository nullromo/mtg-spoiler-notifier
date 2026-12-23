import assert from 'assert';
import fs from 'fs';
import os from 'os';
import path from 'path';
import nodemailer from 'nodemailer';
import { run, section, test } from './harness';

type Sent = {
    attachments: unknown[];
    html: string;
    subject: string;
    to: string;
};

const sent: Sent[] = [];
let transportOptions: unknown;
let sendError: Error | null = null;
let closed = false;

// stands in for Gmail, so nothing in this file can send a real message
Object.assign(nodemailer, {
    createTransport: (options: unknown) => {
        transportOptions = options;
        return {
            close: () => {
                closed = true;
            },
            sendMail: (
                message: Sent,
                callback: (error: Error | null) => void,
            ) => {
                sent.push(message);
                callback(sendError);
            },
        };
    },
});
process.env.SECRET_GMAIL_APP_PASSWORD = 'app-password';

const MODULE_PATH = path.resolve(__dirname, '../src/e-mail.ts');
const originalDirectory = process.cwd();

// The recipient list is read from the working directory while the module
// loads, so each list needs a directory and a fresh copy of the module
const loadWith = async (recipients: string[]) => {
    const sandbox = fs.mkdtempSync(path.join(os.tmpdir(), 'e-mail-test-'));
    fs.writeFileSync(
        path.join(sandbox, 'recipients.json'),
        JSON.stringify(recipients),
    );
    process.chdir(sandbox);
    try {
        // eslint-disable-next-line @typescript-eslint/no-dynamic-delete
        delete require.cache[MODULE_PATH];
        // eslint-disable-next-line import/dynamic-import-chunkname
        return await import('../src/e-mail');
    } finally {
        process.chdir(originalDirectory);
        fs.rmSync(sandbox, { recursive: true });
    }
};

// ---------------------------------------------------------------------------
section('emailRecipients: who is subscribed');

test('the real address is used to send and the obfuscated one as the key', async () => {
    // the ledger is publicly downloadable, so a real address in the key would
    // undo the obfuscation in recipients.json
    const { emailRecipients } = await loadWith([
        'one***AT***example.com',
        'two***AT***example.com',
    ]);
    assert.deepStrictEqual(emailRecipients, [
        { address: 'one@example.com', id: 'email:one***AT***example.com' },
        { address: 'two@example.com', id: 'email:two***AT***example.com' },
    ]);
});

test('an empty recipient list refuses to load', async () => {
    await assert.rejects(loadWith([]), /contains no recipients/);
});

test('the list that is checked in is usable', () => {
    const recipients = JSON.parse(
        fs.readFileSync(path.resolve(__dirname, '../recipients.json'), 'utf8'),
    ) as string[];
    recipients.forEach((recipient) => {
        assert.match(recipient, /^[^@\s]+\*\*\*AT\*\*\*[^@\s]+$/);
    });
    assert.strictEqual(new Set(recipients).size, recipients.length);
});

// ---------------------------------------------------------------------------
section('EMailer: one message to one person');

test('sends the message to that recipient and nobody else', async () => {
    const { EMailer, emailRecipients } = await loadWith([
        'one***AT***example.com',
        'two***AT***example.com',
    ]);
    const attachments = [{ cid: 'Alpha', filename: 'a.png', path: 'a.png' }];
    sent.length = 0;
    await new EMailer().send(
        emailRecipients[1],
        'New card: Alpha',
        '<p>Alpha</p>',
        attachments,
    );
    assert.strictEqual(sent.length, 1);
    assert.strictEqual(sent[0].to, 'two@example.com');
    assert.strictEqual(sent[0].subject, 'New card: Alpha');
    assert.strictEqual(sent[0].html, '<p>Alpha</p>');
    assert.deepStrictEqual(sent[0].attachments, attachments);
});

test('a refused message rejects, so the card stays owed', async () => {
    const { EMailer, emailRecipients } = await loadWith([
        'one***AT***example.com',
    ]);
    sendError = new Error('Daily user sending limit exceeded');
    try {
        await assert.rejects(
            new EMailer().send(emailRecipients[0], 'subject', 'html', []),
            /sending limit exceeded/,
        );
    } finally {
        sendError = null;
    }
});

test('logs in with the password from the environment', async () => {
    const { EMailer } = await loadWith(['one***AT***example.com']);
    new EMailer().close();
    assert.deepStrictEqual(transportOptions, {
        auth: { pass: 'app-password', user: 'mtgspoilernotifier@gmail.com' },
        service: 'gmail',
    });
});

test('close shuts the transport down', async () => {
    const { EMailer } = await loadWith(['one***AT***example.com']);
    closed = false;
    new EMailer().close();
    assert.strictEqual(closed, true);
});

run('e-mail');
