import assert from 'node:assert/strict';
import { before, after, test } from 'node:test';
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { chromium } from 'playwright';
import { serveInstallation, syntheticInstallation } from '../fixtures/synthetic-installation.mjs';
import { installTransport, TEST_ORIGIN } from '../visual/transport.mjs';

const output = new URL('../artifacts/browser/', import.meta.url);
let installation, browser;

before(async () => {
    await mkdir(output, { recursive: true });
    installation = await syntheticInstallation();
    browser = await chromium.launch({
        args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--force-color-profile=srgb'],
        ...(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : {})
    });
});

after(async () => {
    try {
        await browser?.close();
    } finally {
        await installation?.cleanup();
    }
}, { timeout: 45_000 });

test('the inspector covers the viewport edge at peak spring overshoot', { timeout: 60000 }, async () => {
    for (const width of [1440, 390]) {
        const height = 844;
        const context = await browser.newContext({ viewport: { width, height }, reducedMotion: 'no-preference' });
        const audit = { requests: [], blockedWrites: [], errors: [] };
        try {
            await installTransport(context, installation.app, audit);
            await context.addInitScript(() => {
                const animate = Element.prototype.animate;
                Element.prototype.animate = function (frames, options) {
                    const animation = animate.call(this, frames, options);
                    if (this.id === 'inspector') queueMicrotask(() => {
                        if (animation.id !== 'inspector-spring') return;
                        const position = frame => parseFloat(frame.transform.slice('translateX('.length));
                        const peak = frames.reduce((leftmost, frame) => position(frame) < position(leftmost) ? frame : leftmost);
                        animation.pause();
                        animation.currentTime = peak.offset * options.duration;
                    });
                    return animation;
                };
            });
            const page = await context.newPage();
            await page.goto(`${TEST_ORIGIN}/index.html?webgl=1&floor=${installation.fixture.home_floor}`);
            if (width <= 860) await page.locator('[data-action="view:list"]').click();
            await page.locator('[data-select]').first().click();
            const inspector = page.locator('#inspector');
            await page.waitForFunction(() => document.querySelector('#inspector').getAnimations().some(animation => animation.id === 'inspector-spring'));
            assert.ok(await inspector.evaluate(element => element.getBoundingClientRect().right < innerWidth - 3),
                `The inspector box overshoots at ${width}px`);
            const edgePixel = async () => {
                const pixel = await page.screenshot({ clip: { x: width - 2, y: height - 100, width: 1, height: 1 } });
                return page.evaluate(async data => {
                    const image = new Image();
                    image.src = 'data:image/png;base64,' + data;
                    await image.decode();
                    const canvas = document.createElement('canvas');
                    const painter = canvas.getContext('2d');
                    painter.drawImage(image, 0, 0);
                    return [...painter.getImageData(0, 0, 1, 1).data];
                }, pixel.toString('base64'));
            };
            const peakPixel = await edgePixel();
            await inspector.evaluate(element => {
                const spring = element.getAnimations().find(animation => animation.id === 'inspector-spring');
                spring.currentTime = spring.effect.getTiming().duration - 1;
            });
            assert.deepEqual(peakPixel, await edgePixel(), `The right edge keeps the inspector color at ${width}px`);
            assert.deepEqual(audit.errors, []);
        } finally {
            await context.close();
        }
    }
});

test('status menu opens after replacing an animated inspector', { timeout: 30000 }, async () => {
    const audit = { requests: [], blockedWrites: [], errors: [] };
    const context = await browser.newContext({ viewport: { width: 1440, height: 1000 }, reducedMotion: 'no-preference' });
    try {
        await installTransport(context, installation.app, audit);
        const page = await context.newPage();
        const floor = installation.fixture.home_floor;
        const [first, second] = installation.fixture.exhibits.filter(row => row.floor_id === floor);
        const row = exhibit => page.locator('[data-select=' + JSON.stringify(exhibit.id) + ']');
        await page.goto(`${TEST_ORIGIN}/index.html?webgl=1&floor=${floor}`);
        await row(first).click();

        // Check inside the click's browser task, before the spring removes the outgoing copy.
        const copiedPicker = await row(second).evaluate(button => {
            button.click();
            return Boolean(document.querySelector('#inspector-underlays .status-picker'));
        });
        assert.equal(copiedPicker, true);

        const toggle = page.locator('#inspector .status-toggle');
        await toggle.click();
        assert.equal(await toggle.getAttribute('aria-expanded'), 'true');
        const choice = page.locator('#inspector .status-choice[aria-checked=true]');
        assert.equal(await choice.getAttribute('data-status-choice'), second.status);
        assert.equal(await choice.evaluate(button => button === document.activeElement), true);
        await page.keyboard.press('Escape');
        assert.equal(await toggle.getAttribute('aria-expanded'), 'false');
        assert.equal(await toggle.evaluate(button => button === document.activeElement), true);
        assert.deepEqual(audit.errors, []);
        assert.deepEqual(audit.blockedWrites, []);
    } finally {
        await context.close();
    }
});

