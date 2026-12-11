<?php

declare(strict_types=1);

/**
 * @phpstan-type Point array{float, float}
 * @phpstan-type PathNode array{p: Point, in: Point|null, out: Point|null}
 * @phpstan-type Wall array{
 *     id: string, name: string, height: float, thickness: float,
 *     nodes: non-empty-list<PathNode>, doors: list<array{float, float}>, closed?: true
 * }
 */
final class Walls
{
    private const MAX_BYTES = 524288;
    private const NS = 'http://www.w3.org/2000/svg';

    private static function number(mixed $value, float $min, float $max): float
    {
        if ((!is_float($value) && !is_int($value)) || !is_finite($value) || $value < $min || $value > $max) {
            throw new ApiError('invalidWalls');
        }
        return round($value, 6) + 0.0;
    }

    /** @return Point */
    private static function point(mixed $point): array
    {
        if (!is_array($point) || !array_is_list($point) || count($point) !== 2) throw new ApiError('invalidWalls');
        return array_map(fn($v) => self::number($v, -100000, 100000), $point);
    }

    /** @return list<Wall> */
    private static function validate(mixed $walls): array
    {
        if (!is_array($walls) || !array_is_list($walls) || count($walls) > 100) throw new ApiError('invalidWalls');
        $result = [];
        $ids = [];
        foreach ($walls as $wall) {
            $id = $wall['id'] ?? null;
            $name = $wall['name'] ?? null;
            if (!is_string($id) || !preg_match('/^wall-[a-zA-Z0-9_-]{8,80}$/D', $id) || isset($ids[$id]) ||
                !is_string($name) || strlen($name) > 160 || trim($name) === '' || preg_match('/[\x00-\x1f\x7f]/', $name)) {
                throw new ApiError('invalidWalls');
            }
            $ids[$id] = true;
            $height = self::number($wall['height'] ?? null, .01, 100);
            $thickness = self::number($wall['thickness'] ?? null, .01, 10);
            $closed = $wall['closed'] ?? false;
            if (!is_bool($closed)) throw new ApiError('invalidWalls');
            $nodes = $wall['nodes'] ?? null;
            $doors = $wall['doors'] ?? null;
            if (!is_array($nodes) || !array_is_list($nodes) || count($nodes) < ($closed ? 3 : 2) || count($nodes) > 100 ||
                !is_array($doors) || !array_is_list($doors) || count($doors) > 50) throw new ApiError('invalidWalls');
            $nodes = array_map(fn($node) => [
                'p' => self::point($node['p'] ?? null),
                'in' => isset($node['in']) ? self::point($node['in']) : null,
                'out' => isset($node['out']) ? self::point($node['out']) : null
            ], $nodes);
            foreach ($nodes as $index => $node) {
                if ($index > 0 && $node['p'] === $nodes[$index - 1]['p']) throw new ApiError('invalidWalls');
            }
            if ($closed && $nodes[0]['p'] === $nodes[array_key_last($nodes)]['p']) throw new ApiError('invalidWalls');
            $normalizedDoors = [];
            foreach ($doors as $door) {
                $start = self::number($door[0] ?? null, 0, 1);
                $end = self::number($door[1] ?? null, 0, 1);
                if ($start >= $end || count($door) !== 2) throw new ApiError('invalidWalls');
                $normalizedDoors[] = [$start, $end];
            }
            $result[] = compact('id', 'name', 'height', 'thickness', 'nodes') + ['doors' => $normalizedDoors] + ($closed ? ['closed' => true] : []);
        }
        return $result;
    }

    /** @param non-empty-list<PathNode> $nodes */
    private static function pathData(array $nodes, bool $closed): string
    {
        $d = 'M ' . implode(' ', $nodes[0]['p']);
        if ($closed && ($nodes[array_key_last($nodes)]['out'] || $nodes[0]['in'])) $nodes[] = $nodes[0];
        for ($i = 1; $i < count($nodes); $i++) {
            $previous = $nodes[$i - 1];
            $node = $nodes[$i];
            $d .= $previous['out'] || $node['in']
                ? ' C ' . implode(' ', [...($previous['out'] ?? $previous['p']), ...($node['in'] ?? $node['p']), ...$node['p']])
                : ' L ' . implode(' ', $node['p']);
        }
        return $d . ($closed ? ' Z' : '');
    }

