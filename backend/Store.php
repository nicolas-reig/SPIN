<?php

declare(strict_types=1);

require_once __DIR__ . '/Walls.php';

final class ApiError extends RuntimeException
{
    public function __construct(
        public readonly string $key,
        public readonly int $status = 422,
        public readonly array $details = []
    ) {
        parent::__construct($key);
    }
}

/**
 * @phpstan-type Transform array{position: array{float, float, float}, rotation: array{float, float, float}, scale: array{float, float, float}}
 * @phpstan-type IdentityTransform array{position: array{0, 0, 0}, rotation: array{0, 0, 0}, scale: array{1, 1, 1}}
 * @phpstan-type HardwareInstance array{model: string, transform: Transform, name?: string}
 * @phpstan-type Upload array{requestId: string, bytes: string, mime: string}
 * @phpstan-type Exhibit array{
 *     id: string, stableId: string, name: string, floorId: string|null, status: 'ok'|'problem'|'retired',
 *     lastEditedBy: string, createdAt: string|null, transform: Transform|IdentityTransform,
 *     models: list<HardwareInstance>, placed: bool, views: stdClass, focusDirection: array{float, float, float}|null,
 *     revision: string, linkedExhibits: list<array{targetId: string, description: string}>,
 *     notes: list<array<string, mixed>>, links: list<array{id: string, title: string, url: string, description: string}>,
 *     properties: list<array{name: string, value: string}>, contentTag: string
 * }
 * @phpstan-type Snapshot array{
 *     datasetKey: string, revision: string, structureRevision: string,
 *     floors: list<array<string, mixed>>, exhibits: list<Exhibit>,
 *     assets: list<array{id: string, name: string, url: string, kind: 'floor'|'hardware', file: string, revision: string, thumbnailRotationY?: float}>,
 *     hardwareUsage: stdClass
 * }
 * @phpstan-type SaveResult array{saved: true, requestId: string, snapshot: Snapshot}
 */
final class Store
{
    private const VIEW_KEYS = ['2D' => 'top', '3D' => 'three'];
    private const HARDWARE_USAGE_HALF_LIFE = 14 * 24 * 60 * 60 * 1000;

    private string $assets;
    private string $exhibits;
    private HumanFiles $human;
    private Files $files;
    private bool $locked = false;

    public function __construct(string $assets, string $exhibits)
    {
        foreach ([$assets, $exhibits] as $root) {
            if (!is_dir($root) && !mkdir($root, 0775, true)) {
                throw new ApiError('storageDirectory', 503);
            }
            if (is_link($root)) {
                throw new ApiError('invalidPath');
            }
        }
        $this->assets = realpath($assets) ?: throw new ApiError('storageRead', 503);
        $this->exhibits = realpath($exhibits) ?: throw new ApiError('storageRead', 503);
        $webapp = realpath(dirname(__DIR__));
        foreach ([$this->assets, $this->exhibits] as $root) {
            if ($root === $webapp || str_starts_with($root, $webapp . '/')) {
                throw new ApiError('invalidPath');
            }
        }
        $this->files = new Files();
        $this->human = new HumanFiles($this->exhibits, $this->files);
    }

    public static function text(mixed $value, int $max = 200, bool $required = true, string $errorKey = 'invalidInput'): string
    {
        if (!is_string($value) || strlen($value) > $max || ($required && trim($value) === '')) {
            throw new ApiError($errorKey);
        }
        return trim($value);
    }

    public static function signature(mixed $value): string
    {
        if (!is_string($value) || trim($value) === '') {
            throw new ApiError('signatureRequired');
        }
        $signature = self::text($value, 120, errorKey: 'invalidSignature');
        HumanFiles::filename($signature, 'invalidSignature');
        return $signature;
    }

    public static function url(mixed $value): string
    {
        $url = self::text($value, 2048, errorKey: 'invalidUrl');
        $hasScheme = preg_match('/^[a-z][a-z0-9+.-]*:/i', $url) === 1;
        $hostWithPort = !str_contains($url, '://') && preg_match('~^[^/?#:]+\.[^/?#:]*:\d*(?:[/?#]|$)~', $url) === 1;
        if (!$hasScheme || $hostWithPort) {
            $url = self::httpUrl($url);
        }
        if (!preg_match('/^([a-z][a-z0-9+.-]*):/i', $url, $match) || preg_match('/[\x00-\x20\x7f]/', $url)) {
            throw new ApiError('invalidUrl');
        }
        $scheme = strtolower($match[1]);
        if (in_array($scheme, ['javascript', 'vbscript', 'data', 'blob', 'filesystem'], true)) {
            throw new ApiError('invalidUrl');
        }
        $target = substr($url, strlen($match[0]));
        $hasAuthority = preg_match('~^//([^/?#]*)~', $target, $authority) === 1;
        $network = in_array($scheme, ['http', 'https', 'smb', 'ftp'], true);
        if (($network && (!$hasAuthority || $authority[1] === '')) || ($scheme === 'file' && $target === '')) {
            throw new ApiError('invalidUrl');
        }
        if ($hasAuthority && (str_contains($authority[1], '@') ||
            ($authority[1] !== '' && parse_url($url) === false))) {
            throw new ApiError('invalidUrl');
        }
        return $url;
    }

    private static function httpUrl(string $value): string
    {
        if (preg_match('/[\s\\\\\x00-\x20\x7f]/u', $value) ||
            !preg_match('~^(\[[^\]]+\]|[^/?#:]+)(?::([0-9]+))?([/?#].*)?$~D', $value, $parts) ||
            (isset($parts[2]) && $parts[2] !== '' && (strlen($parts[2]) > 5 || (int)$parts[2] > 65535))) {
            throw new ApiError('invalidUrl');
        }
        $host = $parts[1];
        if (str_starts_with($host, '[')) {
            $valid = filter_var(substr($host, 1, -1), FILTER_VALIDATE_IP, FILTER_FLAG_IPV6) !== false;
        } elseif (preg_match('/^[0-9.]+$/D', $host)) {
            $valid = filter_var($host, FILTER_VALIDATE_IP, FILTER_FLAG_IPV4) !== false;
        } else {
            $domain = preg_replace('/\.$/D', '', $host);
            if (preg_match('/[^\x00-\x7f]/', $domain)) {
                $domain = function_exists('idn_to_ascii') ? idn_to_ascii($domain, IDNA_USE_STD3_RULES, INTL_IDNA_VARIANT_UTS46) : false;
            }
            $labels = $domain === false ? [] : explode('.', $domain);
            $valid = count($labels) >= 2 && strlen($domain ?: '') <= 253 &&
                !preg_match('/^(?:[0-9]+|0x[0-9a-f]*)$/iD', end($labels) ?: '') &&
                !array_filter($labels, fn($label) => preg_match('/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/iD', $label) !== 1);
        }
        if (!$valid || strlen($value) + 7 > 2048) {
            throw new ApiError('invalidUrl');
        }
        return 'http://' . $value;
    }

