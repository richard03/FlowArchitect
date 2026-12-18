<?php
declare(strict_types=1);
// The editor is only reachable via /d/<slug> (see router.php).
if (!preg_match('#^/d/[A-Za-z0-9]{12}/?$#', parse_url($_SERVER['REQUEST_URI'], PHP_URL_PATH) ?: '')) {
    header('Location: /', true, 302);
    exit;
}
require_once __DIR__ . '/../src/auth.php';
$me = require_login_page();
$v = static fn(string $f): int => (int)@filemtime(__DIR__ . '/assets/' . $f);
?>
<!DOCTYPE html>
<html lang="cs">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>FlowArchitect</title>
<link rel="stylesheet" href="/assets/app.css?v=<?= $v('app.css') ?>">
</head>
<body>

<svg id="canvas" class="tool-select" xmlns="http://www.w3.org/2000/svg">
  <defs>
    <pattern id="grid" width="20" height="20" patternUnits="userSpaceOnUse">
      <circle cx="1" cy="1" r="1" fill="#d4d4d8"/>
    </pattern>
    <marker id="arrow" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="10" markerHeight="10" markerUnits="userSpaceOnUse" orient="auto">
      <path d="M0,0 L10,5 L0,10 z" fill="#334155"/>
    </marker>
    <marker id="arrow-sel" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="10" markerHeight="10" markerUnits="userSpaceOnUse" orient="auto">
      <path d="M0,0 L10,5 L0,10 z" fill="#0d99ff"/>
    </marker>
    <marker id="arrow-sec" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="9" markerHeight="9" markerUnits="userSpaceOnUse" orient="auto">
      <path d="M0,0 L10,5 L0,10 z" fill="#94a3b8"/>
    </marker>
    <marker id="arrow-open" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="10" markerHeight="10" markerUnits="userSpaceOnUse" orient="auto">
      <path d="M0,0 L10,5 L0,10" fill="none" stroke="#334155" stroke-width="1.5"/>
    </marker>
    <marker id="arrow-open-sel" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="10" markerHeight="10" markerUnits="userSpaceOnUse" orient="auto">
      <path d="M0,0 L10,5 L0,10" fill="none" stroke="#0d99ff" stroke-width="1.5"/>
    </marker>
  </defs>
  <rect id="bg" width="100%" height="100%" fill="url(#grid)"/>
  <g id="world">
    <g id="layer-elements"></g>
    <g id="layer-flows"></g>
    <g id="layer-overlay"></g>
  </g>
  <rect id="marquee"/>
</svg>

<div id="comments-layer"></div>

<header id="menubar" class="panel">
  <div class="brand"><span class="logo"></span>FlowArchitect</div>
  <nav class="menus">
    <div class="menu" data-menu="file">
      <button class="menu-btn">File</button>
      <div class="menu-pop">
        <button class="mi" data-cmd="new"><span>New</span><kbd>nová záložka</kbd></button>
        <button class="mi" data-cmd="duplicate"><span>Duplicate</span></button>
        <button class="mi" data-cmd="import"><span>Import…</span><kbd>.json, .bpmn</kbd></button>
        <button class="mi" data-cmd="my-diagrams"><span>Moje diagramy…</span></button>
        <div class="mi has-sub">
          <span>Export</span><span class="chev">›</span>
          <div class="menu-pop sub">
            <div class="mh">Obrázky a dokumenty</div>
            <button class="mi" data-cmd="export-pdf"><span>PDF</span><kbd>.pdf</kbd></button>
            <button class="mi" data-cmd="export-png"><span>PNG</span><kbd>.png</kbd></button>
            <button class="mi" data-cmd="export-svg"><span>SVG</span><kbd>.svg</kbd></button>
            <div class="sep"></div>
            <div class="mh">Procesní nástroje</div>
            <button class="mi two" data-cmd="export-bpmn"><span>BPMN 2.0 XML<small>Camunda, bpmn.io, Signavio, Bizagi, ARIS…</small></span><kbd>.bpmn</kbd></button>
            <button class="mi two" data-cmd="export-drawio"><span>draw.io / diagrams.net<small>také Confluence a Jira</small></span><kbd>.drawio</kbd></button>
            <button class="mi two" data-cmd="export-json"><span>FlowArchitect JSON<small>kompletní záloha včetně komentářů</small></span><kbd>.json</kbd></button>
          </div>
        </div>
        <div class="sep"></div>
        <div class="mh">Recent</div>
        <div id="recent-list"></div>
      </div>
    </div>
    <div class="menu" data-menu="edit">
      <button class="menu-btn">Edit</button>
      <div class="menu-pop">
        <button class="mi" data-cmd="undo"><span>Zpět</span><kbd>⌘Z</kbd></button>
        <button class="mi" data-cmd="redo"><span>Znovu</span><kbd>⇧⌘Z</kbd></button>
        <div class="sep"></div>
        <button class="mi" data-cmd="cut"><span>Vyjmout</span><kbd>⌘X</kbd></button>
        <button class="mi" data-cmd="copy"><span>Kopírovat</span><kbd>⌘C</kbd></button>
        <button class="mi" data-cmd="paste"><span>Vložit</span><kbd>⌘V</kbd></button>
        <button class="mi" data-cmd="dup-sel"><span>Duplikovat</span><kbd>⌘D</kbd></button>
        <button class="mi" data-cmd="delete-sel"><span>Smazat</span><kbd>⌫</kbd></button>
        <div class="sep"></div>
        <button class="mi" data-cmd="select-all"><span>Vybrat vše</span><kbd>⌘A</kbd></button>
      </div>
    </div>
    <div class="menu" data-menu="view">
      <button class="menu-btn">View</button>
      <div class="menu-pop">
        <button class="mi check" data-cmd="toggle-comments"><span class="tick"></span><span>Comments</span></button>
        <button class="mi check" data-cmd="toggle-resolved"><span class="tick"></span><span>Zobrazit i vyřešené komentáře</span></button>
        <button class="mi check" data-cmd="toggle-grid"><span class="tick"></span><span>Grid</span></button>
        <div class="sep"></div>
        <button class="mi" data-cmd="zoom-fit"><span>Zobrazit vše</span><kbd>⇧1</kbd></button>
        <button class="mi" data-cmd="zoom-100"><span>Zoom 100 %</span><kbd>⌘0</kbd></button>
      </div>
    </div>
  </nav>
  <div class="mb-sep"></div>
  <input id="doc-name" type="text" value="Nový diagram" spellcheck="false" aria-label="Název diagramu">
  <button id="copy-link" class="doc-btn primary" title="Zkopírovat odkaz na tento diagram">
    <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"><path d="M6.5 9.5a3 3 0 0 0 4.2 0l2-2a3 3 0 0 0-4.2-4.2l-.8.8M9.5 6.5a3 3 0 0 0-4.2 0l-2 2a3 3 0 0 0 4.2 4.2l.8-.8"/></svg>
    <span>Kopírovat odkaz</span>
  </button>
  <div class="menu user-menu" data-menu="user">
    <button class="menu-btn avatar-btn" title="<?= htmlspecialchars($me['name'] . ' · ' . $me['email'], ENT_QUOTES) ?>"><span class="avatar" id="me-avatar"></span></button>
    <div class="menu-pop">
      <div class="user-card"><span class="avatar lg" id="me-avatar-lg"></span><span><strong><?= htmlspecialchars($me['name']) ?></strong><small><?= htmlspecialchars($me['email']) ?></small></span></div>
      <div class="sep"></div>
      <button class="mi" data-cmd="connect-ai"><span>Připojit AI (MCP)…</span></button>
      <form method="post" action="/logout"><button class="mi" type="submit"><span>Odhlásit se</span></button></form>
    </div>
  </div>
