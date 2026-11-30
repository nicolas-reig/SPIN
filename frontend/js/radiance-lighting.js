import { Box3, Data3DTexture, DirectionalLight, LinearFilter, Matrix4, MeshStandardNodeMaterial, Vector3 } from 'three';
import { color, dot, float, Fn, lights, materialColor, materialEmissive, mix, normalWorld, positionWorld, positionWorldDirection, smoothstep, texture, texture3D, vec2, vec3 } from 'three/tsl';
import { sunDirection } from './radiance-bake.js';
import { boundsCorners } from './camera-framing.js';

const maxTriangles = 2000000;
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
    const horizon = mix(color('#d5e5eb'), color('#b0cee6'), smoothstep(-.83, -.02, direction.y));
    const gradient = mix(horizon, color('#588cc5'), smoothstep(-.12, .72, direction.y));
    const towardSun = dot(direction, sun);
    const halo = smoothstep(.90, .999, towardSun).pow(3);
    const disc = smoothstep(.9987, .99925, towardSun);
    return gradient.add(vec3(.62, .38, .15).mul(halo), vec3(2.5, 1.9, 1.35).mul(disc));
}

function softShadows(width, height) {
    const texel = vec2(1 / width, 1 / height);
    return Fn(({ depthTexture, shadowCoord }) => {
        depthTexture.minFilter = depthTexture.magFilter = LinearFilter;
        const dx = shadowCoord.dFdx().toVar();
        const dy = shadowCoord.dFdy().toVar();
        const det = dx.x.mul(dy.y).sub(dx.y.mul(dy.x));
        const inverse = det.sign().div(det.abs().max(1e-9));
        // Compare every tap against its own point on the receiver plane.
        // A single comparison depth makes sloped faces shadow themselves.
        const slope = vec2(dx.z.mul(dy.y).sub(dy.z.mul(dx.y)),
            dx.x.mul(dy.z).sub(dy.x.mul(dx.z))).mul(inverse).clamp(-2, 2).toVar();
        const result = float(0).toVar();
        const taps = 48;
        let totalWeight = 0;
        for (let i = 0; i < taps; i++) {
            const angle = i * Math.PI * (3 - Math.sqrt(5));
            const fraction = (i + .5) / taps;
            const radius = 7 * Math.sqrt(fraction);
            const weight = 1 - .65 * fraction;
            const offset = vec2(Math.cos(angle) * radius, Math.sin(angle) * radius).mul(texel);
            const sample = shadowCoord.xy.add(offset);
            const compare = shadowCoord.z.add(dot(offset, slope));
            result.addAssign(texture(depthTexture, sample).compare(compare).mul(weight));
            totalWeight += weight;
        }
        return result.div(totalWeight);
    });
}

function sunlight(root, renderer) {
    const bounds = new Box3().setFromObject(root);
    const center = bounds.getCenter(new Vector3());
    const size = bounds.getSize(new Vector3()).length();
    const light = new DirectionalLight('#fff0d2', 3.5);
    light.target.position.copy(center);
    light.position.copy(center).addScaledVector(new Vector3(...sunDirection), size + 2);
    light.castShadow = true;
    const { shadow } = light;
    shadow.autoUpdate = false;
    shadow.needsUpdate = true;
    shadow.normalBias = .06;
    const camera = shadow.camera;
    camera.position.copy(light.position);
    camera.lookAt(center);
    camera.updateMatrixWorld();
    const coverage = new Box3().setFromPoints(boundsCorners(bounds)
        .map(point => point.applyMatrix4(camera.matrixWorldInverse))).expandByScalar(.6);
    camera.left = coverage.min.x;
    camera.right = coverage.max.x;
    camera.bottom = coverage.min.y;
    camera.top = coverage.max.y;
    camera.near = Math.max(.05, -coverage.max.z);
    camera.far = -coverage.min.z;
    shadow.bias = -.035 / (camera.far - camera.near);
    camera.updateProjectionMatrix();
    const width = camera.right - camera.left, height = camera.top - camera.bottom;
    const { backend } = renderer;
    const gl = backend.gl;
    const limit = gl ? Math.min(gl.getParameter(gl.MAX_TEXTURE_SIZE), gl.getParameter(gl.MAX_RENDERBUFFER_SIZE))
        : backend.device.limits.maxTextureDimension2D;
    const density = Math.min(4096, limit) / Math.max(width, height);
    shadow.mapSize.set(Math.ceil(width * density), Math.ceil(height * density));
    shadow.filterNode = softShadows(shadow.mapSize.x, shadow.mapSize.y);
    return light;
}

