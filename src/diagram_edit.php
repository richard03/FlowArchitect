<?php
declare(strict_types=1);
// Validated changes to a diagram's data, for the MCP tools (the editor does the same in app.js).
require_once __DIR__ . '/diagrams.php';

/** Same types, kinds and default sizes as TYPES in public/assets/app.js. */
const ELEMENT_TYPES = [
    'startEvent' => ['event', 36, 36], 'intermediateEvent' => ['event', 36, 36], 'timerEvent' => ['event', 36, 36],
    'messageEvent' => ['event', 36, 36], 'endEvent' => ['event', 36, 36],
    'task' => ['activity', 120, 80], 'userTask' => ['activity', 120, 80], 'serviceTask' => ['activity', 120, 80], 'subProcess' => ['activity', 140, 90],
    'exclusiveGateway' => ['gateway', 50, 50], 'parallelGateway' => ['gateway', 50, 50], 'inclusiveGateway' => ['gateway', 50, 50],
    'dataObject' => ['data', 36, 50], 'dataStore' => ['data', 50, 50],
    'textAnnotation' => ['annotation', 140, 50], 'pool' => ['pool', 700, 250],
    // Not part of the process: free text for workshops, and pictures (uploaded in the editor only).
    'heading' => ['text', 320, 56], 'text' => ['text', 220, 40], 'image' => ['image', 240, 160],
];
/** Kinds the editor lets people resize, with the smallest size. */
const ELEMENT_MIN_SIZE = ['activity' => [60, 40], 'annotation' => [40, 30], 'pool' => [200, 80], 'text' => [40, 20], 'image' => [20, 20]];
/** Kinds that are not part of the process and cannot be connected. */
const FREE_KINDS = ['text', 'image'];

/** A mistake in the input; the message goes to the AI client so it can correct itself. */
class EditError extends Exception {}

function kind_of(array $e): string { return ELEMENT_TYPES[$e['type']][0] ?? 'activity'; }

function edit_number(array $in, string $key, string $where): int|float {
    $v = $in[$key];
    if ((!is_int($v) && !is_float($v)) || abs($v) > 1e6) throw new EditError("$where: $key must be a number between -1000000 and 1000000");
    return $v;
}

function edit_label(mixed $v, string $where): string {
    if (!is_string($v)) throw new EditError("$where: label must be a string");
    if (mb_strlen($v) > 2000) throw new EditError("$where: label is longer than 2000 characters");
    return $v;
}

/** List of objects under $key, or an empty list when it is missing. */
function edit_list(array $args, string $key): array {
    $list = $args[$key] ?? [];
    if (!is_array($list) || !array_is_list($list)) throw new EditError("$key must be an array");
    if (count($list) > 1000) throw new EditError("$key: at most 1000 items per call");
    return $list;
}

/** Id given by the client (must be free), or a new random one. */
function edit_new_id(array $in, string $prefix, array $taken, string $where): string {
    if (!isset($in['id'])) return $prefix . bin2hex(random_bytes(5));
    $id = $in['id'];
    if (!is_string($id) || !preg_match('/^[A-Za-z_][A-Za-z0-9_-]{0,39}$/D', $id)) {
        throw new EditError("$where: id must start with a letter and contain only letters, digits, _ and - (max 40)");
    }
    if (isset($taken[$id])) throw new EditError("$where: id \"$id\" is already used");
    return $id;
}

/** Sets x, y, w, h and label from the input; a size only where the editor allows it. */
function edit_element_fields(array &$e, array $in, string $where): void {
    foreach (['x', 'y'] as $k) if (isset($in[$k])) $e[$k] = edit_number($in, $k, $where);
    foreach (['w', 'h'] as $i => $k) {
        if (!isset($in[$k])) continue;
        $min = ELEMENT_MIN_SIZE[kind_of($e)][$i] ?? null;
        if ($min === null) throw new EditError("$where: {$e['type']} has a fixed size, leave out w and h");
        $e[$k] = max($min, edit_number($in, $k, $where));
    }
    if (isset($in['label'])) $e['label'] = edit_label($in['label'], $where);
}

function edit_flow_fields(array &$f, array $in, array $elements, string $where): void {
    foreach (['from', 'to'] as $k) {
        if (!isset($in[$k])) continue;
        if (!is_string($in[$k]) || !isset($elements[$in[$k]])) throw new EditError("$where: $k does not match the id of any element");
        $f[$k] = $in[$k];
    }
    if (!isset($f['from'], $f['to'])) throw new EditError("$where: from and to are required");
    if ($f['from'] === $f['to']) throw new EditError("$where: an element cannot be connected to itself");
    if ($elements[$f['from']]['type'] === 'pool' || $elements[$f['to']]['type'] === 'pool') {
        throw new EditError("$where: pools cannot be connected, connect the elements inside");
    }
    if (in_array(kind_of($elements[$f['from']]), FREE_KINDS, true) || in_array(kind_of($elements[$f['to']]), FREE_KINDS, true)) {
        throw new EditError("$where: headings, texts and pictures cannot be connected");
    }
    foreach (['fromSide' => ['n', 'e', 's', 'w'], 'toSide' => ['n', 'e', 's', 'w'], 'style' => ['secondary']] as $k => $allowed) {
        if (!array_key_exists($k, $in)) continue;
        if (in_array($in[$k], $allowed, true)) $f[$k] = $in[$k];
        elseif ($in[$k] === 'auto' || $in[$k] === 'normal' || $in[$k] === null) unset($f[$k]);
        else throw new EditError("$where: invalid $k");
    }
}

