import {
    Box3, Color, CubicBezierCurve3, Group, MathUtils, Mesh, MeshBasicMaterial,
    MeshBasicNodeMaterial, SphereGeometry, TubeGeometry, Vector3
} from 'three';
import { color, mix, smoothstep, uniform, uv } from 'three/tsl';
import { componentMedian } from './transform-math.js';

const segments = 48;
const sides = 6;
const indicesPerSegment = sides * 6;
const spacing = 725;
const period = spacing * 2;
const travel = 1120;
const settle = 170;
const trailLength = .14;
const white = new Color('#fff');
const easeOut = t => 1 - (1 - MathUtils.clamp(t, 0, 1)) ** 3;

function endpoint(object, inside) {
    const bounds = new Box3().setFromObject(object);
    if (bounds.isEmpty()) return null;
    if (inside) return bounds.getCenter(new Vector3());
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

function createBeam(geometry, capGeometry, delay) {
    const head = uniform(0), tail = uniform(0), still = uniform(0);
    const blue = uniform(new Color());
    const progress = uv().x;
    const behindTip = head.sub(progress);
    const tipColor = smoothstep(0, .014, behindTip).oneMinus()
        .mul(smoothstep(.80, .94, progress).oneMinus(), still.oneMinus());
    const overlay = { transparent: true, depthTest: false, depthWrite: false, toneMapped: false };
    const material = new MeshBasicNodeMaterial(overlay);
    material.colorNode = mix(blue, color('#fff'), tipColor.mul(.9));
    const fade = progress.sub(tail).div(head.sub(tail).max(.0001)).saturate().pow(1.45);
    const arrival = smoothstep(.88, .995, progress).oneMinus();
    material.opacityNode = mix(fade.mul(arrival), .8, still)
        .mul(progress.lessThanEqual(head).and(progress.greaterThanEqual(tail)).select(1, 0));
    const beam = new Mesh(geometry, material);
    beam.renderOrder = 1;
    const cap = new Mesh(capGeometry, new MeshBasicMaterial(overlay));
    cap.scale.setScalar(geometry.parameters.radius);
    cap.renderOrder = 2;
    beam.add(cap);
    const centers = geometry.parameters.path.getSpacedPoints(segments);
    beam.userData.trail = { head, tail, still, blue, cap, centers, delay };
    return beam;
}

export class MapExhibitLinks {
    constructor(scene) {
        this.group = new Group();
        scene.add(this.group);
        this.targets = new Map();
        this.beams = [];
        this.capGeometry = new SphereGeometry(1, 10, 8);
    }

    set(connections, objects) {
        this.startedAt = undefined;
        const sources = new Map();
        const destinations = new Map();
        for (const { source, target } of connections) {
            const from = objects.get(source);
            const to = objects.get(target);
            if (!from || !to) continue;
            if (!sources.has(from)) sources.set(from, endpoint(from, false));
            if (!destinations.has(to)) destinations.set(to, endpoint(to, true));
            if (!sources.get(from) || !destinations.get(to)) continue;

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
            const geometry = arc(sources.get(from), destinations.get(to));
            if (!geometry) continue;
            const first = createBeam(geometry, this.capGeometry, 0);
            const second = createBeam(geometry.clone(), this.capGeometry, spacing);
            this.group.add(first, second);
            this.beams.push(first, second);
        }
    }

    render(time, color, reducedMotion) {
        this.startedAt ??= time;
        const elapsed = time - this.startedAt;
        for (const beam of this.beams) {
            const { head, tail, still, blue, cap, centers, delay } = beam.userData.trail;
            const age = (elapsed - delay) % period;
            head.value = reducedMotion ? Number(!delay) : easeOut(age / travel);
            tail.value = reducedMotion ? 0 : age < travel
                ? Math.max(0, head.value - trailLength)
                : MathUtils.lerp(1 - trailLength, 1, MathUtils.smoothstep(age, travel, travel + settle));
            const start = Math.floor(tail.value * segments);
            const finish = Math.ceil(head.value * segments);
            beam.visible = head.value > tail.value;
            beam.geometry.setDrawRange(start * indicesPerSegment, Math.max(0, finish - start) * indicesPerSegment);
            still.value = Number(reducedMotion);
            blue.value.copy(color);

            cap.visible = beam.visible && !reducedMotion && head.value < .995;
            if (cap.visible) {
                const at = head.value * segments;
                const segment = Math.floor(at);
                cap.position.copy(centers[segment]).lerp(centers[segment + 1], at - segment);
                cap.material.color.copy(color).lerp(white, .9 * (1 - MathUtils.smoothstep(head.value, .80, .94)));
                cap.material.opacity = (1 - MathUtils.smoothstep(head.value, .88, .995)) *
                    MathUtils.smoothstep(head.value, 0, .014);
            }
        }
        // The target swells gently as each head sinks into it, then returns to its status color.
        const glowStart = travel * .49;
        const phase = (elapsed - glowStart) % spacing;
        const glow = reducedMotion ? 1 : MathUtils.smoothstep(phase, 0, 230) *
            (1 - MathUtils.smoothstep(phase, 230, spacing));
        for (const { base, material } of this.targets.values()) {
            material.color.copy(base.color).lerp(color, glow);
            material.emissive.copy(base.emissive).lerp(color, glow * .14);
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
            beam.userData.trail.cap.material.dispose();
        }
        this.beams.length = 0;
    }

    dispose() {
        this.clear();
        this.capGeometry.dispose();
        this.group.removeFromParent();
    }
}
