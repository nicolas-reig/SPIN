import { normalizePlacement } from './domain.js';

const text = value => typeof value === 'string' && value.trim();
export const hasNoteDraft = draft => Boolean(text(draft?.body) || draft?.images?.length ||
    draft?.existingImages?.length || draft?.noteId || text(draft?.signature));
export const hasLinkDraft = draft => Boolean(draft?.id || text(draft?.targetId) || text(draft?.title) ||
    text(draft?.url) || text(draft?.description));

// Colons are reserved in exhibit IDs, so batch drafts can share the existing stores.
export const batchDraftKey = ids => ':' + JSON.stringify([...ids].sort());

export function draftRecipients(key) {
    if (!key.startsWith(':')) return [key];
    try {
        const ids = JSON.parse(key.slice(1));
        if (Array.isArray(ids) && ids.every(id => typeof id === 'string')) return ids;
    } catch {}
    return [];
}

export class DraftStore {
    constructor(dataset, storage = sessionStorage) {
        this.prefix = 'hub-session-' + dataset + '-';
        this.storage = storage;
    }

    read(name) {
        try {
            const value = JSON.parse(this.storage.getItem(this.prefix + name) || 'null');
            return value && typeof value === 'object' && !Array.isArray(value) ? value : null;
        } catch {
            return null;
        }
    }

    write(name, value) {
        if (!value || !Object.keys(value).length) this.storage.removeItem(this.prefix + name);
        else this.storage.setItem(this.prefix + name, JSON.stringify(value, (key, item) =>
            ['saving', 'readingImages', 'controller'].includes(key) ? undefined : item));
    }

    migrate(dataset, legacy = localStorage) {
        for (const [old, name] of [['hub-drafts-', 'notes'], ['hub-edit-', 'edit']]) {
            const key = old + dataset;
            const value = legacy.getItem(key);
            if (value && !this.read(name)) this.write(name, JSON.parse(value));
            legacy.removeItem(key);
        }
    }
}

export function editSnapshot(value) {
    const { floors, assets, ...editable } = value;
    return { ...editable, exhibits: value.exhibits.map(({ notes, links, ...record }) => normalizePlacement(record, false)) };
}

export function restoreEditSnapshot(value, live) {
    return { ...value, floors: structuredClone(live.floors), assets: live.assets, exhibits: value.exhibits.map(record => {
        const current = live.exhibits.find(item => item.id === record.id);
        const members = [current, ...(record.joinedFrom || []).map(id => live.exhibits.find(item => item.id === id))].filter(Boolean);
        return normalizePlacement({ ...record, notes: members.flatMap(item => item.notes), links: members.flatMap(item => item.links) });
    }) };
}
