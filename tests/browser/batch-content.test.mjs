import assert from 'node:assert/strict';
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { before, after, test } from 'node:test';
import { chromium } from 'playwright';
import { serveInstallation, syntheticInstallation } from '../fixtures/synthetic-installation.mjs';

const output = new URL('../artifacts/browser/', import.meta.url);
const testPhoto = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a0ioAAAAASUVORK5CYII=', 'base64');
let installation, server, origin, browser;

before(async () => {
    installation = await syntheticInstallation();
    const first = installation.fixture.exhibits.find(record => record.floor_id === installation.fixture.home_floor);
    const exhibit = path.join(installation.root, 'Exponate', first.id);
    const links = path.join(exhibit, 'Links');
    await mkdir(path.join(exhibit, 'Photos'));
    await writeFile(path.join(exhibit, 'Posts', 'Editor 11_11_2026 12.00.md'), '![Test photo](../Photos/Test%20photo%20%26%20panel.png)\n');
    for (const [title, url, description = ''] of [
        ['Visual documentation', 'https://example.invalid/first-manual'],
        ['Warranty', 'HTTPS://example.invalid/warranty', 'Replacement parts'],
        ['Training', 'https://example.invalid/training'],
        ['Local checklist', 'file:///C:/checklist.pdf'],
        ['Service contact', 'mailto:service@example.invalid'],
        ['Spreadsheet', 'ms-excel:ofe%7Cu%7Chttps://example.invalid/sheet.xlsx'],
        ['Network archive', 'smb://files.example.invalid/archive']
    ]) await writeFile(path.join(links, `${title}.url`), `[InternetShortcut]\r\nURL=${url}\r\nComment=${description}\r\n`);
    await mkdir(output, { recursive: true });
    server = await serveInstallation(installation);
    origin = server.origin;
    browser = await chromium.launch({
        args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--force-color-profile=srgb'],
        ...(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : {})
    });
    const fixturePage = await browser.newPage();
    try {
        const png = await fixturePage.evaluate(() => {
            const canvas = document.createElement('canvas');
            canvas.width = 1200;
            canvas.height = 2400;
            const paint = canvas.getContext('2d');
            paint.fillStyle = '#224466';
            paint.fillRect(0, 0, canvas.width, canvas.height);
            return canvas.toDataURL('image/png').split(',')[1];
        });
        await writeFile(path.join(exhibit, 'Photos', 'Test photo & panel.png'), Buffer.from(png, 'base64'));
    } finally {
        await fixturePage.close();
    }
}, { timeout: 20000 });

after(async () => {
    try {
        await browser?.close();
    } finally {
        await server?.stop();
        await installation?.cleanup();
    }
}, { timeout: 45_000 });

test('each added exhibit slides in once the service inspector is stacked', async () => {
    const context = await browser.newContext({ viewport: { width: 1440, height: 1000 }, reducedMotion: 'no-preference' });
    try {
        await context.addInitScript(() => {
            window.inspectorEntries = [];
            const animate = Element.prototype.animate;
            Element.prototype.animate = function (...args) {
                const animation = animate.apply(this, args);
                if (this.id === 'inspector') window.inspectorEntries.push(animation);
                return animation;
            };
        });
        const page = await context.newPage();
        await page.goto(`${origin}/index.html?webgl=1`);
        const exhibits = page.locator('[data-select]');
        await exhibits.nth(0).click();
        await exhibits.nth(1).press('Shift+Enter');
        await page.waitForFunction(() => window.inspectorEntries.filter(animation => animation.id === 'inspector-spring').length === 2);
        await exhibits.nth(2).press('Shift+Enter');
        await page.waitForFunction(() => window.inspectorEntries.filter(animation => animation.id === 'inspector-spring').length === 3);
        assert.equal(await page.locator('#inspector .selection-tags .exhibit-tag').count(), 3);
    } finally {
        await context.close();
    }
});

