import assert from 'node:assert/strict';
import { test } from 'node:test';
import { submissionId } from '../../frontend/js/api.js';

test('content retries keep the request ID only for a valid, unchanged submission', () => {
    const previous = 'Shared documentation';
    const id = 'saved-request-id';
    assert.equal(submissionId(id, previous, previous), id);
    assert.notEqual(submissionId(id, previous, 'Updated documentation'), id);
    for (const missing of [undefined, null, '', 'bad id', 12345678]) {
        assert.match(submissionId(missing, previous, previous), /^[a-zA-Z0-9_-]{8,80}$/);
    }
});
