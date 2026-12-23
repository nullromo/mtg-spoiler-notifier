import assert from 'assert';
import { Util } from '../src/util';
import { run, section, test } from './harness';

// ---------------------------------------------------------------------------
section('describeError: keeping a run log readable');

test('an axios failure describes itself in one line', () => {
    // console.error on one of these printed 353 lines of a 632-line run log,
    // for a 404 that happens every half hour and is entirely expected
    const described = Util.describeError({
        config: { method: 'get', url: 'https://api.scryfall.com/cards/named' },
        isAxiosError: true,
        message: 'Request failed with status code 404',
        response: {
            data: { details: 'No cards found matching “Wargling”' },
            status: 404,
        },
    });
    assert.strictEqual(described.split('\n').length, 1);
    assert.ok(described.includes('404'), described);
    assert.ok(described.includes('Wargling'), described);
});

test('an unexpected failure keeps its stack', () => {
    // the case where a stack is actually worth reading
    const described = Util.describeError(new Error('something odd'));
    assert.ok(described.includes('something odd'), described);
    assert.ok(described.includes('at '), described);
});

test('a request that got no response at all still describes itself', () => {
    // a DNS failure or a timeout: there is no status and no body to read
    assert.strictEqual(
        Util.describeError({
            config: { method: 'post', url: 'https://discord.example/a' },
            isAxiosError: true,
        }),
        'HTTP no response on POST https://discord.example/a',
    );
});

test('an axios failure with no request config still describes itself', () => {
    assert.strictEqual(
        Util.describeError({ isAxiosError: true, response: { status: 500 } }),
        'HTTP 500 on ? ?',
    );
});

test('an error with no stack falls back to its name and message', () => {
    const error = new TypeError('no stack here');
    error.stack = undefined;
    assert.strictEqual(Util.describeError(error), 'TypeError: no stack here');
});

test('something thrown that is not an error is printed as it is', () => {
    assert.strictEqual(Util.describeError('just a string'), 'just a string');
});

// ---------------------------------------------------------------------------
section('formatList: every card name, unambiguously');

test('a long card list is printed in full, on one line', () => {
    // no truncation: knowing exactly which cards were detected is the point.
    // What made this expensive before was util.inspect spreading an array over
    // a line per entry, not the number of names
    const names = Array.from({ length: 300 }, (_, index) => {
        return `Card ${index}`;
    });
    const formatted = Util.formatList(names);
    assert.strictEqual(formatted.split('\n').length, 1);
    assert.ok(formatted.startsWith('"Card 0", "Card 1",'), formatted);
    assert.ok(formatted.endsWith('"Card 299"'), formatted);
});

test('a short card list is printed in full, and an empty one reads as none', () => {
    assert.strictEqual(Util.formatList(['Alpha', 'Bravo']), '"Alpha", "Bravo"');
    assert.strictEqual(Util.formatList([]), 'none');
});

test('a name with a comma in it is still one name', () => {
    // three cards, not five: an unquoted list of these read as five names in
    // the run log, which is the whole reason the quotes are there
    assert.strictEqual(
        Util.formatList([
            'Christine Chapel, Combat Medic',
            'General Chang, Cold Warrior',
            'Open Communications',
        ]),
        '"Christine Chapel, Combat Medic", "General Chang, Cold Warrior", "Open Communications"',
    );
});

test('a name with quotation marks in it survives being quoted', () => {
    // Unstable printed one, so this is not hypothetical
    assert.strictEqual(
        Util.formatList(['"Rumors of My Death . . ."']),
        '"\\"Rumors of My Death . . .\\""',
    );
});

// ---------------------------------------------------------------------------
section('nameToCID: content IDs an e-mail can reference');

test('whitespace and slashes are removed', () => {
    assert.strictEqual(Util.nameToCID('Fire // Ice', 0), 'FireIce');
});

test('each face after the first gets a distinct ID', () => {
    assert.strictEqual(Util.nameToCID('Alpha', 0), 'Alpha');
    assert.strictEqual(Util.nameToCID('Alpha', 1), 'Alpha_face2');
});

// ---------------------------------------------------------------------------
section('small helpers');

test('removeRandom takes exactly one element out of the list', () => {
    const list = ['a', 'b', 'c'];
    const removed = Util.removeRandom(list);
    assert.strictEqual(removed.length, 1);
    assert.strictEqual(list.length, 2);
    assert.deepStrictEqual([...list, ...removed].sort(), ['a', 'b', 'c']);
});

test('removeRandom on an empty list removes nothing', () => {
    assert.deepStrictEqual(Util.removeRandom([]), []);
});

test('flattenArray flattens one level and keeps the order', () => {
    assert.deepStrictEqual(Util.flattenArray([1, [2, 3], [], 4]), [1, 2, 3, 4]);
});

test('delay waits for about as long as it was asked to', async () => {
    const start = Date.now();
    await Util.delay(30);
    // timers are allowed to fire a hair early, so this is not exactly 30
    assert.ok(Date.now() - start >= 25);
});

run('util');
