import { Color, Data3DTexture, LinearFilter, Matrix4, MeshBasicNodeMaterial, Vector3 } from 'three';
import { color, dot, materialColor, mix, normalWorld, positionWorld, positionWorldDirection, smoothstep, texture3D, uniform, vec3 } from 'three/tsl';
import { sunDirection } from './radiance-bake.js';

const maxTriangles = 500000;
const sun = vec3(...sunDirection);

function triangles(root) {
    const batches = [];
    let count = 0;
    root.updateWorldMatrix(true, true);
    root.traverseVisible(mesh => {
        const position = mesh.geometry?.getAttribute('position');
        if (!mesh.isMesh || !position) return;
        const { index, drawRange } = mesh.geometry;
        const start = drawRange.start;
        const available = Math.min(drawRange.count, (index?.count ?? position.count) - start);
        const corners = Math.max(0, Math.floor(available / 3) * 3);
        const instances = mesh.isInstancedMesh ? mesh.count : 1;
        if (!corners || !instances) return;
        batches.push({ mesh, index, start, corners, instances });
        count += corners * instances;
    });
    if (!count) return null;
    if (count > maxTriangles * 3) throw Error('The floor exceeds the radiance probe geometry budget.');
    const data = new Float32Array(count * 3);
    const point = new Vector3();
    const matrix = new Matrix4();
    const local = new Matrix4();
    let offset = 0;
    for (const { mesh, index, start, corners, instances } of batches) {
        for (let instance = 0; instance < instances; instance++) {
            matrix.copy(mesh.matrixWorld);
            if (mesh.isInstancedMesh) {
                mesh.getMatrixAt(instance, local);
                matrix.multiply(local);
            }
            for (let i = start; i < start + corners; i++) {
                mesh.getVertexPosition(index ? index.getX(i) : i, point).applyMatrix4(matrix).toArray(data, offset);
                offset += 3;
            }
        }
    }
    return data;
}

function volume(data, size) {
    const field = new Data3DTexture(data, ...size);
    field.minFilter = field.magFilter = LinearFilter;
    field.needsUpdate = true;
    return field;
}

function daylight() {
    const direction = positionWorldDirection;
    const gradient = mix(color('#e6eff3'), color('#6494c5'), smoothstep(-.85, .75, direction.y));
    const towardSun = dot(direction, sun);
    const halo = smoothstep(.90, .999, towardSun).pow(3);
    const disc = smoothstep(.9987, .99925, towardSun);
    return gradient.add(vec3(.62, .38, .15).mul(halo), vec3(2.5, 1.9, 1.35).mul(disc));
}

export class RadianceLighting {
    constructor(redraw) {
        this.redraw = redraw;
        this.sky = daylight();
        this.materials = new Map();
    }

    prepare(root, layout) {
        if (this.root === root && this.layout === layout) return;
        this.dispose();
        this.root = root;
        this.layout = layout;
        try {
            const data = triangles(root);
            if (!data) return;
            const worker = new Worker(new URL('./radiance-worker.js', import.meta.url), { type: 'module' });
            this.worker = worker;
            worker.onmessage = ({ data: field }) => {
                if (this.worker !== worker) return;
                this.worker = null;
                worker.terminate();
                if (field) {
                    this.probes = [volume(field.sides, field.size), volume(field.skySun, field.size)];
                    this.illumination = this.buildLighting(field);
                }
                this.redraw();
            };
            worker.onerror = event => {
                if (this.worker !== worker) return;
                this.worker = null;
                worker.terminate();
                console.warn('Could not calculate 3D radiance lighting.', event.message);
            };
            worker.postMessage(data, [data.buffer]);
        } catch (error) {
            this.worker?.terminate();
            this.worker = null;
            console.warn('Could not prepare 3D radiance lighting.', error);
        }
    }

    buildLighting({ origin, size, step }) {
        const normal = normalWorld;
        const grid = positionWorld.sub(vec3(...origin)).div(step).add(normal.mul(.36), .5).div(vec3(...size));
        const sides = texture3D(this.probes[0], grid);
        const skySun = texture3D(this.probes[1], grid);
        const sky = normal.x.max(0).mul(sides.r).add(normal.x.negate().max(0).mul(sides.g),
            normal.z.max(0).mul(sides.b), normal.z.negate().max(0).mul(sides.a), normal.y.max(0).mul(skySun.r))
            .div(normal.x.abs().add(normal.y.abs(), normal.z.abs()).max(1));
        const sunlight = dot(normal, sun).max(0).mul(skySun.g);
        return vec3(.30, .30, .31)
            .add(vec3(.68, .78, .93).mul(sky), vec3(1.13, .93, .71).mul(sunlight));
    }

    render(renderer, scene, camera, root, layout) {
        this.prepare(root, layout);
        if (!this.illumination) return false;
        const original = [];
        const used = new Set();
        const background = scene.backgroundNode;
        try {
            root.traverseVisible(mesh => {
                const base = mesh.material;
                if (!mesh.isMesh || !base?.color) return;
                let entry = this.materials.get(base);
                if (!entry) {
                    const emissive = uniform(new Color(0));
                    const material = new MeshBasicNodeMaterial({ side: base.side });
                    material.colorNode = materialColor.rgb.mul(this.illumination).add(emissive);
                    entry = { material, emissive };
                    this.materials.set(base, entry);
                }
                entry.material.color.copy(base.color);
                if (base.emissive) entry.emissive.value.copy(base.emissive).multiplyScalar(base.emissiveIntensity ?? 1);
                used.add(base);
                original.push([mesh, base]);
                mesh.material = entry.material;
            });
            scene.backgroundNode = this.sky;
            renderer.render(scene, camera);
        } finally {
            scene.backgroundNode = background;
            for (const [mesh, base] of original) mesh.material = base;
            for (const [base, { material }] of this.materials) {
                if (!used.has(base)) {
                    material.dispose();
                    this.materials.delete(base);
                }
            }
        }
        return true;
    }

    dispose() {
        this.worker?.terminate();
        this.worker = null;
        this.probes?.forEach(probe => probe.dispose());
        this.probes = null;
        for (const { material } of this.materials.values()) material.dispose();
        this.materials.clear();
        this.illumination = null;
    }
}
