import { icon } from './icons.js';
import { lang } from './locale.js';
import { escape as esc } from './markdown.js';

const halfLife = 14 * 24 * 60 * 60 * 1000;
const storageKey = dataset => 'hub-hardware-usage:' + dataset;

function readUsage(dataset) {
    try {
        return new Map(JSON.parse(localStorage.getItem(storageKey(dataset)) || '[]'));
    } catch { return new Map(); }
}

function usageScore(entry, now) {
    if (!Number.isFinite(entry?.score) || entry.score <= 0 || !Number.isFinite(entry.time)) return 0;
    return entry.score * 2 ** (-Math.max(0, now - entry.time) / halfLife);
}

export function recordHardwareChoice(dataset, id, now = Date.now()) {
    const usage = readUsage(dataset);
    usage.set(id, { score: 1 + usageScore(usage.get(id), now), time: now });
    try { localStorage.setItem(storageKey(dataset), JSON.stringify([...usage])); } catch {}
}

export function rankHardwareChoices(choices, dataset, now = Date.now()) {
    const usage = readUsage(dataset);
    const collator = new Intl.Collator(lang(), { numeric: true, sensitivity: 'base' });
    return [...choices].sort((a, b) => usageScore(usage.get(b.id), now) - usageScore(usage.get(a.id), now) ||
        collator.compare(a.name, b.name) || collator.compare(a.id, b.id));
}

export function hardwarePreviewUrl(asset) {
    return asset.url + '&revision=' + encodeURIComponent(asset.revision);
}

export function hardwareThumbnail(url) {
    return `<span class="hardware-thumbnail" data-model-preview="${esc(url)}" aria-hidden="true">${icon('box')}</span>`;
}

export function observeHardwareThumbnails(menu) {
    let observing = true;
    const observer = new IntersectionObserver(entries => {
        for (const { target, isIntersecting } of entries) {
            if (!observing || !isIntersecting) continue;
            observer.unobserve(target);
            void import('./hardware-thumbnail-renderer.js').then(async ({ hardwareThumbnailImage }) => {
                if (!observing) return;
                const src = await hardwareThumbnailImage(target.dataset.modelPreview);
                if (!observing) return;
                const image = new Image();
                image.alt = '';
                image.src = src;
                await image.decode();
                if (observing) target.replaceChildren(image);
            }).catch(() => {
                // Leave the generic model icon in place when rendering is unavailable.
            });
        }
    }, { root: menu });
    for (const target of menu.querySelectorAll('[data-model-preview]')) {
        if (!target.querySelector('img')) observer.observe(target);
    }
    return () => { observing = false; observer.disconnect(); };
}
