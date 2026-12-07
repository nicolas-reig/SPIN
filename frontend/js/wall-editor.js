import { coordinateNumber, coordinateVector } from './domain.js';
import { escape as esc } from './markdown.js';
import { t } from './locale.js';
import { editHelp } from './edit.js';
import { icon } from './icons.js';
import { brushWallIntervals, eraseDoorInterval, mergeDoorInterval, nearestWallPoint, sampleWall, toggleWallCurve, wallDefaults, wallNode, wallSpans } from './walls.js';
import { uid } from './api.js';

const doorBrushRadius = 18;

export function wallAction(action, wallName = '') {
    const rename = action === 'renameWall';
    const label = wallName ? t(action) + ': ' + wallName : t(action);
    const style = rename ? (wallName ? ' exhibit-rename' : '') : ' danger';
    return `<button type="button" class="icon-button${style}" data-action="${action}" aria-label="${esc(label)}" ${editHelp(action)}>${icon(rename ? 'pencil-line' : 'trash')}</button>`;
}

export class WallEditor {
    constructor({ map, walls, commit, render, notify, persist, preview }) {
        Object.assign(this, { map, walls, commit, render, notify, persist, preview });
        this.reset();
    }

    reset() {
        this.selected = null;
        this.draft = null;
        this.drawing = null;
        this.tool = 'wall';
        this.stroke = null;
        this.setInverted(false);
        this.drag = null;
        this.overlayContent = null;
        this.overlay?.replaceChildren();
    }

    wall() {
        return this.draft || this.walls().find(wall => wall.id === this.selected);
    }

    select(id, origin = 'other') {
        if (this.draft) return;
        this.cancelGesture();
        this.selected = id || null;
        this.drawing = null;
        this.stroke = null;
        this.render({ origin });
    }

    setInverted(inverted) {
        this.inverted = inverted;
        this.cursor?.toggleAttribute('data-erasing', inverted);
    }

    setTool(tool) {
        if (!['door', 'wall'].includes(tool)) return;
        this.cancelGesture();
        this.drawing = null;
        this.tool = tool;
        this.render();
    }

    panel(host) {
        const current = this.wall();
        const canClosePath = this.drawing && current.nodes.length >= 3;
        const button = (key, command) =>
            `<button type="button" data-wall-command="${command}">${esc(t(key))}</button>`;
        host.innerHTML = `<header class="inspector-header edit-inspector-header wall-header">
            <div class="edit-exhibit-title"><h1>${esc(current.name)}</h1>${wallAction('renameWall')}</div>
            ${this.draft ? '' : `<div class="item-actions">${wallAction('removeWall')}</div>`}</header>
            <div class="panel-content wall-properties" id="structure-panel">
                <div class="field wall-select-field"><label for="wall-selected">${esc(t('wallsOnFloor'))}</label>
                    <select id="wall-selected" ${this.draft ? 'disabled' : ''}><option value="">${esc(t('chooseWall'))}</option>
                    ${this.walls().map(wall => `<option value="${esc(wall.id)}" ${wall.id === this.selected ? 'selected' : ''}>${esc(wall.name)}</option>`).join('')}</select></div>
                <form id="wall-fields">
                    <div class="wall-dimensions">${[['height', 'wallHeight', 100], ['thickness', 'wallThickness', 10]].map(([key, label, max]) => `<div class="vector">
                        <label class="wall-dimension-label" for="wall-${key}">${esc(t(label))}</label>
                        <div class="axis-values"><div class="axis-value"><input id="wall-${key}" data-wall-field="${key}" type="number" inputmode="decimal" min=".01" max="${max}" step="any" required value="${current[key]}"></div></div>
                    </div>`).join('')}</div>
                    ${canClosePath || this.draft ? `<div class="row">${canClosePath ? button('closeWallPath', 'closePath') : button('cancel', 'cancel')}</div>` : ''}
                </form>
                ${current.doors.length ? `<div>
                    <div class="instance-heading"><h3>${esc(t('doors'))}</h3></div>
                    ${current.doors.map(([from, to], i) => {
                        const name = `${t('door')} ${i + 1}`;
                        return `<article class="model-instance">
                            <div class="instance-header"><span class="door-name">${esc(name)}</span>
                                <div class="item-actions"><button type="button" class="icon-button danger" data-wall-door="${i}" aria-label="${esc(t('remove') + ': ' + name)}" ${editHelp('removeDoor')}>${icon('trash')}</button></div>
                            </div>
                            <p class="small muted">${Math.round(from * 1000) / 10}–${Math.round(to * 1000) / 10}%</p>
                        </article>`;
                    }).join('')}
                </div>` : ''}
            </div>`;
        const picker = host.querySelector('#wall-selected');
        const fields = host.querySelector('#wall-fields');
        picker.addEventListener('change', event => this.select(event.target.value));
        fields.addEventListener('submit', event => event.preventDefault());
        fields.addEventListener('keydown', event => {
            if (event.key === 'Enter' && event.target.matches('[data-wall-field]')) {
                event.preventDefault();
                event.target.blur();
            }
        });
        fields.addEventListener('change', event => {
            const input = event.target, key = input.dataset.wallField;
            if (!key) return;
            if (!input.checkValidity()) {
                input.value = this.wall()[key];
                this.notify('invalidWalls');
                return;
            }
            const value = coordinateNumber(input.valueAsNumber);
            this.update(wall => { wall[key] = value; }, false);
            input.value = value;
        });
        host.querySelectorAll('[data-wall-command]').forEach(button => {
            button.addEventListener('click', () => this.command(button.dataset.wallCommand));
        });
        host.querySelectorAll('[data-wall-door]').forEach(button => {
            button.addEventListener('click', () => this.update(wall => wall.doors.splice(Number(button.dataset.wallDoor), 1)));
        });
    }

