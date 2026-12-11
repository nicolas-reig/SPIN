import { icon } from './icons.js';
import { adaptiveExhibitName } from './exhibit-label.js';
import { hardwareThumbnail, observeHardwareThumbnails, rankHardwareChoices } from './hardware-library.js';

let active = null;
let activePopover = null;
let serial = 0;
const popoverActions = 'button:not(:disabled), a.menu-action[href]';

function close(refocus = false) {
    if (!active) return;
    const { button, menu } = active;
    button.setAttribute('aria-expanded', 'false');
    active.stopPreviews?.();
    menu.remove();
    if (refocus && button.isConnected) button.focus();
    active = null;
}

function closePopover(refocus = false) {
    if (!activePopover) return;
    const { details, summary, menu, placeholder, style, stopPreviews } = activePopover;
    stopPreviews?.();
    activePopover = null;
    details.open = false;
    summary.setAttribute('aria-expanded', 'false');
    menu.classList.remove('floating-popover');
    if (style === null) menu.removeAttribute('style');
    else menu.setAttribute('style', style);
    if (details.isConnected) placeholder.replaceWith(menu);
    else { menu.remove(); placeholder.remove(); }
    if (refocus && summary.isConnected) summary.focus();
}

export function closeMenus(refocus = false) {
    const opened = Boolean(active || activePopover);
    close(refocus);
    closePopover(refocus);
    return opened;
}

function openPopover(details, readHardwareUsage) {
    const menu = details.querySelector(':scope > .popover');
    const summary = details.querySelector(':scope > summary');
    if (!menu || !summary) return;
    closeMenus();
    details.open = true;
    const hardware = menu.hasAttribute('data-hardware-library');
    if (hardware) {
        const choices = [...menu.querySelectorAll('[data-add-hardware]')].map(button => ({
            id: button.dataset.addHardware, name: button.textContent, button
        }));
        menu.append(...rankHardwareChoices(choices, readHardwareUsage()).map(choice => choice.button));
    }
    const style = menu.getAttribute('style');
    const width = Math.min(parseFloat(getComputedStyle(menu).width) || 220, innerWidth - 24);
    const placeholder = document.createComment('');
    menu.before(placeholder);
    menu.classList.add('floating-popover');
    (details.closest('dialog') || document.body).append(menu);
    menu.style.width = width + 'px';
    menu.style.maxHeight = 'min(420px, calc(100dvh - 32px))';
    const rect = summary.getBoundingClientRect();
    const beside = getComputedStyle(details).getPropertyValue('--popover-side').trim() === 'right';
    const below = innerHeight - rect.bottom - 14;
    const above = !beside && below < Math.min(menu.scrollHeight, 240) && rect.top > below;
    const availableHeight = beside ? innerHeight - 24 : above ? rect.top - 18 : below;
    menu.style.maxHeight = Math.max(80, Math.min(420, availableHeight)) + 'px';
    const height = Math.min(menu.scrollHeight, parseFloat(menu.style.maxHeight));
    const sideLeft = rect.right + width + 8 <= innerWidth - 12 ? rect.right + 8 : rect.left - width - 8;
    const left = beside ? sideLeft : rect.right - width;
    const top = beside ? Math.min(rect.top, innerHeight - height - 12) : above ? rect.top - height - 6 : rect.bottom + 6;
    menu.style.left = Math.max(12, Math.min(innerWidth - width - 12, left)) + 'px';
    menu.style.top = Math.max(12, top) + 'px';
    menu.style.transformOrigin = beside ? (left > rect.left ? 'left top' : 'right top') : above ? 'right bottom' : 'right top';
    menu.style.bottom = 'auto';
    menu.style.right = 'auto';
    summary.setAttribute('aria-expanded', 'true');
    menu.id ||= 'popover-' + ++serial;
    summary.setAttribute('aria-controls', menu.id);
    activePopover = { details, summary, menu, placeholder, style,
        stopPreviews: hardware ? observeHardwareThumbnails(menu) : null };
    menu.querySelector(`${popoverActions}, input, select + button`)?.focus();
}

