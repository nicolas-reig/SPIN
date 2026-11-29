import { coordinateNumber, coordinateVector } from './domain.js';
import { escape as esc } from './markdown.js';
import { t } from './locale.js';
import { mergeDoorInterval, nearestWallPoint, sampleWall, toggleWallCurve, wallDefaults, wallNode, wallSpans } from './walls.js';
import { uid } from './api.js';

export class WallEditor {
    constructor({ map, walls, commit, render, notify, persist }) {
        Object.assign(this, { map, walls, commit, render, notify, persist });
        this.reset();
    }

    reset() {
        this.selected = null;
        this.draft = null;
        this.tool = 'wall';
        this.stroke = null;
        this.drag = null;
        this.overlayContent = null;
        this.overlay?.replaceChildren();
    }

    wall() {
        return this.draft || this.walls().find(wall => wall.id === this.selected);
    }

    select(id) {
        if (this.draft) return;
        this.selected = id || null;
        this.stroke = null;
        this.render();
    }

    setTool(tool) {
        if (!['door', 'wall'].includes(tool)) return;
        this.stroke = null;
        this.tool = tool;
        this.render();
    }

    panel(host, menu, floor) {
        const current = this.wall();
        const locked = !floor || Boolean(floor.wallsInvalid);
        const button = (key, command, disabled = false) =>
            `<button type="button" data-wall-command="${command}" ${disabled ? 'disabled' : ''}>${esc(t(key))}</button>`;
        host.innerHTML = `<header class="inspector-header wall-header"><h1>${esc(t('wallEditor'))}</h1>${menu}</header>
            <div class="panel-content wall-properties">
                ${locked ? `<p class="error" role="status">${esc(t(floor ? 'invalidWalls' : 'noFloor'))}</p>` : `
                <div class="field wall-select-field"><label for="wall-selected">${esc(t('wallsOnFloor'))}</label>
                    <select id="wall-selected" ${this.draft ? 'disabled' : ''}><option value="">${esc(t('chooseWall'))}</option>
                    ${this.walls().map(wall => `<option value="${wall.id}" ${wall.id === this.selected ? 'selected' : ''}>${esc(wall.name)}</option>`).join('')}</select></div>
                <p class="small muted" role="status">${esc(t(this.tool === 'door' ? 'doorBrushHint' : this.draft ? 'drawWallHint' : 'wallCurveHint'))}</p>
                ${current ? `<form id="wall-fields">
                    <div class="field"><label for="wall-name">${esc(t('name'))}</label><input id="wall-name" data-wall-field="name" maxlength="160" required value="${esc(current.name)}"></div>
                    <div class="row wall-dimensions">${[['height', 100], ['thickness', 10]].map(([key, max]) => `<div class="field"><label for="wall-${key}">${esc(t('wall' + (key === 'height' ? 'Height' : 'Thickness')))}</label>
                        <input id="wall-${key}" data-wall-field="${key}" type="number" inputmode="decimal" min=".01" max="${max}" step="any" required value="${current[key]}"></div>`).join('')}</div>
                    ${this.draft ? '' : button('removeWall', 'remove')}
                    <ul class="wall-doors">${current.doors.map(([from, to], i) => `<li><span>${esc(t('door'))} ${i + 1} · ${Math.round(from * 1000) / 10}–${Math.round(to * 1000) / 10}%</span>
                        <button type="button" data-wall-door="${i}">${esc(t('remove'))}</button></li>`).join('')}</ul>
                    ${this.draft ? `<div class="creation-actions">
                        <button type="button" class="quiet" data-wall-command="cancel">${esc(t('cancel'))}</button>
                        <button type="submit" class="primary" ${this.draft.nodes.length < 2 ? 'disabled' : ''}>${esc(t('finishWall'))}</button>
                    </div>` : ''}
                </form>` : ''}`}</div>`;
        host.querySelector('#wall-selected')?.addEventListener('change', event => this.select(event.target.value));
        host.querySelector('#wall-fields')?.addEventListener('submit', event => {
            event.preventDefault();
            if (this.draft && this.draft.nodes.length >= 2) this.command('finish');
        });
        host.querySelector('#wall-fields')?.addEventListener('change', event => {
            const input = event.target, key = input.dataset.wallField;
            if (!key) return;
            const value = key === 'name' ? input.value.trim() : coordinateNumber(input.valueAsNumber);
            const text = key === 'name';
            if (!input.checkValidity() || text && (!value || new TextEncoder().encode(value).length > 160 || /[\x00-\x1f\x7f]/.test(value))) {
                input.value = this.wall()[key];
                this.notify('invalidWalls');
                return;
            }
            this.update(wall => { wall[key] = value; }, false);
            input.value = value;
            if (text && !this.draft) host.querySelector('#wall-selected').selectedOptions[0].textContent = value;
        });
        host.querySelectorAll('[data-wall-command]').forEach(button => {
            button.addEventListener('click', () => this.command(button.dataset.wallCommand));
        });
        host.querySelectorAll('[data-wall-door]').forEach(button => {
            button.addEventListener('click', () => this.update(wall => wall.doors.splice(Number(button.dataset.wallDoor), 1)));
        });
    }

