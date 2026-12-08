<?php

declare(strict_types=1);

require __DIR__ . '/source-fixtures.php';

$root = testTemp('hardware-catalog');
try {
    $models = $root . '/Assets/HardwareModels';
    $file = $models . '/.hardware.json';
    $model = 'HardwareModels/Display.glb';
    testWrite($models . '/Display.glb', 'Model discovery only uses file metadata');
    testWrite($root . '/Assets/Floors/0/model.glb', 'Floor model');
    $store = new Store($root . '/Assets', $root . '/Exponate');
    $choice = ['action' => 'hardwareChoice', 'requestId' => 'hardware-test-01', 'model' => $model];
    testCheck((array)$store->snapshot()['hardwareUsage'] === [], 'Usage starts empty');
    testError(fn() => $store->mutate(array_replace($choice, ['model' => 'Floors/0/model.glb'])), 'notFound', 404);
    testError(fn() => $store->mutate(array_replace($choice, ['model' => 'HardwareModels/../Display.glb'])), 'notFound', 404);
    testCheck($store->mutate($choice)['usage']['score'] === 1, 'The first choice creates a catalog score');
    $time = (int)floor(microtime(true) * 1000) - 14 * 24 * 60 * 60 * 1000;
    testWrite($file, testJson(['Display.glb' => ['thumbnailRotationY' => -90, 'usage' => ['score' => 4, 'time' => $time]],
        'Other.glb' => ['thumbnailRotationY' => 180]]));
    $before = $store->snapshot();
    $usage = $store->mutate(array_replace($choice, ['requestId' => 'hardware-test-02', 'thumbnailRotationY' => 45]))['usage'];
    testCheck(abs($usage['score'] - 3) < 0.0001, 'A saved choice uses the 14-day half-life');
    $after = (new Store($root . '/Assets', $root . '/Exponate'))->snapshot();
    $stored = $after['hardwareUsage']->{$model};
    testCheck($stored['time'] === $usage['time'] && abs($stored['score'] - $usage['score']) < 0.0001,
        'A new client reads the stored score');
    testCheck($after['revision'] === $before['revision'] && $after['structureRevision'] === $before['structureRevision'],
        'Ranking changes leave content and structure revisions intact');
    testCheck(array_column($after['assets'], null, 'id')[$model]['thumbnailRotationY'] === -90.0,
        'Only the deployment file sets thumbnail rotation');
    $saved = testDecode(file_get_contents($file));
    testCheck($saved['Other.glb']['thumbnailRotationY'] === 180, 'Saving usage preserves other deployer settings');
    testWrite($file, '{invalid JSON');
    testCheck((array)$store->snapshot()['hardwareUsage'] === [], 'An invalid optional catalog leaves the library usable');
    testError(fn() => $store->mutate($choice), 'invalidMetadata', 503);
    testCheck(file_get_contents($file) === '{invalid JSON', 'A failed update preserves the deployment file');
    echo "Shared hardware catalog and thumbnail settings passed\n";
} finally {
    testRemoveTree($root);
}
