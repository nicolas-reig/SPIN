import { BufferGeometry, Float32BufferAttribute, Group, Mesh, Vector2 } from 'three';
import { toCreasedNormals } from 'three/addons/utils/BufferGeometryUtils.js';
import { sampleWall, wallSpans } from './walls.js';

function wallGeometry(wall) {
    const samples = sampleWall(wall.nodes, wall.closed);
    const spans = wallSpans(samples, wall.doors);
    const total = samples.at(-1)?.distance || 0;
    const half = wall.thickness / 2;
    const normal = (a, b) => new Vector2(a[1] - b[1], b[0] - a[0]).normalize();
    const sections = spans.map(({ points, startDistance, endDistance, base }) => {
        const previous = samples.findLast(sample => sample.distance < startDistance - 1e-7)?.point ||
            (wall.closed ? samples.at(-2)?.point : null);
        const next = samples.find(sample => sample.distance > endDistance + 1e-7)?.point ||
            (wall.closed ? samples[1]?.point : null);
        const sides = points.slice(1).map((point, i) => normal(points[i], point));
        const incoming = previous ? normal(previous, points[0]) : sides[0];
        const outgoing = next ? normal(points.at(-1), next) : sides.at(-1);
        const edges = points.map(([x, z], i) => {
            const a = sides[i - 1] || incoming, b = sides[i] || outgoing;
            const miter = a.clone().add(b);
            const unit = miter.lengthSq() < 1e-8 ? b.clone() : miter.normalize();
            const offset = unit.multiplyScalar(half / Math.max(.3, unit.dot(b)));
            return [[x + offset.x, z + offset.y], [x - offset.x, z - offset.y]];
        });
        return { edges, base: Math.min(base, wall.height) };
    });
    const positions = [], indices = [], vertices = new Map();
    const point = ([x, z], height) => [x, height, z];
    const index = p => {
        const key = p.map(n => Math.round(n * 1e6)).join(',');
        if (!vertices.has(key)) {
            vertices.set(key, positions.length / 3);
            positions.push(...p);
        }
        return vertices.get(key);
    };
    const quad = (a, b, c, d) => {
        const [i, j, k, l] = [a, b, c, d].map(index);
        indices.push(i, j, k, i, k, l);
    };
    for (let i = 0; i < sections.length; i++) {
        const { edges, base } = sections[i];
        if (base === wall.height) continue;
        for (let j = 1; j < edges.length; j++) {
            const [left, right] = edges[j - 1], [leftEnd, rightEnd] = edges[j];
            const a = point(left, base), b = point(right, base), c = point(leftEnd, base), d = point(rightEnd, base);
            const A = point(left, wall.height), B = point(right, wall.height);
            const C = point(leftEnd, wall.height), D = point(rightEnd, wall.height);
            quad(A, C, D, B);
            quad(a, b, d, c);
            quad(a, c, C, A);
            quad(b, B, D, d);
        }
        const prev = sections[i - 1] || (wall.closed && total > 0 ? sections.at(-1) : null);
        const next = sections[i + 1] || (wall.closed && total > 0 ? sections[0] : null);
        const before = prev?.base ?? wall.height, after = next?.base ?? wall.height;
        const [left, right] = edges[0], [leftEnd, rightEnd] = edges.at(-1);
        if (before > base) quad(point(right, base), point(left, base), point(left, before), point(right, before));
        if (after > base) quad(point(leftEnd, base), point(rightEnd, base), point(rightEnd, after), point(leftEnd, after));
    }
    if (!indices.length) return null;
    const geometry = new BufferGeometry();
    geometry.setAttribute('position', new Float32BufferAttribute(positions, 3));
    geometry.setIndex(indices);
    const smoothed = toCreasedNormals(geometry, Math.PI / 6);
    if (smoothed !== geometry) geometry.dispose();
    return smoothed;
}

export function wallMeshes(walls, material) {
    const result = new Group();
    for (const wall of walls) {
        const geometry = wallGeometry(wall);
        if (!geometry) continue;
        const mesh = new Mesh(geometry, material);
        mesh.userData.wallId = wall.id;
        mesh.castShadow = true;
        mesh.receiveShadow = true;
        result.add(mesh);
    }
    return result;
}
