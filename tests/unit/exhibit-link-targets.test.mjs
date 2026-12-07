import test from 'node:test';
import assert from 'node:assert/strict';
import { exhibitLinks } from '../../frontend/js/exhibit-link-targets.js';

const record = (id, stableId, floorId = '0', targets = []) => ({
    id, stableId, floorId, models: floorId ? [{}] : [], linkedExhibits: targets.map(targetId => ({ targetId })),
    links: [], notes: []
});

test('map relationships resolve stable IDs on the current floor and ignore ordinary links', () => {
    const source = record('Source', 'a', '0', ['b', 'c', 'd', 'removed', 'a']);
    source.links.push({ url: 'http://localhost/spin/?exhibit=Unrelated' });
    source.notes.push({ body: '[Manual](http://localhost/spin/?exhibit=Unrelated)' });
    const data = { exhibits: [source, record('Renamed destination', 'b'), record('Other floor', 'c', '5'),
        record('Unplaced', 'd', null), record('Unrelated', 'e')] };
    assert.deepEqual(exhibitLinks(data, ['Source'], '0'), [{ source: 'Source', target: 'Renamed destination' }]);
    assert.deepEqual(exhibitLinks(data, ['Source', 'Renamed destination'], '0'), []);
    assert.deepEqual(exhibitLinks(data, ['Source'], '5'), []);
    assert.deepEqual(exhibitLinks(data, [], '0'), []);
});