    command(command) {
        const wall = this.wall();
        if (command === 'new') {
            if (this.draft || this.walls().length >= 100) return;
            let number = this.walls().length + 1;
            const names = new Set(this.walls().map(wall => wall.name.toLocaleLowerCase()));
            while (names.has((t('wall') + ' ' + number).toLocaleLowerCase())) number++;
            this.draft = { id: 'wall-' + uid(), name: t('wall') + ' ' + number, ...wallDefaults, nodes: [], doors: [] };
            this.tool = 'wall';
            this.render();
            const name = document.querySelector('#wall-name');
            name?.focus({ preventScroll: true });
            name?.select();
        } else if (command === 'finish' && this.draft?.nodes.length >= 2) {
            this.selected = this.draft.id;
            this.draft = null;
            this.commit([...this.walls(), wall]);
        } else if (command === 'cancel') {
            this.draft = null;
            this.render();
        } else if (command === 'remove' && wall) {
            this.notify('confirmWallRemoval', () => {
                this.reset();
                this.commit(this.walls().filter(item => item.id !== wall.id));
            });
        }
    }

    update(change, refresh = true) {
        const original = this.wall();
        if (!original) return;
        const wall = structuredClone(original);
        change(wall);
        if (this.draft) {
            this.draft = wall;
            if (refresh) this.render();
            else this.persist();
        } else {
            this.commit(this.walls().map(item => item.id === wall.id ? wall : item), refresh);
        }
    }

    pick(point, pointer, walls) {
        if (!point) return null;
        const map = this.map();
        let closest = null;
        for (const wall of walls) {
            const hit = nearestWallPoint(sampleWall(wall.nodes), point);
            if (!hit.point) continue;
            const [x, y] = map.projectWallPoint(hit.point);
            const distance = Math.hypot(x - pointer[0], y - pointer[1]);
            if (distance <= 14 && (!closest || distance < closest.distance)) closest = { wall, distance, fraction: hit.fraction };
        }
        return closest;
    }

    point(point, pointer) {
        if (!point || this.tool !== 'wall') return;
        if (this.draft) {
            if (this.draft.nodes.length >= 100 || this.draft.nodes.at(-1)?.p.every((v, i) => v === point[i])) return;
            this.update(wall => wall.nodes.push(wallNode(point)));
            return;
        }
        this.select(this.pick(point, pointer, this.walls())?.wall.id);
    }

    brush(phase, point, pointer) {
        if (phase === 'cancel') {
            this.stroke = null;
            this.draw();
            return;
        }
        if (phase === 'start') {
            if (this.tool !== 'door') return false;
            const hit = this.pick(point, pointer, this.draft ? [this.draft] : this.walls());
            if (!hit) return false;
            this.selected = hit.wall.id;
            this.stroke = { start: hit.fraction, end: hit.fraction };
            this.render();
            return true;
        }
        if (!this.stroke) return;
        const wall = this.wall();
        const hit = wall && this.pick(point, pointer, [wall]);
        if (hit) this.stroke.end = hit.fraction;
        if (phase === 'end') {
            const { start, end } = this.stroke;
            this.stroke = null;
            if (Math.abs(start - end) > 1e-6) this.update(item => {
                item.doors = mergeDoorInterval(item.doors, start, end);
            });
            else this.draw();
        } else this.draw();
    }

