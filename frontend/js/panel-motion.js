import { SpringMotion } from './spring.js';
import { inspectorSnapshot } from './inspector-snapshot.js';

const sidebarTimeScale = 1.12;
const inspectorSpring = (elements, options) => new SpringMotion(elements, {
    stiffness: 299, damping: 24, timeScale: 1.15, ...options
});

export const inspectorContext = (records, purpose = 'exhibit') => JSON.stringify([
    purpose, records.map(record => record.id).sort((a, b) => a.localeCompare(b))
]);

export class PanelMotion {
    constructor(inspector, resizer, stack = null, { sidebar = null, editbar = null, underlays = null } = {}) {
        this.inspector = inspector;
        this.stack = stack;
        this.sidebar = sidebar;
        this.underlays = underlays;
        this.snapshots = [];
        this.preparedSnapshot = null;
        this.snapshotSerial = 0;
        this.exhibits = [];
        this.layers = new Map();
        this.context = null;
        this.visibleContext = null;
        this.displayed = false;
        this.pending = false;
        this.afterEntry = null;
        this.desktop = matchMedia('(min-width: 861px)');
        this.reduced = matchMedia('(prefers-reduced-motion: reduce)');
        this.right = inspectorSpring([inspector, resizer], {
            name: 'inspector-spring',
            onActivity: active => {
                inspector.classList.toggle('inspector-moving', active);
            },
            onRest: position => {
                this.clearStackSnapshots();
                const callback = this.afterEntry;
                this.afterEntry = null;
                if (position === 0 && this.context !== null) callback?.();
            }
        });
        this.left = new SpringMotion([sidebar, editbar].filter(Boolean), {
            stiffness: 574, damping: 30, timeScale: sidebarTimeScale, name: 'sidebar-spring'
        });
        this.reduced.addEventListener('change', () => this.settle());
        addEventListener('resize', () => {
            if (this.context !== null) this.viewChanged();
            else if (this.right.active) {
                if (this.desktop.matches && this.canAnimate) this.right.move(this.distance);
                else this.right.cancel(this.distance);
            }
        });
        document.addEventListener('visibilitychange', () => { if (document.hidden) this.settle(); });
        const settleForControl = event => {
            if (event.key === 'Tab' && (this.right.active || this.snapshots.length)) this.settle();
            if ((event.type === 'click' || ['Enter', ' ', 'ArrowDown', 'ArrowUp'].includes(event.key)) &&
                event.target.closest('#inspector summary, #inspector [role=combobox]')) this.settle();
        };
        document.addEventListener('click', settleForControl, true);
        document.addEventListener('keydown', settleForControl, true);
    }

    get distance() {
        return (this.inspector.offsetWidth || innerWidth) + 40;
    }

    get canAnimate() {
        return !this.reduced.matches && !document.hidden && typeof this.inspector.animate === 'function';
    }

    enter({ fresh = false } = {}) {
        if (!this.canAnimate) { this.settle(); return; }
        const current = this.right.state();
        const initial = !fresh && this.right.active && current.position > 1 ? current : { position: this.distance, velocity: 0 };
        this.right.move(0, initial);
    }

    transition(context, exhibits, { replace = false } = {}) {
        if (context === this.context) return null;
        if (!context) return 'close';
        if (!this.context) return 'enter';
        if (replace || JSON.parse(context)[0] !== JSON.parse(this.context)[0]) return 'replace';

        const previous = this.exhibits;
        if (previous.length && exhibits.length > previous.length && previous.every(id => exhibits.includes(id))) return 'stack';
        if (exhibits.length && exhibits.length < previous.length && exhibits.every(id => previous.includes(id))) {
            return previous.at(-1) === exhibits.at(-1) ? 'update' : 'remove';
        }
        return 'replace';
    }

    continueContext(context) {
        if (this.context === null || context === null) return;
        // Completing a form keeps the same panel and any entry already in progress.
        if (this.visibleContext === this.context) this.visibleContext = context;
        this.context = context;
    }

    clearSnapshots() {
        for (const snapshot of this.snapshots) {
            snapshot.motion?.cancel(); snapshot.arrival?.cancel();
            snapshot.node.remove(); snapshot.stack?.remove(); snapshot.surface?.remove();
        }
        this.snapshots = [];
        this.preparedSnapshot = null;
        if (this.removalInert !== undefined) { this.inspector.inert = this.removalInert; this.removalInert = undefined; }
        if (this.underlays) { this.underlays.hidden = true; this.underlays.classList.remove('withdrawing'); }
    }

