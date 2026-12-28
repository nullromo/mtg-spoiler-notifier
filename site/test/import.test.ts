import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import type { Call, ListedDeck } from '../scripts/runImport.ts';
import { runImport } from '../scripts/runImport.ts';
import { parseCSV, readSheet, readSquares } from '../scripts/sheet.ts';
import type { Deck, DeckSummary } from '../shared/types.ts';
import { startSite } from './support.ts';

const SHEET = [
    '\u2b1c,FALSE',
    '\ud83d\udfe6,FALSE,Colorless,Deep Water,,Idea',
    ',,,\ud83d\udfe6\ud83d\udfe9,,',
    ',,6,7,,8',
    ',TRUE,Sol Ring,shark,,"More draw, or ""ramp"""',
    ',,,Pondr',
    ',,,Shark',
    ',,,"first line',
    'second line"',
].join('\r\n');

describe('reading the spreadsheet', () => {
    test('quoted cells can contain commas, quotes, and new lines', () => {
        assert.deepEqual(parseCSV('a,"b, ""c""\nd"\r\n,e'), [
            ['a', 'b, "c"\nd'],
            ['', 'e'],
        ]);
    });

    test('squares are read in the usual order of the colors', () => {
        assert.deepEqual(readSquares('\ud83d\udfe9\u2b1c\ufe0f'), ['W', 'G']);
        assert.equal(readSquares('Sol Ring'), null);
        assert.equal(readSquares(''), null);
    });

    test('every named column is a deck, without the rating', () => {
        assert.deepEqual(readSheet(parseCSV(SHEET)), [
            { colors: [], entries: ['Sol Ring'], name: 'Colorless' },
            {
                colors: ['U', 'G'],
                entries: ['shark', 'Pondr', 'Shark', 'first line\nsecond line'],
                name: 'Deep Water',
            },
            { colors: null, entries: ['More draw, or "ramp"'], name: 'Idea' },
        ]);
    });

    test('an entry without a deck stops the import', () => {
        const rows = parseCSV(SHEET);
        rows[5]?.push('Lost');
        assert.throws(() => {
            readSheet(rows);
        }, /no deck name:\nLost/);
    });
});

describe('importing', async () => {
    const site = await startSite();
    await site.addCards('Sol Ring', 'Shark', 'Ponder', 'Island', 'Negate');
    const person = await site.signUp('ana');
    const log: string[] = [];
    const listed: ListedDeck = {
        colors: ['W'],
        column: null,
        commander: [],
        name: '',
        notes: '',
        primer: '',
        sections: [],
    };
    const start = async (create: boolean, ...others: ListedDeck[]) => {
        const call: Call = async (method, path, body) => {
            return person.ok(method, `/api${path}`, body);
        };
        return runImport(call, {
            corrections: create ? { Pondr: 'Ponder' } : {},
            create,
            decks: [
                {
                    ...listed,
                    column: 'Deep Water',
                    commander: [{ name: 'shark', quantity: 1 }],
                    name: 'The Abyss',
                    notes: 'Unfinished',
                    primer: 'Draw with [[Ponder]].',
                    sections: [
                        {
                            cards: [
                                { name: 'Island', quantity: 9 },
                                { name: 'Nonsense', quantity: 2 },
                            ],
                            inDeck: true,
                            name: 'Lands',
                        },
                        {
                            cards: [{ name: 'Negate', quantity: 3 }],
                            inDeck: false,
                            name: 'Sideboard',
                        },
                    ],
                },
                { ...listed, name: 'Unlisted' },
                ...others,
            ],
            log: (line) => {
                log.push(line);
            },
            sheet: readSheet(parseCSV(SHEET)),
        });
    };
    const decks = async () => {
        return person.ok<DeckSummary[]>('GET', '/api/decks');
    };

    test('the first run only reports', async () => {
        const { misspellings } = await start(false);
        assert.deepEqual(misspellings, { Pondr: 'Ponder' });
        assert.deepEqual(await decks(), []);
    });

    test('cards become candidates and everything else becomes notes', async () => {
        await start(true);
        const made = await decks();
        assert.deepEqual(
            made.map((deck) => {
                return deck.name;
            }),
            ['Colorless', 'Idea', 'The Abyss', 'Unlisted'],
        );
        const deck = await person.ok<Deck>('GET', `/api/decks/${made[2]?.id}`);
        assert.deepEqual(deck.candidates, ['Shark', 'Ponder']);
        assert.equal(
            deck.content.notes,
            'first line\nsecond line\nUnfinished\nNot found while importing: 2 Nonsense',
        );
        // the sheet knows the colors of the deck
        assert.deepEqual(deck.content.colors, ['U', 'G']);
        assert.deepEqual(deck.content.commander, [
            { name: 'Shark', quantity: 1 },
        ]);
        assert.equal(deck.content.primer, 'Draw with [[Ponder]].');
        assert.deepEqual(made[3]?.colors, ['W']);
        assert.deepEqual(deck.content.sections, [
            {
                cards: [{ name: 'Island', quantity: 9 }],
                id: 's1',
                inDeck: true,
                name: 'Lands',
            },
            {
                cards: [{ name: 'Negate', quantity: 3 }],
                id: 's2',
                inDeck: false,
                name: 'Sideboard',
            },
        ]);
    });

    test('a deck whose column is missing stops the import', async () => {
        const deck = { ...listed, column: 'Gone', name: 'Stray' };
        await assert.rejects(start(true, deck), /no column Gone/);
        const twice = { ...listed, column: 'Deep Water', name: 'Twice' };
        await assert.rejects(start(true, twice), /Two decks belong/);
    });

    test('running it again changes nothing', async () => {
        const before = await decks();
        log.length = 0;
        await start(true);
        assert.deepEqual(await decks(), before);
        assert.match(log.join('\n'), /Skipped/);
        assert.match(log.join('\n'), /Created 0 decks/);
    });
});