test('inline post correction keeps photo styling and published photos open centered', async () => {
    const context = await browser.newContext({ viewport: { width: 1440, height: 1000 }, reducedMotion: 'reduce' });
    try {
        await context.addInitScript(() => localStorage.setItem('hub-language', 'en'));
        const exhibit = installation.fixture.exhibits.find(record => record.floor_id === installation.fixture.home_floor);
        const page = await context.newPage();
        await page.goto(origin + '/index.html?' + new URLSearchParams({ webgl: '1', exhibit: exhibit.id }));
        const post = page.locator('.note').first();
        const publishedPhoto = post.getByRole('img', { name: 'Test photo' });
        await publishedPhoto.scrollIntoViewIfNeeded();
        const photoLayout = image => image.evaluate(async element => {
            await element.decode();
            const { width, height } = element.getBoundingClientRect();
            const { borderRadius, objectFit } = getComputedStyle(element);
            return { width, height, borderRadius, objectFit, available: element.closest('.note-body').clientWidth };
        });
        const publishedLayout = await photoLayout(publishedPhoto);
        assert.ok(Math.abs(publishedLayout.width - publishedLayout.available) <= 1);
        assert.equal(publishedLayout.height, 300);
        await post.locator('.note-options summary').click();
        await page.locator('[data-correct]:visible').click();
        const form = page.locator('#inspector-content > #composer-slot #note-form');
        await form.waitFor();
        const editorLayout = await photoLayout(form.getByRole('img', { name: 'Test photo' }));
        assert.ok(Math.abs(editorLayout.width - editorLayout.available) <= 1);
        assert.equal(editorLayout.height, publishedLayout.height);
        assert.equal(editorLayout.borderRadius, publishedLayout.borderRadius);
        assert.equal(editorLayout.objectFit, 'contain');
        assert.equal(await form.locator('#note-editor.is-empty').count(), 0);
        assert.deepEqual(await form.locator('[data-format]').evaluateAll(buttons => buttons.map(button => button.dataset.format)),
            ['bold', 'italic', 'heading', 'list', 'link']);
        assert.deepEqual(await form.locator('.correction-actions button').allTextContents(), ['Cancel', 'Save']);
        assert.equal(await form.locator('.composer-secondary, [data-action=backToNote]').count(), 0);
        await form.getByRole('button', { name: 'Cancel' }).click();
        await post.waitFor();
        assert.equal(await page.locator('.note-correction-form').count(), 0);

        const opening = page.waitForEvent('popup');
        await publishedPhoto.click();
        const viewer = await opening;
        const photo = viewer.getByRole('img', { name: 'Test photo & panel.png' });
        for (const viewport of [{ width: 1440, height: 1000 }, { width: 390, height: 700 }]) {
            await viewer.setViewportSize(viewport);
            const rect = await photo.evaluate(async element => {
                await element.decode();
                const { width, height, x, y } = element.getBoundingClientRect();
                return { width, height, x, y };
            });
            assert.ok(Math.abs(rect.width / rect.height - 0.5) < 0.01, 'The viewer preserves the aspect ratio');
            assert.ok(rect.width <= viewport.width && rect.height <= viewport.height, 'The photo fits the viewport');
            assert.ok(Math.abs(rect.x + rect.width / 2 - viewport.width / 2) <= 1, 'The photo is centered horizontally');
            assert.ok(Math.abs(rect.y + rect.height / 2 - viewport.height / 2) <= 1, 'The photo is centered vertically');
        }
    } finally {
        await context.close();
    }
});

test('documentation groups by scheme and keeps search and inline edits usable', async () => {
    const context = await browser.newContext({ viewport: { width: 1440, height: 1000 }, reducedMotion: 'reduce' });
    try {
        await context.addInitScript(() => localStorage.setItem('hub-language', 'en'));
        const exhibit = installation.fixture.exhibits.find(record => record.floor_id === installation.fixture.home_floor);
        const page = await context.newPage();
        await page.goto(origin + '/index.html?' + new URLSearchParams({ webgl: '1', exhibit: exhibit.id }));
        const documentation = page.getByRole('tab', { name: 'Documentation' });
        await documentation.click();
        const groups = page.locator('#link-results > details');
        const group = scheme => page.locator(`#link-results [data-link-scheme="${scheme}"]`);
        const heading = scheme => group(scheme).locator('summary').first();
        const titles = scheme => group(scheme).locator('.document-title').allTextContents();
        const title = (scheme, name) => group(scheme).getByText(name, { exact: true });
        const search = page.getByRole('searchbox', { name: 'Search links' });
        assert.deepEqual(await groups.locator('.link-group-label').allTextContents(),
            ['file', 'https', 'mailto', 'ms-excel', 'smb']);
        assert.deepEqual(await titles('https'), ['Training', 'Visual documentation', 'Warranty']);
        assert.deepEqual(await titles('ms-excel'), ['Spreadsheet']);

        for (const width of [1440, 820, 390]) {
            await page.setViewportSize({ width, height: 1000 });
            if (width <= 860 && await page.locator('body').getAttribute('data-view') !== 'detail') {
                await page.locator('[data-action="view:detail"]').click();
            }
            await heading('https').waitFor();
            const offsets = await heading('https').evaluate(summary => {
                const header = summary.getBoundingClientRect();
                const chevron = summary.querySelector('.disclosure-icon').getBoundingClientRect();
                const count = summary.querySelector('.link-group-count').getBoundingClientRect();
                const card = summary.parentElement.querySelector('.link-card').getBoundingClientRect();
                return {
                    cardWidth: card.width,
                    headerLeft: header.left - card.left,
                    headerRight: header.right - card.right,
                    chevronLeft: chevron.left - card.left,
                    countRight: count.right - card.right
                };
            });
            assert.ok(offsets.cardWidth > 0, `The card is visible at ${width}px`);
            for (const edge of ['headerLeft', 'headerRight', 'chevronLeft', 'countRight']) {
                assert.ok(Math.abs(offsets[edge]) < 1, `Section ${edge} at ${width}px: ${offsets[edge]}`);
            }
        }
        await page.setViewportSize({ width: 1440, height: 1000 });

        await heading('https').press('Enter');
        assert.equal(await title('https', 'Warranty').isHidden(), true);
        await search.fill('replacement parts');
        assert.equal(await groups.filter({ visible: true }).count(), 1);
        assert.equal(await title('https', 'Warranty').isVisible(), true);
        assert.equal(await title('https', 'Training').isHidden(), true);
        assert.equal(await heading('https').locator('.link-group-count').textContent(), '1');
        await search.fill('no matching text');
        await page.getByText('No matching links.').waitFor();
        await search.clear();
        await documentation.press('ArrowLeft');
        await page.getByRole('tab', { name: 'Posts' }).press('ArrowRight');
        assert.equal(await title('https', 'Warranty').isHidden(), true);
        assert.equal(await heading('https').locator('.link-group-count').textContent(), '3');

        await heading('file').click();
        await heading('https').click();
        const warranty = group('https').locator('.link-card').filter({ hasText: 'Warranty' });
        await warranty.locator('.note-options summary').click();
        await page.getByRole('button', { name: 'Edit', exact: true }).click();
        const form = group('https').locator('#link-form');
        await form.getByRole('textbox', { name: 'URL' }).fill('file:///C:/warranty.pdf');
        await form.getByRole('button', { name: 'Save' }).click();
        await title('file', 'Warranty').waitFor();
        assert.deepEqual(await titles('https'), ['Training', 'Visual documentation']);
        assert.deepEqual(await titles('file'), ['Local checklist', 'Warranty']);
    } finally {
        await context.close();
    }
});