/**
 * Applies the delete_*, update_*, add_* lists from $args to a diagram, in that order.
 * Everything is checked first or thrown away: on EditError the caller stores nothing.
 */
function edit_apply(array $data, array $args): array {
    $elements = array_column(is_array($data['elements'] ?? null) ? $data['elements'] : [], null, 'id');
    $flows = array_column(is_array($data['flows'] ?? null) ? $data['flows'] : [], null, 'id');

    foreach (['delete_elements' => 'elements', 'delete_flows' => 'flows'] as $key => $what) {
        foreach (edit_list($args, $key) as $id) {
            if (!is_string($id) || !isset($$what[$id])) throw new EditError("$key: unknown id " . json_encode($id));
            unset($$what[$id]);
        }
    }

    foreach (edit_list($args, 'update_elements') as $i => $in) {
        $where = "update_elements[$i]";
        $id = is_array($in) ? ($in['id'] ?? null) : null;
        if (!is_string($id) || !isset($elements[$id])) throw new EditError("$where: unknown id");
        $e = $elements[$id];
        if (isset($in['type']) && $in['type'] !== $e['type']) {
            $type = ELEMENT_TYPES[is_string($in['type']) ? $in['type'] : ''] ?? null;
            if (!$type) throw new EditError("$where: unknown type");
            if (($type[0] === 'pool') !== ($e['type'] === 'pool')) throw new EditError("$where: a pool cannot change into another type or back");
            if (($type[0] === 'image') !== ($e['type'] === 'image')) throw new EditError("$where: a picture cannot change into another type or back");
            $resized = $type[0] !== kind_of($e);
            $e['type'] = $in['type'];
            if ($resized) {                                   // keep the centre in place
                $e['x'] += ($e['w'] - $type[1]) / 2; $e['y'] += ($e['h'] - $type[2]) / 2;
                [, $e['w'], $e['h']] = $type;
            }
        }
        edit_element_fields($e, $in, $where);
        $elements[$id] = $e;
    }

    $unplaced = [];
    foreach (edit_list($args, isset($args['elements']) ? 'elements' : 'add_elements') as $i => $in) {
        $where = "new element #$i";
        if (!is_array($in) || !is_string($in['type'] ?? null) || !isset(ELEMENT_TYPES[$in['type']])) {
            throw new EditError("$where: type must be one of " . implode(', ', array_keys(ELEMENT_TYPES)));
        }
        if ($in['type'] === 'image') throw new EditError("$where: pictures can only be added in the editor");
        $id = edit_new_id($in, 'e_', $elements + $flows, $where);
        [, $w, $h] = ELEMENT_TYPES[$in['type']];
        $e = ['id' => $id, 'type' => $in['type'], 'x' => 0, 'y' => 0, 'w' => $w, 'h' => $h, 'label' => ''];
        edit_element_fields($e, $in, $where);
        if (isset($in['x']) !== isset($in['y'])) throw new EditError("$where: give both x and y, or neither");
        if (!isset($in['x'])) {
            if ($e['type'] === 'pool') throw new EditError("$where: a pool needs x and y");
            $unplaced[] = $id;
        }
        $elements[$id] = $e;
    }

    // Connections of deleted elements go with them.
    $flows = array_filter($flows, static fn(array $f): bool => isset($elements[$f['from'] ?? ''], $elements[$f['to'] ?? '']));
    foreach (edit_list($args, 'update_flows') as $i => $in) {
        $id = is_array($in) ? ($in['id'] ?? null) : null;
        if (!is_string($id) || !isset($flows[$id])) throw new EditError("update_flows[$i]: unknown id");
        edit_flow_fields($flows[$id], $in, $elements, "update_flows[$i]");
    }
    foreach (edit_list($args, isset($args['flows']) ? 'flows' : 'add_flows') as $i => $in) {
        $where = "new flow #$i";
        if (!is_array($in)) throw new EditError("$where: must be an object");
        $f = ['id' => edit_new_id($in, 'f_', $elements + $flows, $where)];
        edit_flow_fields($f, $in, $elements, $where);
        $flows[$f['id']] = $f;
    }

    if (!empty($args['auto_layout'])) {
        foreach ($elements as $e) if ($e['type'] === 'pool') throw new EditError('auto_layout does not support diagrams with pools, set x and y instead');
        $unplaced = array_keys($elements);
    }
    if ($unplaced) edit_layout($elements, $flows, array_map('strval', $unplaced));

    $data['elements'] = array_values($elements);
    $data['flows'] = array_values($flows);
    $data['comments'] = edit_sync_comments(is_array($data['comments'] ?? null) ? $data['comments'] : [], $elements);
    return $data;
}

