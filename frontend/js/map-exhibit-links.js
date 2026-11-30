import {
    Box3, Color, CubicBezierCurve3, Group, MathUtils, Mesh, MeshBasicMaterial,
    MeshBasicNodeMaterial, SphereGeometry, TubeGeometry, Vector3
} from 'three';
import { color, mix, smoothstep, uniform, uv } from 'three/tsl';
import { componentMedian } from './transform-math.js';

const segments = 48;
const sides = 6;
const indicesPerSegment = sides * 6;
const blinkPeriod = 1000;
const blinkOn = 550;
const fadeIn = 65;
const fadeOut = 90;
const speed = 15; // Average travel speed in world units per second.
const trailLength = 1.65;
const tipWidth = .09;
const whiteTipNear = .3;
const whiteTipFar = 1.4;
const tipEase = 4;
const white = new Color('#fff');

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

function createBeam(geometry, capGeometry, { length, travel, cycle, delay, primary }) {
    const head = uniform(0), tail = uniform(0), still = uniform(0);
    const blue = uniform(new Color());
    const progress = uv().x;
    const behindTip = head.sub(progress).mul(length);
    const remaining = progress.oneMinus().mul(length);
    const tipColor = smoothstep(0, tipWidth, behindTip).oneMinus()
        .mul(remaining.sub(whiteTipNear).div(whiteTipFar - whiteTipNear).saturate().pow(tipEase), still.oneMinus());
    const overlay = { transparent: true, depthTest: false, depthWrite: false, toneMapped: false };
    const material = new MeshBasicNodeMaterial(overlay);
    material.colorNode = mix(blue, color('#fff'), tipColor.mul(.9));
    const fade = behindTip.div(trailLength).oneMinus().saturate().pow(1.45);
    material.opacityNode = mix(fade, .8, still)
        .mul(progress.lessThanEqual(head).and(progress.greaterThanEqual(tail)).select(1, 0));
    const beam = new Mesh(geometry, material);
    beam.renderOrder = 1;
    const cap = new Mesh(capGeometry, new MeshBasicMaterial(overlay));
    cap.scale.setScalar(geometry.parameters.radius);
    cap.renderOrder = 2;
    beam.add(cap);
    const centers = geometry.parameters.path.getSpacedPoints(segments);
    beam.userData.trail = { head, tail, still, blue, cap, centers, delay, length, travel, cycle, primary };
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
        const paths = [];
        for (const { source, target } of connections) {
            const from = objects.get(source);
            const to = objects.get(target);
            if (!from || !to) continue;
            if (!sources.has(from)) sources.set(from, endpoint(from, false));
            if (!destinations.has(to)) destinations.set(to, endpoint(to, true));
            if (!sources.get(from) || !destinations.get(to)) continue;
            const geometry = arc(sources.get(from), destinations.get(to));
            if (!geometry) continue;

            if (!this.targets.has(to)) {
                const meshes = [];
                let base;
                to.traverse(mesh => {
                    if (!mesh.isMesh) return;
                    meshes.push(mesh);
                    base ??= mesh.material;
                });
                if (!base) {
                    geometry.dispose();
                    continue;
                }
                const material = base.clone();
                this.targets.set(to, { meshes, base, material, arrival: 0 });
                for (const mesh of meshes) mesh.material = material;
            }
            const length = geometry.parameters.path.getLength();
            const travel = 1000 * length / speed;
            const targetLight = this.targets.get(to);
            targetLight.arrival = Math.max(targetLight.arrival, travel);
            paths.push({ geometry, length, travel, targetLight });
        }
        // Multiple links to the same target may depart at different times, but arrive together.
        for (const { geometry, length, travel, targetLight } of paths) {
            const count = Math.ceil((travel + 1000 * trailLength / speed) / blinkPeriod);
            for (let i = 0; i < count; i++) {
                const delay = targetLight.arrival - travel + i * blinkPeriod;
                const beam = createBeam(i === 0 ? geometry : geometry.clone(), this.capGeometry,
                    { length, travel, cycle: count * blinkPeriod, delay, primary: i === 0 });
                this.group.add(beam);
                this.beams.push(beam);
            }
        }
    }

    render(time, color, reducedMotion) {
        this.startedAt ??= time;
        const elapsed = time - this.startedAt;
        for (const beam of this.beams) {
            const { head, tail, still, blue, cap, centers, delay, length, travel, cycle, primary } = beam.userData.trail;
            const age = (elapsed - delay) % cycle;
            const time = Math.max(0, age / travel);
            // Keep a little forward motion near arrival and clear the remaining trail after it.
            const progress = time < 1 ? .2 * time + .8 * (1 - (1 - time) ** 3) : time;
            head.value = reducedMotion ? Number(primary) : progress;
            tail.value = reducedMotion ? 0 : MathUtils.clamp(head.value - trailLength / length, 0, 1);
            const front = Math.min(1, head.value);
            const start = Math.floor(tail.value * segments);
            const finish = Math.ceil(front * segments);
            beam.visible = front > tail.value;
            beam.geometry.setDrawRange(start * indicesPerSegment, Math.max(0, finish - start) * indicesPerSegment);
            still.value = Number(reducedMotion);
            blue.value.copy(color);

            cap.visible = beam.visible && !reducedMotion && head.value < 1;
            if (cap.visible) {
                const at = head.value * segments;
                const segment = Math.floor(at);
                cap.position.copy(centers[segment]).lerp(centers[segment + 1], at - segment);
                const remaining = (1 - head.value) * length;
                cap.material.color.copy(color).lerp(white, .9 * MathUtils.clamp((remaining - whiteTipNear) / (whiteTipFar - whiteTipNear), 0, 1) ** tipEase);
            }
        }
        for (const { base, material, arrival } of this.targets.values()) {
            const phase = (elapsed - arrival) % blinkPeriod;
            const glow = reducedMotion ? 1 : MathUtils.smoothstep(phase, 0, fadeIn) *
                (1 - MathUtils.smoothstep(phase, blinkOn - fadeOut, blinkOn));
            if (glow === 1) material.color.copy(color);
            else material.color.copy(base.color).lerp(color, glow);
            material.emissive.copy(base.emissive).lerp(color, .14 * glow);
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
