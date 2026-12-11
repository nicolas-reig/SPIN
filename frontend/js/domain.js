export const STATUSES = ['ok', 'problem', 'retired'];
export const normalizeStatus = status => status == null || status === '' || status === 'unset' ? 'ok' : status;
export const VIEW_KEYS = ['2D', '3D'];

// Match PHP: six decimal places, halves away from zero, and no negative zero.
export function coordinateNumber(value) {
    if (typeof value !== 'number' || !Number.isFinite(value)) return value;
    const rounded = Math.sign(value) * Math.round(Math.abs(value) * 1e6) / 1e6;
    return rounded === 0 ? 0 : rounded;
}
export const coordinateVector = vector => Array.isArray(vector) ? vector.map(coordinateNumber) : vector;
export const normalizeTransform = transform => transform && Object.fromEntries(
    Object.entries(transform).map(([key, value]) => [key, ['position', 'rotation', 'scale'].includes(key) ? coordinateVector(value) : value])
);

export function normalizePlacement(record, canonicalViewKeys = true) {
    if (record.transform) record.transform = normalizeTransform(record.transform);
    if (Array.isArray(record.models)) record.models = record.models.map(instance => ({ ...instance, transform: normalizeTransform(instance.transform) }));
    record.views = canonicalViewKeys ? normalizeViews(record.views) : Object.fromEntries(
        Object.entries(record.views || {}).map(([key, preset]) => [key, preset && { ...preset,
            position: coordinateVector(preset.position), target: coordinateVector(preset.target), span: coordinateNumber(preset.span) }])
    );
    return record;
}

export function normalizeViews(views = {}) {
    const result = {};
    for (const [key, legacy] of [['2D', 'top'], ['3D', 'three']]) {
        const preset = Object.hasOwn(views ?? {}, key) ? views[key] : views?.[legacy];
        if (!preset) continue;
        result[key] = {
            position: coordinateVector(preset.position),
            target: coordinateVector(preset.target),
            span: coordinateNumber(preset.span)
        };
    }
    return result;
}

export const identity = () => ({
    position: [0, 0, 0],
    rotation: [0, 0, 0],
    scale: [1, 1, 1]
});

const finite = number => typeof number === 'number' && Number.isFinite(number);

export function validTransform(transform) {
    return ['position', 'rotation', 'scale'].every(key => Array.isArray(transform?.[key]) &&
        transform[key].length === 3 && transform[key].every(value => finite(value) &&
            Math.abs(value) <= (key === 'scale' ? 1000 : 100000)));
}

export class MapPlacement {
    constructor(data = identity()) {
        for (const key of ['position', 'rotation', 'scale']) {
            if (!Array.isArray(data[key]) || data[key].length !== 3 || !data[key].every(finite)) {
                throw Error('invalidTransform');
            }
            this[key] = [...data[key]];
        }
        if (!validTransform(this)) throw Error('invalidTransform');
        for (const key of ['position', 'rotation', 'scale']) this[key] = coordinateVector(this[key]);
    }

    toJSON() {
        return {
            position: [...this.position],
            rotation: [...this.rotation],
            scale: [...this.scale]
        };
    }
}

class Record {
    constructor(data) {
        if (!data?.id || typeof data.id !== 'string') throw Error('invalidId');
        Object.assign(this, structuredClone(data));
    }
}

export class Exhibit extends Record {
    constructor(data) {
        super(data);
        this.status = normalizeStatus(this.status);
        if (!STATUSES.includes(this.status)) throw Error('invalidStatus');
        this.transform = new MapPlacement(this.transform).toJSON();
        if (!Array.isArray(this.models)) throw Error('invalidModel');
        this.models = this.models.map(instance => {
            if (!instance.model) throw Error('invalidModel');
            return { ...instance, transform: new MapPlacement(instance.transform).toJSON() };
        });
    }
}

export class Floor extends Record {
    constructor(data) {
        super(data);
        if (!/^(0|-?[1-9][0-9]*)$/.test(this.id) || !this.names?.de || !this.names?.en) {
            throw Error('invalidFloor');
        }
    }
}

export class ModelAsset extends Record {
    constructor(data) {
        super(data);
        if (!this.file || !this.url) throw Error('invalidModel');
    }
}

export class Note extends Record {
    constructor(data) {
        super(data);
        if (!this.author?.trim()) throw Error('signatureRequired');
    }
}

