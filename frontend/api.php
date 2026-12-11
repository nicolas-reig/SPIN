<?php

declare(strict_types=1);

ini_set('display_errors', '0');
require dirname(__DIR__) . '/backend/Store.php';
require dirname(__DIR__) . '/backend/Files.php';
require dirname(__DIR__) . '/backend/RequestCache.php';
require dirname(__DIR__) . '/backend/HumanFiles.php';
require dirname(__DIR__) . '/backend/JoinFiles.php';

function requestPayload(mixed $body): array
{
    if (!is_string($body)) throw new ApiError('invalidRequestBody');
    try {
        $payload = Store::decodeJson($body);
    } catch (JsonException) {
        throw new ApiError('invalidRequestBody');
    }
    if (!is_array($payload)) throw new ApiError('invalidRequestBody');
    return $payload;
}

function serveAsset(array $asset, array $query): never
{
    if (($_GET['view'] ?? '') === '1' && str_starts_with($asset['mime'], 'image/')) {
        $src = 'api.php?' . http_build_query($query, '', '&', PHP_QUERY_RFC3986);
        $src = htmlspecialchars($src, ENT_QUOTES | ENT_SUBSTITUTE, 'UTF-8');
        $name = htmlspecialchars(basename($asset['path']), ENT_QUOTES | ENT_SUBSTITUTE, 'UTF-8');
        header('Content-Type: text/html; charset=utf-8');
        header("Content-Security-Policy: default-src 'none'; img-src 'self'; style-src 'self'; base-uri 'none'");
        echo <<<HTML
<!doctype html>
<html>
    <head>
        <meta charset="utf-8">
        <meta name="viewport" content="width=device-width, initial-scale=1">
        <title>$name · SPIN</title>
        <link rel="stylesheet" href="css/photo.css">
    </head>
    <body><img src="$src" alt="$name"></body>
</html>
HTML;
    } else {
        header('Content-Type: ' . $asset['mime']);
        header("Content-Security-Policy: default-src 'none'");
        readfile($asset['path']);
    }
    exit;
}

