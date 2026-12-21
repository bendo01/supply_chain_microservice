<?php
declare(strict_types=1);

namespace Supplier;

use Doctrine\DBAL\Connection;
use Doctrine\DBAL\DriverManager;
use Doctrine\ORM\EntityManager;
use Doctrine\ORM\EntityManagerInterface;
use Doctrine\ORM\ORMSetup;
use PDO;

final class Database
{
    private static ?EntityManagerInterface $entityManager = null;

    public static function entityManager(): EntityManagerInterface
    {
        if (self::$entityManager instanceof EntityManagerInterface && self::$entityManager->isOpen()) {
            return self::$entityManager;
        }

        $configuration = ORMSetup::createAttributeMetadataConfiguration(
            paths: [__DIR__ . '/Entity'],
            isDevMode: getenv('APP_ENV') !== 'prod',
        );
        $connection = DriverManager::getConnection(self::connectionParameters(), $configuration);

        try {
            $connection->executeQuery('SELECT 1');
        } catch (\Throwable $exception) {
            throw new \RuntimeException('Unable to connect to the supplier database', 0, $exception);
        }

        return self::$entityManager = new EntityManager($connection, $configuration);
    }

    public static function connection(): Connection
    {
        return self::entityManager()->getConnection();
    }

    public static function serverConnection(): Connection
    {
        $parameters = self::connectionParameters();
        unset($parameters['dbname']);
        $connection = DriverManager::getConnection($parameters);
        try {
            $connection->executeQuery('SELECT 1');
        } catch (\Throwable $exception) {
            throw new \RuntimeException('Unable to connect to the MySQL server', 0, $exception);
        }
        return $connection;
    }

    public static function reset(): void
    {
        self::$entityManager = null;
    }

    private static function connectionParameters(): array
    {
        $host = getenv('DB_HOST') ?: '127.0.0.1';
        $port = getenv('DB_PORT') ?: '3306';
        $name = getenv('DB_NAME') ?: 'db_supplier';
        $charset = getenv('DB_CHARSET') ?: 'utf8mb4';
        $user = getenv('DB_USER') ?: 'root';
        $password = getenv('DB_PASSWORD') ?: '';

        return [
            'driver' => 'pdo_mysql',
            'host' => $host,
            'port' => (int) $port,
            'dbname' => $name,
            'charset' => $charset,
            'user' => $user,
            'password' => $password,
            'driverOptions' => [PDO::ATTR_EMULATE_PREPARES => false],
        ];
    }
}