test('exhibit selection keeps the filtered explorer stationary', { timeout: 60000 }, async () => {
    const audit = { requests: [], blockedWrites: [], errors: [] };
    const context = await browser.newContext({ viewport: { width: 1440, height: 1000 }, reducedMotion: 'no-preference' });
    try {
        await installTransport(context, installation.app, audit);
        await context.addInitScript(() => {
            window.sidebarAnimations = 0;
            const animate = Element.prototype.animate;
            Element.prototype.animate = function (...args) {
                if (this.id === 'sidebar') window.sidebarAnimations++;
                return animate.apply(this, args);
            };
        });
        const page = await context.newPage();
        const floor = installation.fixture.home_floor;
        const [first, second, third] = installation.fixture.exhibits.filter(row => row.floor_id === floor);
        const row = exhibit => page.locator('[data-select=' + JSON.stringify(exhibit.id) + ']');
        const search = page.locator('#search');
        const animations = () => page.evaluate(() => window.sidebarAnimations);
        await page.goto(`${TEST_ORIGIN}/index.html?webgl=1&floor=${floor}`);
        await search.fill(first.id);
        await row(first).click();
        assert.equal(await row(first).getAttribute('aria-pressed'), 'true');
        assert.equal(await animations(), 0, 'Selecting a search result keeps the sidebar stationary');

        await search.clear();
        const filters = page.locator('#sidebar .filter-menu > summary');
        await filters.click();
        const floorLabel = await page.locator(`#floor-filter > option[value="${floor}"]`).textContent();
        await page.locator('#floor-filter + .select-button').click();
        await page.getByRole('option', { name: floorLabel, exact: true }).click();
        await page.keyboard.press('Escape');
        await row(second).press('Enter');
        assert.equal(await row(second).getAttribute('aria-pressed'), 'true');
        assert.equal(await animations(), 0, 'Selecting a filtered result keeps the sidebar stationary');

        await page.locator('#sidebar .active-filters [data-action=clear]').click();
        await row(third).click();
        assert.equal(await animations(), 1, 'The unfiltered sidebar still animates');
        assert.deepEqual(audit.errors, []);
    } finally {
        await context.close();
    }
});

test('the explorer owns the app menu in both editors', { timeout: 30000 }, async () => {
    const audit = { requests: [], blockedWrites: [], errors: [] };
    const context = await browser.newContext({ viewport: { width: 1440, height: 1000 }, reducedMotion: 'reduce' });
    try {
        await installTransport(context, installation.app, audit);
        await context.addInitScript(() => localStorage.setItem('hub-language', 'en'));
        const page = await context.newPage();
        await page.goto(`${TEST_ORIGIN}/index.html?webgl=1&floor=${installation.fixture.home_floor}`);
        const menu = page.locator('#sidebar .app-menu summary');
        await menu.click();
        await page.locator('[data-action="enterEdit"]').click();
        const rows = page.locator('#exhibit-list [data-select]');
        await rows.first().click();
        assert.equal(await page.locator('#inspector .app-menu').count(), 0);
        await rows.nth(1).click({ modifiers: ['Shift'] });
        assert.equal(await page.locator('#inspector .selection-panel').count(), 1);
        assert.equal(await page.locator('.app-menu').count(), 1);
        const label = page.locator('#editbar .editor-switch');
        assert.equal(await page.locator('#sidebar h2').textContent(), 'Edit mode');
        assert.equal(await label.textContent(), 'Exhibit Editor');
        await menu.click();
        const toWalls = page.locator('.floating-popover [data-action="wallEditor:on"]');
        assert.equal(await toWalls.textContent(), 'Wall Editor');
        assert.equal(await toWalls.locator('.lucide-brick-wall').count(), 1);
        await toWalls.click();
        assert.equal(await page.locator('#inspector').getAttribute('aria-hidden'), 'true');
        assert.equal(await page.locator('.app-menu').count(), 1);
        assert.equal(await label.textContent(), 'Wall Editor');
        await menu.click();
        const toExhibits = page.locator('.floating-popover [data-action="wallEditor:off"]');
        assert.equal(await toExhibits.textContent(), 'Exhibit Editor');
        assert.equal(await toExhibits.locator('.lucide-boxes').count(), 1);
        await page.keyboard.press('Escape');
        await label.click();
        assert.equal(await label.textContent(), 'Exhibit Editor');
        await page.locator('[data-language="de"]').click();
        assert.equal(await page.locator('#sidebar h2').textContent(), 'Bearbeitungsmodus');
        assert.equal(await label.textContent(), 'Exponat-Editor');
        await label.click();
        assert.equal(await label.textContent(), 'Wand-Editor');
        assert.deepEqual(audit.errors, []);
    } finally {
        await context.close();
    }
});

