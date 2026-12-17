<?php
declare(strict_types=1);
require_once __DIR__ . '/../src/auth.php';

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

/**
 * Comment authorship is decided on the server, never trusted from the client:
 *  - a new comment gets the current user as author,
 *  - an existing comment keeps its stored author and creation time,
 *  - only the author may change a comment's text or delete it (anyone may move it).
 * Comments without an author (written before sign-in existed) can be edited by anyone.
 */
function merge_comments(array $old, array $new, array $user): array {
    $oldById = [];
    foreach ($old as $c) if (is_array($c) && isset($c['id'])) $oldById[(string)$c['id']] = $c;
    $mine = static fn(array $c): bool => !isset($c['author']['id']) || (int)$c['author']['id'] === $user['id'];

    $out = [];
    $seen = [];
    foreach ($new as $c) {
        if (!is_array($c) || !isset($c['id']) || isset($seen[(string)$c['id']])) continue;
        $id = (string)$c['id'];
        $seen[$id] = true;
        unset($c['author']);
        if (isset($oldById[$id])) {
            $prev = $oldById[$id];
            if (isset($prev['author'])) $c['author'] = $prev['author'];
            if (isset($prev['created'])) $c['created'] = $prev['created'];
            if (!$mine($prev)) $c['text'] = $prev['text'] ?? '';
            $c['replies'] = merge_replies($prev['replies'] ?? [], $c['replies'] ?? [], $user, true);
        } else {
            $c['author'] = ['id' => $user['id'], 'name' => $user['name']];
            $c['created'] = gmdate('Y-m-d\\TH:i:s\\Z'); // server time, not the client's
            $c['replies'] = merge_replies([], $c['replies'] ?? [], $user, false);
        }
        if (!$c['replies']) unset($c['replies']);
        $out[] = $c;
    }
    // Someone else's comment missing from the save (deleted, or this client simply hadn't loaded it yet) is kept.
    foreach ($oldById as $id => $prev) {
        if (!isset($seen[$id]) && !$mine($prev)) $out[] = $prev;
    }
    return $out;
}

/**
 * Replies in a comment thread follow the same rules as comments: the author is
 * always the signed-in user, only the author may edit or delete a reply, and
 * other people's replies missing from a save are kept.
 * $rootExisted=false means the whole thread is new to the server (e.g. restored
 * by undo); replies claiming another author are then dropped rather than
 * re-attributed to the current user.
 */
function merge_replies($old, $new, array $user, bool $rootExisted): array {
    $old = is_array($old) ? $old : [];
    $new = is_array($new) ? $new : [];
    $oldById = [];
    foreach ($old as $r) if (is_array($r) && isset($r['id'])) $oldById[(string)$r['id']] = $r;
    $mine = static fn(array $r): bool => isset($r['author']['id']) && (int)$r['author']['id'] === $user['id'];
    $out = [];
    $seen = [];
    foreach ($new as $r) {
        if (!is_array($r) || !isset($r['id']) || isset($seen[(string)$r['id']])) continue;
        $id = (string)$r['id'];
        $text = mb_substr(trim((string)($r['text'] ?? '')), 0, 10000);
        if (isset($oldById[$id])) {
            $prev = $oldById[$id];
            $seen[$id] = true;
            $out[] = ['id' => $id, 'text' => $mine($prev) && $text !== '' ? $text : ($prev['text'] ?? ''),
                      'created' => $prev['created'] ?? null, 'author' => $prev['author'] ?? null];
        } else {
            if ($text === '') continue;
            $claimed = $r['author']['id'] ?? $user['id'];
            if (!$rootExisted && (int)$claimed !== $user['id']) continue;
            $seen[$id] = true;
            $out[] = ['id' => $id, 'text' => $text, 'created' => gmdate('Y-m-d\\TH:i:s\\Z'),
                      'author' => ['id' => $user['id'], 'name' => $user['name']]];
        }
    }
    foreach ($oldById as $id => $prev) {
        if (!isset($seen[$id]) && !$mine($prev)) $out[] = $prev;
    }
    usort($out, fn($a, $b) => strcmp((string)($a['created'] ?? ''), (string)($b['created'] ?? '')));
    return $out;
}

