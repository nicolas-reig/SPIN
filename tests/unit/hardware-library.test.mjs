import test from 'node:test';
import assert from 'node:assert/strict';
import { rankHardwareChoices } from '../../frontend/js/hardware-library.js';

test('hardware ranking decays shared usage scores and sorts ties by name', () => {
    const choices = [
        { id: 'm10', name: 'Model 10' }, { id: 'm2', name: 'Model 2' }, { id: 'fixture', name: 'Fixture' }
    ];
    const start = Date.UTC(2026, 0, 1);
    const fourWeeks = 28 * 24 * 60 * 60 * 1000;
    const ids = (usage, now) => rankHardwareChoices(choices, usage, now).map(choice => choice.id);
    assert.deepEqual(ids(undefined, start), ['fixture', 'm2', 'm10']);
    const usage = { m10: { score: 2, time: start }, m2: { score: 1, time: start } };
    assert.deepEqual(ids(usage, start), ['m10', 'm2', 'fixture']);
    usage.m2 = { score: 1.25, time: start + fourWeeks };
    assert.deepEqual(ids(usage, start + fourWeeks), ['m2', 'm10', 'fixture']);
});
