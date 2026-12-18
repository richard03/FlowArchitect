<?php
declare(strict_types=1);
require_once __DIR__ . '/../src/auth.php';
require_once __DIR__ . '/../src/diagrams.php';
require_once __DIR__ . '/../src/oauth.php';

header('Content-Type: application/json; charset=utf-8');
header('Cache-Control: no-store');

function respond(int $code, array $body): never {
    http_response_code($code);
    echo json_encode($body, JSON_UNESCAPED_UNICODE);
    exit;
}

$user = current_user();
session_write_close(); // nothing below writes to the session; don't block parallel requests
if (!$user) respond(401, ['error' => 'Nepřihlášen']);

// POST /api.php?action=create  {from, name}  → copies a saved diagram under a fresh slug (File › Duplicate).
// The copy is made from the stored data, so comment authors can't be forged.
if (($_GET['action'] ?? '') === 'create') {
    if ($_SERVER['REQUEST_METHOD'] !== 'POST') respond(405, ['error' => 'Metoda není povolena']);
    $body = json_decode((string)file_get_contents('php://input'), true);
    $from = (string)($body['from'] ?? '');
    if (!preg_match(SLUG_PATTERN, $from)) respond(400, ['error' => 'Neplatný zdrojový diagram']);
    $name = mb_substr(trim((string)($body['name'] ?? '')), 0, 255) ?: 'Nový diagram';
    try {
        $src = load_diagram($from);
        if (!$src || $src['deleted']) respond(404, ['error' => 'Zdrojový diagram neexistuje']);
        respond(201, ['slug' => create_diagram($name, $src['data'], $user['id'])]);
    } catch (Throwable $e) {
        error_log('api.php create: ' . $e->getMessage());
        respond(500, ['error' => 'Chyba serveru']);
    }
}

// GET /api.php?action=mine  → diagrams created by the signed-in user, last edited first (File › Moje diagramy).
if (($_GET['action'] ?? '') === 'mine') {
    try {
        respond(200, ['diagrams' => list_diagrams($user['id'])]);
    } catch (Throwable $e) {
        error_log('api.php mine: ' . $e->getMessage());
        respond(500, ['error' => 'Chyba serveru']);
    }
}

// POST /api.php?action=delete  {slug}  → deletes a diagram; only its creator may.
if (($_GET['action'] ?? '') === 'delete') {
    if ($_SERVER['REQUEST_METHOD'] !== 'POST') respond(405, ['error' => 'Metoda není povolena']);
    $body = json_decode((string)file_get_contents('php://input'), true);
    $slug = (string)($body['slug'] ?? '');
    if (!preg_match(SLUG_PATTERN, $slug)) respond(400, ['error' => 'Neplatný identifikátor diagramu']);
    try {
        $row = load_diagram($slug);
        if (!$row || $row['deleted']) respond(404, ['error' => 'Diagram neexistuje']);
        if ((int)$row['created_by'] !== $user['id']) respond(403, ['error' => 'Smazat diagram může jen ten, kdo ho založil']);
        delete_diagram($slug, $user['id']);
        respond(200, ['ok' => true]);
    } catch (Throwable $e) {
        error_log('api.php delete: ' . $e->getMessage());
        respond(500, ['error' => 'Chyba serveru']);
    }
}

// GET /api.php?action=connections  → AI clients the user connected over MCP, and the address to connect to.
if (($_GET['action'] ?? '') === 'connections') {
    try {
        respond(200, ['url' => mcp_url(), 'connections' => oauth_connections($user['id'])]);
    } catch (Throwable $e) {
        error_log('api.php connections: ' . $e->getMessage());
        respond(500, ['error' => 'Chyba serveru']);
    }
}

// POST /api.php?action=disconnect  {id}  → revokes one of the user's connections; its tokens stop working at once.
if (($_GET['action'] ?? '') === 'disconnect') {
    if ($_SERVER['REQUEST_METHOD'] !== 'POST') respond(405, ['error' => 'Metoda není povolena']);
    $body = json_decode((string)file_get_contents('php://input'), true);
    try {
        oauth_disconnect((int)($body['id'] ?? 0), $user['id']);
        respond(200, ['ok' => true]);
    } catch (Throwable $e) {
        error_log('api.php disconnect: ' . $e->getMessage());
        respond(500, ['error' => 'Chyba serveru']);
    }
}

// GET /api.php?action=image&id=…  → bytes of a picture placed on a canvas. Ids are random; never changes.
if (($_GET['action'] ?? '') === 'image') {
    $id = (string)($_GET['id'] ?? '');
    if (!preg_match(IMAGE_ID_PATTERN, $id)) respond(400, ['error' => 'Neplatný obrázek']);
    try {
        $st = db()->prepare('SELECT mime, data FROM images WHERE id = ?');
        $st->execute([$id]);
        $img = $st->fetch();
    } catch (Throwable $e) {
        error_log('api.php image: ' . $e->getMessage());
        respond(500, ['error' => 'Chyba serveru']);
    }
    if (!$img) respond(404, ['error' => 'Obrázek neexistuje']);
    header('Content-Type: ' . $img['mime']);
    header('Cache-Control: private, max-age=31536000, immutable');
    header('X-Content-Type-Options: nosniff');
    header("Content-Security-Policy: default-src 'none'");
    echo $img['data'];
    exit;
}

