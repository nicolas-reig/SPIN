<?php

declare(strict_types=1);

require __DIR__ . '/source-fixtures.php';

$root = testTemp('exhibit-archive');
try {
    $assets = $root . '/Assets';
    $exhibits = $root . '/Exhibits';
    mkdir($assets);
    $active = $exhibits . '/Display Ω';
    $archived = $exhibits . '/Archive/Display Ω';
    $post = '/Posts/Tester 01_01_2026 10.00.md';
    testWrite($active . $post, "Original content\n");
    testWrite($active . '/Service/manual.txt', 'Keep the whole folder');

    $store = new Store($assets, $exhibits);
    $before = $store->snapshot();
    $record = testExhibit($before, 'Display Ω');
    $meta = file_get_contents($active . '/.exhibit.json');
    $payload = [
        'action' => 'structure', 'requestId' => 'archive_display', 'signature' => 'Tester',
        'baseRevision' => $before['structureRevision'],
        'changes' => [[
            'kind' => 'exhibits', 'op' => 'archive', 'id' => $record['id'],
            'baseRevision' => $record['revision'], 'contentTag' => $record['contentTag']
        ]]
    ];

    testWrite($active . $post, "Updated content\n");
    testError(fn() => $store->mutate($payload), 'conflict', 409);
    $payload['changes'][0]['contentTag'] = testExhibit($store->snapshot(), 'Display Ω')['contentTag'];

    testWrite($archived . '/other.txt', 'Existing archive');
    testError(fn() => $store->mutate($payload), 'duplicateName', 409);
    testCheck(is_dir($active) && is_file($archived . '/other.txt'), 'A collision must preserve both folders');
    testRemoveTree($archived);

    $saved = $store->mutate($payload)['snapshot'];
    testCheck($saved['exhibits'] === [], 'The archive and its contents must stay out of active exhibit discovery');
    testCheck(!is_dir($active) && file_get_contents($archived . '/.exhibit.json') === $meta, 'Archive must move the original metadata');
    testCheck(file_get_contents($archived . $post) === "Updated content\n", 'Archive must retain posts');
    testCheck(file_get_contents($archived . '/Service/manual.txt') === 'Keep the whole folder', 'Archive must retain other files');
    testCheck($store->mutate($payload)['saved'], 'A retry must return the original save receipt');

    $reserved = ['id' => 'aRCHIVE', 'name' => 'aRCHIVE'];
    testError(fn() => testStructure($store, $reserved, 'archive_reserved_name'), 'invalidExhibitName');
    rename($archived, $active);
    $restored = testExhibit($store->snapshot(), 'Display Ω');
    testCheck($restored['stableId'] === $record['stableId'], 'Manual restore must keep the original exhibit identity');
    echo "Exhibit archive contracts passed\n";
} finally {
    testRemoveTree($root);
}
