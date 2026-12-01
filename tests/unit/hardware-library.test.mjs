import test from 'node:test';
import assert from 'node:assert/strict';
import { rankHardwareChoices, recordHardwareChoice } from '../../frontend/js/hardware-library.js';

test('hardware ranking combines the number and age of choices within each dataset', () => {
    const choices = [
        { id: 'm10', name: 'Model 10' }, { id: 'm2', name: 'Model 2' }, { id: 'fixture', name: 'Fixture' }
    ];
    const storage = new Map();
    globalThis.localStorage = { getItem: key => storage.get(key), setItem: (key, value) => storage.set(key, value) };
    const start = Date.UTC(2026, 0, 1);
    const fourWeeks = 28 * 24 * 60 * 60 * 1000;
    const ids = (dataset, now) => rankHardwareChoices(choices, dataset, now).map(choice => choice.id);
    assert.deepEqual(ids('museum', start), ['fixture', 'm2', 'm10']);
    recordHardwareChoice('museum', 'm10', start);
    recordHardwareChoice('museum', 'm10', start);
    recordHardwareChoice('museum', 'm2', start);
    assert.deepEqual(ids('museum', start), ['m10', 'm2', 'fixture']);
    recordHardwareChoice('museum', 'm2', start + fourWeeks);
    assert.deepEqual(ids('museum', start + fourWeeks), ['m2', 'm10', 'fixture']);
    assert.deepEqual(ids('other', start + fourWeeks), ['fixture', 'm2', 'm10']);
});
