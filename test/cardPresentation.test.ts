// Direct tests for how a card is written out.
//
// These exist because test/regression.sh can only see a notification's first
// line — it greps subjects out of the delivery log — so everything below the
// subject has never had a test that could read it. The shapes that go wrong
// are the ones nobody spoils twice in a row: a planeswalker, a battle, a card
// Scryfall has no rarity for, a face with no name. Each is one object literal
// here and a fetch-and-send round trip anywhere else.
//
// This file covers what a notification says, test/deliveryLedger.test.ts covers
// the rules deciding who is owed it, and test/regression.sh covers the artifact
// hand-off those rules ride on.

import assert from 'assert';
import fs from 'fs';
import type { CardToSend } from '../src/cardPresentation';
import {
    SCRYFALL_LOGO_CID,
    faceHeading,
    finishDiscordContent,
    formatStats,
    makeAttachments,
    makeDiscordContent,
    makeDiscordMessage,
    makeEmailHTML,
    makeSubject,
} from '../src/cardPresentation';
import type { Face } from '../src/scryfallTools';
import { run, section, test } from './harness';

const face = (overrides: Partial<Face>): Face => {
    return {
        oracleText: 'Oracle text.',
        typeLine: 'Creature — Test',
        ...overrides,
    };
};

// the attachments for the cards themselves, with the Scryfall logo — which
// rides along on every linked message — set aside
const cardAttachments = (cards: CardToSend[]) => {
    return makeAttachments(cards).filter((attachment) => {
        return attachment.cid !== SCRYFALL_LOGO_CID;
    });
};

// how many pictures of cards the message shows, not counting the logo in the
// Scryfall button
const cardImageCount = (html: string) => {
    const all = html.split('<img ').length - 1;
    return html.includes(`cid:${SCRYFALL_LOGO_CID}`) ? all - 1 : all;
};

const card = (overrides: Partial<CardToSend>): CardToSend => {
    return {
        faces: [face({})],
        imagePaths: ['images/Alpha.png'],
        name: 'Alpha',
        rarity: 'rare',
        scryfallURI: 'https://scryfall.example/alpha',
        ...overrides,
    };
};

// a two-faced card of the shape Scryfall returns for a transform card: each
// face has its own everything, and there is one image per face
const twoFaced = (): CardToSend => {
    return card({
        faces: [
            face({
                manaCost: '{U}',
                name: 'Delver of Secrets',
                oracleText: 'Front face text.',
                power: '1',
                toughness: '1',
                typeLine: 'Creature — Human Wizard',
            }),
            face({
                name: 'Insectile Aberration',
                oracleText: 'Flying',
                power: '3',
                toughness: '2',
                typeLine: 'Creature — Human Insect',
            }),
        ],
        imagePaths: ['images/Alpha.png', 'images/Alpha_face2.png'],
        name: 'Delver of Secrets // Insectile Aberration',
        rarity: 'uncommon',
    });
};

// ---------------------------------------------------------------------------
section('formatStats: whatever the face prints in its stat box');

test('a creature prints power and toughness', () => {
    assert.strictEqual(
        formatStats(face({ power: '2', toughness: '1' })),
        '2/1',
    );
});

test('a planeswalker prints loyalty rather than power and toughness', () => {
    assert.strictEqual(formatStats(face({ loyalty: '3' })), '3 loyalty');
});

test('a battle prints defense', () => {
    assert.strictEqual(formatStats(face({ defense: '5' })), '5 defense');
});

test('an instant prints nothing at all', () => {
    assert.strictEqual(formatStats(face({ typeLine: 'Instant' })), undefined);
});

test('characteristic-defining power survives as written', () => {
    // Scryfall hands these over as strings, so "*" needs no special case —
    // this is here to keep anyone from "fixing" them into numbers
    assert.strictEqual(
        formatStats(face({ power: '*', toughness: '*' })),
        '*/*',
    );
    assert.strictEqual(
        formatStats(face({ power: '1+*', toughness: '3' })),
        '1+*/3',
    );
});

test('power without toughness is not half a stat line', () => {
    assert.strictEqual(formatStats(face({ power: '2' })), undefined);
});

// ---------------------------------------------------------------------------
section('faceHeading: naming the side the reader is looking at');