    overlayOn(host, enabled) {
        if (!enabled) {
            this.overlay?.remove();
            this.overlay = null;
            this.overlayContent = null;
            return;
        }
        if (this.overlay) return;
        const overlay = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
        overlay.classList.add('wall-overlay');
        overlay.setAttribute('aria-hidden', 'true');
        host.append(overlay);
        this.overlay = overlay;
        overlay.addEventListener('dblclick', event => {
            const handle = event.target.closest('[data-wall-point="p"]');
            if (!handle || this.tool === 'door') return;
            const index = Number(handle.dataset.index);
            this.update(wall => { wall.nodes[index] = toggleWallCurve(wall.nodes, index); });
        });
        overlay.addEventListener('pointerdown', event => {
            const handle = event.target.closest('[data-wall-point]');
            if (!handle || event.button !== 0 || this.tool === 'door') return;
            this.drag = { index: Number(handle.dataset.index), key: handle.dataset.wallPoint,
                start: [event.clientX, event.clientY], id: event.pointerId };
            handle.setPointerCapture(event.pointerId);
        });
        overlay.addEventListener('pointermove', event => {
            if (this.drag?.id !== event.pointerId) return;
            if (!this.drag.point && Math.hypot(event.clientX - this.drag.start[0], event.clientY - this.drag.start[1]) < 3) return;
            if (!this.drag.point) overlay.setPointerCapture(event.pointerId);
            this.drag.point = this.map()?.wallPointAt(event);
            this.draw();
        });
        overlay.addEventListener('pointerup', event => {
            if (this.drag?.id !== event.pointerId) return;
            const drag = this.drag;
            this.drag = null;
            if (!drag.point) return;
            const point = this.map()?.wallPointAt(event);
            if (point) this.update(wall => this.movePoint(wall, { ...drag, point }));
        });
        overlay.addEventListener('pointercancel', () => { this.drag = null; this.draw(); });
    }

    movePoint(wall, { index, key, point }) {
        const node = wall.nodes[index];
        if (key === 'p') {
            if ([wall.nodes[index - 1], wall.nodes[index + 1]].some(other => other?.p.every((v, i) => v === point[i]))) return;
            for (const handle of ['in', 'out']) {
                if (node[handle]) node[handle] = coordinateVector(node[handle].map((v, i) => v + point[i] - node.p[i]));
            }
        }
        node[key] = point;
    }

    draw() {
        const map = this.map();
        if (!this.overlay || !map) return;
        const wall = structuredClone(this.wall());
        if (!wall) {
            this.overlay.replaceChildren();
            this.overlayContent = null;
            return;
        }
        if (this.drag?.point) this.movePoint(wall, this.drag);
        const project = point => map.projectWallPoint(point);
        const samples = sampleWall(wall.nodes);
        const pointList = points => points.map(point => project(point).join(',')).join(' ');
        const doors = this.stroke ? mergeDoorInterval(wall.doors, this.stroke.start, this.stroke.end) : wall.doors;
        const spans = wallSpans(samples, doors);
        const dot = (point, className, attrs = '') => {
            const [x, y] = project(point);
            return `<circle cx="${x}" cy="${y}" r="${className === 'wall-anchor' ? 5 : 4}" class="${className}" ${attrs}/>`;
        };
        const content = spans.map(span =>
            `<polyline class="wall-centerline ${span.base > 0 ? 'wall-opening' : ''}" points="${pointList(span.points)}"/>`).join('') +
            (this.tool === 'door' ? '' : wall.nodes.map((node, i) =>
                ['in', 'out'].filter(key => node[key]).map(key =>
                    `<polyline class="wall-handle-line" points="${pointList([node.p, node[key]])}"/>${dot(node[key], 'wall-handle', `data-wall-point="${key}" data-index="${i}"`)}`).join('') +
                dot(node.p, 'wall-anchor', `data-wall-point="p" data-index="${i}"`)).join(''));
        if (content !== this.overlayContent) {
            this.overlayContent = content;
            this.overlay.innerHTML = content;
        }
    }
}