    private static function floorId(mixed $value): string
    {
        if (!is_string($value) || !preg_match('/^(0|-?[1-9][0-9]*)$/D', $value) || (string)(int)$value !== $value) {
            throw new ApiError('invalidFloor');
        }
        return $value;
    }

    private static function exhibitId(mixed $value): string
    {
        if (!is_string($value)) {
            throw new ApiError('invalidId');
        }
        $name = HumanFiles::filename($value);
        if (strcasecmp($name, HumanFiles::ARCHIVE_DIRECTORY) === 0) {
            throw new ApiError('invalidExhibitName');
        }
        return $name;
    }

    private static function validStableId(mixed $value): bool
    {
        return is_string($value) && preg_match('/^[a-f0-9]{32}$/D', $value) === 1;
    }

    private static function exhibitRelationships(mixed $entries): array
    {
        $links = [];
        foreach (is_array($entries) ? $entries : [] as $entry) {
            $id = is_array($entry) ? ($entry['targetId'] ?? null) : null;
            if (!self::validStableId($id) || isset($links[$id])) continue;
            $description = $entry['description'] ?? '';
            $links[$id] = ['targetId' => $id, 'description' => is_string($description) ? $description : ''];
        }
        return array_values($links);
    }

    public static function requestId(mixed $value): string
    {
        if (!is_string($value) || !preg_match('/^[a-zA-Z0-9_-]{8,80}$/D', $value)) {
            throw new ApiError('invalidId');
        }
        return $value;
    }

    private function path(string $root, string $relative): string
    {
        $path = $root;
        foreach (explode('/', $relative) as $part) {
            if (!in_array($part, ['.floors.json', '.exhibit.json'], true)) {
                HumanFiles::filename($part);
            }
            $path .= '/' . $part;
            if (is_link($path)) {
                throw new ApiError('invalidPath');
            }
        }
        return $path;
    }

    /** @return array<array-key, mixed> Decoded metadata, or an empty array if the file is absent. */
    private function readJson(string $path, ?string $exhibitId = null): array
    {
        if (is_link($path)) throw new ApiError('invalidPath');
        if (!is_file($path)) return [];
        $details = ['file' => basename($path), 'exhibitId' => $exhibitId];
        $body = file_get_contents($path);
        if ($body === false) throw new ApiError('storageRead', 503, $details);
        try {
            $data = self::decodeJson($body);
        } catch (JsonException) {
            throw new ApiError('invalidMetadata', 503, $details);
        }
        if (!is_array($data)) throw new ApiError('invalidMetadata', 503, $details);
        return $data;
    }

    public static function decodeJson(string $body): mixed
    {
        return self::jsonValue(json_decode($body, false, 128, JSON_THROW_ON_ERROR));
    }

    private static function jsonValue(mixed $value, ?string $key = null): mixed
    {
        if ($value instanceof stdClass) {
            // Keep vector objects distinct from arrays, including {"0": 0, "1": 0, "2": 0}.
            if (in_array($key, ['position', 'rotation', 'scale', 'target', 'direction'], true)) {
                return $value;
            }
            $result = [];
            foreach (get_object_vars($value) as $name => $part) {
                $result[$name] = self::jsonValue($part, (string)$name);
            }
            return $result;
        }
        if (is_array($value)) {
            return array_map(fn($part) => self::jsonValue($part), $value);
        }
        return $value;
    }

    /** @param array<array-key, mixed> $value Metadata to encode as JSON. */
    private function writeJson(string $path, array $value): void
    {
        $body = json_encode($value, JSON_THROW_ON_ERROR | JSON_PRETTY_PRINT | JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES) . "\n";
        $this->write($path, $body);
    }

    private function write(string $path, string $body): void
    {
        $this->files->write($path, $body);
    }

    /**
     * @template T
     * @param Closure(): T $action
     * @return T
     */
    private function lock(Closure $action): mixed
    {
        if ($this->locked) return $action();
        return Files::lock($this->assets . "\n" . $this->exhibits, function () use ($action) {
            $this->locked = true;
            try {
                return $this->files->transaction($action);
            } finally {
                $this->locked = false;
            }
        });
    }

    /** @return IdentityTransform */
    private static function identity(): array
    {
        return ['position' => [0, 0, 0], 'rotation' => [0, 0, 0], 'scale' => [1, 1, 1]];
    }

    private static function coordinateNumber(int|float $value): float
    {
        $rounded = floor(abs((float)$value) * 1000000 + .5) / 1000000;
        return $rounded == 0 ? 0.0 : ($value < 0 ? -$rounded : $rounded);
    }

    /** @return Transform */
    private static function transform(mixed $value): array
    {
        if (!is_array($value)) {
            throw new ApiError('invalidTransform');
        }
        $result = [];
        foreach (['position', 'rotation', 'scale'] as $key) {
            $vector = $value[$key] ?? null;
            if (!is_array($vector) || !array_is_list($vector) || count($vector) !== 3) {
                throw new ApiError('invalidTransform');
            }
            foreach ($vector as $number) {
                if ((!is_int($number) && !is_float($number)) || !is_finite($number) || abs($number) > 100000 ||
                    ($key === 'scale' && abs((float)$number) > 1000)) {
                    throw new ApiError('invalidTransform');
                }
            }
            $result[$key] = array_map(self::coordinateNumber(...), array_values($vector));
        }
        return $result;
    }

