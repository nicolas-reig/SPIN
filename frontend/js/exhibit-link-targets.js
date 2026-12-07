export function exhibitLinks(data, selected, floorId) {
    const active = new Set(selected);
    if (!active.size) return [];
    const placed = data.exhibits.filter(record => record.floorId === floorId && record.models.length);
    const targets = new Map(placed.filter(record => record.stableId && !active.has(record.id))
        .map(record => [record.stableId, record.id]));
    const connections = [];
    for (const record of placed) {
        if (!active.has(record.id)) continue;
        for (const link of record.linkedExhibits || []) {
            const target = targets.get(link.targetId);
            if (target) connections.push({ source: record.id, target });
        }
    }
    return connections;
}
