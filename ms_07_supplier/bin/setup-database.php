<?php
declare(strict_types=1);

require_once dirname(__DIR__) . '/vendor/autoload.php';

use Supplier\Config;
use Supplier\Database;

$projectRoot = dirname(__DIR__);
Config::load($projectRoot . '/.env');

try {
    $server = Database::serverConnection();

    $schema = file_get_contents($projectRoot . '/database/schema.sql');
    if ($schema === false) {
        throw new RuntimeException('Unable to read database/schema.sql');
    }

    foreach (array_filter(array_map('trim', explode(';', $schema))) as $statement) {
        $server->executeStatement($statement);
    }
    fwrite(STDOUT, "Supplier database schema installed\n");
} catch (Throwable $exception) {
    fwrite(STDERR, 'Database setup failed: ' . $exception->getMessage() . PHP_EOL);
    exit(1);
}
