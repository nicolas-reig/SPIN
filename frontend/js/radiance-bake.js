// The fine probes trace the near interval. The coarse probes split each angular
// sector into two and trace the far interval. Near visibility gates the sky
// radiance interpolated from the far probes.
export const sunDirection = [0.49, 0.65, 0.58].map(x => x / Math.hypot(.49, .65, .58));
const nearEnd = 1.8;
const rayBias = .045;
const maxProbes = 32000;

function skyDirection(azimuth, elevation) {
    const horizontal = Math.sqrt(1 - elevation * elevation);
    return [Math.cos(azimuth) * horizontal, elevation, Math.sin(azimuth) * horizontal];
}

const sectors = Array.from({ length: 8 }, (_, i) => {
    const azimuth = Math.PI / 4 + (i % 4) * Math.PI / 2;
    const elevation = i < 4 ? .32 : .79;
    const near = skyDirection(azimuth, elevation);
    const [x, y, z] = near;
    return {
        near,
        far: [-1, 1].map(sign => skyDirection(azimuth + sign * Math.PI / 8, elevation)),
        weights: [Math.max(x, 0), Math.max(-x, 0), Math.max(z, 0), Math.max(-z, 0), y]
            .map(weight => weight * (.68 + elevation * .32))
    };
});
const totals = sectors[0].weights.map((_, axis) => sectors.reduce((sum, { weights }) => sum + weights[axis], 0));
const sunRays = [sunDirection, ...[-.038, .038].map(offset => {
    const [x, y, z] = sunDirection;
    const direction = [x + offset * z, y, z - offset * x];
    const length = Math.hypot(...direction);
    return direction.map(value => value / length);
})];

function makeTree(vertices) {
    const count = vertices.length / 9;
    const order = new Uint32Array(count);
    const bounds = new Float32Array(count * 6);
    for (let triangle = 0; triangle < count; triangle++) {
        order[triangle] = triangle;
        const offset = triangle * 9;
        for (let axis = 0; axis < 3; axis++) {
            const a = vertices[offset + axis], b = vertices[offset + axis + 3], c = vertices[offset + axis + 6];
            bounds[triangle * 6 + axis] = Math.min(a, b, c);
            bounds[triangle * 6 + axis + 3] = Math.max(a, b, c);
        }
    }
    function build(start, end) {
        const min = [Infinity, Infinity, Infinity], max = [-Infinity, -Infinity, -Infinity];
        for (let i = start; i < end; i++) {
            const offset = order[i] * 6;
            for (let axis = 0; axis < 3; axis++) {
                min[axis] = Math.min(min[axis], bounds[offset + axis]);
                max[axis] = Math.max(max[axis], bounds[offset + axis + 3]);
            }
        }
        if (end - start <= 8) return { min, max, start, end };
        const span = max.map((value, axis) => value - min[axis]);
        const axis = span.indexOf(Math.max(...span));
        const middle = max[axis] + min[axis];
        let split = start;
        for (let i = start; i < end; i++) {
            const offset = order[i] * 6 + axis;
            if (bounds[offset] + bounds[offset + 3] >= middle) continue;
            const saved = order[i];
            order[i] = order[split];
            order[split++] = saved;
        }
        // Highly uneven splits increase traversal cost and can overflow recursion on overlapping meshes.
        if (Math.min(split - start, end - split) < (end - start) / 16) split = (start + end) >>> 1;
        return { min, max, left: build(start, split), right: build(split, end) };
    }
    return { root: build(0, count), order, vertices };
}

function hitsTriangle(vertices, index, ox, oy, oz, dx, dy, dz, start, end) {
    const ax = vertices[index], ay = vertices[index + 1], az = vertices[index + 2];
    const bx = vertices[index + 3] - ax, by = vertices[index + 4] - ay, bz = vertices[index + 5] - az;
    const cx = vertices[index + 6] - ax, cy = vertices[index + 7] - ay, cz = vertices[index + 8] - az;
    const px = dy * cz - dz * cy, py = dz * cx - dx * cz, pz = dx * cy - dy * cx;
    const determinant = bx * px + by * py + bz * pz;
    if (Math.abs(determinant) < 1e-10) return false;
    const tx = ox - ax, ty = oy - ay, tz = oz - az;
    const u = (tx * px + ty * py + tz * pz) / determinant;
    if (u < 0 || u > 1) return false;
    const qx = ty * bz - tz * by, qy = tz * bx - tx * bz, qz = tx * by - ty * bx;
    const v = (dx * qx + dy * qy + dz * qz) / determinant;
    if (v < 0 || u + v > 1) return false;
    const distance = (cx * qx + cy * qy + cz * qz) / determinant;
    return distance >= start && distance < end;
}

