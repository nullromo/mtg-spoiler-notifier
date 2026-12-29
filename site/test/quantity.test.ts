import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readQuantity } from '../web/parts/quantity.ts';

test('a quantity is corrected to one that a deck can have', () => {
    assert.equal(readQuantity('12', 3), 12);
    assert.equal(readQuantity('0', 3), 1);
    assert.equal(readQuantity('-4', 3), 1);
    assert.equal(readQuantity('2.6', 3), 3);
    assert.equal(readQuantity('100000', 3), 999);
    // nothing was typed in place of the old one
    assert.equal(readQuantity('', 3), 3);
    assert.equal(readQuantity('-', 3), 3);
});