    private static function views(mixed $value): array
    {
        if (!is_array($value)) {
            throw new ApiError('invalidView');
        }
        $result = [];
        foreach (self::VIEW_KEYS as $key => $legacy) {
            $view = array_key_exists($key, $value) ? $value[$key] : ($value[$legacy] ?? null);
            if ($view === null) {
                continue;
            }
            if (!is_array($view)) {
                throw new ApiError('invalidView');
            }
            foreach (['position', 'target'] as $part) {
                if (!isset($view[$part]) || !is_array($view[$part]) || !array_is_list($view[$part]) || count($view[$part]) !== 3) {
                    throw new ApiError('invalidView');
                }
                foreach ($view[$part] as $number) {
                    if ((!is_int($number) && !is_float($number)) || !is_finite($number) || abs($number) > 100000) {
                        throw new ApiError('invalidView');
                    }
                }
                $result[$key][$part] = array_map(self::coordinateNumber(...), array_values($view[$part]));
            }
            if ($result[$key]['position'] === $result[$key]['target'] ||
                (!is_int($view['span'] ?? null) && !is_float($view['span'] ?? null)) ||
                !is_finite($view['span']) || $view['span'] <= 0 || $view['span'] > 100000) {
                throw new ApiError('invalidView');
            }
            $result[$key]['span'] = self::coordinateNumber($view['span']);
            if ($result[$key]['span'] <= 0) throw new ApiError('invalidView');
        }
        return $result;
    }

    /** @return Transform|IdentityTransform */
    private static function readTransform(mixed $value): array
    {
        try {
            return self::transform($value);
        } catch (ApiError) {
            return self::identity();
        }
    }

    private static function readViews(mixed $value): array
    {
        $views = [];
        foreach (self::VIEW_KEYS as $key => $legacy) {
            $view = is_array($value) ? (array_key_exists($key, $value) ? $value[$key] : ($value[$legacy] ?? null)) : null;
            if ($view === null) {
                continue;
            }
            try {
                $views += self::views([$key => $view]);
            } catch (ApiError) {
                continue;
            }
        }
        return $views;
    }

    /**
     * @param Transform|IdentityTransform $transform
     * @param list<HardwareInstance> $models
     * @param array<string, string> $assetRevisions Model file paths keyed to their revisions.
     */
    private static function focusKey(?string $floor, array $transform, array $models, array $assetRevisions): ?string
    {
        if ($floor === null || !$models) return null;
        $hardware = array_map(fn($item) => [$item, $assetRevisions[$item['model']] ?? null], $models);
        return hash('sha256', json_encode([1, $floor, $assetRevisions['Floors/' . $floor . '/model.glb'] ?? null, $transform, $hardware], JSON_THROW_ON_ERROR));
    }

    private static function focusDirection(mixed $direction): ?array
    {
        if (!is_array($direction) || !array_is_list($direction) || count($direction) !== 3) return null;
        foreach ($direction as $value) {
            if ((!is_int($value) && !is_float($value)) || !is_finite($value) || abs($value) > 1) return null;
        }
        $direction = array_map(self::coordinateNumber(...), $direction);
        return $direction[1] > 0 && ($direction[0] || $direction[2]) ? $direction : null;
    }

    /** @return array<array-key, mixed> Decoded floor labels and settings keyed by floor ID. */
    private function floorNames(): array
    {
        return $this->readJson($this->path($this->assets, 'Floors/.floors.json'));
    }

    private function floorDirectories(): array
    {
        $root = $this->path($this->assets, 'Floors');
        if (!is_dir($root)) {
            return [];
        }
        $floors = [];
        foreach (scandir($root) ?: [] as $name) {
            try {
                self::floorId($name);
            } catch (ApiError) {
                continue;
            }
            if (is_dir($root . '/' . $name) && !is_link($root . '/' . $name)) {
                $floors[] = $name;
            }
        }
        usort($floors, fn($a, $b) => (int)$a <=> (int)$b);
        return $floors;
    }

    private function exhibitDirectories(): array
    {
        $folders = [];
        foreach (scandir($this->exhibits) ?: [] as $name) {
            if ($name[0] === '.' || is_link($this->exhibits . '/' . $name) || !is_dir($this->exhibits . '/' . $name)) {
                continue;
            }
            try {
                self::exhibitId($name);
                $folders[] = $name;
            } catch (ApiError) {
                continue;
            }
        }
        natcasesort($folders);
        return array_values($folders);
    }

    private function modelFiles(): array
    {
        $files = [];
        $hardware = $this->path($this->assets, 'HardwareModels');
        if (is_dir($hardware)) {
            foreach (scandir($hardware) ?: [] as $name) {
                if ($name[0] === '.' || !preg_match('/\.glb$/iu', $name)) {
                    continue;
                }
                try {
                    HumanFiles::filename($name);
                } catch (ApiError) {
                    continue;
                }
                $file = 'HardwareModels/' . $name;
                if (is_file($hardware . '/' . $name) && !is_link($hardware . '/' . $name)) {
                    $files[] = $file;
                }
            }
        }
        foreach ($this->floorDirectories() as $id) {
            $file = 'Floors/' . $id . '/model.glb';
            if (is_file($this->path($this->assets, $file))) {
                $files[] = $file;
            }
        }
        sort($files, SORT_NATURAL | SORT_FLAG_CASE);
        return $files;
    }

    /** @return Snapshot */
    public function snapshot(): array
    {
        return $this->lock(fn() => $this->readSnapshot());
    }

    private function hardwareSettingsPath(): string
    {
        return $this->path($this->assets, 'HardwareModels') . '/.hardware.json';
    }

    private static function hardwareUsage(mixed $usage): ?array
    {
        $score = $usage['score'] ?? null;
        $time = $usage['time'] ?? null;
        if ((!is_int($score) && !is_float($score)) || !is_finite($score) || $score <= 0 ||
            !is_int($time) || $time < 0) return null;
        return ['score' => $score, 'time' => $time];
    }

    private function recordHardwareChoice(mixed $id): array
    {
        if (!is_string($id) || !str_starts_with($id, 'HardwareModels/') || !in_array($id, $this->modelFiles(), true)) {
            throw new ApiError('notFound', 404);
        }
        $path = $this->hardwareSettingsPath();
        return Files::lock($path, function () use ($path, $id) {
            $settings = $this->readJson($path);
            $name = basename($id);
            $entry = is_array($settings[$name] ?? null) ? $settings[$name] : [];
            $previous = self::hardwareUsage($entry['usage'] ?? null);
            $now = (int)floor(microtime(true) * 1000);
            $score = $previous === null ? 0 :
                $previous['score'] * 2 ** (-max(0, $now - $previous['time']) / self::HARDWARE_USAGE_HALF_LIFE);
            $entry['usage'] = ['score' => 1 + $score, 'time' => $now];
            $settings[$name] = $entry;
            $this->writeJson($path, $settings);
            return ['usage' => $entry['usage']];
        });
    }

