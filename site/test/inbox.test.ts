import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import type { InboxCard } from '../shared/types.ts';
import { cardBelow, nextAfter, putBack, without } from '../web/pages/inbox.ts';

const card = (name: string): InboxCard => {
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
        spamReason: null,
        text: '',
        typeLine: '',
        url: '',
    };
};

const names = (cards: InboxCard[]) => {
    return cards
        .map((shown) => {
            return shown.name;
        })
        .join(' ');
};

describe('the order of the inbox', () => {
    const b = card('B');
    const inbox = [card('A'), b, card('C')];

    test('the card below comes next, and the first one after the last', () => {
        assert.equal(nextAfter(inbox, 'A')?.name, 'B');
        assert.equal(nextAfter(inbox, 'C')?.name, 'A');
        assert.equal(nextAfter(inbox, 'missing')?.name, 'A');
        assert.equal(nextAfter([b], 'B'), null);
    });

    test('a card comes back to where it was', () => {
        inbox.forEach((taken) => {
            const below = cardBelow(inbox, taken.name)?.name ?? null;
            const left = without(inbox, taken.name);
            assert.equal(names(putBack(left, taken, below)), 'A B C');
        });
        // the one below it can be gone by then
        assert.equal(names(putBack([card('A')], b, 'C')), 'A B');
    });
});
