import { STATUSES } from './domain.js';

const sidebarKey = dataset => 'hub-sidebar:' + dataset;
const inspectorWidthKey = 'hub-inspector-width';

function read(key) {
    try { return JSON.parse(localStorage.getItem(key)); } catch { return null; }
}

function write(key, value) {
    try { localStorage.setItem(key, JSON.stringify(value)); } catch {}
}

export function readSidebarPreferences(dataset, floors) {
    const saved = read(sidebarKey(dataset));
    const savedFloor = saved?.floorFilter;
    return {
        query: typeof saved?.query === 'string' ? saved.query : '',
        scope: ['notes', 'documentation'].includes(saved?.scope) ? saved.scope : 'name',
        floorFilter: savedFloor === 'unplaced' || floors.some(floor => floor.id === savedFloor) ? savedFloor : '',
        groupFilter: typeof saved?.groupFilter === 'string' ? saved.groupFilter : null,
        statusFilter: STATUSES.includes(saved?.statusFilter) ? saved.statusFilter : '',
        groups: saved?.groups
    };
}

export function saveSidebarPreferences(dataset, value) {
    write(sidebarKey(dataset), value);
}

export function readInspectorWidth() {
    const width = read(inspectorWidthKey);
    return Number.isFinite(width) && width >= 320 ? width : null;
}

export function saveInspectorWidth(width) {
    write(inspectorWidthKey, width);
}
