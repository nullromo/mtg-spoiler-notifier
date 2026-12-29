import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import {
    START,
    cardWidth,
    findCardSize,
    keepCardSize,
} from '../web/parts/cardSize.ts';

const useStorage = (value: unknown) => {
    Object.defineProperty(globalThis, 'localStorage', {
        configurable: true,
        value,
    });
};

describe('the size of the pictures in a deck', () => {
    test('the slider goes from small to large', () => {
        assert.equal(cardWidth(0), 90);
        assert.equal(cardWidth(100), 400);
        assert.ok(cardWidth(START) > 150 && cardWidth(START) < 190);
    });

    test('moving the slider changes how many fit by the same amount', () => {
        const fit = [0, 25, 50, 75, 100].map((place) => {
            return 3600 / cardWidth(place);
        });
        fit.slice(1).forEach((count, index) => {
            const change = (fit[index] ?? 0) - count;
            assert.ok(Math.abs(change - 7.75) < 0.2, String(change));
        });
    });

    test('the browser keeps it, unless storage is turned off', () => {
        const stored = new Map<string, string>();
        useStorage({
            getItem: (key: string) => {
                return stored.get(key) ?? null;
            },
            setItem: (key: string, value: string) => {
                stored.set(key, value);
            },
        });
        assert.equal(findCardSize(), START);
        keepCardSize(0);
        assert.equal(findCardSize(), 0);
        keepCardSize(85);
        assert.equal(findCardSize(), 85);
        [...stored.keys()].forEach((key) => {
            stored.set(key, '900');
        });
        assert.equal(findCardSize(), START);
        useStorage(undefined);
        keepCardSize(20);
        assert.equal(findCardSize(), START);
    });
});