/** Show authors under their current Google name. */
function refresh_author_names(array $comments): array {
    $ids = [];
    foreach ($comments as $c) {
        $ids[] = (int)($c['author']['id'] ?? 0);
        foreach ((is_array($c['replies'] ?? null) ? $c['replies'] : []) as $r) $ids[] = (int)($r['author']['id'] ?? 0);
    }
    $ids = array_values(array_unique(array_filter($ids)));
    if (!$ids) return $comments;
    $st = db()->prepare('SELECT id, name FROM users WHERE id IN (' . implode(',', array_fill(0, count($ids), '?')) . ')');
    $st->execute($ids);
    $names = array_column($st->fetchAll(), 'name', 'id');
    foreach ($comments as &$c) {
        $id = (int)($c['author']['id'] ?? 0);
        if ($id && isset($names[$id])) $c['author']['name'] = $names[$id];
        if (!empty($c['replies']) && is_array($c['replies'])) {
            foreach ($c['replies'] as &$r) {
                $rid = (int)($r['author']['id'] ?? 0);
                if ($rid && isset($names[$rid])) $r['author']['name'] = $names[$rid];
            }
            unset($r);
        }
    }
    unset($c);
    return $comments;
}

/** A diagram as stored, or null if it doesn't exist; a deleted one has 'deleted' => true and no data. */
function load_diagram(string $slug): ?array {
    $st = db()->prepare('SELECT name, data, updated_at, created_by, deleted_at IS NOT NULL AS deleted FROM diagrams WHERE slug = ?');
    $st->execute([$slug]);
    $row = $st->fetch();
    if (!$row) return null;
    $row['deleted'] = (bool)$row['deleted'];
    $row['data'] = json_decode($row['data'], true) ?: [];
    return $row;
}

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
        $st = db()->prepare('INSERT INTO diagrams (slug, name, data, created_by, last_viewed_at) VALUES (?, ?, ?, ?, CURRENT_TIMESTAMP)');
        for ($i = 0; $i < 5; $i++) {
            $slug = new_slug();
            try {
                $st->execute([$slug, $name, json_encode($src['data'], JSON_UNESCAPED_UNICODE), $user['id']]);
                respond(201, ['slug' => $slug]);
            } catch (PDOException $e) {
                if ($e->errorInfo[1] !== 1062) throw $e; // retry only on duplicate slug
            }
        }
        respond(500, ['error' => 'Nepodařilo se vytvořit diagram']);
    } catch (Throwable $e) {
        error_log('api.php create: ' . $e->getMessage());
        respond(500, ['error' => 'Chyba serveru']);
    }
}

