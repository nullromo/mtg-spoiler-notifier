import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import type { Card, Deck } from '../shared/types.ts';
import {
    CANDIDATES,
    COMMANDER,
    REMOVE,
    addCards,
    addSection,
    candidateChanges,
    findDraft,
    isChanged,
    keepDraft,
    moveCard,
    moveSection,
    setPictures,
    setQuantity,
    startDraft,
} from '../web/pages/draft.ts';
import { content } from './support.ts';

const card = (name: string): Card => {
    return {
        back: null,
        banned: [],
        colors: [],
        cost: '',
        front: null,
        gone: false,
        manaValue: 0,
        name,
        set: '',
        text: '',
        typeLine: '',
        url: '',
    };
};

const deck: Deck = {
    candidates: ['Shark', 'Ponder'],
    cards: {},
    content: content({
        sections: [
            {
                cards: [
                    { name: 'Island', quantity: 9 },
                    { name: 'Forest', quantity: 8 },
                ],
                id: 's1',
                inDeck: true,
                name: 'Lands',
            },
            { cards: [], id: 's2', inDeck: true, name: 'Spells' },
        ],
    }),
    id: 'deck',
    mine: true,
    owner: 'ana',
    version: 3,
};

const cardsIn = (draft: ReturnType<typeof startDraft>, id: string) => {
    return draft.content.sections.find((section) => {
        return section.id === id;
    })?.cards;
};

