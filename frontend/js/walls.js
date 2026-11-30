import { coordinateNumber, coordinateVector } from './domain.js';

export const wallDefaults = { height: 2.58441, thickness: .2 };
export const doorHeight = 1.83719;
export const wallNode = point => ({ p: coordinateVector(point), in: null, out: null });

const interpolate = (a, b, t) => a.map((v, axis) => v + (b[axis] - v) * t);
const length = (a, b) => Math.hypot(b[0] - a[0], b[1] - a[1]);

export function sampleWall(nodes) {
    if (!nodes.length) return [];
    const samples = [{ point: nodes[0].p, distance: 0 }];
    for (let i = 1; i < nodes.length; i++) {
        const { p: a, out } = nodes[i - 1];
        const { p: b, in: incoming } = nodes[i];
        const curved = Boolean(out || incoming);
        const c = out || a, d = incoming || b;
        const steps = curved ? Math.min(64, Math.max(12, Math.ceil((length(a, c) + length(c, d) + length(d, b)) * 4))) : 1;
        for (let step = 1; step <= steps; step++) {
            const t = step / steps;
            const point = curved ? interpolate(interpolate(interpolate(a, c, t), interpolate(c, d, t), t),
                interpolate(interpolate(c, d, t), interpolate(d, b, t), t), t) : b;
            const previous = samples.at(-1);
            const distance = length(previous.point, point);
            if (distance > 1e-7) samples.push({ point, distance: previous.distance + distance });
        }
    }
    return samples;
}

export function nearestWallPoint(samples, point) {
    let best = { separation: Infinity, distance: 0, point: null };
    for (let i = 1; i < samples.length; i++) {
        const from = samples[i - 1], to = samples[i];
        const delta = to.point.map((value, axis) => value - from.point[axis]);
        const size = to.distance - from.distance;
        const t = Math.max(0, Math.min(1, delta.reduce((dot, value, axis) =>
            dot + value * (point[axis] - from.point[axis]), 0) / (size * size)));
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

export function toggleWallCurve(nodes, index) {
    const node = nodes[index];
    if (node.in || node.out) return { ...node, in: null, out: null };
    const before = nodes[index - 1]?.p;
    const after = nodes[index + 1]?.p;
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

export function brushWallIntervals(samples, pointer, radius) {
    const total = samples.at(-1)?.distance;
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
            intervals.push([(from.distance + start * span) / total, (from.distance + end * span) / total]);
        }
    }
    return intervals;
}
