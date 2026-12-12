import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { assess, fill, variables } from '../lib/clarity.mjs';

const cases = JSON.parse(readFileSync(new URL('./fixtures/clarity.json', import.meta.url), 'utf8'));

test('scores match the fixture the hosted service is tested against', () => {
    for (const { text, expected } of cases) assert.deepEqual(assess(text), expected, text);
});

test('variables are found once and filled everywhere', () => {
    const text = 'Compare {{ a }} with {{b}}, then {{a}} again';

    assert.deepEqual(variables(text), ['a', 'b']);
    assert.equal(fill(text, { a: '{{b}}' }), 'Compare {{b}} with {{b}}, then {{b}} again');
    assert.equal(fill('{{constructor}}', {}), '{{constructor}}');
});
