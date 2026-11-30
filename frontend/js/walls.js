import { coordinateNumber, coordinateVector } from './domain.js';

export const wallDefaults = { height: 2.58441, thickness: .2 };
export const doorHeight = 1.83719;
export const wallNode = point => ({ p: coordinateVector(point), in: null, out: null });

const interpolate = (a, b, t) => a.map((v, axis) => v + (b[axis] - v) * t);
const length = (a, b) => Math.hypot(b[0] - a[0], b[1] - a[1]);

function sampleCurve(a, b, c, d, add, depth = 0) {
    const chord = length(a, d);
    const excess = length(a, b) + length(b, c) + length(c, d) - chord;
    const distance = point => chord ? Math.abs((d[0] - a[0]) * (point[1] - a[1]) -
        (d[1] - a[1]) * (point[0] - a[0])) / chord : length(a, point);
    if (depth === 8 || (excess < .003 && Math.max(distance(b), distance(c)) < .003)) {
        add(d);
        return;
    }
    const ab = interpolate(a, b, .5), bc = interpolate(b, c, .5), cd = interpolate(c, d, .5);
    const abc = interpolate(ab, bc, .5), bcd = interpolate(bc, cd, .5);
    const mid = interpolate(abc, bcd, .5);
    sampleCurve(a, ab, abc, mid, add, depth + 1);
    sampleCurve(mid, bcd, cd, d, add, depth + 1);
}

export function sampleWall(nodes, closed = false) {
    if (!nodes.length) return [];
    const points = [nodes[0].p];
    const add = point => {
        const previous = points.at(-1), earlier = points.at(-2);
        const step = length(previous, point);
        if (step < 1e-7) return;
        if (earlier && Math.abs(length(earlier, previous) + step - length(earlier, point)) < 1e-9) points.pop();
        points.push(point);
    };
    for (let i = 1; i < nodes.length + Number(closed); i++) {
        const { p: a, out } = nodes[i - 1];
        const { p: b, in: incoming } = nodes[i % nodes.length];
        if (out || incoming) sampleCurve(a, out || a, incoming || b, b, add);
        else add(b);
    }
    let distance = 0;
    return points.map((point, i) => ({ point, distance: distance += i ? length(points[i - 1], point) : 0 }));
}

export function nearestWallPoint(samples, point) {
    let best = { separation: Infinity, distance: 0, point: null };
    for (let i = 1; i < samples.length; i++) {
        const from = samples[i - 1], to = samples[i];
        const delta = to.point.map((value, axis) => value - from.point[axis]);
        const size = to.distance - from.distance;
        const squared = delta[0] ** 2 + delta[1] ** 2;
        if (!squared) continue;
        const t = Math.max(0, Math.min(1, delta.reduce((dot, value, axis) =>
            dot + value * (point[axis] - from.point[axis]), 0) / squared));
        const projected = interpolate(from.point, to.point, t);
        const separation = length(point, projected);
        if (separation < best.separation) best = { separation, distance: from.distance + size * t, point: projected };
    }
    return { separation: best.separation, point: best.point, fraction: best.distance / (samples.at(-1)?.distance || 1) };
}

export function wallSpans(samples, doors) {
    if (samples.length < 2) return [];
    const total = samples.at(-1).distance;
    const boundaries = [...new Set([0, 1, ...doors.flat()])].sort((a, b) => a - b);
    const pointAt = distance => {
        const index = samples.findIndex(sample => sample.distance >= distance);
        if (index < 1) return (index === 0 ? samples[0] : samples.at(-1)).point;
        const a = samples[index - 1], b = samples[index];
        return interpolate(a.point, b.point, (distance - a.distance) / (b.distance - a.distance));
    };
    return boundaries.slice(1).map((end, index) => {
        const start = boundaries[index];
        return {
            startDistance: total * start,
            endDistance: total * end,
            base: doors.some(([from, to]) => start >= from && end <= to) ? doorHeight : 0,
            points: [pointAt(total * start), ...samples.filter(s => s.distance > total * start && s.distance < total * end).map(s => s.point), pointAt(total * end)]
        };
    });
}

export function toggleWallCurve(nodes, index, closed = false) {
    const node = nodes[index];
    if (node.in || node.out) return { ...node, in: null, out: null };
    const before = (nodes[index - 1] || (closed && nodes.at(-1)))?.p;
    const after = (nodes[index + 1] || (closed && nodes[0]))?.p;
    const a = before || node.p, b = after || node.p;
    const angle = Math.atan2(b[1] - a[1], b[0] - a[0]);
    const handle = (point, sign) => coordinateVector(node.p.map((value, axis) =>
        value + (axis === 0 ? Math.cos(angle) : Math.sin(angle)) * length(point, node.p) / 3 * sign));
    return { ...node, in: before ? handle(before, -1) : null, out: after ? handle(after, 1) : null };
}

export function mergeDoorInterval(doors, start, end) {
    const [from, to] = [start, end].sort((a, b) => a - b).map(coordinateNumber);
    if (from === to) return doors;
    const ordered = [...doors, [from, to]].sort((a, b) => a[0] - b[0]);
    const result = [];
    for (const [a, b] of ordered) {
        const previous = result.at(-1);
        if (previous && a <= previous[1]) previous[1] = Math.max(previous[1], b);
        else result.push([a, b]);
    }
    return result.length <= 50 ? result : doors;
}

export function brushWallIntervals(samples, pointer, radius, total = samples.at(-1)?.distance) {
    if (!total) return [];
    const intervals = [];
    for (let i = 1; i < samples.length; i++) {
        const from = samples[i - 1], to = samples[i];
        const [x, y] = from.point.map((value, axis) => value - pointer[axis]);
        const [dx, dy] = to.point.map((value, axis) => value - from.point[axis]);
        const a = dx * dx + dy * dy;
        if (!a) continue;
        const b = x * dx + y * dy;
        const discriminant = b * b - a * (x * x + y * y - radius * radius);
        if (discriminant <= 0) continue;
        const root = Math.sqrt(discriminant);
        const start = Math.max(0, (-b - root) / a);
        const end = Math.min(1, (-b + root) / a);
        if (start < end) {
            const span = to.distance - from.distance;
            // Screen-space interpolation is nonlinear in perspective. Convert the
            // circle crossings back to their actual position along the path.
            const depthFrom = from.depth ?? 1, depthTo = to.depth ?? 1;
            const world = t => t * depthFrom / ((1 - t) * depthTo + t * depthFrom);
            intervals.push([(from.distance + world(start) * span) / total, (from.distance + world(end) * span) / total]);
        }
    }
    return intervals;
}

export function eraseDoorInterval(doors, start, end) {
    const from = coordinateNumber(start), to = coordinateNumber(end);
    if (from >= to) return doors;
    const remaining = doors.flatMap(([a, b]) => {
        if (to <= a || from >= b) return [[a, b]];
        return [...(from > a ? [[a, from]] : []), ...(to < b ? [[to, b]] : [])];
    });
    return remaining.length <= 50 ? remaining : doors;
}