test('uses the name Scryfall gives the face', () => {
    assert.strictEqual(faceHeading(twoFaced(), 1), 'Insectile Aberration');
});

test('falls back to an ordinal when the face is unnamed', () => {
    const unnamed = card({
        faces: [face({}), face({})],
        name: 'Alpha // Beta',
    });
    assert.strictEqual(faceHeading(unnamed, 1), 'Alpha // Beta (face 2)');
});

// ---------------------------------------------------------------------------
section('makeSubject: the line the ledger and the tests both read');

test('one card names it, several count them', () => {
    assert.ok(
        makeSubject([{ name: 'Alpha' }]).startsWith('New Card: [[Alpha]]'),
    );
    assert.ok(
        makeSubject([{ name: 'Alpha' }, { name: 'Beta' }]).startsWith(
            '2 New Cards',
        ),
    );
});

// ---------------------------------------------------------------------------
section('makeEmailHTML: what a subscriber reads');

test('shows the card before it says anything about it', () => {
    // issue #13: the picture used to sit below the name, the rarity and the
    // oracle text, and under a planeswalker's worth of text that put it off
    // the bottom of a phone screen. Nothing goes above it now
    const html = makeEmailHTML([card({})]);
    const image = html.indexOf('<img ');
    assert.ok(image > -1, html);
    assert.ok(html.indexOf('>Alpha</div>') > image, html);
    assert.ok(html.indexOf('Oracle text.') > image, html);
    // the first picture in the message is the card, not the logo riding along
    // in the Scryfall button
    assert.ok(html.indexOf(`cid:${SCRYFALL_LOGO_CID}`) > image, html);
});

test('a double-faced card leads with both of its pictures', () => {
    const html = makeEmailHTML([twoFaced()]);
    const heading = html.indexOf('Delver of Secrets // Insectile Aberration');
    assert.ok(heading > -1, html);
    assert.strictEqual(cardImageCount(html.slice(0, heading)), 2, html);
});

test('the line that introduced the cards now closes the message', () => {
    // it points upwards at them, so it has to read in the past tense and it
    // has to be below them
    const one = makeEmailHTML([card({})]);
    assert.ok(
        one.indexOf('The card above was added to Scryfall') >
            one.indexOf('<img '),
        one,
    );
    const two = makeEmailHTML([card({}), card({ name: 'Beta' })]);
    assert.ok(two.includes('The 2 cards above were added to Scryfall'), two);
});

test('leaves the card name as plain, selectable text', () => {
    // long-pressing a link on a phone opens the link menu rather than
    // selecting the text under it, so the name must not be a link — copying
    // it out is the thing this e-mail is most often used for
    const html = makeEmailHTML([card({})]);
    assert.ok(!html.includes('>Alpha</a>'), html);
    assert.ok(html.includes('>Alpha</div>'), html);
});

test('links to the Scryfall page as a branded button', () => {
    const html = makeEmailHTML([card({})]);
    assert.ok(html.includes('href="https://scryfall.example/alpha"'), html);
    assert.ok(html.includes('>Scryfall</span>'), html);
    // Scryfall's own purple, with the gradient layered over it so a client
    // that ignores linear-gradient keeps the flat colour rather than nothing
    assert.ok(html.includes('background:#6f3d75;'), html);
    assert.ok(html.includes('linear-gradient(#6f3d75,#4e737f)'), html);
    assert.ok(html.includes(`cid:${SCRYFALL_LOGO_CID}`), html);
});

test('carries the logo as an attachment, once, only when linked', () => {
    // the button references it by content ID, so the file has to be there —
    // a remote image would be blocked by default in most clients
    const withLink = makeAttachments([card({})]).filter((attachment) => {
        return attachment.cid === SCRYFALL_LOGO_CID;
    });
    assert.strictEqual(withLink.length, 1);
    assert.ok(withLink[0].path.endsWith('assets/scryfall-logo.png'));

    const withoutLink = makeAttachments([card({ scryfallURI: undefined })]);
    assert.ok(
        !withoutLink.some((attachment) => {
            return attachment.cid === SCRYFALL_LOGO_CID;
        }),
        JSON.stringify(withoutLink),
    );
});

test('the logo file the button points at actually exists', () => {
    // the path is resolved against the source file rather than the working
    // directory, because the notifier is not always run from the repo root
    const logo = makeAttachments([card({})]).find((attachment) => {
        return attachment.cid === SCRYFALL_LOGO_CID;
    });
    assert.ok(logo !== undefined);
    assert.ok(fs.existsSync(logo.path), logo.path);
});