test('inspector cancel discards only the selection and inspector save enters global signing', { timeout: 60000 }, async () => {
    const audit = { requests: [], blockedWrites: [], errors: [] };
    const context = await browser.newContext({ viewport: { width: 1440, height: 1000 }, reducedMotion: 'reduce' });
    try {
        await installTransport(context, installation.app, audit);
        await context.addInitScript(() => localStorage.setItem('hub-language', 'en'));
        const page = await context.newPage();
        await page.goto(`${TEST_ORIGIN}/index.html?webgl=1&floor=${installation.fixture.home_floor}`);
        await page.locator('#sidebar .app-menu summary').click();
        await page.locator('[data-action="enterEdit"]').click();
        const ids = await page.locator('#exhibit-list [data-select]').evaluateAll(rows => rows.slice(0, 2).map(row => row.dataset.select));
        const row = id => page.locator(`#exhibit-list [data-select=${JSON.stringify(id)}]`);
        const actions = page.locator('#inspector-edit-actions');
        const cancel = actions.locator('[data-action="cancelInspectorChanges"]');
        const save = actions.locator('[data-action="saveExit"]');
        await row(ids[0]).press('Enter');
        assert.equal(await actions.isVisible(), false);
        for (const [index, id] of ids.entries()) {
            await row(id).press('Enter');
            await page.locator('#inspector [data-action="renameExhibit"]').click();
            await page.locator('#exhibit-name').fill(`Edited exhibit ${index}`);
            await page.locator('#dialog button[type=submit]').click();
        }
        await cancel.click();
        assert.equal(await page.locator('#exhibit-list [aria-pressed=true]').count(), 0);
        assert.equal(await row(ids[1]).getAttribute('aria-label'), ids[1]);
        await row(ids[0]).press('Enter');
        assert.equal(await row(ids[0]).getAttribute('aria-label'), 'Edited exhibit 0');
        assert.equal(await page.locator('#editbar [data-action="saveExit"]').textContent(), 'Save all');
        assert.equal(await page.locator('#editbar [data-action="cancelEdit"]').textContent(), 'Cancel');
        await save.click();
        await page.locator('#edit-signature').waitFor();
        assert.equal(await page.locator('#exhibit-list [aria-pressed=true]').count(), 0);
        assert.equal(await page.locator('#inspector').getAttribute('aria-hidden'), 'true');
        assert.equal(await page.locator('#edit-signature').evaluate(input => input === document.activeElement), true);
        await page.locator('[data-action="cancelEditSignature"]').click();
        await row(ids[0]).press('Enter');
        assert.equal(await row(ids[0]).getAttribute('aria-label'), 'Edited exhibit 0');
        await page.locator('#editbar .editor-switch').click();
        await page.locator('[data-action="newWall"]').click();
        assert.equal(await cancel.isVisible(), true);
        await cancel.click();
        assert.equal(await page.locator('#inspector').getAttribute('aria-hidden'), 'true');
        assert.equal(await cancel.isVisible(), false);
        assert.equal(await page.locator('#editbar [data-action="saveExit"]').isEnabled(), true);
        assert.deepEqual(audit.errors, []);
        assert.deepEqual(audit.blockedWrites, []);
    } finally {
        await context.close();
    }
});

