import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import type { InboxCard } from '../shared/types.ts';
import {
    cardBelow,
    nextAfter,
    putBack,
    skip,
    without,
} from '../web/pages/inbox.ts';

const card = (name: string, skipped = false): InboxCard => {
    return {
        back: null,
        colors: [],
        cost: '',
        front: null,
        gone: false,
        name,
        set: '',
        skipped,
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
    const x = card('X', true);
    const inbox = [card('A'), b, card('C'), x, card('Y', true)];

    test('the card below comes next, and then the first one', () => {
        assert.equal(nextAfter(inbox, 'A')?.name, 'B');
        assert.equal(nextAfter(inbox, 'C')?.name, 'X');
        assert.equal(nextAfter(inbox, 'Y')?.name, 'A');
        assert.equal(nextAfter(inbox, 'missing')?.name, 'A');
        assert.equal(nextAfter([b], 'B'), null);
    });

    test('a skipped card goes to the end', () => {
        const skipped = skip(inbox, b);
        assert.equal(names(skipped), 'A C X Y B');
        assert.equal(skipped.at(-1)?.skipped, true);
        assert.equal(names(skip(inbox, x)), 'A B C Y X');
    });

    test('a card comes back to where it was', () => {
        inbox.forEach((taken) => {
            const below = cardBelow(inbox, taken.name)?.name ?? null;
            [without(inbox, taken.name), skip(inbox, taken)].forEach((left) => {
                assert.equal(names(putBack(left, taken, below)), 'A B C X Y');
            });
        });
    });

    test('a card stays with its kind when the one below it is gone', () => {
        const left = without(without(inbox, 'B'), 'C');
        assert.equal(names(putBack(left, b, 'C')), 'A B X Y');
        assert.equal(names(putBack(skip(inbox, b), b, null)), 'A C B X Y');
        assert.equal(names(putBack(without(left, 'X'), x, 'gone')), 'A Y X');
        // skipped twice, and then not skipped
        const again = { ...x, skipped: false };
        assert.equal(names(putBack(skip(inbox, x), again, 'Y')), 'A B C X Y');
    });
});
