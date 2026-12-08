import { icon } from './icons.js';
import { lang } from './locale.js';
import { escape as esc } from './markdown.js';

const halfLife = 14 * 24 * 60 * 60 * 1000;
function usageScore(entry, now) {
    if (!Number.isFinite(entry?.score) || entry.score <= 0 || !Number.isFinite(entry.time)) return 0;
    return entry.score * 2 ** (-Math.max(0, now - entry.time) / halfLife);
}

export function rankHardwareChoices(choices, usage, now = Date.now()) {
    const collator = new Intl.Collator(lang(), { numeric: true, sensitivity: 'base' });
    return [...choices].sort((a, b) => usageScore(usage?.[b.id], now) - usageScore(usage?.[a.id], now) ||
        collator.compare(a.name, b.name) || collator.compare(a.id, b.id));
}

export function hardwarePreviewUrl(asset) {
    return asset.url + '&revision=' + encodeURIComponent(asset.revision);
}

export function hardwareThumbnail(url, rotationY = 0) {
    return `<span class="hardware-thumbnail" data-model-preview="${esc(url)}" data-thumbnail-rotation-y="${esc(rotationY)}" aria-hidden="true">${icon('box')}</span>`;
}

export function observeHardwareThumbnails(menu) {
    let observing = true;
    const observer = new IntersectionObserver(entries => {
        for (const { target, isIntersecting } of entries) {
            if (!observing || !isIntersecting) continue;
            observer.unobserve(target);
            void import('./hardware-thumbnail-renderer.js').then(async ({ hardwareThumbnailImage }) => {
                if (!observing) return;
                const src = await hardwareThumbnailImage(target.dataset.modelPreview, Number(target.dataset.thumbnailRotationY) || 0);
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
