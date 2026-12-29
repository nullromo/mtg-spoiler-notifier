import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { partsOf } from '../web/parts/symbols.ts';

const colors = (symbol: string) => {
    return partsOf(symbol).map(({ color, text }) => {
        return `${text}:${color}`;
    });
};

describe('mana symbols', () => {
    test('plain symbols have one part', () => {
        assert.deepEqual(colors('W'), ['W:W']);
        assert.deepEqual(colors('12'), ['12:C']);
        assert.deepEqual(colors('X'), ['X:C']);
        assert.deepEqual(colors('P'), ['P:C']);
    });

    test('hybrid symbols have a color for each way of paying', () => {
        assert.deepEqual(colors('W/U'), ['W:W', 'U:U']);
        assert.deepEqual(colors('2/B'), ['2:C', 'B:B']);
        assert.deepEqual(colors('C/R'), ['C:C', 'R:R']);
    });

    test('paying life has the color that it replaces', () => {
        assert.deepEqual(colors('G/P'), ['G:G', 'P:G']);
        assert.deepEqual(colors('G/U/P'), ['G:G', 'U:U', 'P:U']);
    });
});
