<?php

declare(strict_types=1);

require __DIR__ . '/source-fixtures.php';

$root = testTemp('posts-directory');
try {
    $exhibits = $root . '/Exhibits';
    $exhibit = $exhibits . '/Display';
    $file = 'Tester 01_01_2026 10.00.md';
    $legacyBody = "Legacy post\n";
    testWrite($exhibit . '/Notizen/' . $file, $legacyBody);

    $store = new Store($root . '/Assets', $exhibits);
    $record = fn() => testExhibit($store->snapshot(), 'Display');
    $legacyId = 'n' . substr(hash('sha256', 'Display/Notizen/' . $file), 0, 40);
    $initial = $record();
    testCheck($initial['notes'][0]['id'] === $legacyId, 'Legacy post IDs are unchanged');
    testCheck($initial['contentTag'] === hash('sha256', $file . ':' . hash('sha256', $legacyBody)), 'Legacy-only content tags are unchanged');
    testCheck(!is_dir($exhibit . '/Posts'), 'Reading legacy posts does not change the exhibit');

    $requests = new RequestCache(realpath($exhibits));
    $payload = ['action' => 'note', 'exhibitId' => 'Display', 'signature' => 'Tester', 'body' => trim($legacyBody), 'requestId' => 'legacy-post-retry'];
    $requests->filename('Display/Notizen/legacy-post-retry', hash('sha256', "Tester\0md\0" . $legacyBody),
        fn() => 'Display/Notizen/' . $file);
    $store->mutate($payload);
    testCheck($record()['contentTag'] === $initial['contentTag'] && !is_dir($exhibit . '/Posts'), 'Retrying a pre-upgrade save returns the original post');

    $reservedFile = 'Tester 01_01_2026 10.01.md';
    $requests->filename('Display/Notizen/unfinished-post-retry', hash('sha256', "Tester\0md\0Resumed post\n"),
        fn() => 'Display/Notizen/' . $reservedFile);
    $store->mutate(array_replace($payload, ['body' => 'Resumed post', 'requestId' => 'unfinished-post-retry']));
    testCheck(is_file($exhibit . '/Posts/' . $reservedFile) && !is_file($exhibit . '/Notizen/' . $reservedFile),
        'An unfinished pre-upgrade save writes to Posts');

    $payload['requestId'] = 'new-post-retry';
    $payload['body'] = 'New post';
    $store->mutate($payload);
    $store->mutate($payload);
    testCheck(count(glob($exhibit . '/Posts/*.md')) === 2, 'A new post and its retry create one file in Posts');

    testWrite($exhibit . '/Posts/' . $file, "Same filename\n");
    $mixed = $record();
    $sameName = array_filter($mixed['notes'], fn($note) => $note['file'] === $file);
    testCheck(count(array_unique(array_column($sameName, 'id'))) === 2, 'Both folders can contain distinct posts with the same filename');
    $store->mutate([
        'action' => 'correctNote', 'exhibitId' => 'Display', 'signature' => 'Tester', 'body' => 'Legacy correction',
        'requestId' => 'correct-legacy-post', 'noteId' => $legacyId,
        'baseRevision' => $mixed['revision'], 'contentTag' => $mixed['contentTag']
    ]);
    testCheck(str_starts_with(file_get_contents($exhibit . '/Notizen/' . $file), 'Legacy correction') &&
        file_get_contents($exhibit . '/Posts/' . $file) === "Same filename\n", 'Correction updates the selected legacy file');

    $mixed = $record();
    $canonical = current(array_filter($mixed['notes'], fn($note) => $note['file'] === $file && $note['directory'] === 'Posts'));
    $store->mutate([
        'action' => 'deleteNote', 'exhibitId' => 'Display', 'signature' => 'Tester',
        'requestId' => 'delete-canonical-post', 'noteId' => $canonical['id'],
        'baseRevision' => $mixed['revision'], 'contentTag' => $mixed['contentTag']
    ]);
    testCheck(file_get_contents($exhibit . '/Posts/' . $file) === "deleted by Tester\n", 'Deletion updates the selected canonical file');

    testWrite($exhibits . '/Spare/Posts/' . $file, "![Photo](../Fotos/photo.jpg)\n");
    testWrite($exhibits . '/Spare/Fotos/photo.jpg', 'Source photo');
    testWrite($exhibits . '/Spare/Notizen/' . $file, "Legacy post from the joined exhibit\n");
    $snapshot = $store->snapshot();
    $target = testExhibit($snapshot, 'Display');
    $source = testExhibit($snapshot, 'Spare');
    $joined = $store->mutate([
        'action' => 'structure', 'requestId' => 'join-post-directories', 'signature' => 'Tester',
        'baseRevision' => $snapshot['structureRevision'], 'changes' => [[
            'kind' => 'exhibits', 'op' => 'put', 'id' => 'Display', 'record' => ['id' => 'Display', 'name' => 'Display'],
            'baseRevision' => $target['revision'], 'contentTag' => $target['contentTag'], 'joins' => [[
                'id' => 'Spare', 'baseRevision' => $source['revision'], 'contentTag' => $source['contentTag']
            ]]
        ]]
    ])['snapshot'];
    $notes = testExhibit($joined, 'Display')['notes'];
    $joinedPost = current(array_filter($notes, fn($note) => $note['body'] === '![Photo](../Fotos/photo.jpg)'));
    testCheck(count($notes) === 6 && $joinedPost['directory'] === 'Posts' && $joinedPost['file'] !== $file &&
        file_get_contents($exhibit . '/Fotos/photo.jpg') === 'Source photo', 'Joining both layouts retains posts and photo references');
    echo "Posts directory and legacy compatibility passed\n";
} finally {
    testRemoveTree($root);
}
