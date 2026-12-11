import assert from 'node:assert/strict';
import { readFile, rename, writeFile } from 'node:fs/promises';
import path from 'node:path';
import test from 'node:test';
import { chromium } from 'playwright';
import { syntheticInstallation } from '../fixtures/synthetic-installation.mjs';
import { installTransport, TEST_ORIGIN } from '../visual/transport.mjs';

test('the first app menu option opens a new GitHub issue from desktop and mobile', { timeout: 120000 }, async t => {
    const installation = await syntheticInstallation();
    t.after(() => installation.cleanup());
    const browser = await chromium.launch({
        args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'],
        ...(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : {})
    });
    t.after(() => browser.close(), { timeout: 45_000 });
    const issueUrl = 'https://github.com/nicolas-reig/SPIN/issues/new';
    for (const [language, viewport, menuLabels] of [
        ['en', { width: 1440, height: 1000 }, ['Contact', 'Settings', 'Edit mode']],
        ['de', { width: 390, height: 844 }, ['Kontakt', 'Einstellungen', 'Bearbeitungsmodus']]
    ]) {
        const mobile = viewport.width < 861;
        const context = await browser.newContext({ viewport, hasTouch: mobile, reducedMotion: 'reduce' });
        const audit = { requests: [], blockedWrites: [], errors: [] };
        await installTransport(context, installation.app, audit);
        await context.route(issueUrl, route => route.fulfill({ status: 200, body: 'New issue' }));
        await context.addInitScript(lang => localStorage.setItem('hub-language', lang), language);
        try {
            const page = await context.newPage();
            await page.goto(`${TEST_ORIGIN}/index.html?webgl=1`);
            if (mobile) await page.locator('[data-action="view:list"]').tap();
            const toggle = page.locator('#sidebar .app-menu summary');
            if (mobile) await toggle.tap();
            else await toggle.press('Enter');
            const menu = page.locator('.app-menu-popover.floating-popover');
            await menu.waitFor();
            assert.deepEqual(await menu.locator('.menu-action').allTextContents(), menuLabels);
            const contact = menu.getByRole('link', { name: menuLabels[0], exact: true });
            assert.equal(await contact.locator('[data-lucide="user-round-arrow-up-right"]').count(), 1);
            if (!mobile) {
                await page.keyboard.press('End');
                await page.keyboard.press('Home');
                assert.equal(await contact.evaluate(link => link === document.activeElement), true);
            }
            const appUrl = page.url();
            const [issue] = await Promise.all([
                page.waitForEvent('popup'),
                mobile ? contact.tap() : page.keyboard.press('Enter')
            ]);
            await issue.waitForURL(issueUrl);
            assert.equal(page.url(), appUrl);
            assert.equal(await issue.evaluate(() => window.opener === null), true);
            assert.equal(await toggle.getAttribute('aria-expanded'), 'false');
            assert.deepEqual(audit.errors, []);
        } finally {
            await context.close();
        }
    }
});