test('documentation explains how to fix titles and addresses and keeps the draft after errors', async () => {
    const context = await browser.newContext({ viewport: { width: 1440, height: 1000 }, reducedMotion: 'reduce' });
    try {
        await context.addInitScript(() => localStorage.setItem('hub-language', 'en'));
        const exhibit = installation.fixture.exhibits.find(record => record.floor_id === installation.fixture.home_floor);
        const page = await context.newPage();
        await page.goto(origin + '/index.html?' + new URLSearchParams({ webgl: '1', exhibit: exhibit.id }));
        await page.getByRole('tab', { name: 'Documentation' }).click();
        const form = page.locator('#link-form');
        const title = form.locator('#link-title');
        const url = form.locator('#link-url');
        const submit = form.getByRole('button', { name: 'Save', exact: true });
        await title.fill('Service/Manual');
        await submit.click();
        await form.getByText('Remove these characters from the name:', { exact: false }).waitFor();
        assert.equal(await title.inputValue(), 'Service/Manual');
        assert.equal(await title.getAttribute('aria-invalid'), 'true');

        await title.fill('Service Manual');
        await submit.click();
        await form.getByText('Enter the link address, for example https://example.org.').waitFor();
        assert.equal(await url.getAttribute('aria-invalid'), 'true');

        await url.fill('https://user@example.invalid/manual');
        await submit.click();
        await form.getByText('Remove the username and password from the link address.').waitFor();

        await page.route(origin + '/api.php', route => route.request().method() === 'POST'
            ? route.fulfill({ status: 413, contentType: 'text/html', body: '<p>Request Entity Too Large</p>' })
            : route.continue());
        await url.fill('https://example.invalid/manual');
        await submit.click();
        await form.getByText('The request is too large. Remove attachments or save fewer changes at once.').waitFor();
        assert.equal(await title.inputValue(), 'Service Manual');
        assert.equal(await url.inputValue(), 'https://example.invalid/manual');
    } finally {
        await context.close();
    }
});