header('X-Content-Type-Options: nosniff');
header('Cache-Control: no-store');
try {
    $configFile = dirname(__DIR__) . '/config.php';
    if (!is_readable($configFile)) throw new ApiError('configMissing', 503);
    try {
        $config = require $configFile;
    } catch (ParseError $error) {
        error_log('Invalid SPIN configuration: ' . $error->getMessage());
        throw new ApiError('configInvalid', 503);
    }
    if (!is_array($config)) throw new ApiError('configInvalid', 503);
    foreach (['assets_dir', 'exhibits_dir'] as $setting) {
        if (!is_string($config[$setting] ?? null) || trim($config[$setting]) === '') {
            throw new ApiError('configInvalid', 503);
        }
    }
    $store = new Store($config['assets_dir'], $config['exhibits_dir']);
    RequestCache::prune();
    if ($_SERVER['REQUEST_METHOD'] === 'GET') {
        if (($_GET['action'] ?? '') === 'photo') {
            $exhibitId = $_GET['exhibitId'] ?? '';
            $file = $_GET['file'] ?? '';
            serveAsset($store->namedPhoto($exhibitId, $file), ['action' => 'photo', 'exhibitId' => $exhibitId, 'file' => $file]);
        }
        if (($_GET['action'] ?? '') === 'asset') {
            $kind = $_GET['kind'] ?? '';
            $id = $_GET['id'] ?? '';
            serveAsset($store->asset($kind, $id), ['action' => 'asset', 'kind' => $kind, 'id' => $id]);
        }
        $result = ($_GET['action'] ?? '') === 'receipt' ? ['applied' => $store->receipt($_GET['requestId'] ?? '')] : $store->snapshot();
    } elseif ($_SERVER['REQUEST_METHOD'] === 'POST') {
        if (($_SERVER['HTTP_X_HUB_REQUEST'] ?? '') !== '1') {
            throw new ApiError('invalidRequest', 403);
        }
        if (isset($_SERVER['HTTP_ORIGIN'])) {
            $o = parse_url($_SERVER['HTTP_ORIGIN']);
            $host = ($o['host'] ?? '') . (isset($o['port']) ? ':' . $o['port'] : '');
            if ($host !== ($_SERVER['HTTP_HOST'] ?? '')) {
                throw new ApiError('invalidRequest', 403);
            }
        }
        if ((int)($_SERVER['CONTENT_LENGTH'] ?? 0) > 68 * 1024 * 1024) {
            throw new ApiError('requestTooLarge');
        }
        if (str_starts_with($_SERVER['CONTENT_TYPE'] ?? '', 'multipart/form-data') &&
            !$_POST && !$_FILES && (int)($_SERVER['CONTENT_LENGTH'] ?? 0) > 0) {
            throw new ApiError('uploadLimit', 503);
        }
        if (isset($_POST['payload'])) {
            $payload = requestPayload($_POST['payload']);
            if (!in_array($payload['action'] ?? '', ['note', 'correctNote'], true)) {
                throw new ApiError('invalidAction');
            }
            $attachments = $payload['attachments'] ?? [];
            if (!is_array($attachments)) throw new ApiError('invalidUpload');
            if (count($attachments) > 8) throw new ApiError('tooManyImages');
            $uploads = [];
            $seen = [];
            foreach ($attachments as $attachment) {
                $field = $attachment['field'] ?? '';
                if (!is_string($field) || !preg_match('/^photo_\d+$/', $field) || isset($seen[$field])) {
                    throw new ApiError('invalidUpload');
                }
                $seen[$field] = true;
                $file = $_FILES[$field] ?? null;
                $uploadError = $file['error'] ?? UPLOAD_ERR_NO_FILE;
                if ($uploadError === UPLOAD_ERR_INI_SIZE || $uploadError === UPLOAD_ERR_FORM_SIZE) {
                    throw new ApiError('uploadLimit', $uploadError === UPLOAD_ERR_INI_SIZE ? 503 : 422);
                }
                if ($uploadError === UPLOAD_ERR_PARTIAL) throw new ApiError('partialUpload');
                if ($uploadError === UPLOAD_ERR_NO_FILE) throw new ApiError('missingUpload');
                if ($uploadError === UPLOAD_ERR_NO_TMP_DIR || $uploadError === UPLOAD_ERR_CANT_WRITE) {
                    throw new ApiError('storageWrite', 503);
                }
                if ($uploadError !== UPLOAD_ERR_OK || !is_uploaded_file($file['tmp_name'])) {
                    throw new ApiError('invalidUpload');
                }
                $bytes = file_get_contents($file['tmp_name']);
                if ($bytes === false) throw new ApiError('storageRead', 503);
                if (strlen($bytes) > 8 * 1024 * 1024) throw new ApiError('photoTooLarge');
                $info = @getimagesize($file['tmp_name']);
                $mime = (new finfo(FILEINFO_MIME_TYPE))->file($file['tmp_name']);
                if (!$info || !in_array($mime, ['image/jpeg', 'image/png', 'image/webp'], true)) {
                    throw new ApiError('invalidImage');
                }
                if ($info[0] > 10000 || $info[1] > 10000) throw new ApiError('imageDimensions');
                $uploads[] = ['requestId' => Store::requestId($attachment['requestId'] ?? null),
                    'bytes' => $bytes, 'mime' => $mime];
            }
            $result = $store->mutate($payload, $uploads);
        } elseif (isset($_FILES['file'])) {
            throw new ApiError(($_POST['kind'] ?? '') === 'model' ? 'assetsReadOnly' : 'invalidUpload');
        } else {
            if ((int)($_SERVER['CONTENT_LENGTH'] ?? 0) > 2 * 1024 * 1024) {
                throw new ApiError('requestTooLarge');
            }
            $result = $store->mutate(requestPayload(file_get_contents('php://input')));
        }
    } else {
        throw new ApiError('invalidRequest', 405);
    }
    header('Content-Type: application/json; charset=utf-8');
    echo json_encode($result, JSON_THROW_ON_ERROR | JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES);
} catch (ApiError $e) {
    http_response_code($e->status);
    header('Content-Type: application/json');
    echo json_encode(['error' => $e->key, 'details' => $e->details], JSON_INVALID_UTF8_SUBSTITUTE);
} catch (Throwable $e) {
    error_log('Hub request failed: ' . get_class($e) . ': ' . $e->getMessage() . ' at ' . $e->getFile() . ':' . $e->getLine());
    http_response_code(503);
    header('Content-Type: application/json');
    echo '{"error":"storage"}';
}
