<?php
declare(strict_types=1);
require_once __DIR__ . '/../src/db.php';

try {
    $v = db()->query('SELECT VERSION()')->fetchColumn();   // db() also applies pending migrations
    $status = "MySQL OK ($v), schema version " . schema_version(db());
} catch (Throwable $e) {
    $status = 'MySQL ERROR: ' . $e->getMessage();
}
?>
<!DOCTYPE html>
<html lang="cs">
<head><meta charset="utf-8"><title>FlowArchitect</title></head>
<body>
<h1>FlowArchitect</h1>
<p>PHP <?= PHP_VERSION ?></p>
<p><?= htmlspecialchars($status) ?></p>
</body>
</html>