    /** @return Snapshot */
    private function readSnapshot(): array
    {
        $modelFiles = $this->modelFiles();
        try {
            $hardwareSettings = $this->readJson($this->hardwareSettingsPath());
        } catch (ApiError) {
            $hardwareSettings = [];
        }
        $assets = [];
        $assetRevisions = [];
        $thumbnailRotations = [];
        $hardwareUsage = [];
        foreach ($modelFiles as $file) {
            $path = $this->path($this->assets, $file);
            $assetRevisions[$file] = filesize($path) . ':' . filemtime($path);
            $asset = [
                'id' => $file,
                'name' => pathinfo($file, PATHINFO_FILENAME),
                'url' => 'api.php?action=asset&kind=model&id=' . rawurlencode($file),
                'kind' => str_starts_with($file, 'Floors/') ? 'floor' : 'hardware',
                'file' => $file,
                'revision' => $assetRevisions[$file]
            ];
            if ($asset['kind'] === 'hardware') {
                $setting = $hardwareSettings[basename($file)] ?? null;
                $rotation = $setting['thumbnailRotationY'] ?? null;
                if ((is_int($rotation) || is_float($rotation)) && is_finite($rotation)) {
                    $thumbnailRotations[$file] = $asset['thumbnailRotationY'] = fmod($rotation, 360);
                }
                $usage = self::hardwareUsage($setting['usage'] ?? null);
                if ($usage !== null) $hardwareUsage[$file] = $usage;
            }
            $assets[] = $asset;
        }
        $labels = $this->floorNames();
        $floors = [];
        $structureParts = [hash('sha256', json_encode($labels))];
        foreach ($this->floorDirectories() as $id) {
            $entry = $labels[$id] ?? [];
            $entry = is_array($entry) ? $entry : ['de' => $entry, 'en' => $entry];
            $wallData = Walls::read($this->path($this->assets, 'Floors/' . $id . '/walls.svg'));
            $floors[] = $wallData + [
                'id' => $id,
                'names' => [
                    'de' => is_string($entry['de'] ?? null) && trim($entry['de']) !== '' ? $entry['de'] : $id,
                    'en' => is_string($entry['en'] ?? null) && trim($entry['en']) !== '' ? $entry['en'] : $id
                ],
                'order' => (int)$id,
                'modelId' => in_array('Floors/' . $id . '/model.glb', $modelFiles, true) ? 'Floors/' . $id . '/model.glb' : null,
                'transform' => self::identity(),
                'views' => (object)self::readViews($entry['views'] ?? []),
                'lastEditedBy' => is_string($entry['lastEditedBy'] ?? null) ? $entry['lastEditedBy'] : '',
                'revision' => hash('sha256', json_encode($entry))
            ];
            $structureParts[] = 'floor:' . $id . ':' . ($wallData['wallsRevision'] ?? '');
        }
        $floorIds = array_column($floors, 'id');
        $exhibits = [];
        $contentParts = [];
        $stableIds = [];
        foreach ($this->exhibitDirectories() as $id) {
            $path = $this->path($this->exhibits, $id . '/.exhibit.json');
            $raw = is_file($path) ? file_get_contents($path) : '';
            $meta = $this->readJson($path, $id);
            $stableId = $meta['id'] ?? null;
            if ($stableId === null || $stableId === '') {
                $stableId = $meta['id'] = bin2hex(random_bytes(16));
                $this->assignStableId($path, $raw ?: '', $meta);
                $raw = file_get_contents($path);
            }
            if (!self::validStableId($stableId) || isset($stableIds[$stableId])) {
                throw new ApiError('invalidExhibitMetadataId', 503, ['file' => '.exhibit.json', 'exhibitId' => $id]);
            }
            $stableIds[$stableId] = true;
            $assignedFloor = isset($meta['floor']) ? (string)$meta['floor'] : null;
            $floorId = in_array($assignedFloor, $floorIds, true) ? $assignedFloor : null;
            $models = [];
            foreach (is_array($meta['models'] ?? null) ? $meta['models'] : [] as $instance) {
                if (
                    is_array($instance) && is_string($instance['model'] ?? null) &&
                    in_array($instance['model'], $modelFiles, true) &&
                    str_starts_with($instance['model'], 'HardwareModels/')
                ) {
                    try {
                        $models[] = [
                            'model' => $instance['model'],
                            'transform' => self::transform($instance['transform'] ?? self::identity())
                        ];
                    } catch (ApiError) {
                        continue;
                    }
                    try {
                        $name = self::hardwareName($instance['name'] ?? null);
                        if ($name !== '') $models[array_key_last($models)]['name'] = $name;
                    } catch (ApiError) {
                        // A malformed optional label should not hide a valid model.
                    }
                }
            }
            $content = $this->human->read($id);
            $revision = hash('sha256', $raw ?: '');
            $transform = self::readTransform($meta['transform'] ?? null);
            $focus = $meta['automaticFocus'] ?? null;
            $focusKey = isset($focus['placement']) ? self::focusKey($floorId, $transform, $models, $assetRevisions) : null;
            $exhibits[] = [
                'id' => $id,
                'stableId' => $stableId,
                'name' => $id,
                'floorId' => $floorId,
                'status' => in_array($meta['status'] ?? null, ['ok', 'problem', 'retired'], true) ? $meta['status'] : 'ok',
                'lastEditedBy' => is_string($meta['lastEditedBy'] ?? null) ? $meta['lastEditedBy'] : '',
                'createdAt' => is_string($meta['createdAt'] ?? null) ? $meta['createdAt'] : null,
                'transform' => $transform,
                'models' => $models,
                'placed' => $floorId !== null && count($models) > 0,
                'views' => (object)self::readViews($meta['views'] ?? []),
                'focusDirection' => $focusKey !== null && $focusKey === $focus['placement']
                    ? self::focusDirection($focus['direction'] ?? null) : null,
                'revision' => $revision,
                'linkedExhibits' => self::exhibitRelationships($meta['linkedExhibits'] ?? []),
                ...$content
            ];
            $structureParts[] = 'exhibit:' . $id . ':' . $revision;
            $contentParts[] = $id . ':' . $content['contentTag'];
        }
        foreach ($assetRevisions as $file => $revision) {
            $structureParts[] = $file . ':' . $revision;
        }
        $structureRevision = hash('sha256', implode("\n", $structureParts));
        if ($thumbnailRotations) $contentParts[] = 'hardware-thumbnails:' . json_encode($thumbnailRotations, JSON_THROW_ON_ERROR);
        return [
            'datasetKey' => hash('sha256', $this->assets . "\n" . $this->exhibits),
            'revision' => hash('sha256', $structureRevision . implode("\n", $contentParts)),
            'structureRevision' => $structureRevision,
            'floors' => $floors,
            'exhibits' => $exhibits,
            'assets' => $assets,
            'hardwareUsage' => (object)$hardwareUsage
        ];
    }

