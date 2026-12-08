import { toCreasedNormals } from 'three/addons/utils/BufferGeometryUtils.js';

export function smoothNormals(object) {
    const geometries = new Map();
    let shareable = true;
    object.traverse(mesh => {
        if (!mesh.isMesh) return;
        if (mesh.isSkinnedMesh) shareable = false;
        const original = mesh.geometry;
        if (!geometries.has(original)) geometries.set(original, toCreasedNormals(original, Math.PI / 6));
        mesh.geometry = geometries.get(original);
    });
    for (const [original, smoothed] of geometries) {
        if (original !== smoothed) original.dispose();
    }
    return shareable;
}
