import { abs, dot, float, Fn, getViewPosition, If, textureSize, uniform, uv, vec2 } from 'three/tsl';

// Resolve the half-resolution mask only from samples on the same surface.
export function resolveAmbientOcclusion(mask, depth, normals, camera) {
    const inverseProjection = uniform(camera.projectionMatrixInverse);
    return Fn(() => {
        const at = uv();
        const centerDepth = depth.sample(at).r;
        const result = float(1).toVar();
        If(centerDepth.lessThan(.999999), () => {
            const center = getViewPosition(at, centerDepth, inverseProjection);
            const normal = normals.sample(at).rgb.normalize();
            const size = vec2(textureSize(mask, 0));
            const depthSize = vec2(textureSize(depth, 0));
            const grid = at.mul(size).sub(.5);
            const nearest = grid.round();
            const blocked = float(0).toVar();
            // A small unoccluded weight fills pixels where every neighbor is on another surface.
            const total = float(.06).toVar();
            for (const x of [-1, 0, 1]) for (const y of [-1, 0, 1]) {
                const pixel = nearest.add(vec2(x, y)).clamp(vec2(0), size.sub(1));
                const probe = pixel.add(.5).div(size);
                const depthUV = probe.mul(depthSize).floor().add(.5).div(depthSize);
                const probeDepth = depth.sample(depthUV).r;
                If(probeDepth.lessThan(.999999), () => {
                    const other = getViewPosition(depthUV, probeDepth, inverseProjection);
                    const planeDistance = abs(dot(normal, other.sub(center)));
                    const samePlane = planeDistance.mul(45).oneMinus().saturate();
                    const sameNormal = dot(normal, normals.sample(depthUV).rgb.normalize()).max(0).pow(8);
                    const offset = pixel.sub(grid);
                    const distance = dot(offset, offset).mul(.8).add(1);
                    const weight = samePlane.mul(sameNormal).div(distance);
                    total.addAssign(weight);
                    blocked.addAssign(mask.sample(probe).r.oneMinus().mul(weight));
                });
            }
            result.assign(blocked.div(total).mul(1.9).min(.85).oneMinus());
        });
        return result;
    })();
}
