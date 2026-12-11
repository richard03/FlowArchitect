<?php
declare(strict_types=1);
// Self-installing database schema.
//
// Every file src/migrations/NNN_name.sql is applied exactly once, in order of NNN, the first time
// a request opens the database after a deploy. Applied versions are recorded in schema_migrations,
// so a new change to the schema = a new file with the next number; never edit an applied file.
//
// Rules for migration files (works in MySQL 8 and MariaDB):
//  - each statement ends with ";" at the end of a line (that is how the file is split);
//  - MySQL commits each DDL statement on its own, so a file that fails halfway stays half applied:
//    keep files small and write statements that can run again (IF NOT EXISTS, IF EXISTS).

const MIGRATIONS_DIR = __DIR__ . '/migrations';

/** @return array<int,string> version => file path, ascending */
function migration_files(): array {
    $files = [];
    foreach (glob(MIGRATIONS_DIR . '/*.sql') ?: [] as $f) {
        if (preg_match('/^(\d+)_[\w-]+\.sql$/', basename($f), $m)) $files[(int)$m[1]] = $f;
    }
    ksort($files);
    return $files;
}

/** Highest applied migration, 0 for an empty database. */
function schema_version(PDO $pdo): int {
    try {
        return (int)$pdo->query('SELECT COALESCE(MAX(version), 0) FROM schema_migrations')->fetchColumn();
    } catch (PDOException $e) {
        if ((int)($e->errorInfo[1] ?? 0) === 1146) return 0; // table doesn't exist yet
        throw $e;
    }
}

/** @return string[] statements of one migration file */
function sql_statements(string $sql): array {
    $out = [];
    foreach (preg_split('/;\s*$/m', $sql) as $part) {
        $stmt = trim(preg_replace('/^\s*--.*$/m', '', $part)); // drop whole-line comments
        if ($stmt !== '') $out[] = $stmt;
    }
    return $out;
}

/** Called on every connection: one cheap query when the schema is current. */
function migrate_if_needed(PDO $pdo): void {
    $files = migration_files();
    if (!$files || schema_version($pdo) >= array_key_last($files)) return;

    // Parallel requests right after a deploy: only one migrates, the others wait for it.
    // The lock name is server-wide, so it carries the database name (shared hosting).
    if ((int)$pdo->query("SELECT GET_LOCK(CONCAT('fa_migrate_', DATABASE()), 60)")->fetchColumn() !== 1) {
        throw new RuntimeException('migrate: could not get the migration lock');
    }
    try {
        $pdo->exec('CREATE TABLE IF NOT EXISTS schema_migrations (
            version    INT UNSIGNED NOT NULL PRIMARY KEY,
            name       VARCHAR(255) NOT NULL,
            applied_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci');
        $applied = array_flip(array_map('intval',
            $pdo->query('SELECT version FROM schema_migrations')->fetchAll(PDO::FETCH_COLUMN)));
        foreach ($files as $version => $file) {
            if (isset($applied[$version])) continue;
            foreach (sql_statements((string)file_get_contents($file)) as $sql) $pdo->exec($sql);
            $pdo->prepare('INSERT INTO schema_migrations (version, name) VALUES (?, ?)')
                ->execute([$version, basename($file)]);
            error_log('migrate: applied ' . basename($file));
        }
    } finally {
        $pdo->query("SELECT RELEASE_LOCK(CONCAT('fa_migrate_', DATABASE()))")->fetchColumn();
    }
}