for (const [name, viewport] of [
    ['desktop', { width: 1440, height: 1000 }],
    ['mobile', { width: 390, height: 844 }]
]) {
    test(`${name}: batch posts and links from the service view`, { timeout: 120000 }, async () => {
        const mobile = name === 'mobile';
        const context = await browser.newContext({ viewport, hasTouch: mobile, locale: 'en-GB', reducedMotion: 'reduce' });
        await context.addInitScript(() => {
            localStorage.setItem('hub-language', 'en');
            Object.defineProperty(navigator, 'clipboard', { value: { writeText: async value => { window.copiedLink = value; } } });
        });
        const page = await context.newPage();
        const errors = [];
        page.on('pageerror', error => errors.push(error.message));
        const floor = installation.fixture.home_floor;
        const first = installation.fixture.exhibits.find(record => record.floor_id === floor);
        const second = installation.fixture.exhibits.find(record => record.floor_id !== floor);
        const row = record => page.locator('[data-select=' + JSON.stringify(record.id) + ']');
        const list = page.locator('[data-action="view:list"]'), detail = page.locator('[data-action="view:detail"]');
        const title = page.locator('#inspector .inspector-header h1');
        const body = `Shared maintenance post (${name})`;
        const linkTitle = `Shared maintenance guide (${name})`;
        const note = page.locator('#note-body');
        const selected = page.locator('[data-select][aria-pressed="true"]');
        const tags = page.locator('#inspector .selection-tags .exhibit-tag');
        const panel = page.locator('#inspector-content');
        const posts = panel.locator('.note');
        const links = panel.locator('.link-card');
        const postsTab = page.getByRole('tab', { name: 'Posts' });
        const documentationTab = page.getByRole('tab', { name: 'Documentation' });
        const recipients = [first.id, second.id].sort();
        try {
            await page.goto(`${origin}/index.html?webgl=1&floor=${floor}`);
            if (mobile) {
                assert.equal(await page.getByRole('button', { name: 'Select multiple exhibits' }).count(), 0);
                await row(first).tap();
                await page.waitForFunction(() => document.body.dataset.view === 'detail');
                await list.tap();
                await row(second).press('Shift+Enter');
                assert.match(await detail.textContent(), /2 selected/);
                await detail.tap();
            } else {
                await row(first).click();
                await row(second).press('Shift+Enter');
            }
            assert.equal(await selected.count(), 2);
            assert.equal(await page.locator('#exhibit-list .content-selection-mark').count(), 0);
            assert.equal(await title.textContent(), '2 exhibits selected');
            assert.deepEqual((await tags.allTextContents()).sort(), recipients);
            assert.equal(await page.locator('#editbar').isHidden(), true);
            assert.deepEqual(await page.getByRole('tab').allTextContents(), ['Posts', 'Documentation']);
            assert.equal(await postsTab.getAttribute('aria-selected'), 'true');
            const fixturePosts = posts.filter({ hasText: 'Deterministic visual fixture' });
            assert.deepEqual((await fixturePosts.locator('.exhibit-tag').allTextContents()).sort(), recipients);
            await page.screenshot({ path: new URL(`${name}-batch-content.png`, output).pathname });

            await postsTab.press('ArrowRight');
            assert.equal(await documentationTab.getAttribute('aria-selected'), 'true');
            const fixtureLinks = links.filter({ hasText: 'Visual documentation' });
            assert.deepEqual((await fixtureLinks.locator('.exhibit-tag').allTextContents()).sort(), recipients);
            const sourceLink = fixtureLinks.filter({ hasText: 'https://example.invalid/first-manual' });
            const heading = panel.locator('[data-link-scheme="https"] > summary');
            if (mobile) await heading.tap();
            else await heading.click();
            assert.equal(await sourceLink.isHidden(), true);
            if (mobile) await heading.tap();
            else await heading.click();
            await sourceLink.getByRole('button', { name: 'Copy URL: Visual documentation' }).click();
            assert.equal(await page.evaluate(() => window.copiedLink), 'https://example.invalid/first-manual');

            await documentationTab.press('ArrowLeft');
            await note.fill(body);
            await page.locator('#note-image').setInputFiles({ name: 'synthetic.png', mimeType: 'image/png',
                buffer: testPhoto });
            await page.locator('.attachments img').waitFor();
            if (mobile) {
                await list.tap();
                await row(first).tap();
                await page.waitForFunction(() => document.body.dataset.view === 'detail');
                await list.tap();
                assert.equal(await selected.count(), 1);
                await row(second).press('Shift+Enter');
                await detail.tap();
            } else {
                await row(first).click();
                assert.equal(await selected.count(), 1);
                assert.equal(await title.textContent(), first.id);
                await row(second).click({ modifiers: ['Shift'] });
            }
            assert.equal(await note.textContent(), body, 'The draft follows its recipients');
            assert.equal(await page.locator('.attachments img').count(), 1);
            await page.getByRole('button', { name: 'Post to all' }).click();
            if (!mobile) {
                await page.locator('#note-signature').fill('Batch.Tester.');
                await page.locator('[data-action=confirmNote]').click();
                await page.locator('#note-form').getByText('Remove the period at the start or end of the name.').waitFor();
                assert.equal(await note.textContent(), body);
            }
            await page.locator('#note-signature').fill('Batch Tester');
            await page.locator('[data-action=confirmNote]').click();
            await page.locator('#notice').getByText('Saved to 2 exhibits').waitFor();
            const dates = await posts.locator('time[datetime]').evaluateAll(times => times.map(time => time.dateTime));
            assert.deepEqual(dates, [...dates].sort().reverse(), 'Posts from all selected exhibits share chronological order');
            const published = posts.filter({ hasText: body });
            const photoSources = await published.evaluateAll(cards => cards.map(card => [
                card.querySelector('.exhibit-tag').textContent,
                new URL(card.querySelector('.note-body img').src).searchParams.get('exhibitId')
            ]));
            assert.deepEqual(photoSources.sort(), recipients.map(id => [id, id]), 'Photos use the source exhibit folder');
            for (const image of await published.locator('.note-body img').all()) {
                await image.scrollIntoViewIfNeeded();
                await image.evaluate(photo => photo.decode());
            }

            await documentationTab.click();
            await page.locator('#link-title').fill(linkTitle);
            await page.locator('#link-url').fill('example.org/batch-manual');
            await page.locator('#link-description').fill('Shared guide');
            const saved = page.waitForResponse(response => response.url() === `${origin}/api.php` && response.request().method() === 'POST');
            await page.getByRole('button', { name: 'Add to all' }).click();
            assert.equal((await saved).status(), 200);
            await page.waitForFunction(() => document.querySelector('#link-title')?.value === '');
            for (const group of await panel.locator('.link-group').all()) {
                const titles = await group.locator('.document-title').allTextContents();
                assert.deepEqual(titles, [...titles].sort(), 'Documentation links are alphabetical within each scheme');
            }
            assert.deepEqual((await links.filter({ hasText: linkTitle }).locator('.exhibit-tag').allTextContents()).sort(), recipients);
            await page.screenshot({ path: new URL(`${name}-batch-documentation.png`, output).pathname });

            const snapshot = await (await fetch(`${origin}/api.php`)).json();
            for (const record of snapshot.exhibits) {
                const count = [first.id, second.id].includes(record.id) ? 1 : 0;
                const posts = record.notes.filter(post => post.body.startsWith(body));
                const links = record.links.filter(link => link.title === linkTitle);
                assert.equal(posts.length, count, record.id);
                assert.equal(links.length, count, record.id);
                if (count) {
                    assert.match(posts[0].body, /\.\.\/Photos\//);
                    assert.equal(posts[0].author, 'Batch Tester');
                    assert.equal(links[0].url, 'http://example.org/batch-manual');
                }
            }
            await page.getByRole('button', { name: 'Clear selection' }).click();
            assert.equal(await selected.count(), 0);
            if (!mobile) {
                await page.locator('.app-menu summary').click();
                await page.locator('[data-action="enterEdit"]').click();
                await row(first).click();
                await row(second).press('Shift+Enter');
                assert.equal(await title.textContent(), '2 exhibits selected');
                assert.deepEqual((await tags.allTextContents()).sort(), recipients);
                assert.equal(await page.locator('#structure-form').isVisible(), true);
                await page.screenshot({ path: new URL('desktop-batch-edit.png', output).pathname });
            }
            assert.deepEqual(errors, []);
        } catch (error) {
            await page.screenshot({ path: new URL(`${name}-batch-failure.png`, output).pathname }).catch(() => {});
            throw error;
        } finally {
            await context.close();
        }
    });
}

test('linked exhibits can be added, edited and removed inline from Documentation', { timeout: 60000 }, async () => {
    const source = 'Relationship test source';
    const destination = 'Gallery - Relationship test destination';
    const alternate = 'Relationship test alternate';
    for (const name of [source, destination, alternate]) await mkdir(path.join(installation.root, 'Exponate', name));
    const context = await browser.newContext({ viewport: { width: 1440, height: 1000 }, reducedMotion: 'reduce' });
    try {
        await context.addInitScript(() => localStorage.setItem('hub-language', 'en'));
        const page = await context.newPage();
        await page.goto(origin + '/index.html?webgl=1');
        await page.locator('#exhibit-list [data-select=' + JSON.stringify(source) + ']').click();
        await page.getByRole('tab', { name: 'Documentation' }).click();
        const section = page.locator('.linked-exhibits');
        const heading = section.getByRole('button', { name: 'Linked exhibits', exact: true });
        const chevron = heading.locator('.disclosure-icon');
        const add = section.getByRole('button', { name: 'Add linked exhibit' });
        const form = section.locator('#linked-exhibit-form');
        const card = section.locator('.link-card');
        const title = card.locator('.document-title');
        const choose = async name => {
            await form.getByRole('combobox', { name: 'Choose an exhibit' }).click();
            await page.getByRole('option', { name, exact: true }).click();
        };
        assert.equal(await chevron.count(), 0);
        await heading.click();
        assert.equal(await heading.getAttribute('aria-expanded'), 'false');
        assert.equal(await add.isVisible(), true);
        await add.click();
        assert.equal(await heading.getAttribute('aria-expanded'), 'true');
        assert.equal(await chevron.count(), 0);
        assert.equal(await page.locator('#link-title').isHidden(), true);
        assert.equal(await form.locator('#link-title, #link-url').count(), 0);
        await choose(destination);
        await form.getByRole('textbox', { name: 'Description' }).fill('Service instructions');
        await form.getByRole('button', { name: 'Save' }).click();
        await title.getByText(destination, { exact: true }).waitFor();
        assert.equal(await chevron.isVisible(), true);
        assert.equal(await page.locator('#link-title').isVisible(), true);
        assert.equal(await card.locator('.document-url').textContent(), 'Gallery');
        assert.equal(await card.locator('a, [data-copy]').count(), 0);
        assert.equal(await card.locator('p').textContent(), 'Service instructions');
        const open = card.getByRole('button', { name: destination + ' Gallery', exact: true });
        assert.equal(await open.locator('.lucide-arrow-up-right').count(), 1);
        await open.press('Enter');
        await page.locator('#inspector').getByRole('heading', { name: destination, exact: true }).waitFor();
        await page.waitForURL(url => url.searchParams.get('exhibit') === destination);
        await page.waitForFunction(() => document.activeElement?.id === 'tab-documentation');
        assert.deepEqual(await page.locator('#exhibit-list [aria-pressed="true"]').evaluateAll(rows => rows.map(row => row.dataset.select)), [destination]);
        await page.locator('#exhibit-list [data-select=' + JSON.stringify(source) + ']').click();
        await card.locator('.note-options summary').click();
        await page.getByRole('button', { name: 'Edit', exact: true }).click();
        assert.equal(await form.getByRole('textbox', { name: 'Description' }).inputValue(), 'Service instructions');
        await choose(alternate);
        await form.getByRole('textbox', { name: 'Description' }).fill('');
        await form.getByRole('button', { name: 'Save' }).click();
        await title.getByText(alternate, { exact: true }).waitFor();
        assert.equal(await card.locator('.document-url').textContent(), 'No floor');
        await card.getByRole('button', { name: 'Remove: ' + alternate }).click();
        await page.getByRole('dialog').getByRole('button', { name: 'Remove', exact: true }).click();
        await card.waitFor({ state: 'detached' });
        assert.equal(await chevron.count(), 0);
        assert.equal(await add.isVisible(), true);
    } finally {
        await context.close();
    }
});

test('tapping a linked exhibit on mobile switches floors and keeps the inspector open', async () => {
    const source = 'Mobile relationship source';
    const floor = installation.fixture.home_floor;
    const target = installation.fixture.exhibits.find(record => record.floor_id !== floor);
    const stableId = 'a'.repeat(32);
    const targetFile = path.join(installation.root, 'Exponate', target.id, '.exhibit.json');
    const metadata = JSON.parse(await readFile(targetFile, 'utf8'));
    await writeFile(targetFile, JSON.stringify({ ...metadata, id: stableId }));
    const sourceFolder = path.join(installation.root, 'Exponate', source);
    await mkdir(sourceFolder);
    await writeFile(path.join(sourceFolder, '.exhibit.json'), JSON.stringify({
        floor: Number(floor),
        linkedExhibits: [{ targetId: stableId }, { targetId: 'f'.repeat(32) }]
    }));

    const context = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, reducedMotion: 'reduce' });
    try {
        await context.addInitScript(() => localStorage.setItem('hub-language', 'en'));
        const page = await context.newPage();
        await page.goto(`${origin}/index.html?webgl=1&floor=${floor}`);
        await page.locator('#exhibit-list [data-select=' + JSON.stringify(source) + ']').tap();
        await page.getByRole('tab', { name: 'Documentation' }).tap();
        const inspector = page.locator('#inspector');
        const unavailable = inspector.locator('.link-card').filter({ hasText: 'Exhibit unavailable' });
        assert.equal(await unavailable.locator('.document-open').isVisible(), true);
        assert.equal(await unavailable.locator('button.document-open, a.document-open').count(), 0);
        await inspector.locator('[data-open-exhibit=' + JSON.stringify(target.id) + ']').tap();
        await inspector.getByRole('heading', { name: target.id, exact: true }).waitFor();
        await page.waitForURL(url => url.searchParams.get('exhibit') === target.id && url.searchParams.get('floor') === target.floor_id);
        assert.equal(await page.locator('body').getAttribute('data-view'), 'detail');
    } finally {
        await context.close();
    }
});