test('gives the rarity, capitalised and in its own colour', () => {
    // the metal a reader recognises before they have read the word
    const html = makeEmailHTML([card({ rarity: 'mythic' })]);
    assert.ok(html.includes('>Mythic</span>'), html);
    assert.ok(html.includes('#b04a24'), html);
});

test('a rarity Scryfall invents later still renders', () => {
    const html = makeEmailHTML([card({ rarity: 'legendary' })]);
    assert.ok(html.includes('>Legendary</span>'), html);
});

test('a card with no rarity has no chip at all', () => {
    const html = makeEmailHTML([card({ rarity: undefined })]);
    // the Scryfall button has a <span> of its own, so look for a rarity word
    // sitting in an element rather than for the tag
    assert.ok(!/>(?:Common|Uncommon|Rare|Mythic)</.test(html), html);
});

test('a card with no Scryfall page still names itself', () => {
    const html = makeEmailHTML([card({ scryfallURI: undefined })]);
    assert.ok(!html.includes('<a href="undefined"'), html);
    assert.ok(html.includes('Alpha'));
});

test('each face carries its own power and toughness', () => {
    const html = makeEmailHTML([twoFaced()]);
    // the bug this replaces put "1/1 // 3/2" under both pictures, so the
    // front face's image sat above the back face's stats
    const front = html.indexOf('Creature — Human Wizard');
    const back = html.indexOf('Creature — Human Insect');
    assert.ok(front > -1 && back > front, html);
    assert.ok(html.slice(front, back).includes('1/1'), html.slice(front, back));
    assert.ok(
        !html.slice(front, back).includes('3/2'),
        html.slice(front, back),
    );
    assert.ok(html.slice(back).includes('3/2'), html.slice(back));
});

test('each face is named, and only when there is more than one', () => {
    const html = makeEmailHTML([twoFaced()]);
    assert.ok(html.includes('>Delver of Secrets</div>'), html);
    assert.ok(html.includes('>Insectile Aberration</div>'), html);
    // a single-faced card's one face is the card, so naming it again would
    // just repeat the heading directly above it. The name appears once, in
    // the heading, and nowhere else
    const single = makeEmailHTML([card({})]);
    assert.strictEqual(single.split('>Alpha<').length - 1, 1, single);
});

test('the Scryfall button survives a card with no rarity', () => {
    // both halves of that line are optional independently
    const html = makeEmailHTML([card({ rarity: undefined })]);
    assert.ok(html.includes('>Scryfall</span>'), html);
});

test('oracle text keeps the line breaks Scryfall put in it', () => {
    // a planeswalker's abilities are one per line, and HTML does not honour
    // a newline. Jace ran together into a single paragraph without this
    const html = makeEmailHTML([
        card({
            faces: [face({ loyalty: '3', oracleText: '+2: Look.\n0: Draw.' })],
        }),
    ]);
    assert.ok(html.includes('+2: Look.<br />0: Draw.'), html);
});

test('a face with no mana cost prints no empty separator', () => {
    const html = makeEmailHTML([twoFaced()]);
    assert.ok(html.includes('Creature — Human Insect • 3/2'), html);
});

test('every image is referenced by a content ID', () => {
    const html = makeEmailHTML([twoFaced()]);
    const attachments = cardAttachments([twoFaced()]);
    assert.strictEqual(attachments.length, 2);
    attachments.forEach((attachment) => {
        assert.ok(html.includes(`cid:${attachment.cid}`), attachment.cid);
    });
    assert.notStrictEqual(attachments[0].cid, attachments[1].cid);
});

test('a split card, which prints two faces on one image, still renders', () => {
    // Scryfall gives these a single top-level image and two faces, so the
    // counts do not line up and there is no face to hang the picture under
    const split = card({
        faces: [
            face({ name: 'Wear', typeLine: 'Instant' }),
            face({ name: 'Tear', typeLine: 'Instant' }),
        ],
        imagePaths: ['images/WearSLASHSLASHTear.png'],
        name: 'Wear // Tear',
    });
    const html = makeEmailHTML([split]);
    assert.ok(html.includes('>Wear</div>'), html);
    assert.ok(html.includes('>Tear</div>'), html);
    // exactly one image, and no reference to a second one that was never
    // downloaded and never attached
    assert.strictEqual(cardImageCount(html), 1, html);
    assert.strictEqual(cardAttachments([split]).length, 1);
});

