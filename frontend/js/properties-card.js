import { escape as esc } from './html.js';
import { icon } from './icons.js';
import { t } from './locale.js';

const fields = [['name', 'propertyName', 32], ['value', 'propertyValue', 64]];
const blank = () => ({ name: '', value: '', added: true });
const hasDisplayColon = (field, text) => field === 'name' && Boolean(text.trim()) && !text.includes(':');

function updateFieldMirror(input) {
    const container = input.parentElement;
    container.querySelector('.property-field-mirror').textContent = input.value;
    container.toggleAttribute('data-property-colon', hasDisplayColon(input.dataset.propertyField, input.value));
}

function revealPropertyGrip(row, pointerX) {
    const grip = row.querySelector('.property-grip');
    const gripBox = grip.getBoundingClientRect();
    const nearGrip = pointerX >= gripBox.left - 8 && pointerX <= gripBox.right + 8;
    let overlapsName = false;
    if (!nearGrip) {
        const name = row.querySelector('.property-name .property-field-mirror');
        const cover = grip.querySelector('.property-grip-background').getBoundingClientRect();
        // Measure the actual wrapped lines rather than the full width of the field.
        const text = document.createRange();
        text.selectNodeContents(name);
        overlapsName = [...text.getClientRects()].some(line => line.left < cover.right &&
            line.right > cover.left && line.top < cover.bottom && line.bottom > cover.top);
    }
    row.toggleAttribute('data-grip-revealed', !overlapsName);
}

