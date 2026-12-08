import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { frameBounds } from './camera-framing.js';
import { dispose } from './model-resources.js';
import { smoothNormals } from './model-normals.js';

const loader = new GLTFLoader();
const previews = new Map();
const direction = new THREE.Vector3(.85, .58, 1).normalize();
let rendererReady;

async function createRenderer() {
    const renderer = new THREE.WebGPURenderer({
        alpha: true, antialias: true, forceWebGL: new URLSearchParams(location.search).has('webgl')
    });
    renderer.setSize(96, 96);
    renderer.toneMapping = THREE.NeutralToneMapping;
    await renderer.init();
    return renderer;
}

async function renderThumbnail(url, rotationY) {
    const renderer = await (rendererReady ||= createRenderer());
    const { scene: model } = await loader.loadAsync(url);
    const scene = new THREE.Scene();
    const root = new THREE.Group();
    root.rotation.y = THREE.MathUtils.degToRad(rotationY);
    root.add(model);
    scene.add(root);
    try {
        smoothNormals(model);
        const bounds = new THREE.Box3().setFromObject(root);
        if (bounds.isEmpty()) throw Error('Empty model');
        const size = bounds.getSize(new THREE.Vector3()).length() || 1;
        const { target, position, span } = frameBounds(bounds, direction, 1, {
            perspective: false, distance: size * 2, horizontal: .86, vertical: .86
        });
        const camera = new THREE.OrthographicCamera(-span, span, span, -span, 0, size * 4);
        camera.position.fromArray(position);
        camera.lookAt(...target);
        scene.add(new THREE.HemisphereLight(0xffffff, 0x77899b, 2.5));
        const light = new THREE.DirectionalLight(0xffffff, 2.6);
        light.position.set(1, 2, 1);
        scene.add(light);
        renderer.render(scene, camera);
        return renderer.domElement.toDataURL();
    } finally { dispose(scene); }
}

export function hardwareThumbnailImage(url, rotationY = 0) {
    const key = JSON.stringify([url, rotationY]);
    if (!previews.has(key)) {
        previews.set(key, renderThumbnail(url, rotationY).catch(error => {
            previews.delete(key);
            throw error;
        }));
    }
    return previews.get(key);
}