    command(command, { point = null, origin = 'other' } = {}) {
        const wall = this.wall();
        if (command === 'new') {
            if (this.draft || this.walls().length >= 100) return;
            let number = this.walls().length + 1;
            const names = new Set(this.walls().map(wall => wall.name.toLocaleLowerCase()));
            while (names.has((t('wall') + ' ' + number).toLocaleLowerCase())) number++;
            this.selected = null;
            this.draft = { id: 'wall-' + uid(), name: t('wall') + ' ' + number, ...wallDefaults, nodes: point ? [wallNode(point)] : [], doors: [] };
            this.tool = 'wall';
            this.render({ showDetail: point === null, origin });
        } else if (command === 'closePath' && this.drawing && wall?.nodes.length >= 3) {
            this.drawing = null;
            this.update(item => { item.closed = true; });
        } else if (command === 'cancel') {
            this.draft = null;
            this.drawing = null;
            this.render({ origin });
        } else if (command === 'remove' && wall && !this.draft) {
            this.notify('confirmWallRemoval', () => {
                this.reset();
                this.commit(this.walls().filter(item => item.id !== wall.id), { origin });
            });
        }
    }

    adoptDraft() {
        if (!this.draft || this.draft.nodes.length < 2) return;
        const wall = this.draft;
        this.selected = this.drawing = wall.id;
        this.draft = null;
        this.commit([...this.walls(), wall]);
    }

    update(change, refresh = true) {
        const original = this.wall();
        if (!original) return;
        const wall = structuredClone(original);
        change(wall);
        if (this.draft) {
            this.draft = wall;
            if (wall.nodes.length >= 2) this.adoptDraft();
            else if (refresh) this.render();
            else this.persist();
        } else {
            this.commit(this.walls().map(item => item.id === wall.id ? wall : item), { rebuild: refresh });
        }
    }

