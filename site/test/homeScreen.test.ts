import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { describe, test } from 'node:test';

const web = new URL('../web/', import.meta.url);
const html = readFileSync(new URL('index.html', web), 'utf8');

const iconAddress = (rel: string) => {
    const address = new RegExp(`<link rel="${rel}" href="/([^"]+)"`).exec(
        html,
    )?.[1];
    assert.ok(address !== undefined, `the page has no ${rel}`);
    return new URL(`public/${address}`, web);
};

// The server answers with the page for any address that it does not know, so a
// missing icon does not show up as an error anywhere else
describe('the icon and name on a home screen', () => {
    test('the icons that the page asks for exist', () => {
        assert.ok(existsSync(iconAddress('icon')));
        assert.ok(existsSync(iconAddress('apple-touch-icon')));
    });

    test('the iPhone icon is a PNG of the right size with no transparency', () => {
        const png = readFileSync(iconAddress('apple-touch-icon'));
        assert.equal(png.toString('latin1', 1, 4), 'PNG');
        assert.equal(png.readUInt32BE(16), 180);
        assert.equal(png.readUInt32BE(20), 180);
        // color type 2 is RGB without alpha. iPhones fill transparent parts
        // with black
        assert.equal(png.readUInt8(25), 2);
    });

    test('the name does not depend on which page was open', () => {
        assert.match(
            html,
            /<meta name="apple-mobile-web-app-title" content="Spoilerpile" \/>/,
        );
    });
});
