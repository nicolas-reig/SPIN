import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { mkdir, writeFile } from 'node:fs/promises';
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

test('exhibit list preferences and desktop inspector width survive reload and tab close', { timeout: 60000 }, async t => {
    const { installation, audit, page } = await openExhibitPage(t, { width: 1440, height: 1000 });
    const exhibit = installation.fixture.exhibits.find(item => item.floor_id === installation.fixture.home_floor);
    const group = 'Archive - Test display';
    const folder = path.join(installation.root, 'Exponate', group);
    await mkdir(path.join(folder, 'Links'), { recursive: true });
    await writeFile(path.join(folder, '.exhibit.json'), JSON.stringify({ status: 'problem' }));
    await writeFile(path.join(folder, 'Links', 'Service manual.url'), '[InternetShortcut]\nURL=https://example.com/manual\n');
    const url = TEST_ORIGIN + '/index.html?' + new URLSearchParams({ webgl: '1', exhibit: exhibit.id });
    await page.goto(url);
    const heading = current => current.locator('[data-exhibit-group="archive"] summary');
    const open = current => heading(current).evaluate(summary => summary.parentElement.open);
    await heading(page).click();
    assert.equal(await open(page), false);

    await page.locator('.filter-menu summary').click();
    const selects = { scope: 'documentation', 'floor-filter': 'unplaced', 'group-filter': '"archive"', 'status-filter': 'problem' };
    for (const [id, value] of Object.entries(selects)) {
        await page.locator('#' + id).selectOption(value, { force: true });
    }
    await page.keyboard.press('Escape');
    await page.locator('#search').fill('service manual');
    assert.equal(await open(page), true);
    await heading(page).click();

    const resizer = page.locator('#resizer');
    const originalWidth = Number(await resizer.getAttribute('aria-valuenow'));
    await resizer.press('ArrowLeft');
    await page.waitForFunction(width => Number(document.querySelector('#resizer').getAttribute('aria-valuenow')) === width, originalWidth + 24);
    const check = async current => {
        await heading(current).waitFor();
        assert.equal(await open(current), false);
        assert.equal(await current.locator('#search').inputValue(), 'service manual');
        await current.locator('.filter-menu summary').click();
        for (const [id, value] of Object.entries(selects)) assert.equal(await current.locator('#' + id).inputValue(), value);
        await current.keyboard.press('Escape');
        assert.equal(await current.locator('#resizer').getAttribute('aria-valuenow'), String(originalWidth + 24));
    };
    await page.reload();
    await check(page);

    const context = page.context();
    await page.close();
    const reopened = await context.newPage();
    await reopened.goto(url);
    await check(reopened);
    await reopened.locator('.active-filters button').click();
    assert.equal(await open(reopened), false, 'clearing filters restores the unfiltered expansion preference');
    await reopened.reload();
    assert.equal(await reopened.locator('#search').inputValue(), '');
    assert.equal(await open(reopened), false);
    assert.deepEqual(audit.errors, []);
    assert.deepEqual(audit.blockedWrites, []);
});