// ---------------------------------------------------------------------------
section('makeDiscordContent: the same card, said the same way');

test('links the name and gives the rarity', () => {
    const content = makeDiscordContent(card({}));
    assert.ok(
        content.includes('### [Alpha](https://scryfall.example/alpha)'),
        content,
    );
    assert.ok(content.includes('Rare'), content);
});

test('each face carries its own stats here too', () => {
    const content = makeDiscordContent(twoFaced());
    assert.ok(content.includes('**Delver of Secrets**'), content);
    assert.ok(content.includes('Creature — Human Wizard • {U} • 1/1'), content);
    assert.ok(content.includes('Creature — Human Insect • 3/2'), content);
});

test('reminder text is still italicised', () => {
    const content = makeDiscordContent(
        card({ faces: [face({ oracleText: 'Flying (It flies.)' })] }),
    );
    assert.ok(content.includes('_(It flies.)_'), content);
});

test('the first line is still the subject the delivery log reads', () => {
    assert.ok(
        makeDiscordContent(card({}))
            .split('\n')[0]
            .includes('New Card: [[Alpha]]'),
    );
});

// ---------------------------------------------------------------------------
section('finishDiscordContent: emoji, then the length Discord will accept');

test('substitutes mana symbols the server has emoji for', () => {
    assert.strictEqual(
        finishDiscordContent('cost {R} here', { R: '<:manar:1>' }),
        'cost <:manar:1> here',
    );
});

test('leaves a symbol the server has no emoji for alone', () => {
    assert.strictEqual(
        finishDiscordContent('cost {R} here', {}),
        'cost {R} here',
    );
});

test('an ordinary message is not touched', () => {
    const content = makeDiscordContent(twoFaced());
    assert.strictEqual(finishDiscordContent(content, {}), content);
});

test('a message past the limit is cut down to it', () => {
    const finished = finishDiscordContent('x'.repeat(2500), {});
    assert.strictEqual(finished.length, 2000);
    assert.ok(finished.endsWith('…'));
});

test('the limit is measured after substitution, not before', () => {
    // a mana symbol is three characters that become twenty-eight, so a
    // message well inside the limit beforehand can be well past it after.
    // Measuring first is how this would go out at 2,900 characters and be
    // rejected — and a rejected post is a card that stays owed for good
    const emoji = { R: '<:manar:1223433670896128043>' };
    const content = '{R}'.repeat(400);
    assert.ok(content.length < 2000);
    assert.strictEqual(finishDiscordContent(content, emoji).length, 2000);
});

// ---------------------------------------------------------------------------
section('makeDiscordMessage: the text and the pictures that go with it');

test('each picture is uploaded once and shown once', () => {
    const { files, payload } = makeDiscordMessage(twoFaced(), {});
    assert.deepStrictEqual(files, [
        { filename: 'card1.png', path: 'images/Alpha.png' },
        { filename: 'card2.png', path: 'images/Alpha_face2.png' },
    ]);
    assert.deepStrictEqual(payload.attachments, [
        { filename: 'card1.png', id: 0 },
        { filename: 'card2.png', id: 1 },
    ]);
    assert.deepStrictEqual(payload.embeds, [
        { image: { url: 'attachment://card1.png' } },
        { image: { url: 'attachment://card2.png' } },
    ]);
});

test('a card with no picture yet is only text', () => {
    const { files, payload } = makeDiscordMessage(card({ imagePaths: [] }), {});
    assert.deepStrictEqual(files, []);
    assert.deepStrictEqual(payload.attachments, []);
    assert.deepStrictEqual(payload.embeds, []);
    assert.ok(payload.content.includes('Alpha'), payload.content);
});

test('mana symbols become the emoji of the server it is for', () => {
    const { payload } = makeDiscordMessage(
        card({ faces: [face({ manaCost: '{G}' })] }),
        { G: '<:manag:1>' },
    );
    assert.ok(payload.content.includes('<:manag:1>'), payload.content);
    assert.ok(!payload.content.includes('{G}'), payload.content);
});

run('cardPresentation');
