<?php

declare(strict_types=1);

require __DIR__ . '/source-fixtures.php';

$root = testTemp('exhibit-properties');
try {
    $assets = $root . '/Assets';
    $exhibits = $root . '/Exhibits';
    mkdir($assets);
    mkdir($exhibits . '/Display Ω', 0775, true);
    $filename = $exhibits . '/Display Ω/properties.json';
    $store = new Store($assets, $exhibits);
    $initial = $store->snapshot();
    $record = testExhibit($initial, 'Display Ω');
    testCheck($record['properties'] === [] && !file_exists($filename), 'Older exhibits are empty until properties are added');

    $put = fn(array $record, array $properties) => $store->mutate([
        'action' => 'putProperties', 'exhibitId' => $record['id'], 'requestId' => bin2hex(random_bytes(8)),
        'baseRevision' => $record['revision'], 'contentTag' => $record['contentTag'], 'properties' => $properties
    ])['snapshot'];
    $entries = [
        ['name' => 'Serial', 'value' => '0'],
        ['name' => str_repeat('Ä', 32), 'value' => str_repeat('😀', 64)]
    ];
    testError(fn() => $put($record, [['name' => '  ', 'value' => 'AX-007']]), 'invalidProperty');
    testError(fn() => $put($record, [['name' => 'Serial', 'value' => '  ']]), 'invalidProperty');
    testError(fn() => $put($record, [['name' => str_repeat('Ä', 33), 'value' => '0']]), 'invalidProperty');
    testError(fn() => $put($record, [['name' => 'Serial', 'value' => str_repeat('😀', 65)]]), 'invalidProperty');
    testError(fn() => $put($record, [$entries[0], ['name' => 'serial', 'value' => '1']]), 'duplicateProperty');
    testCheck(!file_exists($filename), 'Rejected writes leave the filesystem untouched');

    $saved = $put($record, $entries);
    $updated = testExhibit($saved, 'Display Ω');
    testCheck($updated['properties'] === $entries && json_decode(file_get_contents($filename), true) === $entries,
        'Properties must round-trip in order through the visible JSON file and snapshot');
    testCheck($updated['contentTag'] !== $record['contentTag'] && $saved['structureRevision'] === $initial['structureRevision'],
        'Properties must be revision-checked documentation');
    testError(fn() => $put($record, []), 'conflict', 409);

    testWrite($filename, '[{"name":"Edited by hand","value":"Visible"}]');
    $manual = testExhibit($store->snapshot(), 'Display Ω');
    testCheck($manual['properties'] === [['name' => 'Edited by hand', 'value' => 'Visible']], 'Manual edits are visible');
    testCheck(testExhibit($put($manual, []), 'Display Ω')['properties'] === [] && trim(file_get_contents($filename)) === '[]',
        'Removing the final property leaves an empty card and JSON array');
    echo "Exhibit properties contracts passed\n";
} finally {
    testRemoveTree($root);
}
