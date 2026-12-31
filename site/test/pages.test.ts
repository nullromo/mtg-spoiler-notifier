import assert from 'node:assert/strict';
import { after, before, describe, test } from 'node:test';
import type { ComponentType } from 'react';
import { createElement } from 'react';
import { renderToString } from 'react-dom/server';
import { StaticRouter } from 'react-router';
import type { ViteDevServer } from 'vite';
import { createServer } from 'vite';
import type { Session } from '../shared/types.ts';
import type { SessionContext as Context } from '../web/hooks.ts';

const SIGNED_OUT: Session = {
    counts: { decks: 0, inbox: 0, reprints: 0, spam: 0 },
    user: null,
};
const SIGNED_IN: Session = {
    counts: { decks: 0, inbox: 0, reprints: 0, spam: 0 },
    user: {
        email: 'ann@example.com',
        inboxStart: '2026-01-01T00:00:00.000Z',
        username: 'ann',
    },
};

// Node cannot read JSX, so Vite loads the pages. Effects do not run here, which
// means that a redirect shows up as an empty page
describe('which page an address shows', () => {
    let vite: ViteDevServer;
    let show: (address: string, session: Session) => string;

    before(async () => {
        vite = await createServer({
            appType: 'custom',
            logLevel: 'error',
            server: { hmr: false, middlewareMode: true, ws: false },
        });
        const { Pages } = (await vite.ssrLoadModule('/App.tsx')) as {
            Pages: ComponentType;
        };
        const { SessionContext } = (await vite.ssrLoadModule('/hooks.ts')) as {
            SessionContext: typeof Context;
        };
        show = (address, session) => {
            const value = {
                ...session,
                refresh: () => {
                    return Promise.resolve();
                },
                set: () => {},
            };
            return renderToString(
                createElement(
                    StaticRouter,
                    { location: address },
                    createElement(
                        SessionContext,
                        { value },
                        createElement(Pages),
                    ),
                ),
            );
        };
    });

    after(async () => {
        await vite.close();
    });

    test('the sign-in page asks for a password', () => {
        assert.match(show('/sign-in', SIGNED_OUT), /<h1>Sign in<\/h1>/);
    });

    test('the sign-in page redirects somebody who is signed in', () => {
        assert.equal(show('/sign-in', SIGNED_IN), '');
    });

    test('pages that need an account ask for a sign-in first', () => {
        assert.match(show('/account', SIGNED_OUT), /<h1>Sign in<\/h1>/);
        assert.match(show('/account', SIGNED_IN), /<h1>Account<\/h1>/);
    });

    test('an address that does not exist says so', () => {
        assert.match(show('/nothing', SIGNED_IN), /Page not found/);
    });
});