export function bindPropertiesCard(card, record, { drafts, collapsed, persist, save, errorText, afterCommit }) {
    const key = record.stableId || record.id;
    let baseline = record.properties || [];
    const draft = () => drafts[key];
    const startDraft = () => drafts[key] ||= {
        original: baseline, rows: baseline.map(property => ({ ...property }))
    };
    let drag, pointerX;

    function paint() {
        const current = draft();
        card.inert = Boolean(current?.saving);
        const rows = current?.rows || baseline;
        const open = rows.length > 0 && !collapsed.has(key);
        const label = `<span class="link-group-label">${esc(t('properties'))}</span>`;
        const add = `<button type="button" class="icon-button" data-add-property aria-label="${esc(t('addProperty'))}" title="${esc(t('addProperty'))}">${icon('plus')}</button>`;
        card.classList.toggle('properties-pill', !open);
        card.innerHTML = `
            ${rows.length ? `<button type="button" class="properties-heading" data-toggle-properties aria-expanded="${open}" aria-controls="exhibit-properties">
                ${label}${icon('chevron-right', 'disclosure-icon')}</button>
                <div class="properties-body" id="exhibit-properties" ${open ? '' : 'hidden'}>
                    <span class="sr-only" id="property-reorder-hint">${esc(t('reorderPropertyHint'))}</span>
                    <div class="properties-list">${rows.map(({ name, value }, index) => `<div class="property-row" data-property-row="${index}">
                        <button type="button" class="icon-button property-grip" aria-label="${esc(t('reorderProperty').replace('{name}', name.trim() || String(index + 1)))}"
                            aria-describedby="property-reorder-hint"><span class="property-grip-background" aria-hidden="true"></span>${icon('grip-horizontal')}</button>
                        ${fields.map(([field, label, limit]) => {
                            const disabled = field === 'value' && !name.trim();
                            const text = disabled ? '' : esc(field === 'name' ? name : value);
                            return `<div class="property-field property-${field}" ${hasDisplayColon(field, name) ? 'data-property-colon' : ''}>
                                <span class="property-field-mirror" aria-hidden="true">${text}</span>
                                <textarea data-property-field="${field}" rows="1" wrap="soft"
                                    aria-label="${esc(t(label))}" placeholder="${esc(t(label))}" maxlength="${limit * 2}"
                                    autocomplete="off" ${disabled ? 'disabled' : ''}>${text}</textarea>
                            </div>`;
                        }).join('')}
                    </div>`).join('')}
                        <div class="property-drop-indicator" aria-hidden="true" hidden></div>
                    </div>
                    <div class="properties-add">${add}</div>
                </div>` : `<div class="properties-heading">${label}${add}</div>`}
            <p class="link-error properties-error" role="alert" ${current?.error ? '' : 'hidden'}>${esc(current?.error || '')}</p>`;
    }

    async function commit(addAfter = null) {
        const adding = addAfter !== null;
        const current = adding ? startDraft() : draft();
        if (!current || current.saving || drag) return;
        const previousFocus = document.activeElement;
        const complete = [], rows = [];
        const originalNames = new Set(current.original.map(property => property.name));
        let newRowIndex;
        for (const [index, row] of current.rows.entries()) {
            const enteredName = row.name.trim(), value = row.value.trim();
            const name = originalNames.has(enteredName) ? enteredName :
                enteredName.replace(/\p{L}/u, letter => letter.toUpperCase());
            if (name && value) {
                const property = { name, value };
                complete.push(property);
                rows.push({ ...property });
            } else if (row.added && name) rows.push({ ...row, name });
            if (index === addAfter) newRowIndex = rows.length;
        }
        try {
            for (const [field, label, limit] of fields) {
                if (complete.some(row => [...row[field]].length > limit)) throw Error(label + 'TooLong');
                if (complete.some(row => /\p{Cc}/u.test(row[field]))) throw Error(label + 'ControlCharacters');
            }
            if (JSON.stringify(complete) !== JSON.stringify(current.original)) {
                current.saving = true;
                card.inert = true;
                baseline = await save(record, current.original, complete);
            }
            if (adding) {
                newRowIndex ??= rows.length;
                rows.splice(newRowIndex, 0, blank());
                collapsed.delete(key);
            }
            if (rows.some(row => row.added)) drafts[key] = { original: baseline, rows };
            else delete drafts[key];
            persist();
        } catch (error) {
            newRowIndex = undefined;
            current.error = errorText(error);
            persist();
        } finally {
            current.saving = false;
            paint();
            if (newRowIndex !== undefined && (document.activeElement === document.body || document.activeElement === previousFocus)) {
                card.querySelector(`[data-property-row="${newRowIndex}"] [data-property-field="name"]`)?.focus();
            }
            afterCommit();
        }
    }

    function landed(from, to) {
        if (from === to) return;
        const { rows } = startDraft();
        rows.splice(to, 0, rows.splice(from, 1)[0]);
        persist();
        paint();
        card.querySelector(`[data-property-row="${to}"] .property-grip`).focus({ preventScroll: true });
    }

    card.addEventListener('input', event => {
        const input = event.target;
        const field = input.dataset.propertyField;
        if (!field) return;
        // Keep properties single-line on disk while allowing the editor to wrap visually.
        const text = input.value.replace(/[\r\n]/g, ' ');
        if (input.value !== text) {
            const { selectionStart, selectionEnd } = input;
            input.value = text;
            input.setSelectionRange(selectionStart, selectionEnd);
        }
        const row = input.closest('[data-property-row]');
        const current = startDraft();
        const property = current.rows[row.dataset.propertyRow];
        property[field] = text;
        updateFieldMirror(input);
        if (field === 'name') {
            const valueInput = row.querySelector('[data-property-field="value"]');
            valueInput.disabled = !text.trim();
            valueInput.value = valueInput.disabled ? '' : property.value;
            updateFieldMirror(valueInput);
        }
        if (row.matches(':hover') && pointerX !== undefined) revealPropertyGrip(row, pointerX);
        delete current.error;
        const alert = card.querySelector('.properties-error');
        alert.hidden = true;
        alert.textContent = '';
        persist();
    });

    card.addEventListener('click', event => {
        if (event.target.closest('[data-add-property]')) {
            void commit((draft()?.rows || baseline).length);
        } else if (event.target.closest('[data-toggle-properties]')) {
            if (collapsed.delete(key)) paint();
            else {
                collapsed.add(key);
                void commit();
                paint();
            }
            card.querySelector('[data-toggle-properties]')?.focus({ preventScroll: true });
        }
    });

    card.addEventListener('focusout', event => {
        if (card.contains(event.relatedTarget)) return;
        setTimeout(() => {
            if (!card.contains(document.activeElement) && !draft()?.error) void commit();
        }, 0);
    });

    card.addEventListener('keydown', async event => {
        const grip = event.target.closest('.property-grip');
        if (grip && ['ArrowUp', 'ArrowDown'].includes(event.key)) {
            event.preventDefault();
            event.stopPropagation();
            const from = Number(grip.closest('[data-property-row]').dataset.propertyRow);
            const to = from + (event.key === 'ArrowUp' ? -1 : 1);
            if (to >= 0 && to < (draft()?.rows || baseline).length) landed(from, to);
        } else if (event.key === 'Escape' && draft() && !drag) {
            event.preventDefault();
            event.stopPropagation();
            delete drafts[key];
            persist();
            paint();
            card.querySelector('[data-toggle-properties], [data-add-property]').focus({ preventScroll: true });
        } else if (event.key === 'Enter' && event.target.matches('textarea, .property-grip') && !event.isComposing) {
            event.preventDefault();
            event.stopPropagation();
            if (event.repeat) return;
            const row = event.target.closest('[data-property-row]');
            const addAfter = event.target.dataset.propertyField === 'value' ? Number(row.dataset.propertyRow) : null;
            await commit(addAfter);
            if (document.activeElement === document.body) {
                card.querySelector('[data-toggle-properties], [data-add-property]')?.focus({ preventScroll: true });
            }
        }
    });

    card.addEventListener('pointerdown', event => {
        if (!event.isPrimary || event.button !== 0) return;
        if (event.target.closest('[data-add-property]')) {
            // Keep the focused field from committing and replacing the button before click.
            event.preventDefault();
            return;
        }
        const grip = event.target.closest('.property-grip');
        if (!grip) return;
        const row = grip.closest('[data-property-row]');
        card.setPointerCapture(event.pointerId);
        const list = row.parentElement;
        drag = {
            row, list, indicator: list.querySelector('.property-drop-indicator'),
            from: +row.dataset.propertyRow, to: +row.dataset.propertyRow, y: event.clientY, id: event.pointerId, moved: false
        };
    });
    card.addEventListener('pointermove', event => {
        if (!drag) {
            pointerX = event.clientX;
            const row = event.target.closest('[data-property-row]');
            if (row) revealPropertyGrip(row, pointerX);
            return;
        }
        if (drag.id !== event.pointerId) return;
        const offset = event.clientY - drag.y;
        if (!drag.moved && Math.abs(offset) < 5) return;
        drag.moved = true;
        drag.row.classList.add('property-row-dragging');
        drag.row.style.transform = `translateY(${offset}px)`;
        const targets = [...drag.list.querySelectorAll('[data-property-row]')]
            .filter(row => row !== drag.row)
            .map(row => row.getBoundingClientRect());
        const next = targets.findIndex(bounds => event.clientY < bounds.top + bounds.height / 2);
        drag.to = next < 0 ? targets.length : next;
        drag.indicator.hidden = drag.to === drag.from;
        if (!drag.indicator.hidden) {
            const boundary = next < 0 ? targets.at(-1).bottom : targets[next].top;
            drag.indicator.style.top = `${boundary - drag.list.getBoundingClientRect().top}px`;
        }
    });
    for (const type of ['pointerup', 'pointercancel', 'lostpointercapture']) {
        card.addEventListener(type, event => {
            if (drag?.id !== event.pointerId) return;
            const { row, from, to, indicator } = drag;
            drag = null;
            row.classList.remove('property-row-dragging');
            row.style.removeProperty('transform');
            indicator.hidden = true;
            if (type === 'pointerup') landed(from, to);
        });
    }

    paint();
}
