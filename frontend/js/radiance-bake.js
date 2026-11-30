// The fine probes trace the near interval. The coarse probes split each angular
// sector into two and trace the far interval. Opaque near hits contribute
// reflected sunlight instead of the sky radiance interpolated from far probes.
const towardsSun = [.38, .57, .73];
export const sunDirection = towardsSun.map(value => value / Math.hypot(...towardsSun));
const nearEnd = 3.0;
const rayBias = .025;
const maxProbes = 120000;
const azimuths = 6;

function skyDirection(azimuth, elevation) {
    const horizontal = Math.sqrt(1 - elevation * elevation);
    return [Math.cos(azimuth) * horizontal, elevation, Math.sin(azimuth) * horizontal];
}

const sectors = [-.48, .30, .84].flatMap((elevation, ring) => Array.from({ length: azimuths }, (_, i) => {
    const azimuth = (i + .5) * 2 * Math.PI / azimuths;
    const near = skyDirection(azimuth, elevation);
    const [x, y, z] = near;
    return {
        near,
        far: ring ? [-1, 1].map(sign => skyDirection(azimuth + sign * Math.PI / (2 * azimuths), elevation)) : [],
        weights: [Math.max(x, 0), Math.max(-x, 0), Math.max(z, 0), Math.max(-z, 0), Math.max(y, 0), Math.max(-y, 0)]
    };
}));
const sums = include => sectors[0].weights.map((_, axis) => sectors.filter(include)
    .reduce((sum, { weights }) => sum + weights[axis], 0));
const skyTotals = sums(sector => sector.far.length);
const bounceTotals = sums(() => true);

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
    if (Math.abs(determinant) < 1e-10) return Infinity;
    const tx = ox - ax, ty = oy - ay, tz = oz - az;
    const u = (tx * px + ty * py + tz * pz) / determinant;
    if (u < 0 || u > 1) return Infinity;
    const qx = ty * bz - tz * by, qy = tz * bx - tx * bz, qz = tx * by - ty * bx;
    const v = (dx * qx + dy * qy + dz * qz) / determinant;
    if (v < 0 || u + v > 1) return Infinity;
    const distance = (cx * qx + cy * qy + cz * qz) / determinant;
    return distance >= start && distance < end ? distance : Infinity;
}

function blocked(tree, node, x, y, z, ray, start, end, closest = null) {
    if (closest) end = Math.min(end, closest.distance);
    const { min, max } = node;
    const { dx, dy, dz, ix, iy, iz } = ray;
    const ax = (min[0] - x) * ix, bx = (max[0] - x) * ix;
    const ay = (min[1] - y) * iy, by = (max[1] - y) * iy;
    const az = (min[2] - z) * iz, bz = (max[2] - z) * iz;
    if (Math.max(start, Math.min(ax, bx), Math.min(ay, by), Math.min(az, bz)) >
        Math.min(end, Math.max(ax, bx), Math.max(ay, by), Math.max(az, bz))) return false;
    if (node.left) {
        const left = blocked(tree, node.left, x, y, z, ray, start, end, closest);
        if (left && !closest) return true;
        return blocked(tree, node.right, x, y, z, ray, start, end, closest) || left;
    }
    let found = false;
    for (let i = node.start; i < node.end; i++) {
        const triangle = tree.order[i] * 9;
        const distance = hitsTriangle(tree.vertices, triangle, x, y, z, dx, dy, dz, start, end);
        if (distance === Infinity) continue;
        if (!closest) return true;
        Object.assign(closest, { triangle, distance });
        end = distance;
        found = true;
    }
    return found;
}

function ray([dx, dy, dz]) {
    return { dx, dy, dz, ix: 1 / (dx || 1e-12), iy: 1 / (dy || 1e-12), iz: 1 / (dz || 1e-12) };
}
const nearRays = sectors.map(({ near }) => ray(near));
const farRays = sectors.flatMap(({ far }) => far.map(ray));
const solarRay = ray(sunDirection);

function reflectedSun(tree, hit, direction, x, y, z, range) {
    const { triangle: i, distance } = hit;
    const vertices = tree.vertices;
    const abx = vertices[i + 3] - vertices[i], aby = vertices[i + 4] - vertices[i + 1], abz = vertices[i + 5] - vertices[i + 2];
    const acx = vertices[i + 6] - vertices[i], acy = vertices[i + 7] - vertices[i + 1], acz = vertices[i + 8] - vertices[i + 2];
    const nx = aby * acz - abz * acy, ny = abz * acx - abx * acz, nz = abx * acy - aby * acx;
    const { dx, dy, dz } = direction;
    const orientation = nx * dx + ny * dy + nz * dz < 0 ? 1 : -1;
    const scale = orientation / Math.hypot(nx, ny, nz);
    const facing = (nx * solarRay.dx + ny * solarRay.dy + nz * solarRay.dz) * scale;
    if (facing <= 0) return 0;
    const px = x + dx * distance + nx * scale * rayBias;
    const py = y + dy * distance + ny * scale * rayBias;
    const pz = z + dz * distance + nz * scale * rayBias;
    if (blocked(tree, tree.root, px, py, pz, solarRay, rayBias, range)) return 0;
    return facing * (1 - .35 * distance / nearEnd);
}

function probeGrid(root) {
    const span = root.max.map((value, axis) => value - root.min[axis]);
    let step = Math.max(.34, Math.max(...span) / 144);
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
    const bounce = new Uint8Array(count * 4);
    const vertical = new Uint8Array(count * 4);
    const skyValues = new Float64Array(5);
    const bounceValues = new Float64Array(6);
    const closest = { distance: nearEnd, triangle: 0 };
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
        skyValues.fill(0);
        bounceValues.fill(0);
        for (let i = 0; i < nearRays.length; i++) {
            const direction = nearRays[i];
            const sector = sectors[i];
            closest.distance = nearEnd;
            if (blocked(tree, tree.root, px, py, pz, direction, rayBias, nearEnd, closest)) {
                const light = reflectedSun(tree, closest, direction, px, py, pz, range);
                for (let axis = 0; axis < 6; axis++) bounceValues[axis] += light * sector.weights[axis];
                continue;
            }
            if (!sector.far.length) continue;
            let transmitted = 0;
            for (let j = 0; j < neighbor; j++) {
                const index = neighbors[j] + 2 * (i - azimuths);
                transmitted += (far[index] + far[index + 1]) * .5 * weights[j];
            }
            for (let axis = 0; axis < 5; axis++) skyValues[axis] += transmitted * sector.weights[axis];
        }
        const offset = probe * 4;
        for (let axis = 0; axis < 4; axis++) {
            sides[offset + axis] = Math.round(255 * skyValues[axis] / skyTotals[axis]);
            bounce[offset + axis] = Math.round(255 * bounceValues[axis] / bounceTotals[axis]);
        }
        vertical[offset] = Math.round(255 * skyValues[4] / skyTotals[4]);
        vertical[offset + 1] = Math.round(255 * bounceValues[4] / bounceTotals[4]);
        vertical[offset + 2] = Math.round(255 * bounceValues[5] / bounceTotals[5]);
    });
    return { origin, size, step, sides, bounce, vertical };
}
