<?php

declare(strict_types=1);

require __DIR__ . '/source-fixtures.php';

$root = testTemp('wall-contract');
try {
    $assets = $root . '/Assets';
    $exhibits = $root . '/Exhibits';
    mkdir($assets . '/Floors/-7', 0775, true);
    mkdir($exhibits . '/Original', 0775, true);
    testWrite($exhibits . '/Occupied', 'block the destination during the transaction');
    $store = new Store($assets, $exhibits);
    $initial = $store->snapshot();
    $wallPath = $assets . '/Floors/-7/walls.svg';
    $nodes = [
        ['p' => [0, 0], 'in' => null, 'out' => null],
        ['p' => [3, 0], 'in' => null, 'out' => [4, 0]],
        ['p' => [5, 2], 'in' => [4, 2], 'out' => null]
    ];
    $wall = ['id' => 'wall-test_001', 'name' => 'Lobby “A” & entry', 'height' => 2.58441, 'thickness' => .2,
        'nodes' => $nodes, 'doors' => [[.15, .28], [.65, .8]]];
    $old = testExhibit($initial, 'Original');
    $body = [
        'action' => 'structure', 'requestId' => 'wall-save-0001', 'signature' => 'Synthetic Tester', 'baseRevision' => $initial['structureRevision'],
        'changes' => [
            ['kind' => 'walls', 'op' => 'put', 'id' => '-7', 'baseRevision' => null, 'record' => [$wall]],
            ['kind' => 'exhibits', 'op' => 'put', 'id' => $old['id'], 'baseRevision' => $old['revision'],
                'record' => ['id' => $old['id'], 'name' => 'Occupied', 'models' => [], 'transform' => testIdentity()]]
        ]
    ];
    testError(fn() => $store->mutate($body), 'duplicateName', 409);
    testCheck(!file_exists($wallPath) && is_dir($exhibits . '/Original'), 'A late exhibit failure rolls back the SVG write');
    $body['changes'][1]['record']['name'] = 'Renamed';
    $saved = $store->mutate($body)['snapshot'];
    testCheck(is_dir($exhibits . '/Renamed'), 'The same signed request applies the exhibit change');
    $svg = file_get_contents($wallPath);
    testCheck(str_contains($svg, 'M 0 0 L 3 0 C 4 0 4 2 5 2') && str_contains($svg, 'A” &amp; entry'), 'The SVG stores named line and Bézier geometry');
    testCheck(str_contains($svg, 'data-last-edited-by="Synthetic Tester"'), 'The SVG records the signing editor');
    testCheck($saved['floors'][0]['walls'][0] == $wall, 'Wall details and multiple doors round-trip together');
    testCheck($store->mutate($body)['snapshot']['revision'] === $saved['revision'], 'A retried signed save returns its receipt');
    $body['requestId'] = 'wall-save-0002';
    testError(fn() => $store->mutate($body), 'conflict', 409);
    $closed = $wall + ['closed' => true];
    $closed['nodes'][0]['in'] = [1, .5];
    $closed['nodes'][2]['out'] = [4, 3];
    $svg = Walls::svg([$closed], 'Synthetic Tester');
    testCheck(str_contains($svg, 'C 4 3 1 0.5 0 0 Z'), 'A Bézier closing segment ends with SVG close-path');
    testWrite($wallPath, $svg);
    testCheck(Walls::read($wallPath)['walls'][0] == $closed, 'Closed paths keep their closing handles after reload');
    testWrite($wallPath, '<svg xmlns="http://www.w3.org/2000/svg"><path d="unsupported"/></svg>');
    $invalid = $store->snapshot();
    testCheck($invalid['floors'][0]['wallsInvalid'] === true, 'An unreadable wall file keeps floor navigation available');
    $body['baseRevision'] = $invalid['structureRevision'];
    $body['changes'] = [$body['changes'][0]];
    testError(fn() => $store->mutate($body), 'invalidWalls');
    echo "Signed wall, SVG and transaction contracts passed\n";
} finally {
    testRemoveTree($root);
}