test('the exhibit picker searches and ranks targets while regular links stay available above it', { timeout: 90000 }, async () => {
    const source = 'Picker test source';
    const mostLinked = 'Zoology - Quartz display';
    const nextLinked = 'Gallery - Silver display';
    const names = [source, mostLinked, nextLinked, 'Picker test referrer one', 'Picker test referrer two'];
    const id = index => String(index + 1).padStart(32, '0');
    const incoming = [[], [], [], [1, 2], [1]];
    for (const [index, name] of names.entries()) {
        const folder = path.join(installation.root, 'Exponate', name);
        await mkdir(folder);
        await writeFile(path.join(folder, '.exhibit.json'), JSON.stringify({
            id: id(index),
            linkedExhibits: incoming[index].map(target => ({ targetId: id(target) }))
        }));
    }
    const links = path.join(installation.root, 'Exponate', source, 'Links');
    await mkdir(links);
    await writeFile(path.join(links, 'Manual.url'), '[InternetShortcut]\r\nURL=https://example.invalid/manual\r\n');

    const context = await browser.newContext({ viewport: { width: 1440, height: 1000 }, reducedMotion: 'reduce' });
    try {
        await context.addInitScript(() => localStorage.setItem('hub-language', 'en'));
        const page = await context.newPage();
        const openDocumentation = async () => {
            await page.locator('#exhibit-list [data-select=' + JSON.stringify(source) + ']').click();
            await page.getByRole('tab', { name: 'Documentation' }).click();
        };
        await page.goto(origin + '/index.html?webgl=1');
        await openDocumentation();
        const ordinary = page.locator('#link-form');
        const linked = page.locator('.linked-exhibits');
        const form = linked.locator('#linked-exhibit-form');
        const linkedTitle = linked.locator('.document-title').getByText(mostLinked, { exact: true });
        await linked.getByRole('button', { name: 'Add linked exhibit' }).click();
        assert.equal(await page.locator('#link-results > :last-child').getAttribute('class'), 'linked-exhibits');
        assert.equal(await ordinary.locator('#link-title').isVisible(), true);

        const picker = form.getByRole('combobox', { name: 'Choose an exhibit' });
        await picker.press('ArrowDown');
        const menu = page.locator('.searchable-selection-menu');
        const search = menu.getByRole('searchbox', { name: 'Search exhibits' });
        assert.equal(await search.evaluate(input => input === document.activeElement), true);
        assert.equal(await menu.getByRole('option').nth(0).getAttribute('aria-selected'), 'false');
        assert.equal(await menu.getByRole('option').nth(0).textContent().then(text => text.trim()), mostLinked);
        assert.equal(await menu.getByRole('option').nth(1).textContent().then(text => text.trim()), nextLinked);
        await search.fill('no matching fixture');
        await menu.getByRole('status').waitFor();
        assert.equal(await menu.getByRole('option').count(), 0);
        await search.fill('QUARTZ');
        assert.equal(await menu.getByRole('option').count(), 1);
        await search.press('ArrowDown');
        await page.keyboard.press('Enter');
        assert.equal(await picker.textContent().then(text => text.trim()), mostLinked);
        await form.getByRole('textbox', { name: 'Description' }).fill('Related equipment');
        await ordinary.getByRole('textbox', { name: 'Title' }).fill('Separate draft');
        await ordinary.getByRole('textbox', { name: 'URL' }).fill('https://example.invalid/draft');

        await page.reload();
        await openDocumentation();
        assert.equal(await form.getByRole('textbox', { name: 'Description' }).inputValue(), 'Related equipment');
        assert.equal(await ordinary.getByRole('textbox', { name: 'Title' }).inputValue(), 'Separate draft');
        await form.getByRole('button', { name: 'Save' }).click();
        await linkedTitle.waitFor();
        assert.equal(await ordinary.getByRole('textbox', { name: 'URL' }).inputValue(), 'https://example.invalid/draft');
        await ordinary.getByRole('button', { name: 'Save' }).click();
        await page.getByText('Separate draft', { exact: true }).waitFor();
        assert.equal(await linkedTitle.isVisible(), true);
        assert.equal(await page.locator('#link-results > :last-child').getAttribute('class'), 'linked-exhibits');
    } finally {
        await context.close();
    }
});