// POST /api.php?action=upload-image&d=<slug>  body = the picture (PNG, JPEG, GIF or WebP, at most 5 MB) → {id, w, h}
if (($_GET['action'] ?? '') === 'upload-image') {
    if ($_SERVER['REQUEST_METHOD'] !== 'POST') respond(405, ['error' => 'Metoda není povolena']);
    $slug = (string)($_GET['d'] ?? '');
    if (!preg_match(SLUG_PATTERN, $slug)) respond(400, ['error' => 'Neplatný identifikátor diagramu']);
    $bytes = (string)file_get_contents('php://input', false, null, 0, IMAGE_MAX_BYTES + 1);
    if ($bytes === '') respond(400, ['error' => 'Prázdný soubor']);
    if (strlen($bytes) > IMAGE_MAX_BYTES) respond(413, ['error' => 'Obrázek je větší než 5 MB']);
    $info = @getimagesizefromstring($bytes);
    $mime = $info['mime'] ?? '';
    // Only raster formats: an SVG could carry scripts.
    if (!in_array($mime, ['image/png', 'image/jpeg', 'image/gif', 'image/webp'], true)) respond(415, ['error' => 'Podporované formáty jsou PNG, JPEG, GIF a WebP']);
    try {
        $row = load_diagram($slug);
        if ($row && $row['deleted']) respond(410, ['error' => 'Diagram byl smazán']);
        $id = bin2hex(random_bytes(10));
        db()->prepare('INSERT INTO images (id, diagram, mime, data, created_by) VALUES (?, ?, ?, ?, ?)')
            ->execute([$id, $slug, $mime, $bytes, $user['id']]);
        respond(201, ['id' => $id, 'w' => (int)$info[0], 'h' => (int)$info[1]]);
    } catch (Throwable $e) {
        error_log('api.php upload-image: ' . $e->getMessage());
        respond(500, ['error' => 'Chyba serveru']);
    }
}

$slug = (string)($_GET['d'] ?? '');
if (!preg_match(SLUG_PATTERN, $slug)) respond(400, ['error' => 'Neplatný identifikátor diagramu']);

try {
    switch ($_SERVER['REQUEST_METHOD']) {
        case 'GET':
            if (isset($_GET['comments'])) {   // lightweight poll: comments, and rev to notice other changes
                $row = load_diagram($slug);
                if ($row && $row['deleted']) respond(410, ['error' => 'Diagram byl smazán']);
                $list = is_array($row['data']['comments'] ?? null) ? $row['data']['comments'] : [];
                respond(200, ['rev' => $row['rev'] ?? 0, 'comments' => refresh_author_names($list)]);
            }
            $row = load_diagram($slug);
            if (!$row) respond(200, ['slug' => $slug, 'rev' => 0, 'name' => 'Nový diagram', 'data' => null]);
            if ($row['deleted']) respond(410, ['error' => 'Diagram byl smazán']);
            // Record the view; "updated_at = updated_at" stops the ON UPDATE auto-timestamp,
            // so updated_at keeps meaning "last edited".
            db()->prepare('UPDATE diagrams SET last_viewed_at = CURRENT_TIMESTAMP, updated_at = updated_at WHERE slug = ?')
                ->execute([$slug]);
            $data = $row['data'];
            $data['comments'] = refresh_author_names(is_array($data['comments'] ?? null) ? $data['comments'] : []);
            respond(200, ['slug' => $slug, 'rev' => $row['rev'], 'name' => $row['name'], 'data' => $data, 'updated_at' => $row['updated_at']]);

        case 'POST':
            $body = json_decode((string)file_get_contents('php://input'), true);
            if (!is_array($body) || !is_array($body['data'] ?? null)) respond(400, ['error' => 'Neplatná data']);
            $name = mb_substr(trim((string)($body['name'] ?? '')), 0, 255) ?: 'Nový diagram';
            $data = $body['data'];
            $pdo = db();
            $pdo->beginTransaction();
            $st = $pdo->prepare('SELECT name, data, rev, deleted_at FROM diagrams WHERE slug = ? FOR UPDATE');
            $st->execute([$slug]);
            $cur = $st->fetch() ?: [];
            if (!empty($cur['deleted_at'])) { $pdo->rollBack(); respond(410, ['error' => 'Diagram byl smazán']); }
            $old = json_decode((string)($cur['data'] ?? '{}'), true) ?: [];
            // Someone saved since this client last synced: it gets their version, merges its edits in and saves again.
            if ($cur && isset($body['rev']) && (int)$body['rev'] !== (int)$cur['rev']) {
                $pdo->rollBack();
                $old['comments'] = refresh_author_names(is_array($old['comments'] ?? null) ? $old['comments'] : []);
                respond(409, ['error' => 'Diagram se mezitím změnil', 'rev' => (int)$cur['rev'], 'name' => $cur['name'], 'data' => $old]);
            }
            $data['comments'] = merge_comments(
                is_array($old['comments'] ?? null) ? $old['comments'] : [],
                is_array($data['comments'] ?? null) ? $data['comments'] : [],
                $user
            );
            $pdo->prepare(
                // VALUES(col) instead of the "AS new" row alias: MariaDB has no row alias.
                // created_by is set only by the first save (the insert), so the creator never changes.
                'INSERT INTO diagrams (slug, name, data, created_by, last_viewed_at) VALUES (?, ?, ?, ?, CURRENT_TIMESTAMP)
                 ON DUPLICATE KEY UPDATE name = VALUES(name), data = VALUES(data), rev = rev + 1, last_viewed_at = CURRENT_TIMESTAMP'
            )->execute([$slug, $name, json_encode($data, JSON_UNESCAPED_UNICODE), $user['id']]);
            $pdo->commit();
            respond(200, ['ok' => true, 'rev' => (int)($cur['rev'] ?? 0) + 1, 'comments' => refresh_author_names($data['comments'])]);

        default:
            respond(405, ['error' => 'Metoda není povolena']);
    }
} catch (Throwable $e) {
    if (isset($pdo) && $pdo->inTransaction()) $pdo->rollBack();
    error_log('api.php: ' . $e->getMessage());
    respond(500, ['error' => 'Chyba serveru']);
}
