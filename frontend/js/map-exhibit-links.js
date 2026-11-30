import { Box3, CubicBezierCurve3, Group, MathUtils, Mesh, MeshBasicMaterial, TubeGeometry, Vector3 } from 'three';
import { componentMedian } from './transform-math.js';

const segments = 48;
const sides = 6;
const indicesPerSegment = sides * 6;
const period = 2900;
const travel = 1660;
const trail = 510;

function anchor(object) {
    const bounds = new Box3().setFromObject(object);
    if (bounds.isEmpty()) return null;
    const center = componentMedian(object).applyMatrix4(object.matrixWorld);
    center.y = bounds.max.y + .05;
    return center;
}

function arc(from, to) {
    const span = to.clone().sub(from);
    const distance = span.length();
    if (distance < .01) return null;
    const across = new Vector3(-span.z, 0, span.x).normalize().multiplyScalar(Math.min(4.4, distance * .23));
    across.y = Math.min(4.8, distance * .21);
    const first = from.clone().addScaledVector(span, .25).add(across);
    const second = from.clone().addScaledVector(span, .75).add(across);
    return new TubeGeometry(new CubicBezierCurve3(from, first, second, to), segments,
        MathUtils.clamp(distance * .015, .032, .19), sides);
}

export class MapExhibitLinks {
    constructor(scene) {
        this.group = new Group();
        scene.add(this.group);
        this.targets = new Map();
        this.beams = [];
    }

    set(connections, objects) {
        this.startedAt = undefined;
        const anchors = new Map();
        for (const { source, target } of connections) {
            const from = objects.get(source);
            const to = objects.get(target);
            if (!from || !to) continue;
            for (const object of [from, to]) if (!anchors.has(object)) anchors.set(object, anchor(object));
            if (!anchors.get(from) || !anchors.get(to)) continue;

            if (!this.targets.has(to)) {
                const meshes = [];
                let base;
                to.traverse(mesh => {
                    if (!mesh.isMesh) return;
                    meshes.push(mesh);
                    base ??= mesh.material;
                });
                if (!base) continue;
                const material = base.clone();
                this.targets.set(to, { meshes, base, material });
                for (const mesh of meshes) mesh.material = material;
            }
            const geometry = arc(anchors.get(from), anchors.get(to));
            if (!geometry) continue;
            const material = new MeshBasicMaterial({ transparent: true, depthTest: false, depthWrite: false, toneMapped: false });
            const beam = new Mesh(geometry, material);
            beam.renderOrder = 1;
            this.group.add(beam);
            this.beams.push(beam);
        }
    }

    render(time, color, reducedMotion) {
        this.startedAt ??= time;
        const elapsed = (time - this.startedAt) % period;
        const head = reducedMotion ? 1 : Math.min(1, elapsed / travel);
        const tail = reducedMotion ? 0 : MathUtils.clamp((elapsed - trail) / travel, 0, 1);
        for (const beam of this.beams) {
            const start = Math.floor(tail * segments);
            const finish = Math.ceil(head * segments);
            beam.visible = finish > start;
            beam.geometry.setDrawRange(start * indicesPerSegment, (finish - start) * indicesPerSegment);
            beam.material.color.copy(color);
            beam.material.opacity = reducedMotion ? .8 : .9 * MathUtils.smoothstep(elapsed, 0, 140) *
                (1 - MathUtils.smoothstep(elapsed, travel, travel + trail));
        }
        const glow = reducedMotion ? 1 : MathUtils.smoothstep(elapsed, travel - 140, travel + 120) *
            (1 - MathUtils.smoothstep(elapsed, travel + 260, travel + 810));
        for (const { base, material } of this.targets.values()) {
            material.color.copy(base.color).lerp(color, glow);
            material.emissive.copy(color).multiplyScalar(glow * .14);
        }
        return !reducedMotion && this.targets.size > 0;
    }

    clear() {
        for (const { base, material, meshes } of this.targets.values()) {
            for (const mesh of meshes) mesh.material = base;
            material.dispose();
        }
        this.targets.clear();
        for (const beam of this.beams) {
            beam.removeFromParent();
            beam.geometry.dispose();
            beam.material.dispose();
        }
        this.beams.length = 0;
    }

    dispose() {
        this.clear();
        this.group.removeFromParent();
    }
}
