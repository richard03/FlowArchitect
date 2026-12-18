<?php
declare(strict_types=1);
// Stored diagrams: shared by the editor's API (public/api.php) and the MCP server (src/mcp.php).
require_once __DIR__ . '/db.php';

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
            $c = sign_resolved($c, $prev, $user);
            $c['replies'] = merge_replies($prev['replies'] ?? [], $c['replies'] ?? [], $user, true);
        } else {
            $c['author'] = ['id' => $user['id'], 'name' => $user['name']];
            $c['created'] = gmdate('Y-m-d\\TH:i:s\\Z'); // server time, not the client's
            $c = sign_resolved($c, null, $user);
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
 * Anyone may resolve or reopen a thread. Who resolved it and when is recorded
 * by the server: an already resolved thread keeps its record, a newly resolved
 * one gets the current user and server time.
 */
function sign_resolved(array $c, ?array $prev, array $user): array {
    if (empty($c['resolved'])) { unset($c['resolved']); return $c; }
    $c['resolved'] = !empty($prev['resolved']) && is_array($prev['resolved'])
        ? $prev['resolved']
        : ['by' => ['id' => $user['id'], 'name' => $user['name']], 'at' => gmdate('Y-m-d\\TH:i:s\\Z')];
    return $c;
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
    $st = db()->prepare('SELECT name, data, rev, updated_at, created_by, deleted_at IS NOT NULL AS deleted FROM diagrams WHERE slug = ?');
    $st->execute([$slug]);
    $row = $st->fetch();
    if (!$row) return null;
    $row['deleted'] = (bool)$row['deleted'];
    $row['rev'] = (int)$row['rev'];
    $row['data'] = json_decode($row['data'], true) ?: [];
    return $row;
}

/** Stores a new diagram under a fresh slug and returns the slug. */
function create_diagram(string $name, array $data, int $userId): string {
    $st = db()->prepare('INSERT INTO diagrams (slug, name, data, created_by, last_viewed_at) VALUES (?, ?, ?, ?, CURRENT_TIMESTAMP)');
    for ($i = 0; ; $i++) {
        $slug = new_slug();
        try {
            $st->execute([$slug, $name, json_encode($data, JSON_UNESCAPED_UNICODE | JSON_THROW_ON_ERROR), $userId]);
            return $slug;
        } catch (PDOException $e) {
            if ($e->errorInfo[1] !== 1062 || $i >= 4) throw $e; // retry only on duplicate slug
        }
    }
}

/** Diagrams created by a user, last edited first. */
function list_diagrams(int $userId): array {
    $st = db()->prepare('SELECT slug, name, UNIX_TIMESTAMP(created_at) AS created, UNIX_TIMESTAMP(updated_at) AS updated FROM diagrams
                         WHERE created_by = ? AND deleted_at IS NULL ORDER BY updated_at DESC');
    $st->execute([$userId]);
    return $st->fetchAll();
}

/** Erases a diagram's content; the row stays as a marker so open tabs can't save the diagram back. */
function delete_diagram(string $slug, int $userId): void {
    db()->prepare("UPDATE diagrams SET name = '', data = '{}', deleted_at = CURRENT_TIMESTAMP WHERE slug = ? AND created_by = ?")
        ->execute([$slug, $userId]);
}
