import test from 'node:test';
import assert from 'node:assert/strict';
import { exhibitLinks } from '../../frontend/js/exhibit-link-targets.js';

function record(id, floorId = '0', models = [{}]) {
    return { id, floorId, models, links: [], notes: [] };
}

test('a selected exhibit finds placed same-page targets in shortcuts and published Markdown', () => {
    const source = record('Source');
    source.links = [
        { url: 'http://localhost:8037/spin/index.html?floor=0&view=top&exhibit=A+B%2B%C3%A4' },
        { url: 'http://localhost:8037/spin/?exhibit=A+B%2B%C3%A4' },
        { url: 'http://localhost:8037/spin/?exhibit=Second&floor=5' },
        { url: 'http://localhost:8037/other/?exhibit=Second' },
        { url: 'http://localhost:9037/spin/?exhibit=Second' },
        { url: 'http://localhost:8037/spin/?exhibit=Missing' },
        { url: 'http://localhost:8037/spin/?exhibit=Empty' },
        { url: 'http://localhost:8037/spin/?exhibit=Upstairs' },
        { url: 'http://localhost:8037/spin/?exhibit=Source' }
    ];
    const local = 'http://localhost:8037/spin/?exhibit=Second';
    source.notes = [
        { body: `[Second][ref]\n\n[ref]: ${local}\n\n\`[Skipped](http://localhost:8037/spin/?exhibit=Code)\`` },
        { body: '[Deleted](http://localhost:8037/spin/?exhibit=Deleted)', deleted: {} }
    ];
    const data = {
        floors: [{ id: '0' }, { id: '5' }],
        exhibits: [source, ...['A B+ä', 'Second', 'Deleted', 'Code'].map(id => record(id)), record('Empty', '0', []), record('Upstairs', '5')]
    };
    assert.deepEqual(exhibitLinks(data, ['Source'], '0', 'http://localhost:8037/spin/?exhibit=Source'), [
        { source: 'Source', target: 'A B+ä' },
        { source: 'Source', target: 'Second' }
    ]);
    assert.deepEqual(exhibitLinks(data, ['Source', 'Second'], '0', 'http://localhost:8037/spin/index.html'), [
        { source: 'Source', target: 'A B+ä' }
    ]);
    assert.deepEqual(exhibitLinks(data, ['Source'], '5', 'http://localhost:8037/spin/'), []);
    assert.deepEqual(exhibitLinks(data, [], '0', 'http://localhost:8037/spin/'), []);
});