    /** @return array{nodes: list<PathNode>, closed: bool} */
    private static function fromPath(string $d): array
    {
        $tokens = preg_split('/[\s,]+/', trim($d));
        $closed = end($tokens) === 'Z';
        if ($closed) array_pop($tokens);
        $nodes = [];
        for ($i = 0; $i < count($tokens);) {
            $command = $tokens[$i++];
            $length = match ($command) { 'M', 'L' => 2, 'C' => 6, default => 0 };
            if (!$length || ($nodes === []) !== ($command === 'M') || $i + $length > count($tokens)) {
                throw new ApiError('invalidWalls');
            }
            $values = array_slice($tokens, $i, $length);
            if (array_filter($values, fn($v) => !is_numeric($v))) throw new ApiError('invalidWalls');
            $values = array_map('floatval', $values);
            $point = array_slice($values, -2);
            $incoming = null;
            if ($command === 'C') {
                $previous = array_key_last($nodes);
                $outgoing = array_slice($values, 0, 2);
                $incoming = array_slice($values, 2, 2);
                if ($outgoing !== $nodes[$previous]['p']) $nodes[$previous]['out'] = $outgoing;
                if ($incoming === $point) $incoming = null;
            }
            $nodes[] = ['p' => $point, 'in' => $incoming, 'out' => null];
            $i += $length;
        }
        if ($closed && count($nodes) > 1 && $nodes[0]['p'] === $nodes[array_key_last($nodes)]['p']) {
            $end = array_pop($nodes);
            $nodes[0]['in'] = $end['in'];
        }
        return ['nodes' => $nodes, 'closed' => $closed];
    }

    /** @return array{walls: list<Wall>, wallsRevision: string|null, wallsInvalid?: true} */
    public static function read(string $path): array
    {
        clearstatcache(true, $path);
        if (!is_file($path)) return ['walls' => [], 'wallsRevision' => null];
        $body = @file_get_contents($path, false, null, 0, self::MAX_BYTES + 1);
        if ($body === false || strlen($body) > self::MAX_BYTES) throw new ApiError('invalidWalls', 503);
        $revision = hash('sha256', $body);
        try {
            if ($body === '' || str_contains($body, '<!')) throw new ApiError('invalidWalls');
            $document = new DOMDocument();
            if (!@$document->loadXML($body, LIBXML_NONET)) throw new ApiError('invalidWalls');
            $svg = $document->documentElement;
            if ($svg->localName !== 'svg' || $svg->namespaceURI !== self::NS) throw new ApiError('invalidWalls');
            $walls = [];
            foreach ($svg->childNodes as $pathNode) {
                if (!$pathNode instanceof DOMElement) continue;
                /** @var DOMElement $pathNode */
                if ($pathNode->localName !== 'path' || $pathNode->namespaceURI !== self::NS) throw new ApiError('invalidWalls');
                $height = $pathNode->getAttribute('data-height');
                $thickness = $pathNode->getAttribute('data-thickness');
                if (!is_numeric($height) || !is_numeric($thickness)) throw new ApiError('invalidWalls');
                $walls[] = [
                    'id' => $pathNode->getAttribute('id'),
                    'name' => $pathNode->getElementsByTagNameNS(self::NS, 'title')->item(0)?->textContent,
                    'height' => (float)$height,
                    'thickness' => (float)$thickness,
                    'doors' => json_decode($pathNode->getAttribute('data-doors') ?: '[]', true, 8, JSON_THROW_ON_ERROR)
                ] + self::fromPath($pathNode->getAttribute('d'));
            }
            return ['walls' => self::validate($walls), 'wallsRevision' => $revision];
        } catch (ApiError | JsonException) {
            // Keep floor navigation available and prevent edits from replacing unreadable data.
            return ['walls' => [], 'wallsRevision' => $revision, 'wallsInvalid' => true];
        }
    }

    public static function svg(mixed $value, string $signature): string
    {
        $walls = self::validate($value);
        $escape = fn($text) => htmlspecialchars($text, ENT_QUOTES | ENT_XML1, 'UTF-8');
        $paths = [];
        $xs = $zs = [];
        foreach ($walls as $wall) {
            foreach ($wall['nodes'] as $node) {
                foreach (array_filter($node) as [$x, $z]) {
                    $xs[] = $x;
                    $zs[] = $z;
                }
            }
            $paths[] = '  <path id="' . $wall['id'] . '" d="' . self::pathData($wall['nodes'], $wall['closed'] ?? false) .
                '" data-height="' . $wall['height'] . '" data-thickness="' . $wall['thickness'] .
                '" data-doors="' . $escape(json_encode($wall['doors'], JSON_THROW_ON_ERROR)) .
                '" stroke-width="' . $wall['thickness'] . '"><title>' . $escape($wall['name']) . '</title></path>';
        }
        $view = $xs ? [min($xs) - 5, min($zs) - 5, max($xs) - min($xs) + 10, max($zs) - min($zs) + 10] : [0, 0, 1, 1];
        $body = '<svg xmlns="' . self::NS . '" viewBox="' . implode(' ', $view) .
            '" fill="none" stroke="#a9b3bd" data-last-edited-by="' . $escape($signature) . '">' . "\n" .
            implode("\n", $paths) . "\n</svg>\n";
        if (strlen($body) > self::MAX_BYTES) throw new ApiError('invalidWalls');
        return $body;
    }
}
