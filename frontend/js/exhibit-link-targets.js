import { markdownLinkUrls } from './markdown.js';
import { safeUrl } from './domain.js';

const pagePath = url => url.pathname.replace(/\/index\.html$/, '/');

export function exhibitLinks(data, selected, floorId, page) {
    const active = new Set(selected);
    if (!active.size) return [];
    const current = new URL(page);
    const floors = new Set(data.floors.map(floor => floor.id));
    const onFloor = new Set(data.exhibits.filter(record => record.floorId === floorId && record.models.length).map(record => record.id));
    const connections = [];
    for (const record of data.exhibits) {
        if (!active.has(record.id) || !onFloor.has(record.id)) continue;
        const urls = [
            ...record.links.map(link => link.url),
            ...record.notes.flatMap(note => note.deleted ? [] : markdownLinkUrls(note.body))
        ];
        const targets = new Set();
        for (const url of urls) {
            if (!safeUrl(url) || !/^https?:/i.test(url)) continue;
            const destination = new URL(url);
            if (destination.origin !== current.origin || pagePath(destination) !== pagePath(current)) continue;
            const target = destination.searchParams.get('exhibit');
            const destinationFloor = destination.searchParams.get('floor');
            if (active.has(target) || !onFloor.has(target) || floors.has(destinationFloor) && destinationFloor !== floorId) continue;
            targets.add(target);
        }
        for (const target of targets) connections.push({ source: record.id, target });
    }
    return connections;
}
