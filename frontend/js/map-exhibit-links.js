import { Box3, CubicBezierCurve3, Group, Color, MathUtils, Mesh, MeshBasicNodeMaterial, TubeGeometry, Vector3 } from 'three';
import { color, mix, smoothstep, uniform, uv } from 'three/tsl';
import { componentMedian } from './transform-math.js';

const segments = 48;
const sides = 6;
const indicesPerSegment = sides * 6;
const period = 1450;
const travel = 830;
const trail = 255;
const easeOut = t => 1 - (1 - MathUtils.clamp(t, 0, 1)) ** 3;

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
    const height = new Vector3(0, Math.min(4.8, distance * .21), 0);
    const first = from.clone().addScaledVector(span, .25).add(height);
    const second = from.clone().addScaledVector(span, .75).add(height);
    return new TubeGeometry(new CubicBezierCurve3(from, first, second, to), segments,
        MathUtils.clamp(distance * .015, .032, .19) / 3, sides);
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
            const head = uniform(0), tail = uniform(0), still = uniform(0);
            const blue = uniform(new Color());
            const progress = uv().x;
            const behindTip = head.sub(progress);
            const gradient = smoothstep(0, .014, behindTip).oneMinus();
            const material = new MeshBasicNodeMaterial({ transparent: true, depthTest: false, depthWrite: false, toneMapped: false });
            material.colorNode = mix(blue, color('#fff'), gradient.mul(.9).mul(still.oneMinus()));
            const fade = progress.sub(tail).div(head.sub(tail).max(.0001)).saturate().pow(1.45);
            material.opacityNode = mix(fade, .8, still).mul(progress.lessThanEqual(head).and(progress.greaterThanEqual(tail)).select(1, 0));
            const beam = new Mesh(geometry, material);
            beam.renderOrder = 1;
            this.group.add(beam);
            beam.userData.trail = { head, tail, still, blue };
            this.beams.push(beam);
        }
    }

    render(time, color, reducedMotion) {
        this.startedAt ??= time;
        const elapsed = (time - this.startedAt) % period;
        const head = reducedMotion ? 1 : easeOut(elapsed / travel);
        const tail = reducedMotion ? 0 : elapsed < travel
            ? Math.max(0, head - .27)
            : MathUtils.lerp(1 - .27, 1, Math.min(1, (elapsed - travel) / trail));
        for (const beam of this.beams) {
            const uniforms = beam.userData.trail;
            const start = Math.floor(tail * segments);
            const finish = Math.ceil(head * segments);
            beam.visible = finish > start;
            beam.geometry.setDrawRange(start * indicesPerSegment, Math.max(0, finish - start) * indicesPerSegment);
            uniforms.head.value = head;
            uniforms.tail.value = tail;
            uniforms.still.value = Number(reducedMotion);
            uniforms.blue.value.copy(color);
        }
        const glow = reducedMotion ? 1 : MathUtils.smoothstep(elapsed, travel - 45, travel + 55) *
            (1 - MathUtils.smoothstep(elapsed, travel + 125, travel + 420));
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