test('wall editor searches larger lists and stages dimension and removal changes', { timeout: 60000 }, async () => {
    const seeded = await syntheticInstallation();
    const context = await browser.newContext({ viewport: { width: 1440, height: 1000 }, reducedMotion: 'reduce' });
    const audit = { requests: [], blockedWrites: [], errors: [] };
    try {
        const floor = seeded.fixture.home_floor;
        const walls = Array.from({ length: 9 }, (_, index) =>
            `<path id="wall-gallery-${index}" d="M 0 ${index} L 8 ${index}" data-height="2.5" data-thickness="0.2" data-doors="${index === 8 ? '[[0.25,0.5]]' : '[]'}"><title>Gallery ${index + 1}</title></path>`);
        await writeFile(path.join(seeded.root, 'Assets', 'Floors', floor, 'walls.svg'),
            `<svg xmlns="http://www.w3.org/2000/svg">${walls.join('')}</svg>`);
        await installTransport(context, seeded.app, audit);
        await context.addInitScript(() => localStorage.setItem('hub-language', 'en'));
        const page = await context.newPage();
        await page.goto(`${TEST_ORIGIN}/index.html?webgl=1&floor=${floor}`);
        await page.locator('#sidebar .app-menu summary').click();
        await page.locator('[data-action="enterEdit"]').click();
        await page.locator('#editbar .editor-switch').click();

        const search = page.getByRole('searchbox', { name: 'Search walls' });
        const rows = page.locator('[data-wall-sidebar]');
        await search.fill('gAllery 9');
        assert.equal(await rows.count(), 1);
        const row = rows.first();
        await row.press('Enter');
        assert.equal(await row.getAttribute('aria-pressed'), 'true');
        const activeEntry = page.locator('[data-wall-entry].active');
        await page.locator('#sidebar h2').hover();
        const background = await activeEntry.evaluate(element => getComputedStyle(element).backgroundColor);
        await row.hover({ position: { x: 24, y: 24 } });
        assert.equal(await activeEntry.evaluate(element => getComputedStyle(element).backgroundColor), background);

        const inspector = page.locator('#inspector');
        assert.equal(await inspector.getByRole('heading', { name: 'Gallery 9' }).count(), 1);
        const height = inspector.getByRole('spinbutton', { name: 'Height (m)' });
        const thickness = inspector.getByRole('spinbutton', { name: 'Thickness (m)' });
        await height.fill('3.4567894');
        await height.press('Enter');
        await thickness.fill('0.4');
        await thickness.press('Tab');
        assert.equal(await height.inputValue(), '3.456789');
        assert.equal(await thickness.inputValue(), '0.4');
        assert.equal(await inspector.locator('#wall-name, [type=range], [data-wall-command=remove], .wall-properties [role=status]').count(), 0);

        const brush = page.getByRole('button', { name: 'Brush doorway' });
        assert.match(await brush.getAttribute('title'), /Hold Alt/);
        await brush.click();
        const door = inspector.locator('.model-instance').filter({ hasText: 'Door 1' });
        assert.equal(await door.getByRole('button').count(), 1);
        await door.getByRole('button', { name: 'Remove: Door 1' }).click();
        assert.equal(await door.count(), 0);
        assert.equal(await height.inputValue(), '3.456789');
        assert.equal(await thickness.inputValue(), '0.4');

        await activeEntry.getByRole('button', { name: 'Remove wall: Gallery 9' }).click();
        const dialog = page.getByRole('dialog');
        await dialog.getByRole('button', { name: 'Cancel' }).click();
        assert.equal(await row.getAttribute('aria-pressed'), 'true');
        await inspector.getByRole('button', { name: 'Remove wall', exact: true }).click();
        await dialog.getByRole('button', { name: 'Remove', exact: true }).click();
        assert.equal(await search.isHidden(), true);
        assert.equal(await rows.count(), 8);
        assert.equal(await inspector.getAttribute('aria-hidden'), 'true');
        assert.deepEqual(audit.errors, []);
        assert.deepEqual(audit.blockedWrites, []);
    } finally {
        await context.close();
        await seeded.cleanup();
    }
});