</header>

<aside id="palette" class="panel">
  <div id="palette-groups"></div>
  <div class="pal-hint">Přetáhněte prvek na plátno nebo na něj klikněte</div>
</aside>

<div id="toolbar" class="panel">
  <button class="tool active" data-tool="select" data-tip="Výběr  V">
    <svg viewBox="0 0 24 24"><path d="M5 3l14 8-6.5 1.5L10 19z" fill="currentColor" stroke="currentColor" stroke-width="1.5" stroke-linejoin="round"/></svg>
  </button>
  <button class="tool" data-tool="hand" data-tip="Ruka  H">
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d="M8 13V5.5a1.5 1.5 0 0 1 3 0V12M11 11.5v-7a1.5 1.5 0 0 1 3 0V12M14 11.5V6a1.5 1.5 0 0 1 3 0v8.5c0 4-2.5 6.5-6 6.5-2.6 0-4.2-1.2-5.6-3.4L3.6 14.6a1.4 1.4 0 0 1 2.3-1.6L8 15.5"/></svg>
  </button>
  <button class="tool" data-tool="comment" data-tip="Komentáře  C">
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round"><path d="M4 12a8 8 0 1 1 3.3 6.5L4 20l1.2-3.6A7.9 7.9 0 0 1 4 12z"/></svg>
    <span class="badge" id="comment-count" hidden></span>
  </button>
</div>

<div id="minimap" class="panel">
  <canvas width="220" height="140"></canvas>
  <div class="zoom-ctl">
    <button data-zoom="out" title="Oddálit (Ctrl −)">−</button>
    <button data-zoom="reset" id="zoom-label" title="Zobrazit 100 % (Ctrl 0)">100 %</button>
    <button data-zoom="in" title="Přiblížit (Ctrl +)">+</button>
    <button data-zoom="fit" title="Zobrazit vše (Shift 1)">Vše</button>
  </div>
</div>

<aside id="comments-panel" class="panel" hidden>
  <div class="cpanel-head">
    <span>Komentáře <span id="cpanel-count" class="cpanel-count"></span></span>
    <button id="cpanel-close" class="cp-close" title="Zavřít komentáře (C)">×</button>
  </div>
  <label class="cpanel-filter"><input type="checkbox" id="cpanel-show-resolved"> Zobrazit i vyřešené <span id="cpanel-resolved-count"></span></label>
  <div id="cpanel-list" class="cpanel-list"></div>
</aside>

<div id="status" class="panel"></div>

<script>window.FA_ME = <?= json_encode(['id' => $me['id'], 'name' => $me['name']], JSON_UNESCAPED_UNICODE | JSON_HEX_TAG | JSON_HEX_AMP) ?>;</script>
<script src="/assets/app.js?v=<?= $v('app.js') ?>"></script>
</body>
</html>