    /** @param array<array-key, mixed> $meta Decoded metadata with the newly assigned string ID at 'id'. */
    private function assignStableId(string $path, string $raw, array $meta): void
    {
        $object = $raw === '' ? null : json_decode($raw, false, 128, JSON_THROW_ON_ERROR);
        if ($object instanceof stdClass && !property_exists($object, 'id')) {
            // Leave hand-edited fields and JSON shapes intact when first opening an exhibit.
            $fields = substr(ltrim($raw), 1);
            $separator = str_starts_with(ltrim($fields), '}') ? '' : ',';
            $this->write($path, "{\n    \"id\": \"" . $meta['id'] . '"' . $separator . $fields);
        } else {
            $this->writeJson($path, $object instanceof stdClass ? array_replace((array)$object, ['id' => $meta['id']]) : $meta);
        }
    }

    /**
     * @param array<string, mixed> $record Unvalidated exhibit record from the structural save request.
     * @param list<string> $floorIds
     * @param list<string> $modelIds
     * @return array{floor: int|null, status: 'ok'|'problem'|'retired', transform: Transform, models: list<HardwareInstance>, views: stdClass, lastEditedBy: string}
     */
    private function exhibitMeta(array $record, array $floorIds, array $modelIds, string $signature): array
    {
        $floor = $record['floorId'] ?? null;
        if ($floor !== null && $floor !== '' && !in_array($floor, $floorIds, true)) {
            throw new ApiError('invalidFloor');
        }
        $status = $record['status'] ?? 'ok';
        if (!in_array($status, ['ok', 'problem', 'retired'], true)) {
            throw new ApiError('invalidStatus');
        }
        $models = [];
        foreach ($record['models'] ?? [] as $instance) {
            $model = $instance['model'] ?? null;
            if (!is_string($model) || !in_array($model, $modelIds, true) || !str_starts_with($model, 'HardwareModels/')) {
                throw new ApiError('invalidModel');
            }
            $entry = ['model' => $model, 'transform' => self::transform($instance['transform'] ?? null)];
            $name = self::hardwareName($instance['name'] ?? null);
            if ($name !== '') $entry['name'] = $name;
            $models[] = $entry;
        }
        if (count($models) > 100) {
            throw new ApiError('invalidModel');
        }
        if ($models && ($floor === null || $floor === '')) {
            throw new ApiError('invalidFloor');
        }
        $meta = [
            'floor' => $floor === null || $floor === '' ? null : (int)$floor,
            'status' => $status,
            'transform' => self::transform($record['transform'] ?? self::identity()),
            'models' => $models,
            'views' => (object)self::views($record['views'] ?? []),
            'lastEditedBy' => $signature
        ];
        return $meta;
    }

    private static function hardwareName(mixed $name): string
    {
        $name = self::text($name ?? '', 160, false, 'invalidHardwareName');
        if (preg_match('/[\x00-\x1f\x7f]/', $name)) throw new ApiError('invalidHardwareName');
        return $name;
    }

