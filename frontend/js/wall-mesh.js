import { ExtrudeGeometry, Group, Mesh, Shape, Vector2 } from 'three';
import { sampleWall, wallSpans } from './walls.js';

export function wallMeshes(walls, material) {
    const result = new Group();
    for (const wall of walls) {
        const samples = sampleWall(wall.nodes);
        for (const { base, points, startDistance, endDistance } of wallSpans(samples, wall.doors)) {
            if (base >= wall.height) continue;
            const vector = ([x, z]) => new Vector2(x, -z);
            const normalBetween = (from, to) => {
                const tangent = to.clone().sub(from).normalize();
                return new Vector2(-tangent.y, tangent.x);
            };
            const line = points.map(vector);
            const previous = samples.findLast(sample => sample.distance < startDistance - 1e-7);
            const next = samples.find(sample => sample.distance > endDistance + 1e-7);
            const normals = line.slice(1).map((point, index) => normalBetween(line[index], point));
            const incoming = previous ? normalBetween(vector(previous.point), line[0]) : normals[0];
            const outgoing = next ? normalBetween(line.at(-1), vector(next.point)) : normals.at(-1);
            const offset = line.map((_, index) => {
                const before = normals[index - 1] || incoming;
                const after = normals[index] || outgoing;
                const joined = before.clone().add(after);
                const normal = joined.lengthSq() < 1e-8 ? after : joined.normalize();
                return normal.multiplyScalar(wall.thickness / (2 * Math.max(.3, normal.dot(after))));
            });
            const edge = sign => line.map((point, i) => point.clone().addScaledVector(offset[i], sign));
            const shape = new Shape([...edge(1), ...edge(-1).reverse()]);
            const geometry = new ExtrudeGeometry(shape, { depth: wall.height - base, bevelEnabled: false, steps: 1 });
            geometry.rotateX(-Math.PI / 2);
            geometry.translate(0, base, 0);
            const mesh = new Mesh(geometry, material);
            mesh.userData.wallId = wall.id;
            mesh.castShadow = true;
            mesh.receiveShadow = true;
            result.add(mesh);
        }
    }
    return result;
}
