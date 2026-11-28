<?php
declare(strict_types=1);

// Single entry point for the JSON API. Routes come from PATH_INFO
// (api.php/people/3) or, for servers that don't pass it, ?r=people/3.

use HelpingHands\Api;
use HelpingHands\Database;
use HelpingHands\HttpError;

require __DIR__ . '/../src/Database.php';
require __DIR__ . '/../src/Api.php';

$config = is_file(__DIR__ . '/../config.php') ? require __DIR__ . '/../config.php' : [];
$dbPath = $config['db_path'] ?? getenv('HH_DB_PATH') ?: __DIR__ . '/../data/helping-hands.sqlite';

header('Content-Type: application/json; charset=utf-8');
header('Cache-Control: no-store');
header('X-Content-Type-Options: nosniff');

try {
    $method = $_SERVER['REQUEST_METHOD'] ?? 'GET';
    $route = $_SERVER['PATH_INFO'] ?? ($_GET['r'] ?? '');
    $query = $_GET;
    unset($query['r']);

    $body = [];
    if ($method !== 'GET') {
        $raw = file_get_contents('php://input') ?: '';
        if ($raw !== '') {
            $body = json_decode($raw, true);
            if (!is_array($body)) {
                throw new HttpError(400, 'Body must be JSON');
            }
        }
    }

    $pin = $_SERVER['HTTP_X_PIN'] ?? null;
    $api = new Api(Database::connect($dbPath), $_SERVER['HTTP_X_LOCAL_DATE'] ?? null, $_SERVER['HTTP_X_TZ_OFFSET'] ?? null);
    echo json_encode($api->handle($method, (string) $route, $query, $body, $pin), JSON_UNESCAPED_UNICODE);
} catch (HttpError $e) {
    http_response_code($e->status);
    echo json_encode(['error' => $e->getMessage()]);
} catch (Throwable $e) {
    error_log('[helping-hands] ' . $e);
    http_response_code(500);
    echo json_encode(['error' => 'Something went wrong on the server. Check the PHP error log.']);
}
