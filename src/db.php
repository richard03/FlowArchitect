<?php
declare(strict_types=1);

function env_load(string $file): void {
    if (!is_file($file)) return;
    foreach (file($file, FILE_IGNORE_NEW_LINES | FILE_SKIP_EMPTY_LINES) as $line) {
        if (str_starts_with(trim($line), '#') || !str_contains($line, '=')) continue;
        [$k, $v] = explode('=', $line, 2);
        $_ENV[trim($k)] = trim($v);
    }
}

/**
 * Configuration: .env (written by hand; the whole config locally) and then .env.deploy
 * (generated from GitHub secrets on every deploy; its values win).
 */
function config_load(): void {
    static $done = false;
    if ($done) return;
    $done = true;
    env_load(__DIR__ . '/../.env');
    env_load(__DIR__ . '/../.env.deploy');
}

function db(): PDO {
    static $pdo = null;
    if ($pdo) return $pdo;
    config_load();
    $dsn = sprintf('mysql:host=%s;port=%s;dbname=%s;charset=utf8mb4',
        $_ENV['DB_HOST'] ?? '127.0.0.1', $_ENV['DB_PORT'] ?? '3306', $_ENV['DB_NAME']);
    $pdo = new PDO($dsn, $_ENV['DB_USER'], $_ENV['DB_PASS'], [
        PDO::ATTR_ERRMODE => PDO::ERRMODE_EXCEPTION,
        PDO::ATTR_DEFAULT_FETCH_MODE => PDO::FETCH_ASSOC,
    ]);
    require_once __DIR__ . '/migrate.php';
    migrate_if_needed($pdo);
    return $pdo;
}

const SLUG_PATTERN = '/^[A-Za-z0-9]{12}$/';
const IMAGE_ID_PATTERN = '/^[0-9a-f]{20}$/';
const IMAGE_MAX_BYTES = 5 * 1024 * 1024;

/** Random, unguessable diagram identifier (12 × base62 ≈ 71 bits). */
function new_slug(): string {
    $alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789';
    $s = '';
    for ($i = 0; $i < 12; $i++) $s .= $alphabet[random_int(0, 61)];
    return $s;
}