for (const [name, viewport] of [
    ['desktop', { width: 1440, height: 1000 }],
    ['mobile', { width: 390, height: 844 }]
]) {
    test(`${name}: the wall inspector follows an automatically created wall`, { timeout: 60000 }, async () => {
        const mobile = name === 'mobile';
        const context = await browser.newContext({ viewport, hasTouch: mobile, reducedMotion: 'reduce' });
        const audit = { requests: [], blockedWrites: [], errors: [] };
        try {
            await installTransport(context, installation.app, audit);
            await context.addInitScript(() => localStorage.setItem('hub-language', 'en'));
            const page = await context.newPage();
            const floor = installation.fixture.home_floor;
            const exhibit = installation.fixture.exhibits.find(record => record.floor_id === floor);
            await page.goto(TEST_ORIGIN + '/index.html?' + new URLSearchParams({ webgl: '1', exhibit: exhibit.id }));
            const list = page.locator('[data-action="view:list"]');
            const map = page.locator('[data-action="view:map"]');
            const detail = page.locator('[data-action="view:detail"]');
            const inspector = page.locator('#inspector');
            const heading = inspector.locator('.wall-header h1');
            const rename = async (control, name) => {
                await control.click();
                await page.locator('#dialog #wall-name').fill(name);
                await page.locator('#dialog button[type=submit]').click();
            };
            const renameInInspector = inspector.getByRole('button', { name: 'Rename wall', exact: true });
            const walls = page.locator('#exhibit-list [data-wall-sidebar]');
            const canvas = page.locator('#map-canvas:not(.floor-loading) canvas[data-wall-editor]');
            const anchors = page.locator('.wall-overlay .wall-anchor');
            const drawPoint = async fraction => {
                await canvas.waitFor();
                const { width, height } = await canvas.boundingBox();
                const options = { position: { x: width * fraction, y: height * .48 } };
                if (mobile) await canvas.tap(options);
                else await canvas.click(options);
            };

            if (mobile) await list.tap();
            await page.locator('#sidebar .app-menu summary').click();
            await page.locator('[data-action="enterEdit"]').click();
            await page.locator('#editbar .editor-switch').click();
            assert.equal(await inspector.getAttribute('aria-hidden'), 'true');
            assert.equal(await detail.isDisabled(), true);
            if (mobile) assert.equal(await map.getAttribute('aria-current'), 'page');

            await drawPoint(.43);
            await anchors.first().waitFor();
            assert.equal(await detail.isEnabled(), true);
            if (mobile) {
                assert.equal(await map.getAttribute('aria-current'), 'page');
                await detail.tap();
            }
            await heading.waitFor();
            assert.equal(await heading.textContent(), 'Wall 1');
            assert.equal(await walls.count(), 0);
            await rename(renameInInspector, 'Gallery partition');
            assert.equal(await heading.textContent(), 'Gallery partition');

            if (mobile) await map.tap();
            await drawPoint(.67);
            assert.equal(await anchors.count(), 2);
            if (mobile) await list.tap();
            assert.equal(await walls.first().getAttribute('aria-label'), 'Gallery partition');
            const selectedWall = page.locator('[data-wall-entry].active');
            const lastWord = await selectedWall.locator('.exhibit-name-end > span').boundingBox();
            const pencil = await selectedWall.getByRole('button', { name: 'Rename wall: Gallery partition' }).boundingBox();
            const trash = await selectedWall.getByRole('button', { name: 'Remove wall: Gallery partition' }).boundingBox();
            assert.ok(lastWord && pencil && trash);
            assert.ok(Math.abs(pencil.x - lastWord.x - lastWord.width) < 5, 'The pencil follows the wall name');
            assert.ok(trash.x > pencil.x + pencil.width, 'The trash button sits to the right of the pencil');
            await walls.first().click({ position: { x: 24, y: 24 } });
            await heading.waitFor();
            assert.equal(await heading.textContent(), 'Gallery partition');
            const renameSelected = mobile ? renameInInspector : page.getByRole('button', { name: 'Rename wall: Gallery partition' });
            await rename(renameSelected, 'Renamed partition');
            assert.equal(await heading.textContent(), 'Renamed partition');
            assert.equal(await walls.first().getAttribute('aria-label'), 'Renamed partition');

            if (mobile) {
                await inspector.getByRole('combobox', { name: 'Walls on this floor' }).tap();
                await page.getByRole('option', { name: 'Choose a wall' }).tap();
            } else await walls.first().press('Escape');
            assert.equal(await inspector.getAttribute('aria-hidden'), 'true');
            assert.equal(await detail.isDisabled(), true);
            if (mobile) assert.equal(await map.getAttribute('aria-current'), 'page');
            const saveAll = page.locator('#editbar [data-action="saveExit"]');
            assert.equal(await saveAll.isEnabled(), true);

            if (mobile) await list.tap();
            await walls.first().click();
            const save = inspector.locator('[data-action="saveExit"]');
            const signature = page.locator('#edit-signature');
            const confirm = page.locator('#editbar [data-action="confirmEditSave"]');
            const cancelSigning = page.locator('[data-action="cancelEditSignature"]');
            await save.click();
            assert.equal(await walls.first().getAttribute('aria-pressed'), 'false');
            assert.equal(await inspector.getAttribute('aria-hidden'), 'true');
            assert.equal(await detail.isDisabled(), true);
            if (mobile) assert.equal(await map.getAttribute('aria-current'), 'page');
            assert.equal(await signature.evaluate(input => input === document.activeElement), true);
            await signature.fill('Wall editor test');
            assert.equal(await confirm.isEnabled(), true);
            await cancelSigning.click();
            assert.equal(await saveAll.isEnabled(), true);

            if (mobile) await list.tap();
            await page.locator('[data-action="newWall"]').click();
            await rename(renameInInspector, 'Unfinished partition');
            await save.click();
            assert.equal(await inspector.getAttribute('aria-hidden'), 'true');
            assert.equal(await signature.evaluate(input => input === document.activeElement), true);
            await cancelSigning.click();
            if (mobile) await detail.tap();
            assert.equal(await heading.textContent(), 'Unfinished partition');
            assert.deepEqual(audit.errors, []);
            assert.deepEqual(audit.blockedWrites, []);
        } finally {
            await context.close();
        }
    });

    test(`${name}: generated models, selection, filtering and accessibility load`, { timeout: 120000 }, async () => {
        const audit = { requests: [], blockedWrites: [], errors: [] };
        const errors = [];
        const context = await browser.newContext({ viewport, locale: 'en-GB', reducedMotion: 'reduce' });
        await installTransport(context, installation.app, audit);
        await context.addInitScript(() => localStorage.setItem('hub-language', 'en'));
        const page = await context.newPage();
        page.on('pageerror', error => errors.push(error.message));
        page.on('console', message => { if (message.type() === 'error') errors.push(message.text()); });
        try {
            await page.goto(`${TEST_ORIGIN}/index.html?webgl=1&floor=${installation.fixture.home_floor}`);
            await page.locator('[data-select]').first().waitFor();
            if (name === 'mobile') await page.locator('[data-action="view:map"]').click();
            await page.waitForFunction(() => {
                const canvas = document.querySelector('#map-canvas canvas');
                return canvas?.dataset.cameraOffset && document.querySelector('#map-message').textContent === '';
            }, null, { timeout: 60000 });
            const canvas = page.locator('#map-canvas canvas');
            assert.equal(await canvas.getAttribute('data-renderer'), 'webgl2');
            assert.equal(await canvas.getAttribute('data-view'), 'top');
            assert((await canvas.getAttribute('data-camera-offset')).split(',').map(Number).every(Number.isFinite));
            await page.screenshot({ path: new URL(name + '-map.png', output).pathname });
            await page.locator('[data-camera-command="perspective"]').click();
            await page.waitForFunction(() => document.querySelector('#map-canvas canvas')?.dataset.view === 'perspective');
            assert.equal(await canvas.getAttribute('data-projection'), 'perspective');
            if (name === 'mobile') await page.locator('[data-action="view:list"]').click();
            const exhibit = installation.fixture.exhibits.find(row => row.floor_id === installation.fixture.home_floor);
            await page.locator('[data-select=' + JSON.stringify(exhibit.id) + ']').click();
            assert.equal(await page.locator('[data-select=' + JSON.stringify(exhibit.id) + ']').getAttribute('aria-pressed'), 'true');
            if (name === 'mobile') await page.locator('[data-action="view:list"]').click();
            await page.locator('#search').fill('no-matching-exhibit-592840');
            await page.waitForFunction(() => document.querySelectorAll('[data-select]').length === 0);
            await page.locator('#search').fill('');
            await page.locator('[data-select]').first().waitFor();
            await page.goto(TEST_ORIGIN + '/accessibility.html');
            await page.locator('.palette-option').first().waitFor();
            assert.equal(await page.locator('.palette-option').count(), 5);
            await page.screenshot({ path: new URL(name + '-accessibility.png', output).pathname });
            assert.deepEqual(errors, [], 'No browser or console errors');
            assert.deepEqual(audit.errors, [], 'No external requests or transport failures');
            assert.deepEqual(audit.blockedWrites, [], 'Smoke tests never mutate production data');
        } catch (error) {
            await page.screenshot({ path: new URL(name + '-failure.png', output).pathname }).catch(() => {});
            throw error;
        } finally {
            await writeFile(new URL(name + '-audit.json', output), JSON.stringify({ ...audit, errors }, null, 2) + '\n');
            await context.close();
        }
    });

    test(`${name}: signed exhibit creation keeps the workspace and saved notice in view`, { timeout: 60000 }, async t => {
        const seeded = await syntheticInstallation();
        t.after(() => seeded.cleanup());
        const server = await serveInstallation(seeded);
        const mobile = name === 'mobile';
        const context = await browser.newContext({ viewport, isMobile: mobile, hasTouch: mobile, reducedMotion: 'reduce' });
        const page = await context.newPage();
        const errors = [];
        page.on('pageerror', error => errors.push(error.message));
        const activate = locator => mobile ? locator.tap() : locator.click();
        const workspace = page.locator('#workspace');
        const nav = page.locator('#mobile-nav');
        const notice = page.locator('#notice').getByText('Gespeichert', { exact: true });
        const view = key => nav.locator(`[data-action="view:${key}"]`);
        const exhibit = 'Signed viewport test';
        const row = page.locator('#exhibit-list [data-select=' + JSON.stringify(exhibit) + ']');
        const details = page.locator('#inspector').getByRole('heading', { name: exhibit });
        const url = `${server.origin}/index.html?webgl=1&floor=${seeded.fixture.home_floor}`;
        try {
            await page.addInitScript(() => localStorage.setItem('hub-language', 'de'));
            await page.goto(url);
            await page.locator('#exhibit-list [data-select]').first().waitFor();
            const initialWorkspace = await workspace.boundingBox();
            const initialNav = await nav.boundingBox();
            await activate(page.locator('#sidebar .app-menu summary'));
            await activate(page.locator('[data-action="enterEdit"]'));
            await activate(page.locator('[data-action="newExhibit"]'));
            await page.locator('#ex-name').fill(exhibit);
            await activate(page.locator('#creation-form [type="submit"]'));
            await activate(page.locator('#editbar [data-action="saveExit"]'));
            const signature = page.locator('#edit-signature');
            assert.equal(await signature.evaluate(input => input === document.activeElement), true);
            await signature.fill('Viewport Tester');
            await activate(page.locator('#editbar [data-action="confirmEditSave"]'));
            await notice.waitFor();
            assert.equal(await page.locator('#editbar').isHidden(), true);
            await details.waitFor();

            if (mobile) {
                // Emulate the document offset iOS can leave after dismissing its software keyboard.
                const offset = await page.evaluate(() => {
                    document.documentElement.style.minHeight = `${innerHeight + 320}px`;
                    window.scrollTo(0, 320);
                    return window.scrollY;
                });
                assert.equal(offset, 320);
                assert.deepEqual(await nav.boundingBox(), initialNav);
            } else {
                assert.equal(initialNav, null);
                assert.equal(await nav.isHidden(), true);
            }
            assert.deepEqual(await workspace.boundingBox(), initialWorkspace);
            const savedMessage = await notice.boundingBox();
            assert.ok(savedMessage && savedMessage.y >= 0 && savedMessage.y + savedMessage.height <= viewport.height);

            if (mobile) {
                await activate(view('list'));
                await row.waitFor();
                await activate(view('map'));
                assert.equal(await view('map').getAttribute('aria-current'), 'page');
                await activate(view('detail'));
                await details.waitFor();
                assert.deepEqual(await nav.boundingBox(), initialNav);
            }
            await page.goto(url);
            await row.waitFor();
            assert.deepEqual(errors, []);
        } finally {
            await context.close();
            await server.stop();
        }
    });

    test(`${name}: naming a new exhibit keeps its inspector in place`, { timeout: 120000 }, async () => {
        const audit = { requests: [], blockedWrites: [], errors: [] };
        const errors = [];
        const context = await browser.newContext({ viewport, locale: 'en-GB', reducedMotion: 'no-preference' });
        await installTransport(context, installation.app, audit);
        await context.addInitScript(() => localStorage.setItem('hub-language', 'en'));
        const page = await context.newPage();
        page.on('pageerror', error => errors.push(error.message));
        page.on('console', message => { if (message.type() === 'error') errors.push(message.text()); });
        try {
            await page.goto(`${TEST_ORIGIN}/index.html?webgl=1&floor=${installation.fixture.home_floor}`);
            await page.locator('[data-select]').first().waitFor();
            await page.locator('.app-menu summary').click();
            await page.locator('[data-action="enterEdit"]').click();
            await page.locator('[data-action="newExhibit"]').click();
            await page.locator('#creation-form').waitFor();
            await page.waitForFunction(() => !document.getAnimations().some(animation => ['inspector-spring', 'sidebar-spring'].includes(animation.id)));
            await page.evaluate(() => {
                window.creationMotion = { animations: [], snapshots: 0 };
                const animate = Element.prototype.animate;
                Element.prototype.animate = function (...args) {
                    if (['inspector', 'resizer', 'sidebar', 'editbar'].includes(this.id)) window.creationMotion.animations.push(this.id);
                    return animate.apply(this, args);
                };
                new MutationObserver(records => {
                    window.creationMotion.snapshots += records.reduce((count, record) => count + record.addedNodes.length, 0);
                }).observe(document.querySelector('#inspector-underlays'), { childList: true });
            });
            const exhibitName = 'New inspector continuity';
            await page.locator('#ex-name').fill(exhibitName);
            await page.locator('#creation-form [type="submit"]').click();
            await page.locator('#structure-form').waitFor();
            assert.equal(await page.locator('#inspector h1').textContent(), exhibitName);
            assert.deepEqual(await page.evaluate(() => window.creationMotion), { animations: [], snapshots: 0 });
            assert.equal(await page.locator('#inspector-underlays > *').count(), 0);
            assert.equal(await page.locator('#inspector-stack > *').count(), 0);
            if (name === 'mobile') {
                await page.locator('[data-action="view:list"]').click();
                await page.locator('[data-select=' + JSON.stringify(exhibitName) + ']').click();
                assert.deepEqual(await page.evaluate(() => window.creationMotion), { animations: [], snapshots: 0 }, 'revealing the same inspector keeps its context');
                await page.locator('[data-action="view:list"]').click();
            }
            const existing = installation.fixture.exhibits.find(row => row.floor_id === installation.fixture.home_floor);
            await page.locator('[data-select=' + JSON.stringify(existing.id) + ']').click();
            await page.waitForFunction(() => window.creationMotion.animations.includes('inspector'));
            assert.deepEqual(errors, [], 'No browser or console errors');
            assert.deepEqual(audit.errors, [], 'No external requests or transport failures');
            assert.deepEqual(audit.blockedWrites, [], 'Creation stays in the local edit draft');
        } catch (error) {
            await page.screenshot({ path: new URL(name + '-creation-failure.png', output).pathname }).catch(() => {});
            throw error;
        } finally {
            await writeFile(new URL(name + '-creation-audit.json', output), JSON.stringify({ ...audit, errors }, null, 2) + '\n');
            await context.close();
        }
    });
}