export function safeUrl(value) {
    if (typeof value !== 'string' || /[\x00-\x20\x7f]/.test(value)) return false;
    const match = /^([a-z][a-z0-9+.-]*):/i.exec(value);
    if (!match) return false;
    const scheme = match[1].toLowerCase();
    if (['javascript', 'vbscript', 'data', 'blob', 'filesystem'].includes(scheme)) return false;
    const target = value.slice(match[0].length);
    if (scheme === 'file' && !target) return false;
    const authority = /^\/\/([^/?#]*)/.exec(target);
    if (authority?.[1].includes('@')) return false;
    if (['http', 'https', 'smb', 'ftp'].includes(scheme) && !authority?.[1]) return false;
    try {
        const url = new URL(value);
        return !url.username && !url.password;
    } catch {
        return false;
    }
}

export function documentUrl(value) {
    if (typeof value !== 'string') return null;
    const input = value.trim();
    if (input.length > 2048) return null;
    const hasScheme = /^[a-z][a-z0-9+.-]*:/i.test(input);
    const hostWithPort = !input.includes('://') && /^[^/?#:]+\.[^/?#:]*:\d*(?:[/?#]|$)/.test(input);
    if (hasScheme && !hostWithPort) return safeUrl(input) ? input : null;
    if (/[\s\\\x00-\x20\x7f]/u.test(input)) return null;
    const parts = /^(\[[^\]]+\]|[^/?#:]+)(?::([0-9]+))?([/?#].*)?$/.exec(input);
    if (!parts || parts[2] && (parts[2].length > 5 || Number(parts[2]) > 65535)) return null;
    const host = parts[1];
    if (host.includes('%')) return null;
    const result = 'http://' + input;
    if (result.length > 2048) return null;
    try {
        const parsed = new URL(result);
        if (host.startsWith('[')) {
            if (!parsed.hostname.startsWith('[')) return null;
        } else if (/^[0-9.]+$/.test(parsed.hostname)) {
            const octets = host.split('.');
            if (octets.length !== 4 || !octets.every(part => /^(0|[1-9][0-9]{0,2})$/.test(part) && Number(part) <= 255)) return null;
        } else {
            const domain = parsed.hostname.replace(/\.$/, '');
            const labels = domain.split('.');
            if (domain.length > 253 || labels.length < 2 ||
                !labels.every(label => /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/i.test(label))) return null;
        }
        return safeUrl(result) ? result : null;
    } catch {
        return null;
    }
}

export const opensInBrowser = value => /^(https?|ftp|file):/i.test(value);

export class NasDocumentLink extends Record {
    constructor(data) {
        super(data);
        if (!safeUrl(this.url)) throw Error('invalidUrl');
    }
}

export function validateViews(views = {}) {
    for (const key of VIEW_KEYS) {
        const view = views[key];
        if (!view) continue;
        if (![view.position, view.target].every(vector => Array.isArray(vector) && vector.length === 3 &&
            vector.every(finite)) || !finite(view.span) || view.span <= 0) {
            throw Error('invalidView');
        }
        if (view.position.every((value, index) => value === view.target[index])) throw Error('invalidView');
    }
}

export function validateSnapshot(snapshot) {
    snapshot.floors.forEach(record => {
        record.views = normalizeViews(record.views);
        new Floor(record);
        validateViews(record.views);
    });
    snapshot.exhibits.forEach(record => {
        record.views = normalizeViews(record.views);
        const normalized = new Exhibit(record);
        record.status = normalized.status;
        record.transform = normalized.transform;
        record.models = normalized.models;
        validateViews(record.views);
        record.notes.forEach(note => new Note(note));
        record.links.forEach(link => new NasDocumentLink(link));
    });
    snapshot.assets.forEach(asset => new ModelAsset(asset));
    return snapshot;
}

export function structural(record) {
    const keys = ['id', 'name', 'floorId', 'status', 'transform', 'models', 'views'];
    return normalizePlacement(Object.fromEntries(keys.map(key => [key, structuredClone(record[key] ?? null)])), false);
}

export function focusPlacement(record) {
    if (!record?.floorId || !record.models?.length) return null;
    const vectors = transform => [transform.position, transform.rotation, transform.scale];
    return JSON.stringify([record.floorId, vectors(record.transform),
        record.models.map(instance => [instance.model, vectors(instance.transform)])]);
}

export class EditSession {
    constructor(snapshot) {
        const collections = structuredClone({ floors: snapshot.floors, assets: snapshot.assets });
        collections.floors.forEach(record => { record.views = normalizeViews(record.views); });
        this.base = this.copy({ ...snapshot, ...collections });
        this.base.exhibits.forEach(record => { record.status = normalizeStatus(record.status); });
        this.value = this.copy(this.base);
        this.undoStack = [];
        this.redoStack = [];
    }

    copy(value) {
        const { floors, assets, ...editable } = value;
        const copy = structuredClone({ ...editable, exhibits: value.exhibits.map(({ notes, links, ...record }) => record) });
        copy.floors = floors;
        copy.assets = assets;
        copy.exhibits.forEach((record, index) => {
            normalizePlacement(record);
            record.notes = value.exhibits[index].notes;
            record.links = value.exhibits[index].links;
        });
        return copy;
    }

    restore(value) {
        const originals = new Map(this.base.exhibits.map(record => [record.id, record]));
        this.value = { ...value, floors: this.value.floors, assets: this.value.assets, exhibits: value.exhibits.map(record => {
            const members = [record.id, ...(record.joinedFrom || [])].map(id => originals.get(id)).filter(Boolean);
            return normalizePlacement({ ...record, notes: members.flatMap(item => item.notes), links: members.flatMap(item => item.links) });
        }) };
    }

    change(change) {
        const next = this.copy(this.value);
        change(next);
        next.exhibits.forEach(record => normalizePlacement(record, false));
        next.floors = this.value.floors;
        next.assets = this.value.assets;
        const content = (key, value) => ['notes', 'links'].includes(key) ? undefined : value;
        if (JSON.stringify(next, content) === JSON.stringify(this.value, content)) return false;
        this.undoStack.push(this.value);
        this.redoStack = [];
        this.value = next;
        return true;
    }

    undo() {
        if (this.undoStack.length) {
            this.redoStack.push(this.value);
            this.restore(this.undoStack.pop());
        }
    }

    redo() {
        if (this.redoStack.length) {
            this.undoStack.push(this.value);
            this.restore(this.redoStack.pop());
        }
    }

    discardExhibits(selection) {
        if (!selection.size) return;
        const affected = new Set(selection);
        for (const record of this.value.exhibits) {
            if (selection.has(record.id)) for (const id of record.joinedFrom || []) affected.add(id);
        }
        const originals = new Map(this.base.exhibits.map(record => [record.id, record]));
        this.change(state => {
            if (state.archivedExhibits) state.archivedExhibits = state.archivedExhibits.filter(id => !affected.has(id));
            const restored = new Set();
            state.exhibits = state.exhibits.flatMap(record => {
                if (!affected.has(record.id)) return [record];
                restored.add(record.id);
                return originals.has(record.id) ? [{ ...originals.get(record.id) }] : [];
            });
            for (const record of this.base.exhibits) {
                if (affected.has(record.id) && !restored.has(record.id)) state.exhibits.push({ ...record });
            }
        });
    }

    changes() {
        const changes = [];
        for (const [id, entry] of Object.entries(this.value.wallEdits || {})) {
            if (JSON.stringify(entry.walls) !== JSON.stringify(entry.original)) {
                changes.push({ kind: 'walls', op: 'put', id, record: entry.walls, baseRevision: entry.revision });
            }
        }
        const originals = new Map(this.base.exhibits.map(record => [record.id, record]));
        const currentIds = new Set(this.value.exhibits.map(record => record.id));
        const joined = new Set(this.value.exhibits.flatMap(record => record.joinedFrom || []));
        for (const record of this.value.exhibits) {
            const old = originals.get(record.id);
            if (!old || record.joinedFrom?.length || JSON.stringify(structural(record)) !== JSON.stringify(structural(old))) {
                const change = {
                    kind: 'exhibits',
                    op: 'put',
                    id: record.id,
                    record: structural(record),
                    baseRevision: old?.revision
                };
                const sources = (record.joinedFrom || []).map(id => originals.get(id)).filter(Boolean);
                if (sources.length) {
                    change.joins = sources.map(source => ({ id: source.id, baseRevision: source.revision, contentTag: source.contentTag }));
                    change.contentTag = old?.contentTag;
                }
                changes.push(change);
            }
        }
        const archived = new Set(this.value.archivedExhibits);
        for (const old of this.base.exhibits) {
            if (!joined.has(old.id) && !currentIds.has(old.id)) {
                changes.push({
                    kind: 'exhibits', op: archived.has(old.id) ? 'archive' : 'delete',
                    id: old.id, baseRevision: old.revision, contentTag: old.contentTag
                });
            }
        }
        return changes;
    }
}
