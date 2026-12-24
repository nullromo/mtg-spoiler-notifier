// card data here is written the way Scryfall's API spells it
/* eslint-disable camelcase */

import assert from 'assert';
import axios from 'axios';
import { ScryfallTools } from '../src/scryfallTools';
import { Util } from '../src/util';
import { run, section, test } from './harness';

// Everything the module does to the outside world, in order. Scryfall is
// replaced by `respond`, and waiting is recorded instead of done
let events: string[] = [];
let headersSent: Array<Record<string, string> | undefined> = [];
let respond: (url: string) => unknown = () => {
    return {};
};

type GetOptions = { headers?: Record<string, string>; responseType?: string };

Object.assign(axios, {
    // async so that a throw from `respond` becomes a rejection, as in axios
    // eslint-disable-next-line @typescript-eslint/require-await
    get: async (url: string, options?: GetOptions) => {
        headersSent.push(options?.headers);
        events.push(
            `GET ${url}${
                options?.responseType === undefined
                    ? ''
                    : ` as ${options.responseType}`
            }`,
        );
        return { data: respond(url) };
    },
});
Object.assign(Util, {
    delay: (amount: number) => {
        events.push(`wait ${amount}`);
    },
});

// answer card lookups with `card`, and image downloads with their address
const getCard = async (name: string, card: unknown) => {
    events = [];
    respond = (url) => {
        return url.endsWith('.png') ? `bytes of ${url}` : card;
    };
    return ScryfallTools.getCard(name);
};

const image = (name: string) => {
    return { png: `https://cards.example/${name}.png` };
};

// ---------------------------------------------------------------------------
section('getCardCatalog: every name Scryfall knows');

test('returns the names, after the wait Scryfall asks for', async () => {
    events = [];
    respond = () => {
        return { data: ['Alpha', 'Bravo'], object: 'catalog' };
    };
    assert.deepStrictEqual(await ScryfallTools.getCardCatalog(), [
        'Alpha',
        'Bravo',
    ]);
    assert.deepStrictEqual(events, [
        'wait 100',
        'GET https://api.scryfall.com/catalog/card-names',
    ]);
});

// ---------------------------------------------------------------------------
section('getCard: one card, in each shape Scryfall stores them in');

test('a single-faced card is read from the top level', async () => {
    const { card, images } = await getCard('Alpha', {
        image_uris: image('alpha'),
        mana_cost: '{G}',
        name: 'Alpha',
        oracle_text: 'Trample',
        power: '2',
        rarity: 'rare',
        scryfall_uri: 'https://scryfall.example/alpha',
        toughness: '3',
        type_line: 'Creature',
    });
    assert.strictEqual(card.faces.length, 1);
    assert.strictEqual(card.faces[0].manaCost, '{G}');
    assert.strictEqual(card.faces[0].oracleText, 'Trample');
    assert.strictEqual(card.faces[0].power, '2');
    assert.strictEqual(card.faces[0].toughness, '3');
    assert.strictEqual(card.faces[0].typeLine, 'Creature');
    assert.strictEqual(card.rarity, 'rare');
    assert.strictEqual(card.scryfallURI, 'https://scryfall.example/alpha');
    assert.deepStrictEqual(images, [
        'bytes of https://cards.example/alpha.png',
    ]);
});

test('a transform card has its own text and picture on each face', async () => {
    const { card, images } = await getCard('Front // Back', {
        card_faces: [
            {
                image_uris: image('front'),
                name: 'Front',
                type_line: 'Creature',
            },
            { image_uris: image('back'), loyalty: '4', name: 'Back' },
        ],
        rarity: 'mythic',
    });
    assert.deepStrictEqual(
        card.faces.map((face) => {
            return [face.name, face.typeLine, face.loyalty];
        }),
        [
            ['Front', 'Creature', undefined],
            ['Back', '', '4'],
        ],
    );
    assert.strictEqual(card.rarity, 'mythic');
    assert.deepStrictEqual(images, [
        'bytes of https://cards.example/front.png',
        'bytes of https://cards.example/back.png',
    ]);
});

test('a split card has two faces on one picture', async () => {
    const { card, images } = await getCard('Fire // Ice', {
        card_faces: [{ name: 'Fire' }, { name: 'Ice' }],
        image_uris: image('fire-ice'),
    });
    assert.strictEqual(card.faces.length, 2);
    assert.deepStrictEqual(images, [
        'bytes of https://cards.example/fire-ice.png',
    ]);
});

test('a card with no text and no picture yet still comes back', async () => {
    const { card, images } = await getCard('Alpha', { card_faces: [] });
    assert.strictEqual(card.faces.length, 1);
    assert.strictEqual(card.faces[0].oracleText, '');
    assert.strictEqual(card.faces[0].typeLine, '');
    assert.deepStrictEqual(images, []);
});

test('the catalog name stays the name, no matter what comes back', async () => {
    const { card } = await getCard('Alpha', { name: 'Something Else' });
    assert.strictEqual(card.name, 'Alpha');
});

test('every request says who is asking and what it accepts', async () => {
    headersSent = [];
    await ScryfallTools.getCardCatalog();
    await getCard('Alpha', { image_uris: image('alpha') });
    assert.strictEqual(headersSent.length, 3);
    headersSent.forEach((headers) => {
        assert.match(headers?.['User-Agent'] ?? '', /^mtg-spoiler-notifier\//);
        assert.ok((headers?.Accept ?? '') !== '');
    });
});

test('the name is escaped, and every request waits its turn', async () => {
    await getCard('Fire // Ice?', { image_uris: image('a') });
    assert.deepStrictEqual(events, [
        'wait 500',
        'GET https://api.scryfall.com/cards/named?exact=Fire%20%2F%2F%20Ice%3F',
        'wait 100',
        'GET https://cards.example/a.png as arraybuffer',
    ]);
});

test('a failed lookup rejects rather than returning half a card', async () => {
    respond = () => {
        throw new Error('Request failed with status code 404');
    };
    await assert.rejects(ScryfallTools.getCard('Wargling'), /404/);
});

test('the whole answer comes along, and the images only if wanted', async () => {
    const card = { image_uris: image('alpha'), layout: 'normal' };
    const whole = await getCard('Alpha', card);
    assert.strictEqual(whole.source, card);
    assert.strictEqual(whole.images.length, 1);

    events = [];
    const without = await ScryfallTools.getCard('Alpha', false);
    assert.strictEqual(without.source, card);
    assert.deepStrictEqual(without.images, []);
    assert.deepStrictEqual(events, [
        'wait 500',
        'GET https://api.scryfall.com/cards/named?exact=Alpha',
    ]);
});

run('scryfallTools');
