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
    return [...field.vertical.slice(offset, offset + 3)];
}

test('sunlit ground reflects light upward while nearby and distant roofs block the sky', () => {
    const ground = plane(12, 0);
    const open = bakeRadiance(new Float32Array(ground));
    const [sky, bounceAbove, bounceBelow] = probeAt(open, [0, .5, 0]);
    assert.equal(sky, 255);
    assert.equal(bounceAbove, 0);
    assert.ok(bounceBelow > 85);

    for (const roof of [1.5, 4]) {
        const field = bakeRadiance(new Float32Array([...ground, ...plane(11.95, roof)]));
        const [skyBelow, , reflectedGround] = probeAt(field, [0, .5, 0]);
        assert.ok(skyBelow <= 63, `sky beneath the ${roof} m roof was ${skyBelow}`);
        assert.equal(reflectedGround, 0);
        assert.equal(probeAt(field, [0, roof + .30, 0])[0], 255);
    }
});

test('large floor bounds stay within the fixed baked probe budget', () => {
    const field = bakeRadiance(new Float32Array(plane(1000, 0)));
    assert.ok(field.size[0] * field.size[1] * field.size[2] <= 120000);
    assert.equal(field.sides.length, field.vertical.length);
    assert.equal(field.bounce.length, field.vertical.length);
    assert.equal(bakeRadiance(new Float32Array()), null);
});
