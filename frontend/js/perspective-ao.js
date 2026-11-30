import {
    Box3, Color, DoubleSide, HalfFloatType, LinearMipmapLinearFilter, MeshBasicNodeMaterial,
    MeshStandardNodeMaterial, OrthographicCamera, RenderTarget, Scene, Vector2, Vector3
} from 'three';
import { float, Fn, normalWorld, positionWorld, smoothstep, texture, uniform, vec2, vec4 } from 'three/tsl';

const reach = 3.2;
const directions = 16;
const distances = [.038, .085, .16, .285, .47, .73].map(fraction => fraction * reach);

function floorOcclusion(surface, origin, size, heightOrigin, levels) {
    return Fn(() => {
        const uv = positionWorld.xz.sub(origin).div(size);
        const receiver = positionWorld.y.sub(heightOrigin);
        const occlusion = float(0).toVar();
        // Integrate the highest nearby horizon in each direction of the upper hemisphere.
        for (let i = 0; i < directions; i++) {
            const angle = i * 2 * Math.PI / directions;
            const direction = vec2(Math.cos(angle), Math.sin(angle)).div(size);
            const horizon = float(0).toVar();
            distances.forEach((distance, index) => {
                const neighbor = surface.sample(uv.add(direction.mul(distance))).level(levels[index]);
                const height = neighbor.r.div(neighbor.a.max(.001));
                const rise = height.sub(receiver).sub(.025 + distance * .18).max(0);
                const blocked = rise.pow2().div(rise.pow2().add(distance * distance));
                const weight = 1 - (distance / reach) ** 1.6;
                horizon.assign(horizon.max(blocked.mul(neighbor.a, weight)));
            });
            occlusion.addAssign(horizon);
        }
        return occlusion.mul(1.35 / directions)
            .mul(smoothstep(.2, .85, normalWorld.y)).min(.8).oneMinus();
    })();
}

export class PerspectiveAO {
    constructor(base) {
        this.capture = new RenderTarget(1, 1, {
            type: HalfFloatType, minFilter: LinearMipmapLinearFilter, generateMipmaps: true
        });
        this.camera = new OrthographicCamera();
        this.scene = new Scene();
        this.origin = uniform(new Vector2());
        this.size = uniform(new Vector2());
        this.heightOrigin = uniform(0);
        this.levels = distances.map(() => uniform(0));
        this.heightMaterial = new MeshBasicNodeMaterial({ side: DoubleSide, toneMapped: false });
        this.heightMaterial.fragmentNode = vec4(positionWorld.y.sub(this.heightOrigin), 0, 0, 1);
        this.scene.overrideMaterial = this.heightMaterial;
        this.material = new MeshStandardNodeMaterial({
            roughness: base.roughness, metalness: base.metalness, side: base.side
        });
        this.material.aoNode = floorOcclusion(texture(this.capture.texture), this.origin, this.size, this.heightOrigin, this.levels);
        this.base = base;
    }

    invalidate() {
        this.root = null;
    }

    prepare(renderer, root) {
        if (this.root === root) return this.ready;
        this.root = root;
        this.ready = false;
        const bounds = new Box3().setFromObject(root);
        if (bounds.isEmpty()) return false;
        const center = bounds.getCenter(new Vector3());
        const size = bounds.getSize(new Vector3());
        this.size.value.set(size.x + 2 * reach, size.z + 2 * reach);
        const { x: width, y: height } = this.size.value;
        this.origin.value.set(center.x - width / 2, center.z - height / 2);
        // Store heights relative to the floor's bounds so small height differences retain
        // their precision in the half-float texture, even on elevated floors.
        this.heightOrigin.value = bounds.min.y;
        const { backend } = renderer;
        const gl = backend.gl;
        const limit = gl ? Math.min(gl.getParameter(gl.MAX_TEXTURE_SIZE), gl.getParameter(gl.MAX_RENDERBUFFER_SIZE))
            : backend.device.limits.maxTextureDimension2D;
        const density = Math.min(64, Math.min(3072, limit) / Math.max(width, height));
        // Filter wider patches at longer distances to fill gaps between taps without
        // blurring the nearest contact shadow. These mip levels are constant per capture.
        distances.forEach((distance, index) => {
            this.levels[index].value = Math.max(0, Math.log2(density * (.06 + distance * .65)));
        });
        this.capture.setSize(Math.ceil(width * density), Math.ceil(height * density));
        const { camera } = this;
        camera.left = -width / 2;
        camera.right = width / 2;
        camera.top = height / 2;
        camera.bottom = -height / 2;
        camera.near = .05;
        camera.far = size.y + 2;
        camera.up.set(0, 0, -1);
        camera.position.set(center.x, bounds.max.y + 1, center.z);
        camera.lookAt(center);
        camera.updateProjectionMatrix();

        const previous = renderer.getRenderTarget();
        const previousMRT = renderer.getMRT();
        const clearColor = renderer.getClearColor(new Color());
        const clearAlpha = renderer.getClearAlpha();
        const autoClear = renderer.autoClear;
        // Capture the real floor and exhibit geometry, including off-camera blockers.
        // The temporary scene shares vertex buffers and has no camera tools or overlays.
        const copy = root.clone();
        this.scene.add(copy);
        try {
            renderer.autoClear = true;
            renderer.setClearColor(0, 0);
            renderer.setMRT(null);
            renderer.setRenderTarget(this.capture);
            renderer.render(this.scene, camera);
            this.ready = true;
        } finally {
            copy.removeFromParent();
            renderer.setRenderTarget(previous);
            renderer.setMRT(previousMRT);
            renderer.setClearColor(clearColor, clearAlpha);
            renderer.autoClear = autoClear;
        }
        return true;
    }

    render(renderer, scene, camera, building, root) {
        if (!this.prepare(renderer, root)) return false;
        const meshes = [];
        this.material.color.copy(this.base.color);
        building.traverse(mesh => {
            if (!mesh.isMesh || mesh.material !== this.base) return;
            meshes.push(mesh);
            mesh.material = this.material;
        });
        try {
            renderer.render(scene, camera);
        } finally {
            for (const mesh of meshes) mesh.material = this.base;
        }
        return true;
    }

    dispose() {
        this.capture.dispose();
        this.heightMaterial.dispose();
        this.material.dispose();
    }
}