    /**
     * @param array<string, mixed> $payload Structural save request with changes and optional focus directions.
     * @param Snapshot $snapshot
     */
    private function structure(array $payload, array $snapshot, string $signature): void
    {
        if (($payload['baseRevision'] ?? null) !== $snapshot['structureRevision']) {
            throw new ApiError('conflict', 409);
        }
        $changes = $payload['changes'] ?? null;
        if (!is_array($changes) || count($changes) > 300) {
            throw new ApiError('invalidInput');
        }
        $floorIds = array_column($snapshot['floors'], 'id');
        $modelIds = array_column($snapshot['assets'], 'id');
        $assetRevisions = array_column($snapshot['assets'], 'revision', 'id');
        // These supplemental directions may differ between retries if model availability changes.
        $focusDirections = is_array($payload['focusDirections'] ?? null) ? $payload['focusDirections'] : [];
        $operations = [];
        $seen = [];
        $joined = [];
        $stableIds = array_column($snapshot['exhibits'], 'stableId', 'id');
        $names = array_column($snapshot['exhibits'], 'name', 'id');
        foreach ($changes as $change) {
            $kind = $change['kind'] ?? '';
            $op = $change['op'] ?? '';
            if ($kind === 'walls') {
                $id = self::floorId($change['id'] ?? null);
                $floor = current(array_filter($snapshot['floors'], fn($item) => $item['id'] === $id));
                if (!$floor || $op !== 'put' || isset($seen['walls:' . $id]) || !empty($floor['wallsInvalid'])) {
                    throw new ApiError('invalidWalls');
                }
                if (($change['baseRevision'] ?? null) !== $floor['wallsRevision']) throw new ApiError('conflict', 409);
                $seen['walls:' . $id] = true;
                $operations[] = ['putWalls', $id, Walls::svg($change['record'] ?? null, $signature)];
                continue;
            }
            if ($kind === 'floors') {
                throw new ApiError('assetsReadOnly');
            }
            if ($kind !== 'exhibits' || !in_array($op, ['put', 'delete', 'archive'], true)) {
                throw new ApiError('invalidInput');
            }
            $id = self::exhibitId($change['id'] ?? null);
            if (isset($seen[$kind . ':' . $id])) {
                throw new ApiError('invalidInput');
            }
            $seen[$kind . ':' . $id] = true;
            $old = current(array_filter($snapshot[$kind], fn($item) => $item['id'] === $id)) ?: null;
            if ($old && ($change['baseRevision'] ?? null) !== $old['revision']) {
                throw new ApiError('conflict', 409);
            }
            if ($op === 'delete' || $op === 'archive') {
                if (!$old) {
                    throw new ApiError('invalidInput');
                }
                if (($change['contentTag'] ?? null) !== $old['contentTag']) {
                    throw new ApiError('conflict', 409);
                }
                if ($op === 'archive') {
                    $destination = $this->path($this->exhibits, HumanFiles::ARCHIVE_DIRECTORY . '/' . $id);
                    $operations[] = ['archiveExhibit', $id, $destination];
                } else {
                    $operations[] = ['deleteExhibit', $id];
                }
                unset($names[$id]);
                continue;
            }
            $record = $change['record'] ?? null;
            if (!is_array($record) || ($record['id'] ?? null) !== $id) {
                throw new ApiError('invalidId');
            }
            $name = self::exhibitId($record['name'] ?? null);
            $sources = $change['joins'] ?? [];
            if (!is_array($sources) || !array_is_list($sources) || count($sources) > 299) throw new ApiError('invalidInput');
            if ($sources && $old && ($change['contentTag'] ?? null) !== $old['contentTag']) throw new ApiError('conflict', 409);
            $sourcePaths = [];
            $relationships = $old['linkedExhibits'] ?? [];
            foreach ($sources as $source) {
                if (!is_array($source)) throw new ApiError('invalidInput');
                $sourceId = self::exhibitId($source['id'] ?? null);
                if ($sourceId !== $source['id']) throw new ApiError('invalidInput');
                if ($sourceId === $id || isset($joined[$sourceId])) throw new ApiError('invalidInput');
                $current = current(array_filter($snapshot['exhibits'], fn($item) => $item['id'] === $sourceId)) ?: null;
                if (!$current || ($source['baseRevision'] ?? null) !== $current['revision'] ||
                    ($source['contentTag'] ?? null) !== $current['contentTag']) throw new ApiError('conflict', 409);
                $joined[$sourceId] = $id;
                $sourcePaths[] = $this->path($this->exhibits, $sourceId);
                array_push($relationships, ...$current['linkedExhibits']);
            }
            $meta = $this->exhibitMeta($record, $floorIds, $modelIds, $signature);
            $meta['id'] = $stableIds[$id] ??= bin2hex(random_bytes(16));
            if ($relationships) $meta['linkedExhibits'] = self::exhibitRelationships($relationships);
            $floor = $meta['floor'] === null ? null : (string)$meta['floor'];
            $focusKey = self::focusKey($floor, $meta['transform'], $meta['models'], $assetRevisions);
            $direction = self::focusDirection($focusDirections[$id] ?? null);
            if ($direction === null && ($old['focusDirection'] ?? null) !== null &&
                $focusKey === self::focusKey($old['floorId'], $old['transform'], $old['models'], $assetRevisions)) {
                $direction = $old['focusDirection'];
            }
            if ($focusKey !== null && $direction !== null) {
                $meta['automaticFocus'] = ['placement' => $focusKey, 'direction' => $direction];
            }
            if (!$old) $meta['createdAt'] = gmdate('Y-m-d\TH:i:s\Z');
            elseif ($old['createdAt'] !== null) $meta['createdAt'] = $old['createdAt'];
            $operations[] = ['putExhibit', $id, $meta, $name, (bool)$old, $sourcePaths];
            $names[$id] = $name;
        }
        foreach ($joined as $id => $target) {
            if (isset($seen['exhibits:' . $id])) throw new ApiError('invalidInput');
            unset($names[$id]);
        }
        $foldedNames = array_map(fn($name) => mb_strtolower($name, 'UTF-8'), array_values($names));
        if (count(array_unique($foldedNames)) !== count($foldedNames)) {
            throw new ApiError('duplicateName', 409);
        }
        foreach ($operations as $operation) {
            [$op, $id] = $operation;
            if ($op === 'deleteExhibit') {
                $this->files->removeTree($this->path($this->exhibits, $id));
            } elseif ($op === 'archiveExhibit') {
                $destination = $operation[2];
                $this->files->directory(dirname($destination));
                $this->files->move($this->path($this->exhibits, $id), $destination);
            } elseif ($op === 'putWalls') {
                $this->files->write($this->path($this->assets, 'Floors/' . $id . '/walls.svg'), $operation[2]);
            }
        }
        $staged = [];
        foreach ($operations as $operation) {
            if ($operation[0] !== 'putExhibit') continue;
            [, $id, $meta, $name, $exists, $sources] = $operation;
            $path = $this->path($this->exhibits, $id);
            $temporary = $this->exhibits . '/.rename-' . bin2hex(random_bytes(16));
            if ($exists) {
                $this->writeJson($path . '/.exhibit.json', $meta);
                $this->files->move($path, $temporary);
            } else {
                $this->files->directory($temporary);
                $this->writeJson($temporary . '/.exhibit.json', $meta);
            }
            $staged[] = [$temporary, $path, $this->path($this->exhibits, $name), $sources];
        }
        foreach ($staged as [$path, $original, $final, $sources]) {
            if ($sources) (new JoinFiles($this->files))->merge($path, $original, $final, $sources);
        }
        foreach ($staged as [$path, , $final]) $this->files->move($path, $final);
        if ($joined) {
            $redirects = [];
            foreach ($joined as $source => $target) $redirects[$stableIds[$source]] = $stableIds[$target];
            $this->redirectExhibitRelationships($redirects);
        }
    }

    /** @param array<string, string> $redirects Merged source stable IDs mapped to their destination stable IDs. */
    private function redirectExhibitRelationships(array $redirects): void
    {
        foreach ($this->exhibitDirectories() as $id) {
            $path = $this->path($this->exhibits, $id . '/.exhibit.json');
            $meta = (array)json_decode(file_get_contents($path), false, 128, JSON_THROW_ON_ERROR);
            $before = self::exhibitRelationships(array_map(fn($link) => (array)$link, (array)($meta['linkedExhibits'] ?? [])));
            $links = [];
            foreach ($before as $link) {
                $link['targetId'] = $redirects[$link['targetId']] ?? $link['targetId'];
                if ($link['targetId'] !== $meta['id']) $links[] = $link;
            }
            if ($links !== $before) {
                $meta['linkedExhibits'] = self::exhibitRelationships($links);
                $this->writeJson($path, $meta);
            }
        }
    }

    /**
     * @param Exhibit $source
     * @param list<Exhibit> $exhibits
     * @param array<string, mixed> $payload Unvalidated relationship change request.
     */
    private function saveExhibitRelationship(array $source, array $exhibits, array $payload, string $action): void
    {
        if (($payload['baseRevision'] ?? null) !== $source['revision']) throw new ApiError('conflict', 409);
        $links = array_column($source['linkedExhibits'], null, 'targetId');
        $previous = $payload['linkId'] ?? null;
        if ($previous !== null && (!self::validStableId($previous) || !isset($links[$previous]))) {
            throw new ApiError('notFound', 404);
        }
        if ($action === 'deleteExhibitLink') {
            if ($previous === null) throw new ApiError('invalidId');
            unset($links[$previous]);
        } else {
            $target = $payload['targetId'] ?? null;
            if (!self::validStableId($target) || $source['stableId'] === $target ||
                !in_array($target, array_column($exhibits, 'stableId'), true)) {
                throw new ApiError('invalidExhibitLink');
            }
            if ($target !== $previous && isset($links[$target])) throw new ApiError('duplicateExhibitLink', 409);
            if ($target !== $previous && $previous !== null) unset($links[$previous]);
            $links[$target] = ['targetId' => $target, 'description' => self::text($payload['description'] ?? '', 1000, false, 'invalidLinkDescription')];
        }
        $path = $this->path($this->exhibits, $source['id'] . '/.exhibit.json');
        $meta = (array)json_decode(file_get_contents($path), false, 128, JSON_THROW_ON_ERROR);
        $meta['linkedExhibits'] = array_values($links);
        $this->writeJson($path, $meta);
    }