for (const [name, viewport] of [
    ['desktop', { width: 1440, height: 1000 }],
    ['mobile', { width: 390, height: 844 }]
]) {
    test(`${name}: hardware previews rotate and picker rankings carry across browser sessions`, { timeout: 90000 }, async t => {
        const rotated = installation.fixture.hardware.find(item => item.shape === 'wedge-open');
        const settings = path.join(installation.root, 'Assets', 'HardwareModels', '.hardware.json');
        await writeFile(settings, JSON.stringify({ [path.basename(rotated.id)]: { thumbnailRotationY: 125 } }));
        const server = await serveInstallation(installation);
        t.after(() => server.stop());
        const context = await browser.newContext({ viewport, locale: 'en-GB', reducedMotion: 'reduce' });
        const errors = [];
        try {
            const page = await context.newPage();
            page.on('pageerror', error => errors.push(error.message));
            const floor = installation.fixture.home_floor;
            const record = installation.fixture.exhibits.find(row => row.floor_id === floor);
            const picker = page.locator('#inspector .hardware-picker > summary');
            const menu = page.locator('.floating-popover.hardware-library-menu');
            const buttons = menu.locator('[data-add-hardware]');
            const enterEditor = async target => {
                await target.goto(`${server.origin}/index.html?webgl=1&floor=${floor}`);
                await target.locator('.app-menu > summary').click();
                await target.locator('.floating-popover [data-action="enterEdit"]').click();
                await target.locator('[data-select=' + JSON.stringify(record.id) + ']').click();
            };
            await enterEditor(page);
            await picker.click();
            await menu.waitFor();
            assert.equal(await buttons.count(), installation.fixture.hardware.length);
            const chosen = rotated.id;
            const choice = menu.locator('[data-add-hardware=' + JSON.stringify(chosen) + ']');
            const image = choice.locator('img');
            await image.waitFor();
            const rotatedPreview = await image.getAttribute('src');
            const preview = await image.evaluate(async element => {
                const { hardwareThumbnailImage } = await import('./js/hardware-thumbnail-renderer.js');
                const { modelPreview, thumbnailRotationY } = element.parentElement.dataset;
                return { rotation: Number(thumbnailRotationY), matchesRotated: element.src === await hardwareThumbnailImage(modelPreview, 125),
                    differsFromDefault: element.src !== await hardwareThumbnailImage(modelPreview) };
            });
            assert.deepEqual(preview, { rotation: 125, matchesRotated: true, differsFromDefault: true });
            const opaque = await image.evaluate(image => {
                const canvas = document.createElement('canvas');
                canvas.width = canvas.height = image.naturalWidth;
                const context = canvas.getContext('2d');
                context.drawImage(image, 0, 0);
                return context.getImageData(0, 0, canvas.width, canvas.height).data
                    .filter((channel, index) => index % 4 === 3 && channel > 0).length;
            });
            assert.ok(opaque > 100 && opaque < 8500, 'preview should show a model on a transparent background');

            const waitForChoice = () => page.waitForResponse(response => response.url().endsWith('/api.php') &&
                response.request().method() === 'POST' && response.request().postDataJSON().action === 'hardwareChoice');
            const added = waitForChoice();
            await choice.click();
            assert.equal((await added).status(), 200);
            const card = page.locator('#inspector [data-hardware-card="' + record.models + '"]');
            await card.waitFor();
            await picker.click();
            await menu.waitFor();
            assert.equal(await buttons.first().getAttribute('data-add-hardware'), chosen);
            await page.keyboard.press('Escape');
            assert.equal(await picker.evaluate(summary => summary === document.activeElement), true);

            await card.getByRole('combobox').click();
            const replace = page.locator('.hardware-library-menu[role="listbox"]');
            const selected = replace.getByRole('option', { selected: true });
            await selected.locator('img').waitFor();
            assert.equal(await selected.locator('img').getAttribute('src'), rotatedPreview);
            assert.equal(await replace.getByRole('option').first().getAttribute('aria-selected'), 'true');
            await page.keyboard.press('End');
            const replaced = waitForChoice();
            await page.keyboard.press('Enter');
            const result = await replaced;
            assert.equal(result.status(), 200);
            const replacement = result.request().postDataJSON().model;
            assert.notEqual(replacement, chosen);
            const otherContext = await browser.newContext({ viewport, reducedMotion: 'reduce' });
            try {
                const other = await otherContext.newPage();
                other.on('pageerror', error => errors.push(error.message));
                await enterEditor(other);
                await other.locator('#inspector .hardware-picker > summary').click();
                const first = other.locator('.floating-popover [data-add-hardware]').first();
                assert.equal(await first.getAttribute('data-add-hardware'), replacement);
            } finally {
                await otherContext.close();
            }
            assert.deepEqual(errors, []);
        } finally {
            await context.close();
        }
    });
}