describe('editing a deck', () => {
    test('using a candidate takes it off the list, and only that', () => {
        const draft = moveCard(
            startDraft(deck),
            { name: 'Shark', quantity: 1 },
            CANDIDATES,
            's2',
        );
        assert.deepEqual(cardsIn(draft, 's2'), [
            { name: 'Shark', quantity: 1 },
        ]);
        assert.deepEqual(candidateChanges(draft), {
            candidatesAdded: [],
            candidatesRemoved: ['Shark'],
        });
    });

    test('putting it back leaves no change', () => {
        const shark = { name: 'Shark', quantity: 1 };
        const used = moveCard(startDraft(deck), shark, CANDIDATES, COMMANDER);
        assert.deepEqual(used.content.commander, [shark]);
        const back = moveCard(used, shark, COMMANDER, CANDIDATES);
        assert.deepEqual(candidateChanges(back), {
            candidatesAdded: [],
            candidatesRemoved: [],
        });
    });

    test('only a draft that differs from the deck is changed', () => {
        const draft = startDraft(deck);
        assert.equal(isChanged(draft, deck), false);
        const forest = { name: 'Forest', quantity: 8 };
        const moved = moveCard(draft, forest, 's1', 's2');
        assert.equal(isChanged(moved, deck), true);
        // a card that comes back goes first, which is not where it was
        const back = moveCard(moved, forest, 's2', 's1');
        assert.equal(isChanged(back, deck), false);
        assert.equal(
            isChanged(setQuantity(draft, 's1', 'Island', 8), deck),
            true,
        );
        assert.equal(isChanged(addSection(draft, false), deck), true);
        assert.equal(
            isChanged(addCards(draft, CANDIDATES, [card('Negate')]), deck),
            true,
        );
        assert.equal(
            isChanged(addCards(draft, CANDIDATES, [card('Shark')]), deck),
            false,
        );
        const named = {
            ...draft,
            content: { ...draft.content, name: 'Other' },
        };
        assert.equal(isChanged(named, deck), true);
        const pictured = setPictures(draft, [card('Ponder')]);
        assert.deepEqual(pictured.content.pictures, ['Ponder']);
        assert.equal(pictured.cards.Ponder?.name, 'Ponder');
        assert.equal(isChanged(pictured, deck), true);
        assert.equal(isChanged(setPictures(pictured, []), deck), false);
    });

    test('picking the picture of the commander is the same as none', () => {
        const shark = { name: 'Shark', quantity: 1 };
        const led = moveCard(startDraft(deck), shark, CANDIDATES, COMMANDER);
        const both = setPictures(led, [card('Shark'), card('Ponder')]);
        assert.deepEqual(both.content.pictures, ['Shark', 'Ponder']);
        assert.deepEqual(
            setPictures(both, [card('Shark')]).content.pictures,
            [],
        );
        assert.deepEqual(setPictures(both, [card('Ponder')]).content.pictures, [
            'Ponder',
        ]);
    });

    test('moving a card keeps its quantity, and joins the same card', () => {
        const island = { name: 'Island', quantity: 9 };
        let draft = addCards(startDraft(deck), 's2', [card('Island')]);
        assert.equal(draft.cards.Island?.name, 'Island');
        draft = moveCard(draft, island, 's1', 's2');
        assert.deepEqual(cardsIn(draft, 's2'), [
            { name: 'Island', quantity: 10 },
        ]);
        assert.deepEqual(cardsIn(draft, 's1'), [
            { name: 'Forest', quantity: 8 },
        ]);
    });

    test('dropping a card where it already is changes nothing', () => {
        const draft = startDraft(deck);
        const island = { name: 'Island', quantity: 9 };
        assert.equal(moveCard(draft, island, 's1', 's1'), draft);
    });

    test('a removed card is gone, and a quantity can be set', () => {
        const forest = { name: 'Forest', quantity: 8 };
        const draft = setQuantity(
            moveCard(startDraft(deck), forest, 's1', REMOVE),
            's1',
            'Island',
            4,
        );
        assert.deepEqual(cardsIn(draft, 's1'), [
            { name: 'Island', quantity: 4 },
        ]);
    });

    test('sections can be added and moved', () => {
        const draft = moveSection(addSection(startDraft(deck), true), 's3', -1);
        const order = (current: typeof draft) => {
            return current.content.sections.map((section) => {
                return section.id;
            });
        };
        assert.deepEqual(order(draft), ['s1', 's3', 's2']);
        assert.deepEqual(order(moveSection(draft, 's1', 1)), [
            's3',
            's1',
            's2',
        ]);
    });

    test('a section only trades places with ones on the same side', () => {
        // s1 and s2 are in the deck, s3 and s5 are not, and s4 is
        const draft = [false, true, false].reduce(addSection, startDraft(deck));
        const order = (current: typeof draft) => {
            return current.content.sections
                .map((section) => {
                    return section.id;
                })
                .join(' ');
        };
        assert.equal(order(draft), 's1 s2 s3 s4 s5');
        assert.equal(order(moveSection(draft, 's4', -1)), 's1 s4 s3 s2 s5');
        assert.equal(order(moveSection(draft, 's5', -1)), 's1 s2 s5 s4 s3');
        // the first and the last ones stay
        assert.equal(order(moveSection(draft, 's3', -1)), order(draft));
        assert.equal(order(moveSection(draft, 's4', 1)), order(draft));
    });

    test('a draft is kept in the browser, which can refuse to', () => {
        const stored = new Map<string, string>();
        const storage = {
            getItem: (key: string) => {
                return stored.get(key) ?? null;
            },
            removeItem: (key: string) => {
                stored.delete(key);
            },
            setItem: (key: string, value: string) => {
                stored.set(key, value);
            },
        };
        const use = (value: unknown) => {
            Object.defineProperty(globalThis, 'localStorage', {
                configurable: true,
                value,
            });
        };
        use(storage);
        const draft = startDraft(deck);
        keepDraft('deck', draft);
        assert.deepEqual(findDraft('deck', deck.content), draft);
        // a section that does not say which side it is on is in the deck, and a
        // deck that does not say its colors is colorless
        stored.forEach((text, key) => {
            stored.set(
                key,
                text
                    .replaceAll('"inDeck":true,', '')
                    .replace('"colors":[]', '"colors":null'),
            );
        });
        assert.match([...stored.values()].join(), /"colors":null/);
        assert.deepEqual(findDraft('deck', deck.content), draft);
        // one that does not know about formats and pictures keeps the ones of the
        // saved deck, and its cards are not banned anywhere
        const older = addCards(draft, 's1', [card('Ponder')]);
        keepDraft('deck', older);
        stored.forEach((text, key) => {
            stored.set(
                key,
                text
                    .replace('"format":null,', '')
                    .replace('"pictures":[],', '')
                    .replaceAll('"banned":[],', ''),
            );
        });
        assert.doesNotMatch(
            [...stored.values()].join(),
            /format|picture|banned/,
        );
        const found = findDraft('deck', {
            ...deck.content,
            format: 'modern',
            pictures: ['Shark'],
        });
        assert.equal(found?.content.format, 'modern');
        assert.deepEqual(found.content.pictures, ['Shark']);
        // one from when a deck had one picture
        stored.forEach((text, key) => {
            stored.set(
                key,
                text.replace('"content":{', '$&"picture":"Ponder",'),
            );
        });
        const single = findDraft('deck', deck.content)?.content;
        assert.deepEqual(single?.pictures, ['Ponder']);
        assert.ok(!('picture' in single));
        assert.deepEqual(found.cards, older.cards);
        stored.forEach((text, key) => {
            stored.set(key, text.replace('"content":{', '$&"format":"brawl",'));
        });
        assert.match([...stored.values()].join(), /"format":"brawl"/);
        assert.equal(
            findDraft('deck', { ...deck.content, format: 'modern' })?.content
                .format,
            null,
        );
        keepDraft('deck', null);
        assert.equal(findDraft('deck', deck.content), null);
        use(undefined);
        keepDraft('deck', draft);
        assert.equal(findDraft('deck', deck.content), null);
    });
});