    /**
     * @param array<string, mixed> $payload Mutation request; fields depend on the action.
     * @param list<Upload> $uploads
     * @return SaveResult|array{usage: array{score: int|float, time: int}} Hardware choices return usage rather than a save receipt.
     */
    public function mutate(array $payload, array $uploads = []): array
    {
        self::requestId($payload['requestId'] ?? null);
        $action = $payload['action'] ?? '';
        if (!in_array($action, ['hardwareChoice', 'structure', 'status', 'putLink', 'deleteLink',
            'putProperties', 'putExhibitLink', 'deleteExhibitLink', 'note', 'correctNote', 'deleteNote'], true)) {
            throw new ApiError('invalidAction');
        }
        if ($action === 'hardwareChoice') return $this->recordHardwareChoice($payload['model'] ?? null);
        $relationship = in_array($action, ['putExhibitLink', 'deleteExhibitLink'], true);
        $signed = !$relationship && !in_array($action, ['status', 'putLink', 'deleteLink', 'putProperties'], true);
        $signature = $signed ? self::signature($payload['signature'] ?? null) : '';
        if (array_key_exists('targets', $payload)) {
            return $this->lock(fn() => $this->addBatchContent($payload, $signature, $uploads));
        }
        $requests = new RequestCache($this->assets . "\n" . $this->exhibits . "\nstructure");
        $fingerprint = hash('sha256', json_encode([$payload['baseRevision'] ?? null, $payload['changes'] ?? null, $signature], JSON_THROW_ON_ERROR));
        if ($action === 'structure' && $requests->wasApplied($payload['requestId'], $fingerprint)) {
            return ['saved' => true, 'requestId' => $payload['requestId'], 'snapshot' => $this->snapshot()];
        }
        $result = $this->lock(function () use ($payload, $action, $signature, $uploads, $relationship) {
            $snapshot = $this->snapshot();
            if ($action === 'structure') {
                $this->structure($payload, $snapshot, $signature);
            } else {
                $id = self::exhibitId($payload['exhibitId'] ?? null);
                $record = current(array_filter($snapshot['exhibits'], fn($item) => $item['id'] === $id)) ?: null;
                if (!$record) {
                    throw new ApiError('notFound', 404);
                }
                if ($relationship) $this->saveExhibitRelationship($record, $snapshot['exhibits'], $payload, $action);
                else $this->mutateExhibit($id, $record, $payload, $action, $signature, $uploads);
            }
            return ['saved' => true, 'requestId' => $payload['requestId'], 'snapshot' => $this->snapshot()];
        });
        if ($action === 'structure' && array_filter($payload['changes'] ?? [], fn($change) => !empty($change['joins']) ||
            ($change['kind'] ?? '') === 'walls' || ($change['op'] ?? '') === 'archive')) {
            try { $requests->remember($payload['requestId'], $fingerprint); }
            catch (Throwable $error) { error_log('Save receipt unavailable: ' . $error->getMessage()); }
        }
        return $result;
    }

    /**
     * @param array<string, mixed> $payload Batch request with a validated request ID and unvalidated targets.
     * @param list<Upload> $uploads
     * @return SaveResult
     */
    private function addBatchContent(array $payload, string $signature, array $uploads): array
    {
        $action = $payload['action'] ?? '';
        $targets = $payload['targets'];
        if (!in_array($action, ['note', 'putLink'], true) || !is_array($targets) ||
            !array_is_list($targets) || count($targets) < 2 || isset($payload['linkId']) ||
            ($payload['status'] ?? '') !== '' || ($payload['images'] ?? []) !== []) {
            throw new ApiError('invalidInput');
        }
        $seen = [];
        $ids = [];
        foreach ($targets as $target) {
            if (!is_array($target)) throw new ApiError('invalidInput');
            $id = self::exhibitId($target['exhibitId'] ?? null);
            if (isset($seen[$id])) throw new ApiError('invalidInput');
            $seen[$id] = true;
            $ids[] = $id;
        }
        $sortedIds = $ids;
        sort($sortedIds, SORT_STRING);
        $photos = array_map(fn($upload) => [$upload['requestId'], $upload['mime'], hash('sha256', $upload['bytes'])], $uploads);
        $content = $action === 'note' ? [$payload['body'] ?? '', $signature, $photos] :
            [$payload['title'] ?? null, $payload['url'] ?? null, $payload['description'] ?? ''];
        $fingerprint = hash('sha256', json_encode([$action, $sortedIds, $content], JSON_THROW_ON_ERROR));
        $requests = new RequestCache($this->assets . "\n" . $this->exhibits . "\nbatch-content");
        $requestId = $payload['requestId'];
        if ($requests->wasApplied($requestId, $fingerprint)) {
            return ['saved' => true, 'requestId' => $requestId, 'snapshot' => $this->snapshot()];
        }
        $records = array_column($this->snapshot()['exhibits'], null, 'id');
        foreach ($targets as $index => $target) {
            $id = $ids[$index];
            try {
                $record = $records[$id] ?? throw new ApiError('notFound', 404);
                $revisions = ['baseRevision' => $target['baseRevision'] ?? null, 'contentTag' => $target['contentTag'] ?? null];
                $this->mutateExhibit($id, $record, $revisions + $payload, $action, $signature, $uploads);
            } catch (ApiError $error) {
                throw new ApiError($error->key, $error->status, ['exhibitId' => $id] + $error->details);
            }
        }
        $result = ['saved' => true, 'requestId' => $requestId, 'snapshot' => $this->snapshot()];
        $requests->remember($requestId, $fingerprint);
        return $result;
    }