function blocked(tree, node, x, y, z, ray, start, end) {
    const { min, max } = node;
    const { dx, dy, dz, ix, iy, iz } = ray;
    const ax = (min[0] - x) * ix, bx = (max[0] - x) * ix;
    const ay = (min[1] - y) * iy, by = (max[1] - y) * iy;
    const az = (min[2] - z) * iz, bz = (max[2] - z) * iz;
    if (Math.max(start, Math.min(ax, bx), Math.min(ay, by), Math.min(az, bz)) >
        Math.min(end, Math.max(ax, bx), Math.max(ay, by), Math.max(az, bz))) return false;
    if (node.left) {
        return blocked(tree, node.left, x, y, z, ray, start, end) ||
            blocked(tree, node.right, x, y, z, ray, start, end);
    }
    for (let i = node.start; i < node.end; i++) {
        if (hitsTriangle(tree.vertices, tree.order[i] * 9, x, y, z, dx, dy, dz, start, end)) return true;
    }
    return false;
}

function ray([dx, dy, dz]) {
    return { dx, dy, dz, ix: 1 / (dx || 1e-12), iy: 1 / (dy || 1e-12), iz: 1 / (dz || 1e-12) };
}
const nearRays = sectors.map(({ near }) => ray(near));
const farRays = sectors.flatMap(({ far }) => far.map(ray));
const solarRays = sunRays.map(ray);

function probeGrid(root) {
    const span = root.max.map((value, axis) => value - root.min[axis]);
    let step = Math.max(.60, Math.max(...span) / 96);
    const dimensions = () => span.map(length => Math.ceil(length / step) + 3);
    let size = dimensions();
    while (size[0] * size[1] * size[2] > maxProbes) {
        step *= 1.12;
        size = dimensions();
    }
    // Put a layer of sky probes above and beside the geometry. The y offset
    // also keeps ground-level probes just above a level floor rather than on it.
    const origin = root.min.map((value, axis) => value - step * (axis === 1 ? .90 : 1));
    return { origin, size, step, range: Math.max(nearEnd, Math.hypot(...span) + step * 3) };
}

function forEachProbe(size, visit) {
    const [width, height, depth] = size;
    let probe = 0;
    for (let z = 0; z < depth; z++) for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
        visit(x, y, z, probe++);
    }
}

export function bakeRadiance(vertices) {
    if (!vertices.length) return null;
    const tree = makeTree(vertices);
    const { origin, size, step, range } = probeGrid(tree.root);
    const farSize = size.map(length => Math.ceil((length - 1) / 2) + 1);
    const far = new Uint8Array(farSize.reduce((a, b) => a * b) * farRays.length);
    const [ox, oy, oz] = origin;
    forEachProbe(farSize, (x, y, z, probe) => {
        const px = ox + 2 * step * x, py = oy + 2 * step * y, pz = oz + 2 * step * z;
        farRays.forEach((direction, index) => {
            far[probe * farRays.length + index] = Number(!blocked(tree, tree.root, px, py, pz, direction, nearEnd, range));
        });
    });
    const count = size.reduce((a, b) => a * b);
    const sides = new Uint8Array(count * 4);
    const skySun = new Uint8Array(count * 4);
    const values = new Float64Array(5);
    const neighbors = new Uint32Array(8);
    const weights = new Float64Array(8);
    const [farWidth, farHeight] = farSize;
    forEachProbe(size, (x, y, z, probe) => {
        const px = ox + step * x, py = oy + step * y, pz = oz + step * z;
        const fx = x % 2 / 2, fy = y % 2 / 2, fz = z % 2 / 2;
        let neighbor = 0;
        for (let dz = 0; dz <= Number(fz > 0); dz++)
            for (let dy = 0; dy <= Number(fy > 0); dy++)
                for (let dx = 0; dx <= Number(fx > 0); dx++) {
                    neighbors[neighbor] = (((Math.floor(z / 2) + dz) * farHeight + Math.floor(y / 2) + dy) *
                        farWidth + Math.floor(x / 2) + dx) * farRays.length;
                    weights[neighbor++] = (dx ? fx : 1 - fx) * (dy ? fy : 1 - fy) * (dz ? fz : 1 - fz);
                }
        values.fill(0);
        for (let i = 0; i < nearRays.length; i++) {
            if (blocked(tree, tree.root, px, py, pz, nearRays[i], rayBias, nearEnd)) continue;
            let transmitted = 0;
            for (let j = 0; j < neighbor; j++) {
                const index = neighbors[j] + 2 * i;
                transmitted += (far[index] + far[index + 1]) * .5 * weights[j];
            }
            for (let axis = 0; axis < 5; axis++) values[axis] += transmitted * sectors[i].weights[axis];
        }
        const offset = probe * 4;
        for (let axis = 0; axis < 4; axis++) sides[offset + axis] = Math.round(255 * values[axis] / totals[axis]);
        skySun[offset] = Math.round(255 * values[4] / totals[4]);
        let visible = 0;
        for (const direction of solarRays) if (!blocked(tree, tree.root, px, py, pz, direction, rayBias, range)) visible++;
        skySun[offset + 1] = Math.round(255 * visible / solarRays.length);
    });
    return { origin, size, step, sides, skySun };
}