    clearStackSnapshots() {
        for (const snapshot of this.snapshots) {
            if (!snapshot.surface && !snapshot.exiting) this.removeSnapshot(snapshot);
        }
    }

    removeSnapshot(snapshot) {
        snapshot.motion?.cancel(); snapshot.arrival?.cancel();
        snapshot.node.remove(); snapshot.stack?.remove(); snapshot.surface?.remove();
        this.snapshots = this.snapshots.filter(item => item !== snapshot);
        if (this.preparedSnapshot === snapshot) this.preparedSnapshot = null;
        if (!this.snapshots.some(item => item.exiting)) {
            this.underlays.classList.remove('withdrawing');
            if (this.removalInert !== undefined) { this.inspector.inert = this.removalInert; this.removalInert = undefined; }
        }
        if (!this.snapshots.length) this.underlays.hidden = true;
    }

    prepare(context, exhibits, options = {}) {
        this.preparedSnapshot = null;
        const transition = this.transition(context, exhibits, options);
        if (!['stack', 'remove', 'replace'].includes(transition) || !this.underlays || !this.displayed || !this.canAnimate || !this.inspector.getClientRects().length) return;
        const snapshot = inspectorSnapshot(this.inspector, ++this.snapshotSerial);
        snapshot.exiting = transition === 'remove';
        if (transition === 'stack') snapshot.node.classList.add('inspector-under-stack');
        if (transition === 'replace') {
            snapshot.surface = document.createElement('div');
            snapshot.surface.className = 'inspector-retracting';
        }
        if (transition === 'replace' && this.stack && this.layers.size && this.desktop.matches) {
            snapshot.stack = this.stack.cloneNode(true);
            snapshot.stack.id = '';
            snapshot.stack.classList.add('inspector-stack-outgoing');
            // Freeze the existing border positions, including interrupted stack
            // additions, before retracting them with their old inspector.
            [...snapshot.stack.children].forEach((card, index) => {
                const current = getComputedStyle(this.stack.children[index]);
                for (const property of ['transform', 'opacity', 'top', 'bottom']) card.style[property] = current[property];
                card.style.transition = 'none';
            });
            snapshot.surface.append(snapshot.stack);
        }
        snapshot.surface?.append(snapshot.node);
        this.underlays.hidden = false;
        this.underlays.classList.toggle('withdrawing', transition === 'remove');
        if (transition !== 'remove' && this.removalInert !== undefined) { this.inspector.inert = this.removalInert; this.removalInert = undefined; }
        const departing = this.snapshots.findIndex(item => item.exiting);
        const surface = snapshot.surface || snapshot.node;
        if (departing < 0) { this.underlays.append(surface); this.snapshots.push(snapshot); }
        else {
            const previous = this.snapshots[departing];
            (previous.surface || previous.node).before(surface); this.snapshots.splice(departing, 0, snapshot);
        }
        snapshot.restoreScroll();
        this.preparedSnapshot = snapshot;
        // A rapid next selection continues the partially arrived previous panel
        // underneath the new one, instead of teleporting its content into place.
        if (this.right.active) {
            const continuation = inspectorSpring([snapshot.node], { name: 'inspector-underlay-spring' });
            if (transition === 'replace') snapshot.arrival = continuation;
            else snapshot.motion = continuation;
            continuation.move(0, this.right.state());
        }
    }

    updateStack(exhibits, animate = this.canAnimate && this.desktop.matches) {
        if (!this.stack) return;
        const backing = exhibits.slice(0, -1).reverse();
        this.inspector.classList.toggle('inspector-stacked', backing.length > 0);
        const wanted = new Set(backing);
        this.stack.hidden = !backing.length && !this.layers.size;
        const extent = backing.length ? 30 * (1 - Math.exp(-backing.length / 5)) : 0;
        this.stack.style.setProperty('--stack-extent', `${extent}px`);
        this.stack.dataset.count = String(exhibits.length);
        for (const [id, layer] of this.layers) {
            if (wanted.has(id)) continue;
            if (layer.removing && animate) continue;
            if (layer.animation) { layer.animation.onfinish = null; layer.animation.cancel(); }
            const remove = () => {
                layer.node.remove(); this.layers.delete(id);
                this.stack.hidden = this.exhibits.length < 2 && !this.layers.size;
            };
            if (!animate) remove();
            else {
                layer.removing = true;
                layer.animation = layer.node.animate([{ opacity: 1 }, { opacity: 0, transform: 'translateX(8px)' }], { duration: 180, easing: 'ease-out', fill: 'forwards' });
                layer.animation.id = 'inspector-stack-remove'; layer.animation.onfinish = remove;
            }
        }
        backing.forEach((id, rank) => {
            let layer = this.layers.get(id);
            const added = !layer;
            if (!layer) {
                const node = document.createElement('div'); node.className = 'inspector-stack-card'; node.dataset.exhibit = id;
                layer = { node }; this.layers.set(id, layer); this.stack.append(node);
            }
            if (layer.removing) { layer.animation.onfinish = null; layer.animation.cancel(); layer.removing = false; }
            const depth = 30 * (1 - Math.exp(-(rank + 1) / 5));
            layer.node.style.setProperty('--stack-depth', `${depth}px`);
            layer.node.style.setProperty('--stack-inset', `${depth * 1.2}px`);
            layer.node.style.zIndex = String(backing.length - rank);
            if (added && animate) {
                layer.animation = layer.node.animate([{ opacity: 0, transform: `translateX(${14 - depth}px)` }, { opacity: 1, transform: `translateX(${-depth}px)` }],
                    { duration: 280, delay: Math.min(rank * 28, 112), easing: 'cubic-bezier(.2,.7,.2,1)' });
                layer.animation.id = 'inspector-stack-add';
            }
        });
    }

