import {
    validateSnapshot
} from './domain.js';

function responseErrorKey(status) {
    if (status === 401 || status === 403) return 'invalidRequest';
    if (status === 404) return 'apiUnavailable';
    if (status === 413) return 'requestTooLarge';
    if (status >= 500) return 'serverUnavailable';
    return 'invalidResponse';
}

function checkedSnapshot(snapshot) {
    try {
        return validateSnapshot(snapshot);
    } catch {
        throw Object.assign(Error('invalidResponse'), { key: 'invalidResponse' });
    }
}

export class Api {
    async request(url = 'api.php', options = {}) {
        let response;
        try {
            response = await fetch(url, {
                cache: 'no-store',
                ...options
            });
        } catch (error) {
            if (error.name === 'AbortError') throw error;
            throw Object.assign(Error('offline'), {
                key: 'offline'
            });
        }
        let result;
        try {
            result = await response.json();
        } catch (error) {
            if (error.name === 'AbortError') throw error;
            if (response.ok) throw Object.assign(Error('invalidResponse'), { key: 'invalidResponse' });
        }
        if (!response.ok) {
            const key = typeof result?.error === 'string' && /^[a-z][a-zA-Z]+$/.test(result.error)
                ? result.error : responseErrorKey(response.status);
            throw Object.assign(Error(key), { key, details: result?.details, status: response.status });
        }
        return result;
    }
    async load() {
        return checkedSnapshot(await this.request());
    }
    async receipt(requestId) {
        return (await this.request('api.php?action=receipt&requestId=' + encodeURIComponent(requestId))).applied === true;
    }
    async recordHardwareChoice(model) {
        return (await this.request('api.php', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', 'X-Hub-Request': '1' },
            body: JSON.stringify({ action: 'hardwareChoice', requestId: uid(), model })
        })).usage;
    }
    async save(payload, options = {}) {
        const r = await this.request('api.php', {
            method: 'POST',
            signal: options.signal,
            headers: {
                'Content-Type': 'application/json',
                'X-Hub-Request': '1'
            },
            body: JSON.stringify(payload)
        });
        checkedSnapshot(r?.snapshot);
        return r;
    }
    async postNote(payload, images) {
        const form = new FormData();
        const attachments = [];
        for (const [index, image] of images.entries()) {
            const blob = await (await fetch(image.data)).blob();
            const field = 'photo_' + index;
            form.set(field, new File([blob], image.name, { type: blob.type }));
            attachments.push({ field, requestId: image.id });
        }
        form.set('payload', JSON.stringify({ ...payload, attachments }));
        const result = await this.request('api.php', {
            method: 'POST', headers: { 'X-Hub-Request': '1' }, body: form
        });
        checkedSnapshot(result?.snapshot);
        return result;
    }
}
export function submissionId(requestId, previous, current) {
    return previous === current && typeof requestId === 'string' && requestId.length >= 8 && requestId.length <= 80 && !/[^a-zA-Z0-9_-]/.test(requestId)
        ? requestId : uid();
}

export function uid() {
    if (typeof crypto.randomUUID === 'function') return crypto.randomUUID();
    const bytes = crypto.getRandomValues(new Uint8Array(16));
    bytes[6] = (bytes[6] & 0x0f) | 0x40;
    bytes[8] = (bytes[8] & 0x3f) | 0x80;
    const hex = Array.from(bytes, value => value.toString(16).padStart(2, '0')).join('');
    return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}