test('properties stay above the link composer and can be edited and reordered in place', async () => {
    const context = await browser.newContext({ viewport: { width: 1440, height: 1000 }, reducedMotion: 'reduce' });
    try {
        await context.addInitScript(() => localStorage.setItem('hub-language', 'en'));
        const exhibit = installation.fixture.exhibits.find(record => record.floor_id === installation.fixture.home_floor);
        const file = path.join(installation.root, 'Exponate', exhibit.id, 'properties.json');
        const readProperties = async () => JSON.parse(await readFile(file, 'utf8'));
        const page = await context.newPage();
        await page.goto(origin + '/index.html?' + new URLSearchParams({ webgl: '1', exhibit: exhibit.id }));
        const documentation = page.getByRole('tab', { name: 'Documentation' });
        await documentation.click();
        const card = page.locator('#inspector-content > .properties-card:first-child');
        const add = card.getByRole('button', { name: 'Add property' });
        const toggle = card.getByRole('button', { name: 'Properties', exact: true });
        const names = card.getByRole('textbox', { name: 'Property', exact: true });
        const values = card.getByRole('textbox', { name: 'Value', exact: true });
        const save = async action => {
            const response = page.waitForResponse(item => item.request().method() === 'POST' &&
                item.request().postDataJSON().action === 'putProperties');
            await action();
            assert.equal((await response).ok(), true);
            await page.locator('.properties-card:not([inert])').waitFor();
        };

        await add.waitFor();
        assert.equal(await toggle.count(), 0);
        await page.locator('#link-title').click();
        await page.locator('#link-url').waitFor();
        await add.click();
        assert.equal(await names.first().evaluate(input => input === document.activeElement), true);
        assert.equal(await names.first().inputValue(), '');
        assert.equal(await values.first().inputValue(), '');
        assert.equal(await page.locator('dialog[open]').count(), 0);
        const firstName = names.first(), firstValue = values.first();
        assert.equal(await firstValue.isDisabled(), true);
        await firstName.fill('   ');
        assert.equal(await firstValue.isDisabled(), true);
        const nameBox = await firstName.boundingBox();
        const valueBox = await firstValue.boundingBox();
        const cardBox = await card.boundingBox();
        const cardInset = await page.locator('#link-results .link-card').first().evaluate(element =>
            parseFloat(getComputedStyle(element).paddingLeft));
        const columnSplit = (nameBox.x + nameBox.width + valueBox.x) / 2;
        assert.ok(Math.abs(nameBox.x - cardBox.x - cardInset) < 1, 'Rows share the documentation card inset');
        assert.ok(Math.abs(columnSplit - cardBox.x - cardBox.width / 2) < 1, 'The column split is centered');
        assert.equal(await firstName.evaluate(input => getComputedStyle(input).textAlign), 'right');
        assert.ok(nameBox.height < 30, 'Single-line fields fit in a compact row');
        assert.ok(valueBox.x - (nameBox.x + nameBox.width) < 2, 'The fields sit close together');
        assert.equal(await firstName.evaluate(input => getComputedStyle(input, '::placeholder').opacity), '0.55');
        assert.equal(await card.locator('[data-property-row]').first().evaluate(row => getComputedStyle(row).borderTopWidth), '0px');

        const longName = 'W'.repeat(32), longValue = 'M'.repeat(64);
        await firstName.fill(longName);
        assert.equal(await firstValue.isEnabled(), true);
        await firstValue.fill(longValue);
        assert.ok((await firstName.boundingBox()).height > nameBox.height, 'Long names wrap');
        assert.ok((await firstValue.boundingBox()).height > valueBox.height, 'Long values wrap');
        assert.equal(await firstName.inputValue(), longName);
        assert.equal(await firstValue.inputValue(), longValue);
        const firstGrip = card.locator('.property-grip').first();
        const gripOpacity = () => firstGrip.evaluate(button => getComputedStyle(button).opacity);
        await firstValue.hover();
        assert.equal(await gripOpacity(), '0', 'The grip stays hidden over a long name when hovering the value');
        const longRow = await card.locator('[data-property-row]').first().boundingBox();
        await page.mouse.move(longRow.x + 12, longRow.y + 3);
        assert.equal(await gripOpacity(), '1', 'Hovering near the grip in X reveals it from anywhere in the row');
        await firstValue.hover();
        assert.equal(await gripOpacity(), '0');

        const colon = name => name.evaluate(input => getComputedStyle(input.parentElement, '::before').content);
        await names.first().fill('serial');
        assert.equal(await colon(names.first()), '":"');
        assert.equal(await names.first().inputValue(), 'serial');
        await values.first().fill('AX-007');
        await save(() => documentation.focus());
        assert.deepEqual(await readProperties(), [{ name: 'Serial', value: 'AX-007' }]);
        assert.equal(await page.locator('#link-url').isVisible(), true);
        await toggle.press('Enter');
        assert.equal(await toggle.getAttribute('aria-expanded'), 'false');
        assert.equal(await values.first().isHidden(), true);
        await toggle.press('Enter');

        await names.first().clear();
        assert.equal(await values.first().isDisabled(), true);
        assert.equal(await values.first().inputValue(), '');
        await names.first().fill('Serial');
        assert.equal(await values.first().inputValue(), 'AX-007', 'Renaming can retain the draft value');
        await values.first().clear();
        await names.first().focus();
        assert.deepEqual(await readProperties(), [{ name: 'Serial', value: 'AX-007' }]);
        await values.first().fill('AX-009');
        await save(() => add.click());
        const updatedSerial = { name: 'Serial', value: 'AX-009' };
        assert.deepEqual(await readProperties(), [updatedSerial], 'One click on + saves the edited value');
        assert.equal(await names.nth(1).inputValue(), '');
        assert.equal(await values.nth(1).inputValue(), '');
        assert.equal(await names.nth(1).evaluate(input => input === document.activeElement), true);
        await names.nth(1).fill('Location:');
        assert.equal(await colon(names.nth(1)), 'none', 'A name containing a colon receives no suffix');
        await values.nth(1).fill('North');
        await save(() => values.nth(1).press('Enter'));
        const location = { name: 'Location:', value: 'North' };
        assert.deepEqual(await readProperties(), [updatedSerial, location]);
        assert.equal(await names.nth(2).inputValue(), '');
        assert.equal(await names.nth(2).evaluate(input => input === document.activeElement), true);

        await values.first().fill('AX-010');
        await save(() => values.first().press('Enter'));
        const serial = { name: 'Serial', value: 'AX-010' };
        assert.deepEqual(await readProperties(), [serial, location], 'The blank row remains a draft');
        assert.equal(await names.nth(1).inputValue(), '', 'Enter inserts the blank immediately below the edited row');
        assert.equal(await names.nth(1).evaluate(input => input === document.activeElement), true);
        assert.equal(await names.nth(2).inputValue(), 'Location:');

        const rows = card.locator('[data-property-row]');
        const dropIndicator = card.locator('.property-drop-indicator');
        await documentation.focus();
        await rows.nth(2).waitFor({ state: 'detached' });
        await add.click();
        await names.nth(2).fill('énergie');
        await values.nth(2).fill('120 W');
        await save(() => documentation.focus());
        const power = { name: 'Énergie', value: '120 W' };
        assert.deepEqual(await readProperties(), [serial, location, power]);
        const grip = rows.first().getByRole('button', { name: 'Reorder property Serial' });
        const opacity = () => grip.evaluate(node => getComputedStyle(node).opacity);
        await page.mouse.move(0, 0);
        assert.equal(await opacity(), '0');
        await values.first().hover();
        assert.equal(await opacity(), '1', 'Hovering the value field reveals the handle for the entire row');
        const gripFade = await grip.locator('.property-grip-background').evaluate(cover => getComputedStyle(cover).backgroundImage);
        assert.match(gripFade, /^linear-gradient\(to right, rgb\(255, 255, 255\) 28px, rgba\(255, 255, 255, 0\)\)$/);
        const source = await grip.boundingBox();
        const originRow = await rows.first().boundingBox();
        const target = await rows.nth(1).boundingBox();
        const lastRow = await rows.nth(2).boundingBox();
        const startY = source.y + source.height / 2;
        const endY = target.y + target.height - 2;
        await page.mouse.move(source.x + source.width / 2, startY);
        await page.mouse.down();
        const indicatorY = async () => {
            const line = await dropIndicator.boundingBox();
            return line.y + line.height / 2;
        };
        await page.mouse.move(target.x + 80, lastRow.y + lastRow.height - 2, { steps: 5 });
        assert.ok(Math.abs(await indicatorY() - (lastRow.y + lastRow.height)) < 1, 'The line marks a drop after the last row');
        await page.mouse.move(target.x + 80, endY, { steps: 5 });
        assert.ok(Math.abs(await indicatorY() - lastRow.y) < 1, 'The line marks the boundary between the two remaining rows');
        const dragged = await rows.first().boundingBox();
        assert.ok(Math.abs(dragged.x - originRow.x) < 1, 'The row does not follow horizontal motion');
        assert.ok(Math.abs(dragged.y - originRow.y - (endY - startY)) < 1, 'The row follows the cursor vertically');
        assert.equal(await rows.first().evaluate(row => getComputedStyle(row).opacity), '0.8');
        await page.mouse.up();
        assert.equal(await card.locator('.property-row-dragging').count(), 0);
        assert.equal(await dropIndicator.isHidden(), true);
        assert.equal(await names.first().inputValue(), 'Location:');
        await save(() => documentation.focus());
        assert.deepEqual(await readProperties(), [location, serial, power]);
        await rows.first().getByRole('button').press('ArrowDown');
        assert.equal(await names.first().inputValue(), 'Serial');
        await save(() => documentation.focus());
        assert.deepEqual(await readProperties(), [serial, location, power]);

        await values.first().clear();
        await names.nth(1).clear();
        await names.nth(2).clear();
        await save(() => documentation.focus());
        assert.deepEqual(await readProperties(), []);
        await toggle.waitFor({ state: 'detached' });
        await add.waitFor();
    } finally {
        await context.close();
    }
});

