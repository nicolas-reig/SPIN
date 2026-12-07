import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { mkdir } from 'node:fs/promises';
import path from 'node:path';
import { chromium } from 'playwright';
import { syntheticInstallation } from '../fixtures/synthetic-installation.mjs';
import { installTransport, TEST_ORIGIN } from '../visual/transport.mjs';

let browser;
before(async () => {
    browser = await chromium.launch({
        args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'],
        ...(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : {})
    });
}, { timeout: 45_000 });
after(() => browser?.close(), { timeout: 45_000 });

async function openExhibitPage(t, viewport) {
    const context = await browser.newContext({ viewport, locale: 'en-GB', reducedMotion: 'reduce' });
    let installation;
    t.after(async () => {
        try {
            await context.close();
        } finally {
            await installation?.cleanup();
        }
    }, { timeout: 45_000 });
    installation = await syntheticInstallation();
    const audit = { requests: [], blockedWrites: [], errors: [] };
    await installTransport(context, installation.app, audit);
    await context.addInitScript(() => localStorage.setItem('hub-language', 'en'));
    return { installation, audit, page: await context.newPage() };
}

function waitForPrefix(page, selector, short) {
    return page.waitForFunction(({ selector, short }) => {
        const prefix = document.querySelector(selector);
        return prefix && prefix.classList.contains('sr-only') === short;
    }, { selector, short });
}

async function resizeInspector(page, limit) {
    const resize = page.locator('#resizer');
    const { x, y, width, height } = await resize.boundingBox();
    const current = Number(await resize.getAttribute('aria-valuenow'));
    const target = Number(await resize.getAttribute(`aria-value${limit}`));
    const centerX = x + width / 2;
    const centerY = y + height / 2;
    await page.mouse.move(centerX, centerY);
    await page.mouse.down();
    await page.mouse.move(centerX + current - target, centerY);
    await page.mouse.up();
}

test('exhibit labels give up their group prefix before wrapping and restore it on resize', { timeout: 120000 }, async t => {
    const { installation, audit, page } = await openExhibitPage(t, { width: 1600, height: 1000 });
    const name = 'Immersive Technology Collection - Hologram';
    await mkdir(path.join(installation.root, 'Exponate', name));
    await page.goto(TEST_ORIGIN + '/index.html?webgl=1');

    const row = '[data-select=' + JSON.stringify(name) + ']';
    const inspectorPrefix = '#inspector h1 .exhibit-name-prefix';
    await page.locator(row).click();
    await waitForPrefix(page, row + ' .exhibit-name-prefix', true);
    await waitForPrefix(page, inspectorPrefix, true);
    assert.equal(await page.locator('#inspector h1').textContent(), name);
    assert(await page.getByRole('heading', { name, exact: true }).isVisible(), 'the full name remains available to assistive technology');
    assert(await page.locator('#inspector h1 .exhibit-name-text').evaluate(element =>
        element.getBoundingClientRect().height <= parseFloat(getComputedStyle(element).lineHeight) + 1
    ), 'the suffix fits without wrapping');

    await resizeInspector(page, 'max');
    await waitForPrefix(page, inspectorPrefix, false);
    await resizeInspector(page, 'min');
    await waitForPrefix(page, inspectorPrefix, true);

    await page.locator('#search').fill('Immersive Technology Collection');
    assert(await page.locator(row).isVisible(), 'search still uses the full exhibit name');
    // Check editing from a fresh page so pending resize and search scrolls cannot dismiss the menu.
    await page.goto(TEST_ORIGIN + '/index.html?webgl=1');
    await page.locator('#sidebar .app-menu summary').press('Enter');
    await page.locator('.app-menu-popover.floating-popover [data-action="enterEdit"]').press('Enter');
    await page.locator(row).press('Enter');
    await waitForPrefix(page, inspectorPrefix, true);
    await waitForPrefix(page, row + ' + .exhibit-label .exhibit-name-prefix', true);
    assert(await page.locator('#inspector [data-action="renameExhibit"]').isVisible());
    assert.equal(await page.locator('#inspector h1').textContent(), name);
    assert.deepEqual(audit.errors, []);
    assert.deepEqual(audit.blockedWrites, []);
});

test('Shift-click adds the exhibits in a collapsed area in both modes', { timeout: 60000 }, async t => {
    const { installation, audit, page } = await openExhibitPage(t, { width: 1440, height: 1000 });
    const names = ['Showroom - Model A', 'Showroom - Model B', 'Showroom - Brochure', 'Another exhibit'];
    for (const name of names) await mkdir(path.join(installation.root, 'Exponate', name));
    await page.goto(TEST_ORIGIN + '/index.html?webgl=1');
    const heading = page.locator('[data-exhibit-group="showroom"] summary');
    const pressed = () => page.locator('#exhibit-list [data-select][aria-pressed=true]').evaluateAll(rows => rows.map(row => row.dataset.select).sort());
    const other = page.locator(`[data-select=${JSON.stringify(names[3])}]`);

    await other.click();
    await heading.click();
    assert.equal(await heading.evaluate(summary => summary.parentElement.open), false);
    assert.deepEqual(await pressed(), [names[3]]);
    await heading.click({ modifiers: ['Shift'] });
    assert.equal(await heading.evaluate(summary => summary.parentElement.open), true);
    assert.deepEqual(await pressed(), [...names].sort());
    await heading.click({ modifiers: ['Shift'] });
    assert.deepEqual(await pressed(), [...names].sort());

    await other.click();
    await page.locator('#sidebar .app-menu summary').press('Enter');
    await page.locator('.app-menu-popover.floating-popover [data-action="enterEdit"]').press('Enter');
    await page.locator('#search').fill('Showroom - Model');
    await heading.click({ modifiers: ['Shift'] });
    assert.deepEqual(await pressed(), names.slice(0, 2));
    await page.locator('#search').fill('');
    assert.deepEqual(await pressed(), [names[3], ...names.slice(0, 2)]);
    assert.equal(await page.locator('#inspector .selection-panel').count(), 1);
    assert.deepEqual(audit.errors, []);
});
