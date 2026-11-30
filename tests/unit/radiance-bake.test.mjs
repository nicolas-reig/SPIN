import assert from 'node:assert/strict';
import test from 'node:test';
import { bakeRadiance } from '../../frontend/js/radiance-bake.js';

function plane(halfWidth, height) {
    const a = [-halfWidth, height, -halfWidth], b = [halfWidth, height, -halfWidth];
    const c = [halfWidth, height, halfWidth], d = [-halfWidth, height, halfWidth];
    return [...a, ...b, ...c, ...a, ...c, ...d];
}

function probeAt(field, position) {
    const [x, y, z] = position.map((value, axis) =>
        Math.round((value - field.origin[axis]) / field.step));
    const [width, height] = field.size;
    const offset = 4 * ((z * height + y) * width + x);
    return [...field.skySun.slice(offset, offset + 2)];
}

test('near and far geometry block diffuse sky and direct sun at the probes', () => {
    const ground = plane(12, 0);
    const open = bakeRadiance(new Float32Array(ground));
    assert.deepEqual(probeAt(open, [0, .1, 0]), [255, 255]);

    for (const roof of [1, 4]) {
        const field = bakeRadiance(new Float32Array([...ground, ...plane(11.95, roof)]));
        const [sky, sun] = probeAt(field, [0, .1, 0]);
        assert.ok(sky <= 48, `sky beneath the ${roof} m roof was ${sky}`);
        assert.equal(sun, 0);
        assert.deepEqual(probeAt(field, [0, roof + .7, 0]), [255, 255]);
    }
});

test('large floor bounds stay within the fixed baked probe budget', () => {
    const field = bakeRadiance(new Float32Array(plane(1000, 0)));
    assert.ok(field.size[0] * field.size[1] * field.size[2] <= 32000);
    assert.equal(field.sides.length, field.skySun.length);
    assert.equal(bakeRadiance(new Float32Array()), null);
});