test('sidebar settings enable map overlays and reset client data', { timeout: 120000 }, async t => {
    const installation = await syntheticInstallation();
    t.after(() => installation.cleanup());
    const floor = installation.fixture.home_floor;
    const [first, second] = installation.fixture.exhibits.filter(exhibit => exhibit.floor_id === floor);
    const groupedName = exhibit => 'Gallery-' + exhibit.id;
    for (const exhibit of [first, second]) {
        const parent = path.join(installation.root, 'Exponate');
        await rename(path.join(parent, exhibit.id), path.join(parent, groupedName(exhibit)));
    }
    const metadataPath = path.join(installation.root, 'Exponate', groupedName(first), '.exhibit.json');
    const metadata = JSON.parse(await readFile(metadataPath, 'utf8'));
    metadata.models[0].name = 'Control display Ω';
    metadata.status = 'problem';
    await writeFile(metadataPath, JSON.stringify(metadata));
    const browser = await chromium.launch({
        args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'],
        ...(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : {})
    });
    t.after(() => browser.close(), { timeout: 45_000 });
    const context = await browser.newContext({ viewport: { width: 1440, height: 1000 }, reducedMotion: 'reduce' });
    const audit = { requests: [], blockedWrites: [], errors: [] };
    await installTransport(context, installation.app, audit);
    let resetRequests = 0;
    await context.route('**/clear-browser-data.php', async route => {
        assert.equal(route.request().method(), 'POST');
        assert.equal(route.request().headers()['x-hub-request'], '1');
        resetRequests++;
        await route.fulfill({ status: 204, headers: { 'Clear-Site-Data': '"cache", "cookies", "storage"' } });
    });
    await context.addInitScript(() => localStorage.setItem('hub-language', 'en'));
    const page = await context.newPage();
    const openSettings = async () => {
        await page.locator('.app-menu summary').click();
        await page.getByRole('button', { name: 'Settings', exact: true }).click();
        await page.getByRole('heading', { name: 'Settings', level: 1 }).waitFor();
    };
    const circleSwitch = page.getByRole('switch', { name: 'Top Circle' });
    const labelSwitch = page.getByRole('switch', { name: 'Area labels' });
    await page.goto(`${TEST_ORIGIN}/index.html?webgl=1&floor=${floor}`);
    await openSettings();
    assert.equal(await page.locator('.palette-option').count(), 6);
    const palette = id => page.locator('.palette-option').filter({ has: page.locator('#palette-' + id) });
    const swatches = id => palette(id).locator('.palette-color').evaluateAll(nodes =>
        nodes.map(node => getComputedStyle(node).backgroundColor));
    const defaults = await swatches('default');
    assert.equal(defaults[1], 'rgb(217, 154, 34)');
    assert.deepEqual(await swatches('red-progress'), defaults.map((color, index) => index === 1 ? 'rgb(180, 76, 77)' : color));
    await palette('red-progress').click();
    assert.equal(await page.getByRole('radio', { name: 'Default with red', exact: true }).isChecked(), true);
    assert.equal(await circleSwitch.getAttribute('aria-checked'), 'false');
    assert.equal(await labelSwitch.getAttribute('aria-checked'), 'false');
    await circleSwitch.press('Space');
    await labelSwitch.click();
    await page.getByRole('link', { name: 'Back to map' }).click();
    assert.equal(new URL(page.url()).searchParams.get('floor'), floor);

    const circle = page.locator('[data-map-circle=' + JSON.stringify(groupedName(first)) + ']');
    const label = page.locator('[data-map-group=gallery]');
    await circle.waitFor();
    const row = page.locator('[data-select=' + JSON.stringify(groupedName(first)) + ']');
    const status = row.locator('.status-symbol.problem');
    assert.equal(await page.locator('html').getAttribute('data-color-mode'), 'red-progress');
    assert.equal(await status.evaluate(dot => getComputedStyle(dot).backgroundColor), 'rgb(180, 76, 77)');
    assert.equal(await status.getAttribute('aria-label'), 'In progress');
    assert.equal(await row.locator('.exhibit-status-name').count(), 0);
    assert.equal(await circle.evaluate(node => getComputedStyle(node).getPropertyValue('--circle-color').trim()), '#b44c4d');
    assert.equal(await label.textContent(), 'Gallery');
    const { x, y, width, height } = await circle.boundingBox();
    assert.ok(width >= 44 && height >= 44);
    await page.mouse.click(x + width / 2, y + height / 2);
    assert.equal(await page.locator('[data-select=' + JSON.stringify(groupedName(first)) + ']').getAttribute('aria-pressed'), 'true');
    const subtitle = page.locator('#inspector .inspector-header .hardware-subtitle');
    assert.equal(await subtitle.textContent(), 'Control display Ω');
    assert.equal(await page.locator('.map-hardware-tag').count(), 0);
    await page.locator('[data-select=' + JSON.stringify(groupedName(second)) + ']').click();
    assert.equal(await subtitle.count(), 0);

    await page.locator('[data-camera-command=perspective]').click();
    await circle.waitFor({ state: 'hidden' });
    await label.waitFor({ state: 'attached' });

    await openSettings();
    assert.equal(await circleSwitch.getAttribute('aria-checked'), 'true');
    assert.equal(await labelSwitch.getAttribute('aria-checked'), 'true');
    await page.evaluate(async () => {
        document.cookie = 'spin-reset-test=1; Path=/';
        sessionStorage.setItem('spin-reset-test', 'draft');
        await caches.open('spin-reset-test');
    });
    await page.getByRole('button', { name: 'Clear browser data', exact: true }).click();
    const dialog = page.getByRole('dialog');
    await dialog.getByRole('button', { name: 'Cancel', exact: true }).click();
    assert.equal(resetRequests, 0);
    await page.getByRole('button', { name: 'Clear browser data', exact: true }).click();
    await dialog.getByRole('button', { name: 'Clear browser data', exact: true }).click();
    await page.locator('.settings-reset-status').waitFor();
    assert.equal(resetRequests, 1);
    assert.equal(await page.getByRole('radio', { name: 'Default', exact: true }).isChecked(), true);
    assert.equal(await circleSwitch.getAttribute('aria-checked'), 'false');
    assert.equal(await labelSwitch.getAttribute('aria-checked'), 'false');
    assert.deepEqual(await page.evaluate(async () => ({
        cookie: document.cookie, session: sessionStorage.getItem('spin-reset-test'), cache: await caches.has('spin-reset-test')
    })), { cookie: '', session: null, cache: false });
    assert.deepEqual(audit.errors, []);
    assert.deepEqual(audit.blockedWrites, []);
});
