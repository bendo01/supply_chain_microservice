<?php
declare(strict_types=1);

require_once dirname(__DIR__) . '/vendor/autoload.php';

use Supplier\Config;
use Supplier\Database;

$projectRoot = dirname(__DIR__);
Config::load($projectRoot . '/.env');

$failed = false;
$check = static function (bool $condition, string $success, string $failure) use (&$failed): void {
    if ($condition) {
        fwrite(STDOUT, "[OK] {$success}" . PHP_EOL);
        return;
    }
    fwrite(STDERR, "[FAIL] {$failure}" . PHP_EOL);
    $failed = true;
};

$check(is_file($projectRoot . '/.env'), '.env exists', '.env is missing');
$check(extension_loaded('pdo_mysql'), 'PDO MySQL extension is loaded', 'PDO MySQL extension is missing');
$check(extension_loaded('curl'), 'PHP cURL extension is loaded', 'PHP cURL extension is missing');

$required = [
    'DB_NAME',
    'DB_USER',
    'SUPPLIER_ADMIN_ID',
    'OWNER_TOKEN',
    'SUPPLIER_ADMIN_TOKEN',
    'WAREHOUSE_MANAGER_TOKEN',
    'EVENT_CONSUMER_TOKEN',
];
foreach ($required as $key) {
    $value = getenv($key);
    $check($value !== false && trim($value) !== '', "{$key} is configured", "{$key} is missing");
}

$supplierId = getenv('SUPPLIER_ADMIN_ID');
$check(
    $supplierId !== false && !str_contains($supplierId, 'replace-with'),
    'SUPPLIER_ADMIN_ID is not a placeholder',
    'SUPPLIER_ADMIN_ID still uses a placeholder value'
);

$publisherUrl = getenv('EVENT_PUBLISH_URL');
$validPublisherUrl = is_string($publisherUrl)
    && filter_var($publisherUrl, FILTER_VALIDATE_URL) !== false
    && in_array(parse_url($publisherUrl, PHP_URL_SCHEME), ['http', 'https'], true);
$publisherHost = $validPublisherUrl ? strtolower((string) parse_url($publisherUrl, PHP_URL_HOST)) : '';
$reservedPublisherHost = in_array($publisherHost, ['example.com', 'example.net', 'example.org'], true)
    || preg_match('/\.(?:test|example|invalid)$/', $publisherHost) === 1
    || preg_match('/\.example\.(?:com|net|org)$/', $publisherHost) === 1;
$check(
    $validPublisherUrl && !$reservedPublisherHost,
    'EVENT_PUBLISH_URL is configured with a non-example HTTP(S) URL',
    'EVENT_PUBLISH_URL is missing, invalid, or still uses an example/reserved domain'
);

try {
    $connection = Database::connection();
    $connection->executeQuery('SELECT 1');
    $check(true, 'MySQL connection is available', 'MySQL connection is unavailable');

    $tables = $connection->fetchFirstColumn(
        "SELECT TABLE_NAME
         FROM information_schema.TABLES
         WHERE TABLE_SCHEMA = DATABASE()
           AND TABLE_NAME IN ('suppliers', 'supplier_products', 'purchase_orders', 'purchase_order_items', 'processed_events', 'outbox_events')"
    );
    $requiredTables = [
        'suppliers',
        'supplier_products',
        'purchase_orders',
        'purchase_order_items',
        'processed_events',
        'outbox_events',
    ];
    $missingTables = array_values(array_diff($requiredTables, $tables));
    $check(
        $missingTables === [],
        'Supplier database schema is complete',
        'Missing database table(s): ' . implode(', ', $missingTables)
    );
} catch (Throwable $exception) {
    $details = [];
    for ($current = $exception; $current !== null; $current = $current->getPrevious()) {
        $details[] = $current->getMessage();
    }
    $check(false, 'MySQL connection is available', 'MySQL connection is unavailable: ' . implode(' | ', array_unique($details)));
}

exit($failed ? 1 : 0);