    update(context, exhibits = this.exhibits, { origin = 'other', replace = false, animateSidebar = true } = {}) {
        if (!animateSidebar && this.left.active) this.left.cancel(0);
        const changed = context !== this.context;
        const transition = this.transition(context, exhibits, { replace });
        const previousExhibits = this.exhibits;
        const stackChanged = exhibits.length !== previousExhibits.length || exhibits.some((id, index) => id !== previousExhibits[index]);
        this.exhibits = [...exhibits];
        if (stackChanged) this.updateStack(exhibits, transition !== 'replace' && this.canAnimate && this.desktop.matches);
        if (changed) this.afterEntry = null;
        const wasOpen = this.context !== null;
        this.context = context;
        if (context === null) {
            this.clearSnapshots();
            if (wasOpen) {
                if (this.displayed && this.desktop.matches && this.canAnimate) this.right.move(this.distance);
                else this.right.cancel(this.distance);
            }
            this.displayed = false;
            this.pending = false;
        } else if (!this.inspector.getClientRects().length) {
            this.afterEntry = null;
            this.right.cancel(0); this.clearSnapshots();
            this.displayed = false;
            this.pending = true;
        } else {
            if (!this.displayed || this.pending) {
                if (changed || this.visibleContext !== context) this.enter();
                else { this.right.cancel(0); this.clearSnapshots(); }
            }
            else if (changed) {
                if (transition === 'remove' && this.preparedSnapshot) {
                    this.right.cancel(0);
                    this.clearStackSnapshots();
                    this.removalInert ??= this.inspector.inert; this.inspector.inert = true;
                    const outgoing = this.preparedSnapshot, initial = outgoing.motion?.state() || { position: 0, velocity: 0 };
                    outgoing.motion ??= inspectorSpring([outgoing.node], { name: 'inspector-underlay-spring' });
                    outgoing.motion.onRest = () => this.removeSnapshot(outgoing);
                    outgoing.motion.move(this.distance, initial);
                } else if (transition === 'replace') {
                    const outgoing = this.preparedSnapshot;
                    if (outgoing) {
                        outgoing.motion = inspectorSpring([outgoing.surface], {
                            name: 'inspector-retract-spring', onRest: () => this.removeSnapshot(outgoing)
                        });
                        outgoing.motion.move(this.distance, { position: 0, velocity: 0 });
                    }
                    this.enter({ fresh: true });
                } else if (transition === 'stack') this.enter({ fresh: true });
            }
            this.displayed = true;
            this.pending = false;
            this.visibleContext = context;
        }
        if (changed && origin === 'sidebar' && animateSidebar && this.canAnimate && this.sidebar?.getClientRects().length && !this.left.active) {
            this.left.move(0, { position: 0, velocity: 365 / sidebarTimeScale });
        }
        return changed && context !== null;
    }

    afterEnter(callback) {
        if (this.right.active) this.afterEntry = callback;
        else callback();
    }

    viewChanged() {
        this.update(this.context);
    }

    settle() {
        this.afterEntry = null;
        this.right.cancel(this.context === null ? this.distance : 0);
        this.left.cancel(0); this.clearSnapshots();
        for (const layer of this.layers.values()) if (layer.animation) { layer.animation.onfinish = null; layer.animation.cancel(); layer.animation = null; }
        this.updateStack(this.exhibits, false);
        this.displayed = this.context !== null && Boolean(this.inspector.getClientRects().length);
        this.pending = this.context !== null && !this.displayed;
    }
}
