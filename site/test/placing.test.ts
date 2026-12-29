import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { placeUnder, scrollSpeed } from '../web/parts/placing.ts';

const page = { height: 800, width: 1000 };
const popup = { height: 300, width: 200 };
const button = (left: number, top: number) => {
    return { bottom: top + 30, left, top };
};

describe('where a popup goes', () => {
    test('it is under its button, and above it near the bottom', () => {
        assert.deepEqual(placeUnder(button(100, 100), popup, page), {
            left: 100,
            top: 136,
        });
        assert.deepEqual(placeUnder(button(100, 700), popup, page), {
            left: 100,
            top: 394,
        });
    });

    test('it stays in the window', () => {
        assert.equal(placeUnder(button(970, 100), popup, page).left, 792);
        assert.equal(placeUnder(button(-50, 100), popup, page).left, 8);
        // a button that was scrolled away
        assert.equal(placeUnder(button(100, 2000), popup, page).top, 492);
        assert.equal(placeUnder(button(100, -500), popup, page).top, 8);
        // there is too little room on both sides
        const tall = { height: 790, width: 200 };
        assert.equal(placeUnder(button(100, 400), tall, page).top, 8);
    });
});

describe('scrolling while something is dragged', () => {
    const pane = { bottom: 900, top: 100 };

    test('it happens only near the top and the bottom', () => {
        assert.equal(scrollSpeed(500, pane), 0);
        assert.equal(scrollSpeed(170, pane), 0);
        assert.equal(scrollSpeed(830, pane), 0);
        assert.ok(scrollSpeed(150, pane) < 0);
        assert.ok(scrollSpeed(850, pane) > 0);
    });

    test('it is faster closer to the edge, up to a limit', () => {
        assert.ok(scrollSpeed(880, pane) > scrollSpeed(850, pane));
        assert.ok(scrollSpeed(110, pane) < scrollSpeed(150, pane));
        assert.equal(scrollSpeed(900, pane), scrollSpeed(2000, pane));
        assert.equal(scrollSpeed(100, pane), -scrollSpeed(900, pane));
    });
});
