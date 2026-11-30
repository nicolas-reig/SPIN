import assert from 'node:assert/strict';
import { test } from 'node:test';
import { brushWallIntervals, doorHeight, mergeDoorInterval, nearestWallPoint, sampleWall, toggleWallCurve, wallNode, wallSpans } from '../../frontend/js/walls.js';

test('sharp joints stay on their polyline and doors split the whole centerline by arc length', () => {
    const samples = sampleWall([[0, 0], [4, 0], [4, 6]].map(wallNode));
    assert.deepEqual(samples.map(sample => sample.distance), [0, 4, 10]);
    const hit = nearestWallPoint(samples, [4, 3]);
    assert.equal(hit.fraction, .7);
    assert.equal(hit.separation, 0);
    const spans = wallSpans(samples, [[.2, .5], [.7, .8]]);
    assert.deepEqual(spans.map(span => span.base), [0, doorHeight, 0, doorHeight, 0]);
    assert.deepEqual(spans[1].points, [[2, 0], [4, 0], [4, 1]]);
    assert.deepEqual(spans[3].points, [[4, 3], [4, 4]]);
});

test('Bézier handles soften a selected corner and can be removed again', () => {
    const nodes = [[0, 0], [4, 0], [4, 4]].map(wallNode);
    nodes[1] = toggleWallCurve(nodes, 1);
    assert.ok(nodes[1].in && nodes[1].out);
    const samples = sampleWall(nodes);
    assert.ok(samples.length > 3);
    assert.deepEqual(samples[0].point, [0, 0]);
    assert.deepEqual(samples.at(-1).point, [4, 4]);
    assert.deepEqual(toggleWallCurve(nodes, 1), wallNode([4, 0]));
});

test('a doorway brush merges overlapping intervals and supports dragging in either direction', () => {
    const existing = [[.1, .2], [.4, .5]];
    assert.deepEqual(mergeDoorInterval(existing, .45, .15), [[.1, .5]]);
    assert.deepEqual(mergeDoorInterval(existing, .8, .6), [[.1, .2], [.4, .5], [.6, .8]]);
    assert.deepEqual(mergeDoorInterval(existing, .7, .7), existing);
    assert.deepEqual(existing, [[.1, .2], [.4, .5]]);
});

test('a circular doorway brush cuts only the path inside its radius', () => {
    const samples = sampleWall([[0, 0], [100, 0]].map(wallNode));
    assert.deepEqual(brushWallIntervals(samples, [50, 0], 10), [[.4, .6]]);
    assert.deepEqual(brushWallIntervals(samples, [50, 0], 20), [[.3, .7]]);
    assert.deepEqual(brushWallIntervals(samples, [50, 20], 10), []);
    assert.deepEqual(brushWallIntervals(samples, [0, 0], 10), [[0, .1]]);
});