// GET /api.php?action=mine  → diagrams created by the signed-in user, last edited first (File › Moje diagramy).
if (($_GET['action'] ?? '') === 'mine') {
    try {
        $st = db()->prepare('SELECT slug, name, UNIX_TIMESTAMP(created_at) AS created, UNIX_TIMESTAMP(updated_at) AS updated FROM diagrams
                             WHERE created_by = ? AND deleted_at IS NULL ORDER BY updated_at DESC');
        $st->execute([$user['id']]);
        respond(200, ['diagrams' => $st->fetchAll()]);
    } catch (Throwable $e) {
        error_log('api.php mine: ' . $e->getMessage());
        respond(500, ['error' => 'Chyba serveru']);
    }
}

// POST /api.php?action=delete  {slug}  → deletes a diagram; only its creator may.
// The content is erased, the row stays as a marker so open tabs can't save the diagram back.
if (($_GET['action'] ?? '') === 'delete') {
    if ($_SERVER['REQUEST_METHOD'] !== 'POST') respond(405, ['error' => 'Metoda není povolena']);
    $body = json_decode((string)file_get_contents('php://input'), true);
    $slug = (string)($body['slug'] ?? '');
    if (!preg_match(SLUG_PATTERN, $slug)) respond(400, ['error' => 'Neplatný identifikátor diagramu']);
    try {
        $row = load_diagram($slug);
        if (!$row || $row['deleted']) respond(404, ['error' => 'Diagram neexistuje']);
        if ((int)$row['created_by'] !== $user['id']) respond(403, ['error' => 'Smazat diagram může jen ten, kdo ho založil']);
        db()->prepare("UPDATE diagrams SET name = '', data = '{}', deleted_at = CURRENT_TIMESTAMP WHERE slug = ? AND created_by = ?")
            ->execute([$slug, $user['id']]);
        respond(200, ['ok' => true]);
    } catch (Throwable $e) {
        error_log('api.php delete: ' . $e->getMessage());
        respond(500, ['error' => 'Chyba serveru']);
    }
}

$slug = (string)($_GET['d'] ?? '');
if (!preg_match(SLUG_PATTERN, $slug)) respond(400, ['error' => 'Neplatný identifikátor diagramu']);

try {
    switch ($_SERVER['REQUEST_METHOD']) {
        case 'GET':
            if (isset($_GET['comments'])) {   // lightweight poll for other people's comments and replies
                $row = load_diagram($slug);
                if ($row && $row['deleted']) respond(410, ['error' => 'Diagram byl smazán']);
                $list = is_array($row['data']['comments'] ?? null) ? $row['data']['comments'] : [];
                respond(200, ['comments' => refresh_author_names($list)]);
            }
            $row = load_diagram($slug);
            if (!$row) respond(200, ['slug' => $slug, 'name' => 'Nový diagram', 'data' => null]);
            if ($row['deleted']) respond(410, ['error' => 'Diagram byl smazán']);
            // Record the view; "updated_at = updated_at" stops the ON UPDATE auto-timestamp,
            // so updated_at keeps meaning "last edited".
            db()->prepare('UPDATE diagrams SET last_viewed_at = CURRENT_TIMESTAMP, updated_at = updated_at WHERE slug = ?')
                ->execute([$slug]);
            $data = $row['data'];
            $data['comments'] = refresh_author_names(is_array($data['comments'] ?? null) ? $data['comments'] : []);
            respond(200, ['slug' => $slug, 'name' => $row['name'], 'data' => $data, 'updated_at' => $row['updated_at']]);

        case 'POST':
            $body = json_decode((string)file_get_contents('php://input'), true);
            if (!is_array($body) || !is_array($body['data'] ?? null)) respond(400, ['error' => 'Neplatná data']);
            $name = mb_substr(trim((string)($body['name'] ?? '')), 0, 255) ?: 'Nový diagram';
            $data = $body['data'];
            $pdo = db();
            $pdo->beginTransaction();
            $st = $pdo->prepare('SELECT data, deleted_at FROM diagrams WHERE slug = ? FOR UPDATE');
            $st->execute([$slug]);
            $cur = $st->fetch() ?: [];
            if (!empty($cur['deleted_at'])) { $pdo->rollBack(); respond(410, ['error' => 'Diagram byl smazán']); }
            $old = json_decode((string)($cur['data'] ?? '{}'), true) ?: [];
            $data['comments'] = merge_comments(
                is_array($old['comments'] ?? null) ? $old['comments'] : [],
                is_array($data['comments'] ?? null) ? $data['comments'] : [],
                $user
            );
            $pdo->prepare(
                // VALUES(col) instead of the "AS new" row alias: MariaDB has no row alias.
                // created_by is set only by the first save (the insert), so the creator never changes.
                'INSERT INTO diagrams (slug, name, data, created_by, last_viewed_at) VALUES (?, ?, ?, ?, CURRENT_TIMESTAMP)
                 ON DUPLICATE KEY UPDATE name = VALUES(name), data = VALUES(data), last_viewed_at = CURRENT_TIMESTAMP'
            )->execute([$slug, $name, json_encode($data, JSON_UNESCAPED_UNICODE), $user['id']]);
            $pdo->commit();
            respond(200, ['ok' => true, 'comments' => refresh_author_names($data['comments'])]);

        default:
            respond(405, ['error' => 'Metoda není povolena']);
    }
} catch (Throwable $e) {
    if (isset($pdo) && $pdo->inTransaction()) $pdo->rollBack();
    error_log('api.php: ' . $e->getMessage());
    respond(500, ['error' => 'Chyba serveru']);
}
