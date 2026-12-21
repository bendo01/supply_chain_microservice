<?php
declare(strict_types=1);

namespace Warehouse;

use PDO;
use PDOException;
use Doctrine\DBAL\DriverManager;
use Doctrine\ORM\EntityManager;
use Doctrine\ORM\ORMSetup;

final class Database
{
    public static function entityManager(): EntityManager
    {
        static $entityManager;
        if ($entityManager instanceof EntityManager) {
            return $entityManager;
        }

        return $entityManager = self::createEntityManager(self::path());
    }

    public static function createEntityManager(string $path): EntityManager
    {
        $configuration = ORMSetup::createAttributeMetadataConfiguration(
            [dirname(__DIR__) . '/src/Entity'],
            getenv('APP_ENV') !== 'production'
        );
        $connection = DriverManager::getConnection([
            'driver' => 'pdo_sqlite',
            'path' => $path,
        ], $configuration);
        $native = $connection->getNativeConnection();
        $native->exec('PRAGMA busy_timeout = 5000');
        $native->exec('PRAGMA foreign_keys = ON');
        if (defined('Pdo\\Sqlite::ATTR_TRANSACTION_MODE')) {
            $native->setAttribute(
                constant('Pdo\\Sqlite::ATTR_TRANSACTION_MODE'),
                constant('Pdo\\Sqlite::TRANSACTION_MODE_IMMEDIATE')
            );
        }

        return new EntityManager($connection, $configuration);
    }

    public static function migratePurchaseRequestReceipt(PDO $db): bool
    {
        $table = $db->query(
            "SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'purchase_request_items'"
        )->fetchColumn();
        if ($table !== 1) {
            return false;
        }

        $hasReceivedQuantity = false;
        foreach ($db->query('PRAGMA table_info(purchase_request_items)')->fetchAll() as $column) {
            if ($column['name'] === 'received_quantity') {
                $hasReceivedQuantity = true;
                break;
            }
        }
        if ($hasReceivedQuantity) {
            return false;
        }

        $db->exec(
            'ALTER TABLE purchase_request_items
             ADD COLUMN received_quantity INTEGER NOT NULL DEFAULT 0
             CHECK (received_quantity >= 0)'
        );

        return true;
    }

    public static function migratePurchaseRequestCancellation(PDO $db): bool
    {
        $tableSql = $db->query(
            "SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'purchase_requests'"
        )->fetchColumn();
        if (!is_string($tableSql) || str_contains($tableSql, "'CANCELLED'")) {
            return false;
        }

        $db->exec('PRAGMA foreign_keys = OFF');
        try {
            $db->beginTransaction();
            $db->exec(
                "CREATE TABLE purchase_requests_new (
                  id CHAR(36) NOT NULL PRIMARY KEY,
                  po_id VARCHAR(128) NULL UNIQUE,
                  supplier_id VARCHAR(128) NOT NULL,
                  status TEXT CHECK (status IN (
                    'REQUESTED', 'CONFIRMED', 'SHIPPED', 'DELIVERED', 'CANCELLED',
                    'PARTIALLY_RECEIVED', 'RECEIVED'
                  )) NOT NULL DEFAULT 'REQUESTED',
                  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
                  updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP
                )"
            );
            $db->exec(
                'INSERT INTO purchase_requests_new (id, po_id, supplier_id, status, created_at, updated_at)
                 SELECT id, po_id, supplier_id, status, created_at, updated_at FROM purchase_requests'
            );
            $db->exec('DROP TABLE purchase_requests');
            $db->exec('ALTER TABLE purchase_requests_new RENAME TO purchase_requests');
            $db->exec('CREATE INDEX IF NOT EXISTS idx_purchase_status ON purchase_requests (status, created_at)');
            $db->exec(
                'CREATE TRIGGER IF NOT EXISTS trg_purchase_requests_updated_at
                 AFTER UPDATE ON purchase_requests
                 WHEN NEW.updated_at = OLD.updated_at
                 BEGIN
                   UPDATE purchase_requests SET updated_at = CURRENT_TIMESTAMP WHERE rowid = NEW.rowid;
                 END'
            );
            $db->commit();
        } catch (\Throwable $exception) {
            if ($db->inTransaction()) {
                $db->rollBack();
            }
            throw $exception;
        } finally {
            $db->exec('PRAGMA foreign_keys = ON');
        }

        $violations = $db->query('PRAGMA foreign_key_check')->fetchAll();
        if ($violations !== []) {
            throw new \RuntimeException('Warehouse database migration introduced foreign key violations');
        }

        return true;
    }

    public static function path(): string
    {
        $path = getenv('DB_PATH') ?: 'database/warehouse.sqlite';
        $isWindowsAbsolute = preg_match('/^[A-Za-z]:[\\\\\/]/', $path) === 1;
        $isUncPath = str_starts_with($path, '\\\\') || str_starts_with($path, '//');

        return str_starts_with($path, '/') || $isWindowsAbsolute || $isUncPath || $path === ':memory:'
            ? $path
            : dirname(__DIR__) . '/' . $path;
    }

    public static function connection(): PDO
    {
        static $connection;
        if ($connection instanceof PDO) {
            return $connection;
        }

        $options = [
            PDO::ATTR_ERRMODE => PDO::ERRMODE_EXCEPTION,
            PDO::ATTR_DEFAULT_FETCH_MODE => PDO::FETCH_ASSOC,
        ];
        // SQLite has no SELECT ... FOR UPDATE: take the write lock when a
        // transaction starts so read-then-write sequences stay serialized.
        if (defined('Pdo\\Sqlite::ATTR_TRANSACTION_MODE')) {
            $options[constant('Pdo\\Sqlite::ATTR_TRANSACTION_MODE')] = constant('Pdo\\Sqlite::TRANSACTION_MODE_IMMEDIATE');
        }

        try {
            $connection = new PDO('sqlite:' . self::path(), null, null, $options);
            $connection->exec('PRAGMA busy_timeout = 5000');
            $connection->exec('PRAGMA foreign_keys = ON');
        } catch (PDOException $exception) {
            throw new \RuntimeException('Unable to open the warehouse database', 0, $exception);
        }

        return $connection;
    }
}
