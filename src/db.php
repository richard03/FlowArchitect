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

function db(): PDO {
    static $pdo = null;
    if ($pdo) return $pdo;
    env_load(__DIR__ . '/../.env');
    $dsn = sprintf('mysql:host=%s;port=%s;dbname=%s;charset=utf8mb4',
        $_ENV['DB_HOST'], $_ENV['DB_PORT'], $_ENV['DB_NAME']);
    $pdo = new PDO($dsn, $_ENV['DB_USER'], $_ENV['DB_PASS'], [
        PDO::ATTR_ERRMODE => PDO::ERRMODE_EXCEPTION,
        PDO::ATTR_DEFAULT_FETCH_MODE => PDO::FETCH_ASSOC,
    ]);
    return $pdo;
}

const SLUG_PATTERN = '/^[A-Za-z0-9]{12}$/';

/** Random, unguessable diagram identifier (12 × base62 ≈ 71 bits). */
function new_slug(): string {
    $alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789';
    $s = '';
    for ($i = 0; $i < 12; $i++) $s .= $alphabet[random_int(0, 61)];
    return $s;
}