    pick(point, pointer, walls, radius = 14) {
        if (!point) return null;
        const map = this.map();
        let closest = null;
        for (const wall of walls) {
            const hit = nearestWallPoint(sampleWall(wall.nodes, wall.closed), point);
            if (!hit.point) continue;
            const [x, y] = map.projectWallPoint(hit.point);
            const distance = Math.hypot(x - pointer[0], y - pointer[1]);
            if (distance <= radius && (!closest || distance < closest.distance)) closest = { wall, distance, fraction: hit.fraction };
        }
        return closest;
    }

    point(point, pointer) {
        if (!point || this.tool !== 'wall') return;
        const drawing = this.draft || (this.drawing && this.wall());
        if (drawing) {
            if (drawing.nodes.length >= 100 || drawing.nodes.at(-1)?.p.every((v, i) => v === point[i])) return;
            this.update(wall => wall.nodes.push(wallNode(point)));
            return;
        }
        const hit = this.pick(point, pointer, this.walls());
        if (hit) this.select(hit.wall.id);
        else this.command('new', { point });
    }

    updateCursor(pointer) {
        this.cursorPoint = pointer;
        if (!this.cursor) return;
        this.cursor.hidden = !pointer || this.tool !== 'door';
        if (!pointer) return;
        this.cursor.style.translate = `${pointer[0]}px ${pointer[1]}px`;
        this.cursor.style.setProperty('--brush-diameter', `${doorBrushRadius * 2}px`);
    }

    brush(phase, pointer, inverted = this.inverted) {
        this.setInverted(inverted);
        if (phase === 'hover' || phase === 'leave') {
            this.updateCursor(phase === 'hover' ? pointer : null);
            return;
        }
        if (phase === 'cancel') {
            this.cancelGesture();
            return;
        }
        if (phase === 'start') {
            if (this.tool !== 'door') return false;
            const hit = this.pickBrush(pointer);
            if (!hit) return false;
            this.selected = hit.wall.id;
            this.drawing = null;
            this.stroke = { segments: hit.segments, total: hit.total, pointer, doors: hit.wall.doors };
            this.paint(pointer);
            this.render();
            this.queuePreview();
            return true;
        }
        if (!this.stroke) return;
        this.paint(pointer);
        if (phase === 'end') {
            const { doors } = this.stroke;
            this.stroke = null;
            this.update(wall => { wall.doors = doors; });
            this.preview();
            this.draw();
        } else {
            this.queuePreview();
            this.draw();
        }
    }

    pickBrush(pointer) {
        const map = this.map();
        let best = null;
        for (const wall of this.draft ? [this.draft] : this.walls()) {
            const samples = sampleWall(wall.nodes, wall.closed);
            const segments = map.projectWallSegments(samples);
            const distance = segments.reduce((minimum, segment) =>
                Math.min(minimum, nearestWallPoint(segment, pointer).separation), Infinity);
            if (distance <= doorBrushRadius && (!best || distance < best.distance)) {
                best = { wall, segments, distance, total: samples.at(-1).distance };
            }
        }
        return best;
    }

    previewWall() {
        const wall = structuredClone(this.wall());
        if (wall && this.drag?.point) this.movePoint(wall, this.drag);
        if (wall && this.stroke) wall.doors = this.stroke.doors;
        return wall;
    }

    queuePreview() {
        if (this.previewFrame) return;
        this.previewFrame = requestAnimationFrame(() => {
            this.previewFrame = 0;
            if (this.stroke || this.drag?.point) this.preview(this.previewWall());
        });
    }

    cancelGesture() {
        if (!this.stroke && !this.drag) return false;
        this.stroke = null;
        this.drag = null;
        this.preview();
        this.draw();
        return true;
    }

    paint(pointer) {
        if (!pointer) return;
        const { segments, total, pointer: previous } = this.stroke;
        const steps = Math.min(256, Math.max(1, Math.ceil(Math.hypot(pointer[0] - previous[0], pointer[1] - previous[1]) / (doorBrushRadius / 3))));
        const apply = this.inverted ? eraseDoorInterval : mergeDoorInterval;
        for (let step = 1; step <= steps; step++) {
            const at = pointer.map((value, axis) => previous[axis] + (value - previous[axis]) * step / steps);
            for (const segment of segments) for (const [from, to] of brushWallIntervals(segment, at, doorBrushRadius, total)) {
                this.stroke.doors = apply(this.stroke.doors, from, to);
            }
        }
        this.stroke.pointer = pointer;
    }