function enhance(select, readHardwareUsage) {
    if (select.dataset.custom) return;
    const exhibitNames = select.hasAttribute('data-exhibit-names');
    const setLabel = (element, text) => {
        if (exhibitNames) element.innerHTML = adaptiveExhibitName(text);
        else element.textContent = text;
    };
    select.dataset.custom = 'true';
    select.hidden = true;
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'select-button';
    button.setAttribute('role', 'combobox');
    button.setAttribute('aria-haspopup', 'listbox');
    button.setAttribute('aria-expanded', 'false');
    const label = select.getAttribute('aria-label') || select.labels?.[0]?.textContent || select.title;
    if (label) button.setAttribute('aria-label', label);
    button.title = select.title || label || '';
    for (const attribute of ['aria-description', 'aria-describedby']) {
        if (select.hasAttribute(attribute)) button.setAttribute(attribute, select.getAttribute(attribute));
    }
    select.after(button);
    const sync = () => {
        button.replaceChildren();
        const text = document.createElement('span');
        setLabel(text, select.selectedOptions[0]?.textContent || '');
        button.append(text);
        button.insertAdjacentHTML('beforeend', icon('chevron-down', 'status-chevron'));
        button.disabled = select.disabled;
    };
    sync();
    select.addEventListener('change', sync);
    select.labels?.forEach(label => label.addEventListener('click', () => button.focus()));
    const open = () => {
        if (active?.button === button) { close(); return; }
        close();
        const menu = document.createElement('div');
        menu.className = 'selection-menu';
        const searchLabel = select.dataset.searchLabel;
        const list = searchLabel ? document.createElement('div') : menu;
        list.id = 'select-options-' + ++serial;
        list.setAttribute('role', 'listbox');
        list.setAttribute('aria-label', label || '');
        button.setAttribute('aria-controls', list.id);
        button.setAttribute('aria-expanded', 'true');
        let search, empty;
        if (searchLabel) {
            menu.classList.add('searchable-selection-menu');
            list.className = 'selection-menu-options';
            search = document.createElement('input');
            search.type = 'search';
            search.placeholder = searchLabel;
            search.setAttribute('aria-label', searchLabel);
            search.setAttribute('aria-controls', list.id);
            empty = document.createElement('p');
            empty.setAttribute('role', 'status');
            empty.textContent = select.dataset.searchEmpty || '';
            menu.append(search, list, empty);
        }
        const hardware = select.hasAttribute('data-hardware-library');
        const choices = hardware ?
            rankHardwareChoices([...select.options].map(option => ({ id: option.value, name: option.textContent, option })), readHardwareUsage())
                .map(choice => choice.option) : select.options;
        if (hardware) menu.classList.add('hardware-library-menu');
        const options = [];
        for (const option of choices) {
            if (option.hidden) continue;
            const item = document.createElement('button');
            item.type = 'button';
            setLabel(item, option.textContent);
            if (option.dataset.modelPreview) item.insertAdjacentHTML('afterbegin', hardwareThumbnail(option.dataset.modelPreview, option.dataset.thumbnailRotationY));
            item.setAttribute('role', 'option');
            item.setAttribute('aria-selected', option.selected);
            item.tabIndex = -1;
            item.disabled = option.disabled;
            item.addEventListener('click', () => {
                select.value = option.value;
                close(true);
                select.dispatchEvent(new Event('change', { bubbles: true }));
            });
            list.append(item);
            if (!option.disabled) options.push(item);
        }
        const visibleOptions = () => options.filter(item => !item.hidden);
        if (search) {
            const filter = () => {
                const query = search.value.trim().normalize('NFC').toLocaleLowerCase();
                for (const item of list.children) {
                    item.hidden = !item.textContent.normalize('NFC').toLocaleLowerCase().includes(query);
                }
                empty.hidden = visibleOptions().length > 0;
                list.scrollTop = 0;
            };
            filter();
            search.addEventListener('input', filter);
        }
        (select.closest('dialog') || document.body).append(menu);
        const rect = button.getBoundingClientRect();
        active = { button, menu, rect };
        const width = Math.min(Math.max(rect.width, 180), innerWidth - 24);
        menu.style.width = width + 'px';
        menu.style.left = Math.max(12, Math.min(innerWidth - width - 12, rect.left)) + 'px';
        const availableBelow = innerHeight - rect.bottom - 14;
        const above = availableBelow < Math.min(menu.scrollHeight, 230) && rect.top > availableBelow;
        menu.style.maxHeight = Math.max(80, Math.min(320, above ? rect.top - 18 : availableBelow)) + 'px';
        if (above && search) menu.style.bottom = (innerHeight - rect.top + 6) + 'px';
        else menu.style.top = (above ? rect.top - Math.min(menu.scrollHeight, parseFloat(menu.style.maxHeight)) - 6 : rect.bottom + 6) + 'px';
        menu.style.transformOrigin = above ? 'left bottom' : 'left top';
        if (hardware) active.stopPreviews = observeHardwareThumbnails(menu);
        if (search) search.focus({ preventScroll: true });
        else options.find(item => item.getAttribute('aria-selected') === 'true')?.focus();
        let prefix = '', timer;
        menu.addEventListener('keydown', event => {
            const visible = visibleOptions(), index = visible.indexOf(document.activeElement);
            if (event.target === search) {
                if (event.key === 'Enter' || event.key === 'ArrowDown' || event.key === 'ArrowUp') {
                    event.preventDefault();
                    if (event.key === 'Enter') visible[0]?.click();
                    else visible.at(event.key === 'ArrowUp' ? -1 : 0)?.focus();
                }
                if (event.key !== 'Escape' && event.key !== 'Tab') return;
            }
            if (['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) {
                event.preventDefault();
                if (search && index === 0 && event.key === 'ArrowUp') { search.focus(); return; }
                const next = event.key === 'Home' ? 0 : event.key === 'End' ? visible.length - 1 : (index + (event.key === 'ArrowDown' ? 1 : -1) + visible.length) % visible.length;
                visible[next]?.focus();
            } else if (event.key === 'Escape' || event.key === 'Tab') {
                if (event.key === 'Escape') event.preventDefault();
                close(true);
                if (event.key === 'Escape') event.stopPropagation();
            } else if (event.key.length === 1 && !event.ctrlKey && !event.metaKey) {
                prefix += event.key.toLocaleLowerCase();
                clearTimeout(timer);
                timer = setTimeout(() => { prefix = ''; }, 650);
                visible.find(item => item.textContent.toLocaleLowerCase().startsWith(prefix))?.focus();
            }
        });
    };
    button.addEventListener('click', open);
    button.addEventListener('keydown', event => {
        if (['ArrowDown', 'ArrowUp'].includes(event.key)) { event.preventDefault(); open(); }
    });
}

export function installSelects(readHardwareUsage) {
    const panels = new Set();
    const observer = new ResizeObserver(entries => {
        for (const { target } of entries) {
            const gutter = Math.max(0, (target.offsetWidth - target.clientWidth) / 2);
            target.style.setProperty('--scroll-inset', gutter + 'px');
        }
    });
    const update = () => {
        if (active && !active.button.isConnected) close();
        if (activePopover && !activePopover.details.isConnected) closePopover();
        document.querySelectorAll('select:not([data-custom])').forEach(select => enhance(select, readHardwareUsage));
        document.querySelectorAll('details > summary:not(.icon-button):not([data-disclosure])').forEach(summary => {
            summary.dataset.disclosure = 'true';
            summary.insertAdjacentHTML('beforeend', icon('chevron-right', 'disclosure-icon'));
        });
        for (const panel of panels) if (!panel.isConnected) { observer.unobserve(panel); panels.delete(panel); }
        document.querySelectorAll('.panel-content:not([data-measured])').forEach(panel => { panel.dataset.measured = 'true'; panels.add(panel); observer.observe(panel); });
    };
    new MutationObserver(update).observe(document.body, { childList: true, subtree: true });
    document.addEventListener('toggle', event => {
        if (!(event.target instanceof HTMLDetailsElement)) return;
        if (event.target.open && event.target.querySelector(':scope > .popover')) openPopover(event.target, readHardwareUsage);
        else if (!event.target.open && activePopover?.details === event.target) closePopover();
    }, true);
    document.addEventListener('pointerdown', event => {
        if (active && !active.menu.contains(event.target) && !active.button.contains(event.target)) close();
        if (activePopover && !activePopover.menu.contains(event.target) && !activePopover.summary.contains(event.target) && !active?.menu.contains(event.target)) closePopover();
    });
    document.addEventListener('click', event => {
        const item = event.target.closest('button[data-action], button[data-add-hardware], button[data-duplicate-exhibit], button[data-archive-exhibit], button[data-trash-exhibit], button[data-remove-instance], button[data-duplicate-instance], button[data-correct], button[data-delete-note], button[data-delete-link], button[data-edit-link], a.menu-action[href]');
        if (item && activePopover?.menu.contains(item)) closePopover(item.matches('a'));
    });
    document.addEventListener('keydown', event => {
        if (event.key === 'Escape' && (active || activePopover)) {
            event.preventDefault(); event.stopPropagation(); closeMenus(true);
        } else if (activePopover?.menu.contains(event.target) && !event.target.matches('input, select, textarea, [role=combobox]') && ['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) {
            const items = [...activePopover.menu.querySelectorAll(popoverActions)];
            const index = items.indexOf(document.activeElement);
            const next = event.key === 'Home' ? 0 : event.key === 'End' ? items.length - 1 : (index + (event.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length;
            event.preventDefault(); items[next]?.focus();
        }
    }, true);
    document.addEventListener('focusin', event => {
        if (activePopover && !activePopover.menu.contains(event.target) && !activePopover.summary.contains(event.target) && !active?.menu.contains(event.target)) closePopover();
    });
    window.addEventListener('resize', () => closeMenus());
    document.addEventListener('scroll', event => {
        if (active && !active.menu.contains(event.target)) {
            const rect = active.button.getBoundingClientRect();
            if (rect.top !== active.rect.top || rect.left !== active.rect.left) close();
        }
        if (activePopover && !activePopover.menu.contains(event.target)) closePopover();
    }, true);
    update();
}
