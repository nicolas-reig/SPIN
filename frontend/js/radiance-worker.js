import { bakeRadiance } from './radiance-bake.js';

self.onmessage = ({ data }) => {
    const result = bakeRadiance(data);
    self.postMessage(result, result ? [result.sides.buffer, result.bounce.buffer, result.vertical.buffer] : []);
};
