<?php

declare(strict_types=1);

require __DIR__ . '/source-fixtures.php';

$root = testTemp('posts-directory');
try {
    $exhibits = $root . '/Exhibits';
    $exhibit = $exhibits . '/Display';
    mkdir($exhibit, 0775, true);

    $store = new Store($root . '/Assets', $exhibits);
    $record = fn() => testExhibit($store->snapshot(), 'Display');
    $payload = [
        'action' => 'note', 'exhibitId' => 'Display', 'signature' => 'Tester',
        'body' => 'New post', 'requestId' => 'new-post-retry'
    ];
    $store->mutate($payload);
    $store->mutate($payload);
    $posted = $record();
    $note = $posted['notes'][0];
    $file = $note['file'];
    $path = $exhibit . '/Posts/' . $file;
    testCheck(count($posted['notes']) === 1 && file_get_contents($path) === "New post\n",
        'A new post and its retry create one file in Posts');

    $store->mutate([
        'action' => 'correctNote', 'exhibitId' => 'Display', 'signature' => 'Tester', 'body' => 'Post correction',
        'requestId' => 'correct-post', 'noteId' => $note['id'],
        'baseRevision' => $posted['revision'], 'contentTag' => $posted['contentTag']
    ]);
    testCheck(str_starts_with(file_get_contents($path), 'Post correction'), 'Correction updates the file in Posts');

    $corrected = $record();
    $store->mutate([
        'action' => 'deleteNote', 'exhibitId' => 'Display', 'signature' => 'Tester',
        'requestId' => 'delete-post', 'noteId' => $note['id'],
        'baseRevision' => $corrected['revision'], 'contentTag' => $corrected['contentTag']
    ]);
    testCheck(file_get_contents($path) === "deleted by Tester\n", 'Deletion updates the file in Posts');

    testWrite($exhibits . '/Spare/Posts/' . $file, "![Photo](../Photos/photo.jpg)\n");
    testWrite($exhibits . '/Spare/Photos/photo.jpg', 'Source photo');
    testWrite($exhibit . '/Photos/photo.jpg', 'Target photo');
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
    $joinedPost = current(array_filter($notes, fn($note) => $note['body'] === '![Photo](../Photos/photo%20%282%29.jpg)'));
    testCheck(count($notes) === 2 && $joinedPost['file'] !== $file && is_file($exhibit . '/Posts/' . $joinedPost['file']) &&
        file_get_contents($exhibit . '/Photos/photo (2).jpg') === 'Source photo' &&
        file_get_contents($exhibit . '/Photos/photo.jpg') === 'Target photo', 'Joined posts follow renamed photos');
    echo "Posts directory contract passed\n";
} finally {
    testRemoveTree($root);
}