test('deleting a recently created exhibit with only properties requires confirmation', async () => {
    const exhibit = 'Properties only exhibit';
    const folder = path.join(installation.root, 'Exponate', exhibit);
    const context = await browser.newContext({ viewport: { width: 1440, height: 1000 }, reducedMotion: 'reduce' });
    await mkdir(folder);
    try {
        await writeFile(path.join(folder, '.exhibit.json'), JSON.stringify({ createdAt: new Date().toISOString() }));
        await writeFile(path.join(folder, 'properties.json'), JSON.stringify([{ name: 'Serial', value: 'AX-007' }]));
        await context.addInitScript(() => localStorage.setItem('hub-language', 'en'));
        const page = await context.newPage();
        await page.goto(origin + '/index.html?' + new URLSearchParams({ webgl: '1', exhibit }));
        await page.locator('#sidebar .app-menu summary').press('Enter');
        await page.locator('.app-menu-popover.floating-popover [data-action="enterEdit"]').press('Enter');

        const trash = page.locator('#sidebar [data-trash-exhibit=' + JSON.stringify(exhibit) + ']');
        await trash.click();
        const dialog = page.locator('dialog[open]');
        await dialog.getByText('Saving will permanently delete this exhibit and its entire folder, including all posts, photos, links and properties.').waitFor();
        await dialog.getByRole('button', { name: 'Cancel' }).click();
        await trash.waitFor();
        assert.equal(await dialog.count(), 0);
    } finally {
        await context.close();
        await rm(folder, { recursive: true });
    }
});
