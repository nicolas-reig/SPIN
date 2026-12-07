import { lang } from './locale.js';
import { panelSpringDefaults } from './panel-motion.js';

const labels = {
    de: {
        inspector: 'Rechten Inspektor abstimmen', sidebar: 'Linke Seitenleiste abstimmen', scale: 'Alle skalieren',
        stiffness: 'Federsteifigkeit', damping: 'Dämpfung', travel: 'Einblendweg', offset: 'Startversatz',
        velocity: 'Startgeschwindigkeit', inwardVelocity: 'Startgeschwindigkeit nach innen', timeScale: 'Zeitfaktor',
        replay: 'Animation abspielen', reset: 'Zurücksetzen',
        selectExhibit: 'Wähle ein Exponat aus, um den Inspektor zu animieren.',
        showSidebar: 'Öffne die Exponatliste, um die linke Seitenleiste zu animieren.',
        showInspector: 'Öffne die Detailansicht, um den Inspektor zu animieren.',
        unavailable: 'Animationen sind gerade deaktiviert.'
    },
    en: {
        inspector: 'Right inspector tuner', sidebar: 'Left sidebar tuner', scale: 'Scale all',
        stiffness: 'Stiffness', damping: 'Damping', travel: 'Entry travel', offset: 'Starting offset',
        velocity: 'Initial velocity', inwardVelocity: 'Initial inward velocity', timeScale: 'Playback time',
        replay: 'Replay animation', reset: 'Reset',
        selectExhibit: 'Select an exhibit to replay its inspector.',
        showSidebar: 'Open the exhibit list to replay the left sidebar.',
        showInspector: 'Open the exhibit details to replay the right inspector.',
        unavailable: 'Animations are currently disabled.'
    }
};

const multiplier = { min: .25, max: 3, step: .01, unit: '×' };
const controls = {
    scale: () => multiplier,
    stiffness: value => ({ min: Math.ceil(value * .25), max: value * 3, step: 1, unit: '' }),
    damping: value => ({ min: value * .25, max: value * 3, step: .25, unit: '' }),
    travel: () => multiplier,
    offset: () => ({ min: -120, max: 120, step: 1, unit: ' px' }),
    velocity: () => ({ min: -1000, max: 1000, step: 5, unit: ' px/s' }),
    timeScale: () => multiplier
};

function slider(group, name, value) {
    const { min, max, step, unit } = controls[name](value);
    const label = group === 'inspector' && name === 'velocity' ? 'inwardVelocity' : name;
    return `
        <label>
            <span data-label="${label}"></span>
            <span class="spring-value" aria-hidden="true"></span>
            <input type="range" name="${name}" min="${min}" max="${max}" step="${step}" value="${value}" data-unit="${unit}">
        </label>`;
}

function createTuner(motion, group) {
    const tuner = document.createElement('details');
    tuner.open = group === 'sidebar' || motion.desktop.matches;
    const defaults = panelSpringDefaults[group];
    tuner.innerHTML = `
        <summary id="panel-tuner-${group}" data-label="${group}"></summary>
        <form aria-labelledby="panel-tuner-${group}">
            ${slider(group, 'scale', 1)}
            <div class="spring-parameters">
                ${Object.entries(defaults).map(([name, value]) => slider(group, name, value)).join('')}
            </div>
            <div class="spring-actions">
                <button type="submit" data-label="replay"></button>
                <button type="reset" data-label="reset"></button>
            </div>
            <p role="status"></p>
        </form>`;

    const form = tuner.querySelector('form');
    const scale = form.elements.namedItem('scale');
    const fields = [...form.querySelectorAll('.spring-parameters input')];
    const status = form.querySelector('[role=status]');
    let result;
    function update() {
        const format = new Intl.NumberFormat(lang(), { maximumFractionDigits: 2 });
        const showValue = (input, value) => {
            const text = format.format(value) + input.dataset.unit;
            input.previousElementSibling.textContent = text;
            input.setAttribute('aria-valuetext', text);
        };
        const factor = scale.valueAsNumber;
        const settings = {};
        showValue(scale, factor);
        for (const field of fields) {
            const value = field.valueAsNumber * factor;
            settings[field.name] = value;
            showValue(field, value);
        }
        motion.springSettings[group] = settings;
    }

    const translate = () => {
        const strings = labels[lang()];
        for (const element of tuner.querySelectorAll('[data-label]')) {
            element.textContent = strings[element.dataset.label];
        }
        status.textContent = strings[result] || '';
        update();
    };

    form.addEventListener('input', update);
    form.addEventListener('reset', event => {
        event.preventDefault();
        for (const field of [scale, ...fields]) field.value = field.defaultValue;
        status.textContent = '';
        result = undefined;
        update();
    });
    form.addEventListener('submit', event => {
        event.preventDefault();
        result = motion.replay(group);
        status.textContent = labels[lang()][result] || '';
    });
    translate();
    return { tuner, translate };
}

export function installPanelMotionTuner(motion) {
    const styles = document.createElement('link');
    styles.rel = 'stylesheet';
    styles.href = new URL('../css/panel-motion-tuner.css', import.meta.url);
    document.head.append(styles);

    const container = document.createElement('div');
    container.id = 'panel-motion-tuner';
    const sidebar = createTuner(motion, 'sidebar'), inspector = createTuner(motion, 'inspector');
    container.append(sidebar.tuner, inspector.tuner);
    document.body.append(container);
    new MutationObserver(() => {
        sidebar.translate();
        inspector.translate();
    }).observe(document.documentElement, { attributeFilter: ['lang'] });
}
