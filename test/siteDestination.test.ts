import assert from 'assert';
import type { IncomingMessage, Server } from 'http';
import http from 'http';
import type { AddressInfo } from 'net';
import { readSiteSettings, sendToSite } from '../src/siteDestination';
import { Util } from '../src/util';
import { run, section, test } from './harness';

type Received = { body: string; request: IncomingMessage };

// Sends one card to a real server that gives the same answer to everything, and
// returns what that server received
const deliver = async (status: number, answer: string) => {
    const received: Received[] = [];
    const server = await new Promise<Server>((resolve) => {
        const created = http.createServer((request, response) => {
            let body = '';
            request.on('data', (chunk) => {
                body += String(chunk);
            });
            request.on('end', () => {
                received.push({ body, request });
                response.writeHead(status, {
                    'Content-Type': 'application/json',
                });
                response.end(answer);
            });
        });
        created.listen(0, '127.0.0.1', () => {
            resolve(created);
        });
    });
    const { port } = server.address() as AddressInfo;
    try {
        await sendToSite(
            { token: 'secret', url: `http://127.0.0.1:${port}` },
            'Fire // Ice',
            { layout: 'split' },
        );
    } finally {
        server.close();
    }
    return received;
};

// ---------------------------------------------------------------------------
section('readSiteSettings: whether there is a site');

test('no settings, or empty ones, means there is no site', () => {
    assert.strictEqual(readSiteSettings({}), null);
    // GitHub passes a secret that does not exist as an empty string
    assert.strictEqual(
        readSiteSettings({ SECRET_SITE_TOKEN: '', SITE_URL: '' }),
        null,
    );
});

test('both settings are needed', () => {
    assert.throws(() => {
        readSiteSettings({ SITE_URL: 'https://site.example' });
    }, /set together/);
    assert.throws(() => {
        readSiteSettings({ SECRET_SITE_TOKEN: 'secret' });
    }, /set together/);
});

test('a slash at the end of the address does not matter', () => {
    assert.deepStrictEqual(
        readSiteSettings({
            SECRET_SITE_TOKEN: 'secret',
            SITE_URL: 'https://site.example/',
        }),
        { token: 'secret', url: 'https://site.example' },
    );
});

// ---------------------------------------------------------------------------
section('sendToSite: one card');

test('the card goes out whole, with its name and the token', async () => {
    const [{ body, request }] = await deliver(
        200,
        JSON.stringify({ stored: 'Fire // Ice' }),
    );
    assert.strictEqual(request.method, 'POST');
    assert.strictEqual(request.url, '/api/deliveries');
    assert.strictEqual(request.headers.authorization, 'Bearer secret');
    assert.deepStrictEqual(JSON.parse(body), {
        card: { layout: 'split' },
        name: 'Fire // Ice',
    });
});

test('an answer that does not repeat the name is a failure', async () => {
    const answers = ['', '{}', '<html></html>', '{"stored":"Fire"}', 'null'];
    for (const answer of answers) {
        // eslint-disable-next-line no-await-in-loop
        await assert.rejects(deliver(200, answer), /without confirming/);
    }
});

test('an error from the site is a failure, and is logged without the token', async () => {
    await assert.rejects(deliver(500, '{}'), (error) => {
        const description = Util.describeError(error);
        return description.includes('500') && !description.includes('secret');
    });
});

run('siteDestination');