    /**
     * @param Exhibit $record
     * @param array<string, mixed> $payload Exhibit mutation request with a validated request ID.
     * @param list<Upload> $uploads
     */
    private function mutateExhibit(string $id, array $record, array $payload, string $action, string $signature, array $uploads): void
    {
        if (in_array($action, ['status', 'correctNote', 'deleteNote', 'putLink', 'deleteLink', 'putProperties'], true) &&
            ($payload['baseRevision'] ?? null) !== $record['revision']) {
            throw new ApiError('conflict', 409);
        }
        if (in_array($action, ['correctNote', 'deleteNote', 'putLink', 'deleteLink', 'putProperties'], true) &&
            ($payload['contentTag'] ?? null) !== $record['contentTag']) {
            throw new ApiError('conflict', 409);
        }
        if ($action === 'putProperties') {
            $this->human->putProperties($id, $payload['properties'] ?? null);
        } elseif ($action === 'putLink') {
            $this->human->putLink(
                $id,
                isset($payload['linkId']) ? self::text($payload['linkId'], 200, errorKey: 'invalidId') : null,
                self::text($payload['title'] ?? null, 200, errorKey: 'invalidLinkTitle'),
                self::url($payload['url'] ?? null),
                self::text($payload['description'] ?? '', 1000, false, 'invalidLinkDescription')
            );
        } elseif ($action === 'deleteLink') {
            $this->human->deleteLink($id, self::text($payload['linkId'] ?? null, 200, errorKey: 'invalidId'));
        } elseif ($action === 'status') {
            if (($payload['baseRevision'] ?? null) !== $record['revision']) {
                throw new ApiError('conflict', 409);
            }
            $this->status($id, $record, $payload['status'] ?? null);
        } elseif (in_array($action, ['note', 'correctNote', 'deleteNote'], true)) {
            if ($action === 'deleteNote' && $uploads) throw new ApiError('invalidImage');
            if ($action === 'note' && isset($payload['status']) && $payload['status'] !== '') {
                if (($payload['baseRevision'] ?? null) !== $record['revision'] && $payload['status'] !== $record['status']) {
                    throw new ApiError('conflict', 409);
                }
                if (!in_array($payload['status'], ['ok', 'problem', 'retired'], true)) {
                    throw new ApiError('invalidStatus');
                }
            }
            $note = null;
            if ($action === 'note') {
                $images = $payload['images'] ?? [];
                if (!is_array($images)) throw new ApiError('invalidImage');
                $note = [
                    'id' => $payload['requestId'],
                    'body' => self::text($payload['body'] ?? '', 50000, false, 'invalidPostBody'),
                    'images' => $images
                ];
                if ($note['body'] === '' && !$images && !$uploads) {
                    throw new ApiError('bodyRequired');
                }
            } else {
                $note = current(array_filter($record['notes'], fn($item) => $item['id'] === ($payload['noteId'] ?? null))) ?: null;
                if (!$note || isset($note['deleted'])) {
                    throw new ApiError('notFound', 404);
                }
                if ($action === 'correctNote') {
                    $note['body'] = self::text($payload['body'] ?? '', 50000, false, 'invalidPostBody');
                    $note['images'] = $payload['images'] ?? [];
                    if (!is_array($note['images'])) throw new ApiError('invalidImage');
                    if ($note['body'] === '' && !$note['images'] && !$uploads) {
                        throw new ApiError('bodyRequired');
                    }
                }
            }
            if (count($note['images']) + count($uploads) > 8) throw new ApiError('tooManyImages');
            foreach ($uploads as $upload) {
                $photo = $this->human->savePhoto($id, $signature,
                    self::requestId($upload['requestId'] ?? null), $upload['bytes'], $upload['mime']);
                $note['images'][] = $photo['id'];
            }
            $this->human->saveNote($id, $action, $note, $signature, $payload['requestId']);
            if ($action === 'note' && isset($payload['status']) && $payload['status'] !== '') {
                $this->status($id, $record, $payload['status']);
            }
        } else {
            throw new ApiError('invalidInput');
        }
    }

    public function receipt(string $request): bool
    {
        return (new RequestCache($this->assets . "\n" . $this->exhibits . "\nstructure"))->wasApplied(self::requestId($request));
    }

    /** @param Exhibit $record */
    private function status(string $id, array $record, mixed $status): void
    {
        if (!in_array($status, ['ok', 'problem', 'retired'], true)) {
            throw new ApiError('invalidStatus');
        }
        if ($record['status'] === $status) {
            return;
        }
        $path = $this->path($this->exhibits, $id . '/.exhibit.json');
        $meta = $this->readJson($path, $id);
        $meta['status'] = $status;
        if (array_key_exists('views', $meta)) {
            $meta['views'] = (object)self::readViews($meta['views']);
        }
        unset($meta['statusBy']);
        $this->writeJson($path, $meta);
    }

    public static function validateGlb(string $bytes): void
    {
        if (strlen($bytes) < 20 || substr($bytes, 0, 4) !== 'glTF') {
            throw new ApiError('invalidModel');
        }
        $header = unpack('Vversion/Vlength/VjsonLength/Vtype', substr($bytes, 4, 16));
        if ($header['version'] !== 2 || $header['length'] !== strlen($bytes) ||
            $header['type'] !== 0x4e4f534a || $header['jsonLength'] > strlen($bytes) - 20) {
            throw new ApiError('invalidModel');
        }
        $json = json_decode(substr($bytes, 20, $header['jsonLength']), true);
        if (!is_array($json) || ($json['asset']['version'] ?? null) !== '2.0' ||
            empty($json['meshes']) || !empty($json['extensionsRequired'])) {
            throw new ApiError('invalidModel');
        }
        foreach (array_merge($json['buffers'] ?? [], $json['images'] ?? []) as $item) {
            if (isset($item['uri'])) {
                throw new ApiError('externalModelResource');
            }
        }
    }

    /** @return array{path: string, mime: 'model/gltf-binary'|'image/jpeg'|'image/png'|'image/webp'} */
    public function asset(string $kind, string $id): array
    {
        if ($kind === 'image') {
            return $this->human->photo(self::text($id, 200, errorKey: 'invalidId'));
        }
        if ($kind !== 'model' || !in_array($id, $this->modelFiles(), true)) {
            throw new ApiError('notFound', 404);
        }
        $path = $this->path($this->assets, $id);
        $bytes = file_get_contents($path);
        if ($bytes === false) {
            throw new ApiError('storageRead', 503);
        }
        self::validateGlb($bytes);
        return ['path' => $path, 'mime' => 'model/gltf-binary'];
    }

    public function namedPhoto(string $exhibit, string $name): array
    {
        return $this->human->namedPhoto(self::exhibitId($exhibit), $name);
    }
}
