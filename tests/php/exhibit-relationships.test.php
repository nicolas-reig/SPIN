<?php

declare(strict_types=1);

require __DIR__ . '/source-fixtures.php';

$root = testTemp('exhibit-relationships');
try {
    $assets = $root . '/Assets';
    $exhibits = $root . '/Exponate';
    mkdir($assets);
    testWrite($exhibits . '/Source/.exhibit.json', '{"title":"Stale title","views":{},"custom":{"info":true}}');
    testWrite($exhibits . '/Destination/Posts/Tester 07_12_2026 12.00.md', 'Folder-only post');
    testWrite($exhibits . '/Destination/Links/Manual.url', "[InternetShortcut]\r\nURL=https://example.invalid/manual\r\n");
    mkdir($exhibits . '/Another');
    $store = new Store($assets, $exhibits);
    $snapshot = $store->snapshot();
    $source = testExhibit($snapshot, 'Source');
    $destination = testExhibit($snapshot, 'Destination');
    $another = testExhibit($snapshot, 'Another');
    $id = $destination['stableId'];
    $meta = fn(string $folder) => json_decode(file_get_contents($exhibits . '/' . $folder . '/.exhibit.json'), false, 128, JSON_THROW_ON_ERROR);
    testCheck($source['name'] === 'Source' && $meta('Source')->custom->info && $meta('Source')->views instanceof stdClass, 'ID assignment preserves existing metadata and folder titles');
    testCheck(!$destination['placed'] && count($destination['notes']) === 1 && count($destination['links']) === 1, 'Folder-only exhibits are unplaced and expose posts and links');
    testCheck($id === $meta('Destination')->id && $source['stableId'] !== $id, 'Each exhibit receives a distinct persisted ID');
    testCheck($store->snapshot()['structureRevision'] === $snapshot['structureRevision'], 'Repeating a read does not change IDs or revisions');

    $save = function (array $source, array $change) use ($store): array {
        return $store->mutate($change + [
            'action' => 'putExhibitLink', 'requestId' => bin2hex(random_bytes(8)),
            'exhibitId' => $source['id'], 'baseRevision' => $source['revision']
        ])['snapshot'];
    };
    testError(fn() => $save($source, ['targetId' => $source['stableId']]), 'invalidExhibitLink');
    testError(fn() => $save($source, ['targetId' => str_repeat('0', 32)]), 'invalidExhibitLink');
    $snapshot = $save($source, ['targetId' => $id, 'description' => 'Read the manual']);
    testError(fn() => $save($source, ['targetId' => $another['stableId']]), 'conflict', 409);
    $source = testExhibit($snapshot, 'Source');
    testError(fn() => $save($source, ['targetId' => $id]), 'duplicateExhibitLink', 409);
    testCheck($meta('Source')->linkedExhibits[0]->targetId === $id && $meta('Source')->views instanceof stdClass, 'The source stores the target ID and retains other metadata');

    $renamed = testStructure($store, ['id' => 'Destination', 'name' => 'Renamed destination', 'models' => []], 'rename_relationship_target');
    testCheck(testExhibit($renamed, 'Renamed destination')['stableId'] === $id && testExhibit($renamed, 'Source')['linkedExhibits'][0]['targetId'] === $id, 'Signed folder renames keep incoming links valid');
    testCheck(is_dir($exhibits . '/Renamed destination/Posts'), 'The signed rename moves the existing folder');
    $snapshot = $save($source, ['linkId' => $id, 'targetId' => $another['stableId'], 'description' => 'Updated']);
    $source = testExhibit($snapshot, 'Source');
    testCheck($source['linkedExhibits'] === [['targetId' => $another['stableId'], 'description' => 'Updated']], 'Editing changes the target and description');

    $save(testExhibit($snapshot, 'Another'), ['targetId' => $id]);
    $snapshot = $store->snapshot();
    $another = testExhibit($snapshot, 'Another');
    $destination = testExhibit($snapshot, 'Renamed destination');
    $snapshot = $store->mutate([
        'action' => 'structure', 'requestId' => 'join_relationship_targets', 'signature' => 'Tester',
        'baseRevision' => $snapshot['structureRevision'], 'changes' => [[
            'kind' => 'exhibits', 'op' => 'put', 'id' => $destination['id'], 'baseRevision' => $destination['revision'],
            'contentTag' => $destination['contentTag'],
            'record' => ['id' => $destination['id'], 'name' => $destination['name'], 'models' => []],
            'joins' => [['id' => $another['id'], 'baseRevision' => $another['revision'], 'contentTag' => $another['contentTag']]]
        ]]
    ])['snapshot'];
    $source = testExhibit($snapshot, 'Source');
    testCheck($source['linkedExhibits'] === [['targetId' => $id, 'description' => 'Updated']], 'Joining redirects incoming relationships to the retained exhibit');
    testCheck(!testExhibit($snapshot, 'Renamed destination')['linkedExhibits'], 'Joining removes newly self-referential links');
    $snapshot = $save($source, ['action' => 'deleteExhibitLink', 'linkId' => $id]);
    testCheck(!testExhibit($snapshot, 'Source')['linkedExhibits'], 'Trash removes only the requested relationship');
    echo "Exhibit identity and relationship contracts passed\n";
} finally {
    testRemoveTree($root);
}
