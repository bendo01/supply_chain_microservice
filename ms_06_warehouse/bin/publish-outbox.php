<?php
declare(strict_types=1);

require_once __DIR__ . '/../vendor/autoload.php';
require_once __DIR__ . '/../src/Config.php';
require_once __DIR__ . '/../src/Database.php';

use Warehouse\Config;
use Warehouse\Database;
use Warehouse\Entity\OutboxEvent;

Config::load(__DIR__ . '/../.env');

function publisherTarget(string $eventType): ?array
{
    $suffix = strtoupper(str_replace('.', '_', $eventType));
    $url = getenv('EVENT_PUBLISH_URL_' . $suffix);
    if ($url === false || trim($url) === '') {
        $url = getenv('EVENT_PUBLISH_URL');
    }
    if ($url === false || filter_var($url, FILTER_VALIDATE_URL) === false
        || !in_array(parse_url($url, PHP_URL_SCHEME), ['http', 'https'], true)) {
        return null;
    }

    $host = strtolower((string) parse_url($url, PHP_URL_HOST));
    if (in_array($host, ['example.com', 'example.net', 'example.org'], true)
        || preg_match('/\.(?:test|example|invalid)$/', $host) === 1
        || preg_match('/\.example\.(?:com|net|org)$/', $host) === 1) {
        return null;
    }

    $token = getenv('EVENT_PUBLISH_TOKEN_' . $suffix);
    if ($token === false || $token === '') {
        $token = getenv('EVENT_PUBLISH_TOKEN');
    }

    return ['url' => $url, 'token' => $token === false ? '' : $token];
}

if (!extension_loaded('curl')) {
    fwrite(STDERR, "The PHP cURL extension is required\n");
    exit(1);
}

$entityManager = Database::entityManager();
$connection = $entityManager->getConnection();
$published = 0;
$limit = max(1, min(100, (int) (getenv('OUTBOX_BATCH_SIZE') ?: 20)));

while ($published < $limit) {
    $connection->beginTransaction();
    try {
        $now = new DateTimeImmutable();
        $event = $entityManager->createQueryBuilder()
            ->select('e')
            ->from(OutboxEvent::class, 'e')
            ->where('e.status = :pending')
            ->andWhere('e.availableAt <= :now')
            ->andWhere('(e.lockedUntil IS NULL OR e.lockedUntil < :now)')
            ->setParameter('pending', 'PENDING')
            ->setParameter('now', $now)
            ->orderBy('e.createdAt', 'ASC')
            ->addOrderBy('e.id', 'ASC')
            ->setMaxResults(1)
            ->getQuery()
            ->getOneOrNullResult();
        if (!$event instanceof OutboxEvent) {
            $connection->commit();
            break;
        }
        $event->lockedUntil = $now->modify('+60 seconds');
        $event->attempts++;
        $entityManager->flush();
        $connection->commit();
    } catch (Throwable $exception) {
        if ($connection->isTransactionActive()) {
            $connection->rollBack();
        }
        $entityManager->clear();
        throw $exception;
    }

    $target = publisherTarget($event->eventType);
    $response = false;
    $curlError = '';
    $status = 0;
    if ($target !== null) {
        $envelope = [
            'event_id' => $event->id,
            'event_type' => $event->eventType,
            'occurred_at' => $event->createdAt->format('Y-m-d H:i:s'),
            'payload' => $event->payload,
        ];
        $headers = ['Content-Type: application/json', 'Accept: application/json'];
        if ($target['token'] !== '') {
            $headers[] = 'Authorization: Bearer ' . $target['token'];
        }
        $curl = curl_init($target['url']);
        curl_setopt_array($curl, [
            CURLOPT_POST => true,
            CURLOPT_POSTFIELDS => json_encode(
                $envelope,
                JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE | JSON_THROW_ON_ERROR
            ),
            CURLOPT_HTTPHEADER => $headers,
            CURLOPT_RETURNTRANSFER => true,
            CURLOPT_CONNECTTIMEOUT => 5,
            CURLOPT_TIMEOUT => 15,
            CURLOPT_SSL_VERIFYPEER => true,
            CURLOPT_SSL_VERIFYHOST => 2,
        ]);
        $response = curl_exec($curl);
        $curlError = curl_error($curl);
        $status = (int) curl_getinfo($curl, CURLINFO_RESPONSE_CODE);
        curl_close($curl);
    }

    $connection->beginTransaction();
    try {
        if ($target !== null && $response !== false && $status >= 200 && $status < 300) {
            $event->status = 'SENT';
            $event->sentAt = new DateTimeImmutable();
            $event->lockedUntil = null;
            $event->lastError = null;
            $published++;
        } else {
            $message = $target === null
                ? 'No valid HTTP(S) publisher URL configured for event ' . $event->eventType
                : ($response === false ? $curlError : "Publisher returned HTTP {$status}");
            $delay = min(300, 1 << min($event->attempts, 8));
            $event->lockedUntil = null;
            $event->lastError = substr($message, 0, 1000);
            $event->availableAt = (new DateTimeImmutable())->modify("+{$delay} seconds");
            fwrite(STDERR, "Failed to publish {$event->id}: {$message}\n");
        }
        $entityManager->flush();
        $connection->commit();
    } catch (Throwable $exception) {
        if ($connection->isTransactionActive()) {
            $connection->rollBack();
        }
        $entityManager->clear();
        throw $exception;
    }
}

fwrite(STDOUT, "Published {$published} event(s)\n");