    overlayOn(host, enabled) {
        if (!enabled) {
            this.drag = null;
            this.stroke = null;
            this.overlay?.remove();
            this.cursor?.remove();
            this.cursor = null;
            this.cursorPoint = null;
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
        this.cursor = document.createElement('div');
        this.cursor.className = 'wall-brush-cursor';
        this.cursor.setAttribute('aria-hidden', 'true');
        this.cursor.textContent = '−';
        this.cursor.hidden = true;
        host.append(this.cursor);
        overlay.addEventListener('click', event => {
            if (this.drawing && event.target.closest('[data-wall-point="p"][data-index="0"]')) this.command('closePath');
        });
        overlay.addEventListener('dblclick', event => {
            const handle = event.target.closest('[data-wall-point="p"]');
            if (!handle || this.tool === 'door') return;
            const index = Number(handle.dataset.index);
            this.update(wall => { wall.nodes[index] = toggleWallCurve(wall.nodes, index, wall.closed); });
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
            const point = this.map()?.wallPointAt(event);
            if (!point) return;
            if (!this.drag.point) overlay.setPointerCapture(event.pointerId);
            this.drag.point = point;
            this.queuePreview();
            this.draw();
        });
        overlay.addEventListener('pointerup', event => {
            if (this.drag?.id !== event.pointerId) return;
            const drag = this.drag;
            this.drag = null;
            if (!drag.point) return;
            const point = this.map()?.wallPointAt(event) || drag.point;
            this.update(wall => this.movePoint(wall, { ...drag, point }));
        });
        const cancelDrag = event => {
            if (this.drag?.id === event.pointerId) this.cancelGesture();
        };
        overlay.addEventListener('pointercancel', cancelDrag);
        overlay.addEventListener('lostpointercapture', event => {
            if (event.target === overlay) cancelDrag(event);
        });
    }

    movePoint(wall, { index, key, point }) {
        const node = wall.nodes[index];
        if (key === 'p') {
            const previous = wall.nodes[index - 1] || (wall.closed && wall.nodes.at(-1));
            const next = wall.nodes[index + 1] || (wall.closed && wall.nodes[0]);
            if ([previous, next].some(other => other?.p.every((v, i) => v === point[i]))) return;
            for (const handle of ['in', 'out']) {
                if (node[handle]) node[handle] = coordinateVector(node[handle].map((v, i) => v + point[i] - node.p[i]));
            }
        }
        node[key] = point;
    }

    draw() {
        const map = this.map();
        if (!this.overlay || !map) return;
        this.updateCursor(this.cursorPoint);
        map.renderer.domElement.toggleAttribute('data-door-brush', this.tool === 'door');
        const wall = this.previewWall();
        if (!wall) {
            this.overlay.replaceChildren();
            this.overlayContent = null;
            return;
        }
        const project = point => map.projectWallPoint(point);
        const samples = sampleWall(wall.nodes, wall.closed);
        const pointList = points => points.map(point => project(point).join(',')).join(' ');
        const spans = wallSpans(samples, wall.doors);
        const dot = (point, className, attrs = '') => {
            const [x, y] = project(point);
            return `<circle cx="${x}" cy="${y}" r="${className === 'wall-anchor' ? 5 : 4}" class="${className}" ${attrs}/>`;
        };
        const content = spans.map(span => {
            const paths = this.tool === 'door'
                ? map.projectWallSegments(span.points.map((point, distance) => ({ point, distance })))
                    .map(segment => segment.map(({ point }) => point.join(',')).join(' '))
                : [pointList(span.points)];
            return paths.map(points => `<polyline class="wall-centerline ${span.base > 0 ? 'wall-opening' : ''}" points="${points}"/>`).join('');
        }).join('') +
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