export class RadianceLighting {
    constructor(redraw) {
        this.redraw = redraw;
        this.sky = daylight();
        this.materials = new Map();
    }

    prepare(root, layout, renderer) {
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
                    this.probes = [field.sides, field.bounce, field.vertical].map(data => volume(data, field.size));
                    this.illumination = this.buildLighting(field);
                    this.sunlight = sunlight(root, renderer);
                    this.directLight = lights([this.sunlight]);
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
        const [sky, bounce, vertical] = this.probes.map(field => texture3D(field, grid));
        const sided = samples => normal.x.max(0).mul(samples.r).add(normal.x.negate().max(0).mul(samples.g),
            normal.z.max(0).mul(samples.b), normal.z.negate().max(0).mul(samples.a));
        const norm = normal.x.abs().add(normal.y.abs(), normal.z.abs()).max(1);
        const skylight = sided(sky).add(normal.y.max(0).mul(vertical.r)).div(norm);
        const reflected = sided(bounce).add(normal.y.max(0).mul(vertical.g), normal.y.negate().max(0).mul(vertical.b)).div(norm);
        return vec3(.16, .17, .19).add(vec3(.41, .50, .65).mul(skylight), vec3(.58, .44, .30).mul(reflected));
    }

    render(renderer, scene, camera, root, layout) {
        this.prepare(root, layout, renderer);
        if (!this.directLight) return false;
        const original = [];
        const used = new Set();
        const background = scene.backgroundNode;
        const shadows = renderer.shadowMap.enabled;
        const sunlight = this.sunlight;
        try {
            root.traverseVisible(mesh => {
                const base = mesh.material;
                if (!mesh.isMesh || !base?.isMeshStandardMaterial) return;
                let material = this.materials.get(base);
                if (!material) {
                    material = new MeshStandardNodeMaterial({
                        side: base.side, roughness: base.roughness, metalness: base.metalness
                    });
                    material.lightsNode = this.directLight;
                    material.emissiveNode = materialEmissive.add(materialColor.rgb.mul(this.illumination));
                    this.materials.set(base, material);
                }
                material.color.copy(base.color);
                material.emissive.copy(base.emissive);
                material.emissiveIntensity = base.emissiveIntensity;
                used.add(base);
                original.push({ mesh, base, cast: mesh.castShadow, receive: mesh.receiveShadow });
                mesh.material = material;
                mesh.castShadow = mesh.receiveShadow = true;
            });
            scene.backgroundNode = this.sky;
            scene.add(sunlight, sunlight.target);
            renderer.shadowMap.enabled = true;
            renderer.render(scene, camera);
        } finally {
            renderer.shadowMap.enabled = shadows;
            scene.remove(sunlight, sunlight.target);
            scene.backgroundNode = background;
            for (const { mesh, base, cast, receive } of original) {
                mesh.material = base;
                mesh.castShadow = cast;
                mesh.receiveShadow = receive;
            }
            for (const [base, material] of this.materials) {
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
        this.sunlight?.dispose();
        this.sunlight = null;
        this.directLight = null;
        for (const material of this.materials.values()) material.dispose();
        this.materials.clear();
        this.illumination = null;
    }
}