/** Comments follow the element they are attached to (syncComments() in app.js). */
function edit_sync_comments(array $comments, array $elements): array {
    foreach ($comments as &$c) {
        if (!isset($c['attachedTo'])) continue;
        $e = $elements[$c['attachedTo']] ?? null;
        if ($e) { $c['x'] = $e['x'] + ($c['ox'] ?? 0); $c['y'] = $e['y'] + ($c['oy'] ?? 0); }
        else unset($c['attachedTo'], $c['ox'], $c['oy']);
    }
    unset($c);
    return $comments;
}

/**
 * Places the given elements left to right: the column is the longest path from a start, the first branch
 * of a split stays on the row of its predecessor and the others go below. Data objects and
 * annotations go above the process when they belong to its first row, otherwise under it, so that their lines stay clear. Everything lands below the elements that already have a position.
 */
function edit_layout(array &$elements, array $flows, array $ids): void {
    $set = array_fill_keys($ids, true);
    $isNode = static fn(string $id): bool => !in_array(kind_of($elements[$id]), ['data', 'annotation'], true);
    $next = $neighbour = [];
    foreach ($flows as $f) {
        [$a, $b] = [$f['from'], $f['to']];
        if (!isset($set[$a], $set[$b])) continue;
        if ($isNode($a) && $isNode($b)) $next[$a][] = $b;
        elseif ($isNode($a)) $neighbour[$b] ??= $a;
        elseif ($isNode($b)) $neighbour[$a] ??= $b;
    }
    $nodes = array_values(array_filter($ids, $isNode));
    $hasInput = [];
    foreach ($next as $tos) foreach ($tos as $b) $hasInput[$b] = true;

    // Depth-first search from the starts: gives a topological order and leaves out edges that go back (loops).
    $state = $order = $forward = [];
    $roots = array_merge(array_filter($nodes, static fn($id) => !isset($hasInput[$id])), $nodes);
    foreach ($roots as $root) {
        if (isset($state[$root])) continue;
        $state[$root] = 1;
        $stack = [[$root, 0]];
        while ($stack) {
            [$id, $i] = $stack[count($stack) - 1];
            $to = $next[$id][$i] ?? null;
            if ($to === null) { $state[$id] = 2; $order[] = $id; array_pop($stack); continue; }
            $stack[count($stack) - 1][1]++;
            if (($state[$to] ?? 0) !== 1) $forward[$id][] = $to;
            if (!isset($state[$to])) { $state[$to] = 1; $stack[] = [$to, 0]; }
        }
    }
    $order = array_reverse($order);
    $col = array_fill_keys($nodes, 0);
    foreach ($order as $id) foreach ($forward[$id] ?? [] as $to) $col[$to] = max($col[$to], $col[$id] + 1);

    $row = $want = $used = [];
    $byColumn = $order;
    usort($byColumn, static fn($a, $b) => $col[$a] <=> $col[$b]);           // stable: keeps the order inside a column
    foreach ($byColumn as $id) {
        $r = $want[$id] ?? 0;
        while (isset($used[$col[$id]][$r])) $r++;
        $used[$col[$id]][$r] = true;
        $row[$id] = $r;
        foreach ($forward[$id] ?? [] as $i => $to) $want[$to] = min($want[$to] ?? PHP_INT_MAX, $r + $i);
    }
    $below = ($row ? max($row) : -1) + 1;
    $above = -1;
    foreach ($ids as $id) {
        if ($isNode($id)) continue;
        $c = $col[$id] = $col[$neighbour[$id] ?? ''] ?? 0;
        [$r, $step] = ($row[$neighbour[$id] ?? ''] ?? 0) > 0 ? [$below, 1] : [$above, -1];
        while (isset($used[$c][$r])) $r += $step;
        $used[$c][$r] = true;
        $row[$id] = $r;
    }

    $width = [];
    $height = 0;
    foreach ($ids as $id) {
        $width[$col[$id]] = max($width[$col[$id]] ?? 0, $elements[$id]['w']);
        $height = max($height, $elements[$id]['h']);
    }
    ksort($width);
    $left = [];
    $x = 0;
    foreach ($width as $c => $w) { $left[$c] = $x; $x += $w + 100; }
    $pitch = max(130, $height + 50);
    $placed = array_filter($elements, static fn(array $e): bool => !isset($set[$e['id']]));
    $x0 = $placed ? min(array_column($placed, 'x')) : 0;
    $y0 = $placed ? max(array_map(static fn(array $e) => $e['y'] + $e['h'], $placed)) + 80 : 0;
    $top = min($row);
    foreach ($ids as $id) {
        $e = &$elements[$id];
        $e['x'] = (int)round($x0 + $left[$col[$id]] + ($width[$col[$id]] - $e['w']) / 2);
        $e['y'] = (int)round($y0 + ($row[$id] - $top) * $pitch + ($height - $e['h']) / 2);
        unset($e);
    }
}
