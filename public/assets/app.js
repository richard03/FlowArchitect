/* FlowArchitect – BPMN canvas editor */
(() => {
'use strict';

const NS = 'http://www.w3.org/2000/svg';
const LABEL_PX = 14;                                   // canvas label font size
const FONT = '"Inter", -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif';
const GRID = 10;
const MIN_ZOOM = 0.1, MAX_ZOOM = 4;
let zoomTarget = null, zoomAnchor = null, zoomRaf = 0;   // smooth wheel zoom state
const $ = (s, r = document) => r.querySelector(s);

const svg = $('#canvas');
const world = $('#world');
const layerEls = $('#layer-elements');
const layerFlows = $('#layer-flows');
const layerOv = $('#layer-overlay');
const marquee = $('#marquee');
const gridPat = $('#grid');
const bg = $('#bg');
const commentsLayer = $('#comments-layer');
const statusEl = $('#status');
const docNameInput = $('#doc-name');
const zoomLabel = $('#zoom-label');
const mm = $('#minimap canvas');

const diagramId = (location.pathname.match(/^\/d\/([A-Za-z0-9]{12})/) || [])[1];
if (!diagramId) location.replace('/');
const API = `/api.php?d=${diagramId}`;

/* ---------- Signed-in user (Google) ---------- */
const ME = window.FA_ME || { id: 0, name: '' };
const toLogin = () => location.assign('/login?next=' + encodeURIComponent(location.pathname));
const initials = name => (name || '?').trim().split(/\s+/).slice(0, 2).map(w => w[0]).join('').toUpperCase() || '?';
const AVATAR_COLORS = ['#0d99ff', '#7c3aed', '#db2777', '#ea580c', '#16a34a', '#0891b2', '#ca8a04', '#4f46e5'];
const userColor = id => id ? AVATAR_COLORS[id % AVATAR_COLORS.length] : '#a1a1aa';
const authorName = c => c.author?.name || 'Neznámý autor';
/** Comments without an author predate sign-in; anyone may edit those. The server enforces the same rule. */
const canEdit = c => !c.author || c.author.id === ME.id;
for (const el of [document.getElementById('me-avatar'), document.getElementById('me-avatar-lg')]) {
  if (!el) continue;
  el.textContent = initials(ME.name);
  el.style.background = userColor(ME.id);
}

/* ---------- Element types ---------- */
const TYPES = {
  startEvent:        { name: 'Počáteční událost', group: 'Události', kind: 'event',   w: 36,  h: 36,  icon: [22, 22] },
  intermediateEvent: { name: 'Mezilehlá událost', group: 'Události', kind: 'event',   w: 36,  h: 36,  icon: [22, 22] },
  timerEvent:        { name: 'Časovač',           group: 'Události', kind: 'event',   w: 36,  h: 36,  icon: [22, 22] },
  messageEvent:      { name: 'Zpráva',            group: 'Události', kind: 'event',   w: 36,  h: 36,  icon: [22, 22] },
  endEvent:          { name: 'Koncová událost',   group: 'Události', kind: 'event',   w: 36,  h: 36,  icon: [22, 22] },
  task:              { name: 'Úloha',             group: 'Aktivity', kind: 'activity', w: 120, h: 80,  icon: [30, 22], resizable: true, text: 'Úloha' },
  userTask:          { name: 'Uživatelská úloha', group: 'Aktivity', kind: 'activity', w: 120, h: 80,  icon: [30, 22], resizable: true, text: 'Uživatelská úloha' },
  serviceTask:       { name: 'Systémová úloha',   group: 'Aktivity', kind: 'activity', w: 120, h: 80,  icon: [30, 22], resizable: true, text: 'Systémová úloha' },
  subProcess:        { name: 'Podproces',         group: 'Aktivity', kind: 'activity', w: 140, h: 90,  icon: [30, 22], resizable: true, text: 'Podproces' },
  exclusiveGateway:  { name: 'Exkluzivní brána (XOR)', group: 'Brány', kind: 'gateway', w: 50, h: 50, icon: [26, 26] },
  parallelGateway:   { name: 'Paralelní brána (AND)',  group: 'Brány', kind: 'gateway', w: 50, h: 50, icon: [26, 26] },
  inclusiveGateway:  { name: 'Inkluzivní brána (OR)',  group: 'Brány', kind: 'gateway', w: 50, h: 50, icon: [26, 26] },
  dataObject:        { name: 'Datový objekt',     group: 'Data',     kind: 'data',    w: 36,  h: 50,  icon: [18, 24] },
  dataStore:         { name: 'Datové úložiště',   group: 'Data',     kind: 'data',    w: 50,  h: 50,  icon: [24, 22] },
  textAnnotation:    { name: 'Textová poznámka',  group: 'Ostatní',  kind: 'annotation', w: 140, h: 50, icon: [22, 22], resizable: true, text: 'Poznámka' },
  pool:              { name: 'Pool (účastník)',   group: 'Ostatní',  kind: 'pool',    w: 700, h: 250, icon: [32, 20], resizable: true, text: 'Účastník' },
  // Not part of the process: free text and pictures for workshops. They can't be connected and aren't exported to BPMN.
  heading:           { name: 'Nadpis',            group: 'Workshop', kind: 'text',    w: 320, h: 56,  icon: [24, 24], resizable: true, text: 'Nadpis', font: 28, lh: 34, bold: true },
  text:              { name: 'Text',              group: 'Workshop', kind: 'text',    w: 220, h: 40,  icon: [24, 24], resizable: true, text: 'Text', font: 16, lh: 21 },
  image:             { name: 'Obrázek',           group: 'Workshop', kind: 'image',   w: 240, h: 160, icon: [26, 22], resizable: true },
};
const MIN_SIZE = { activity: [60, 40], annotation: [40, 30], pool: [200, 80], text: [40, 20], image: [20, 20] };
/** Kinds outside the process: no connections, no BPMN. */
const FREE_KINDS = new Set(['text', 'image']);
const isFree = e => FREE_KINDS.has(kindOf(e));

/* ---------- State ---------- */
let state = { elements: [], flows: [], comments: [] };
let docName = 'Nový diagram';
let view = { x: 260, y: 120, k: 1 };
let selection = new Set();
let tool = 'select';
let spaceDown = false;
let drag = null;
let editor = null;
let commentPop = null;
let commentDrag = null; // { id, x, y, target } while a comment pin is being dragged
let undoStack = [], redoStack = [];
const prefs = Object.assign({ comments: true, grid: true, showResolved: false }, JSON.parse(localStorage.getItem('fa-prefs') || '{}'));
const savePrefs = () => localStorage.setItem('fa-prefs', JSON.stringify(prefs));

/* ---------- Helpers ---------- */
function el(tag, attrs = {}, parent) {
  const n = document.createElementNS(NS, tag);
  for (const [k, v] of Object.entries(attrs)) if (v !== null && v !== undefined) n.setAttribute(k, v);
  if (parent) parent.appendChild(n);
  return n;
}
const uid = p => p + Math.random().toString(36).slice(2, 10);
const snap = v => Math.round(v / GRID) * GRID;
const getEl = id => state.elements.find(e => e.id === id);
const getFlow = id => state.flows.find(f => f.id === id);
const selectedEls = () => state.elements.filter(e => selection.has(e.id));
const kindOf = e => TYPES[e.type].kind;

function toWorld(ev) {
  const r = svg.getBoundingClientRect();
  return { x: (ev.clientX - r.left - view.x) / view.k, y: (ev.clientY - r.top - view.y) / view.k };
}

const measureCtx = document.createElement('canvas').getContext('2d');
measureCtx.font = LABEL_PX + 'px ' + FONT;
function wrap(text, maxW) {
  const lines = [];
  for (const para of String(text).split('\n')) {
    let line = '';
    for (const word of para.split(/\s+/)) {
      if (!word) continue;
      const t = line ? line + ' ' + word : word;
      if (line && measureCtx.measureText(t).width > maxW) { lines.push(line); line = word; }
      else line = t;
    }
    lines.push(line);
  }
  return lines;
}
function textBlock(g, lines, x, y, anchor, lh = 15) {
  const t = el('text', { x, y, 'text-anchor': anchor, class: 'label' }, g);
  lines.forEach((l, i) => { el('tspan', { x, dy: i ? lh : 0 }, t).textContent = l; });
  return t;
}

/* ---------- Shape drawing (canvas + palette) ---------- */
function glyph(g, type, x, y, s) {
  const gg = el('g', { transform: `translate(${x},${y}) scale(${s})`, class: 'glyph' }, g);
  if (type === 'userTask') {
    el('circle', { cx: 8, cy: 5, r: 3.5 }, gg);
    el('path', { d: 'M1,16 C1,10.5 4,9.5 8,9.5 C12,9.5 15,10.5 15,16 Z' }, gg);
  } else if (type === 'serviceTask') {
    el('circle', { cx: 8, cy: 8, r: 5.5, class: 'gear', 'stroke-dasharray': '2.6 1.7' }, gg);
    el('circle', { cx: 8, cy: 8, r: 2.2 }, gg);
  }
}

function drawShape(g, type, w, h, small = false) {
  const cx = w / 2, cy = h / 2, r = Math.min(w, h) / 2;
  switch (type) {
    case 'startEvent': el('circle', { cx, cy, r: r - 1, class: 'shape ev-start' }, g); break;
    case 'endEvent':   el('circle', { cx, cy, r: r - 2, class: 'shape ev-end' }, g); break;
    case 'intermediateEvent': case 'timerEvent': case 'messageEvent': {
      el('circle', { cx, cy, r: r - 1, class: 'shape ev-mid' }, g);
      el('circle', { cx, cy, r: r - (small ? 3 : 4), class: 'line ev-mid-line' }, g);
      if (type === 'timerEvent') {
        el('circle', { cx, cy, r: r * 0.5, class: 'line' }, g);
        el('path', { d: `M${cx},${cy} V${cy - r * 0.38} M${cx},${cy} L${cx + r * 0.28},${cy + r * 0.12}`, class: 'line' }, g);
      } else if (type === 'messageEvent') {
        const ew = r * 0.9, eh = r * 0.6, x0 = cx - ew / 2, y0 = cy - eh / 2;
        el('rect', { x: x0, y: y0, width: ew, height: eh, class: 'line' }, g);
        el('path', { d: `M${x0},${y0} L${cx},${cy + eh * 0.1} L${x0 + ew},${y0}`, class: 'line' }, g);
      }
      break;
    }
    case 'task': case 'userTask': case 'serviceTask': case 'subProcess': {
      el('rect', { x: 0, y: 0, width: w, height: h, rx: Math.min(10, h / 5), class: 'shape activity' }, g);
      if (type === 'userTask' || type === 'serviceTask') small ? glyph(g, type, 2.5, 2.5, 0.5) : glyph(g, type, 7, 6, 1);
      if (type === 'subProcess') {
        const m = small ? 7 : 14, x0 = cx - m / 2, y0 = h - m - (small ? 2 : 5);
        el('rect', { x: x0, y: y0, width: m, height: m, class: 'line' }, g);
        el('path', { d: `M${cx},${y0 + m * .25} V${y0 + m * .75} M${x0 + m * .25},${y0 + m / 2} H${x0 + m * .75}`, class: 'line' }, g);
      }
      break;
    }
    case 'exclusiveGateway': case 'parallelGateway': case 'inclusiveGateway': {
      el('polygon', { points: `${cx},0 ${w},${cy} ${cx},${h} 0,${cy}`, class: 'shape gateway' }, g);
      if (type === 'exclusiveGateway') {
        const q = r * 0.3;
        el('path', { d: `M${cx - q},${cy - q} L${cx + q},${cy + q} M${cx + q},${cy - q} L${cx - q},${cy + q}`, class: 'line thick' }, g);
      } else if (type === 'parallelGateway') {
        const q = r * 0.4;
        el('path', { d: `M${cx},${cy - q} V${cy + q} M${cx - q},${cy} H${cx + q}`, class: 'line thick' }, g);
      } else {
        el('circle', { cx, cy, r: r * 0.38, class: 'line thick' }, g);
      }
      break;
    }
    case 'dataObject': {
      const f = small ? 5 : 10;
      el('path', { d: `M0,0 H${w - f} L${w},${f} V${h} H0 Z`, class: 'shape data' }, g);
      el('path', { d: `M${w - f},0 V${f} H${w}`, class: 'line' }, g);
      break;
    }
    case 'dataStore': {
      const e = Math.min(8, h / 6);
      el('path', { d: `M0,${e} V${h - e} A${cx},${e} 0 0 0 ${w},${h - e} V${e}`, class: 'shape data' }, g);
      el('ellipse', { cx, cy: e, rx: cx, ry: e, class: 'shape data' }, g);
      el('path', { d: `M0,${e * 2} A${cx},${e} 0 0 0 ${w},${e * 2}`, class: 'line' }, g);
      break;
    }
    case 'textAnnotation': {
      const b = small ? 6 : 14;
      el('rect', { x: 0, y: 0, width: w, height: h, class: 'hit' }, g);
      el('path', { d: `M${b},0 H0 V${h} H${b}`, class: 'line' }, g);
      break;
    }
    case 'heading': case 'text':
      if (small) {
        if (type === 'heading') el('path', { d: 'M4,5 H20 M12,5 V20', class: 'line thick' }, g);
        else el('path', { d: 'M3,6 H21 M3,11 H21 M3,16 H15', class: 'line' }, g);
      } else el('rect', { x: 0, y: 0, width: w, height: h, class: 'hit free-box' }, g);
      break;
    case 'image':
      if (small) {
        el('rect', { x: 0.5, y: 0.5, width: w - 1, height: h - 1, rx: 2, class: 'shape data' }, g);
        el('path', { d: `M3,${h - 4} L10,${h - 12} L15,${h - 7} L18,${h - 10} L${w - 3},${h - 4} Z`, class: 'line' }, g);
        el('circle', { cx: w - 7, cy: 7, r: 2.2, class: 'line' }, g);
      } else el('rect', { x: 0, y: 0, width: w, height: h, class: 'hit free-box' }, g);
      break;
    case 'pool':
      el('rect', { x: 0, y: 0, width: w, height: h, class: 'shape pool' }, g);
      el('rect', { x: 0, y: 0, width: small ? 8 : 30, height: h, class: 'pool-head' }, g);
      break;
  }
}

function drawLabel(g, e) {
  if (kindOf(e) === 'pool') g.querySelector('.pool-head')?.setAttribute('width', poolHeadW.get(e.id) || poolOwnHeadW(e));
  if (kindOf(e) === 'image') { drawImage(g, e); return; }
  const text = e.label || '';
  if (!text || editor?.id === e.id) return;
  const LH = 19;
  switch (kindOf(e)) {
    case 'activity': {
      const lines = wrap(text, e.w - 16);
      textBlock(g, lines, e.w / 2, e.h / 2 - (lines.length - 1) * LH / 2 + 4, 'middle', LH);
      break;
    }
    case 'annotation': textBlock(g, wrap(text, e.w - 20), 10, 20, 'start', LH); break;
    case 'text': {
      const t = TYPES[e.type];
      const tb = textBlock(g, freeTextLines(e), 4, 4 + t.font * 0.92, 'start', t.lh);
      tb.setAttribute('class', 'label t-' + e.type);
      break;
    }
    case 'pool': {
      const { lines, PLH } = poolLabelLines(e);
      const headW = poolHeadW.get(e.id) || poolOwnHeadW(e);
      const t = el('text', { x: 0, y: 0, transform: `translate(0,${e.h / 2}) rotate(-90)`, 'text-anchor': 'middle', class: 'label pool-label' }, g);
      const y0 = headW / 2 - (lines.length - 1) * PLH / 2 + 4;
      lines.forEach((l, i) => { el('tspan', { x: 0, y: y0 + i * PLH }, t).textContent = l; });
      break;
    }
    default: textBlock(g, wrap(text, 140), e.w / 2, e.h + 18, 'middle', LH);
  }
}

/* ---------- Free text and pictures ---------- */
/** Lines of a heading / text, wrapped to the box at its own font size. */
function freeTextLines(e) {
  const t = TYPES[e.type];
  measureCtx.font = (t.bold ? '700 ' : '') + t.font + 'px ' + FONT;
  const lines = wrap(e.label || '', Math.max(10, e.w - 8));
  measureCtx.font = LABEL_PX + 'px ' + FONT;
  return lines;
}
/** Height a heading / text needs for its wrapped label. */
const freeTextHeight = e => Math.ceil(freeTextLines(e).length * TYPES[e.type].lh + TYPES[e.type].font * 0.5);

const imageUrl = id => '/api.php?action=image&id=' + encodeURIComponent(id);
const imageData = new Map();      // picture id → data: URL, for exports (a standalone SVG can't load other files)
let inlineImages = false;
function drawImage(g, e) {
  if (!e.img) {
    el('rect', { x: 0, y: 0, width: e.w, height: e.h, class: 'image-missing' }, g);
    return;
  }
  const href = inlineImages ? imageData.get(e.img) : imageUrl(e.img);
  if (href) el('image', { href, x: 0, y: 0, width: e.w, height: e.h, preserveAspectRatio: 'none' }, g);
}
/** Load the pictures of these elements as data: URLs before an export. */
async function preloadImages(els = state.elements) {
  const ids = [...new Set(els.filter(e => e.type === 'image' && e.img && !imageData.has(e.img)).map(e => e.img))];
  await Promise.all(ids.map(async id => {
    try {
      const r = await fetch(imageUrl(id));
      if (!r.ok) return;
      const blob = await r.blob();
      imageData.set(id, await new Promise((res, rej) => { const fr = new FileReader(); fr.onload = () => res(fr.result); fr.onerror = rej; fr.readAsDataURL(blob); }));
    } catch {}
  }));
}

/** Shrink big pictures before upload (max 2400 px, under the server's 5 MB). */
async function prepareImage(file) {
  const MAX_BYTES = 5 * 1024 * 1024, MAX_PX = 2400;
  if (file.type === 'image/gif' && file.size <= MAX_BYTES) return file;          // keep animations
  const bmp = await createImageBitmap(file);
  const f = Math.min(1, MAX_PX / Math.max(bmp.width, bmp.height));
  if (f === 1 && file.size <= 1.5 * 1024 * 1024 && /^image\/(png|jpeg|webp)$/.test(file.type)) return file;
  const c = document.createElement('canvas');
  c.width = Math.round(bmp.width * f); c.height = Math.round(bmp.height * f);
  c.getContext('2d').drawImage(bmp, 0, 0, c.width, c.height);
  const enc = (type, q) => new Promise(res => c.toBlob(res, type, q));
  let out = file.type === 'image/jpeg' ? await enc('image/jpeg', 0.88) : await enc('image/png');
  if (out.size > MAX_BYTES || (out.type === 'image/png' && out.size > 2 * 1024 * 1024)) out = await enc('image/webp', 0.88);
  if (!out || out.size > MAX_BYTES) out = await enc('image/jpeg', 0.8);
  return out;
}

/** Upload pictures and put them on the canvas, the first one centred at `p` (world point). */
async function insertImages(files, p) {
  files = [...files].filter(f => /^image\/(png|jpeg|gif|webp)$/.test(f.type));
  if (!files.length) { toast('Podporované formáty jsou PNG, JPEG, GIF a WebP'); return; }
  if (deletedDoc) return;
  toast(files.length > 1 ? `Nahrávám obrázky (${files.length})…` : 'Nahrávám obrázek…');
  const added = [];
  for (const file of files) {
    try {
      const blob = await prepareImage(file);
      const r = await fetch('/api.php?action=upload-image&d=' + diagramId, { method: 'POST', headers: { 'Content-Type': blob.type }, body: blob });
      if (r.status === 401) { toLogin(); return; }
      const j = await r.json().catch(() => ({}));
      if (!r.ok) { toast(j.error || 'Obrázek se nepodařilo nahrát'); continue; }
      // Fit into 480 × 360 at most, keep the aspect ratio.
      const ratio = j.w / j.h || 1, f = Math.min(1, 480 / j.w, 360 / j.h);
      const w = Math.max(20, Math.round(j.w * f)), h = Math.max(20, Math.round(w / ratio));
      const off = added.length * 30;
      added.push({ id: uid('e_'), type: 'image', img: j.id, ratio, x: snap(p.x - w / 2) + off, y: snap(p.y - h / 2) + off, w, h, label: '' });
    } catch (e) {
      console.error(e);
      toast('Obrázek se nepodařilo nahrát');
    }
  }
  if (!added.length) return;
  pushHistory();
  state.elements.push(...added);
  selection = new Set(added.map(e => e.id));
  setTool('select');
  changed();
  toast(added.length > 1 ? 'Obrázky vloženy' : 'Obrázek vložen');
}
function pickImages(p) {
  const input = document.createElement('input');
  input.type = 'file';
  input.accept = 'image/png,image/jpeg,image/gif,image/webp';
  input.multiple = true;
  input.addEventListener('change', () => { if (input.files.length) insertImages(input.files, p); });
  input.click();
}
const viewCenter = () => { const r = svg.getBoundingClientRect(); return toWorld({ clientX: r.left + r.width / 2, clientY: r.top + r.height / 2 }); };

// Pictures dropped from the computer.
svg.addEventListener('dragover', ev => { if ([...ev.dataTransfer.types].includes('Files')) ev.preventDefault(); });
svg.addEventListener('drop', ev => {
  if (!ev.dataTransfer.files.length) return;
  ev.preventDefault();
  insertImages(ev.dataTransfer.files, toWorld(ev));
});

/* ---------- Pool headers ---------- */
/** Vertical pool label wrapped to the pool height. */
function poolLabelLines(e) {
  measureCtx.font = '600 ' + LABEL_PX + 'px ' + FONT;
  const lines = e.label ? wrap(e.label, Math.max(20, e.h - 16)) : [];
  measureCtx.font = LABEL_PX + 'px ' + FONT;
  return { lines, PLH: 17 };
}
/** Header width a pool needs for its own label (wider when the label wraps to 3+ lines). */
function poolOwnHeadW(e) {
  const { lines, PLH } = poolLabelLines(e);
  return Math.max(30, lines.length * PLH + 14);
}
/**
 * Pools that touch each other (stacked edge to edge with overlapping x-range) form a group,
 * and every pool in a group gets the widest header of the group.
 */
let poolHeadW = new Map();
function computePoolHeads() {
  const pools = state.elements.filter(e => e.type === 'pool');
  const parent = new Map(pools.map(p => [p.id, p.id]));
  const find = id => { while (parent.get(id) !== id) id = parent.get(id); return id; };
  const T = 1;
  for (let i = 0; i < pools.length; i++) for (let j = i + 1; j < pools.length; j++) {
    const a = pools[i], b = pools[j];
    const xOverlap = a.x < b.x + b.w && b.x < a.x + a.w;
    const yOverlap = a.y < b.y + b.h && b.y < a.y + a.h;
    const touchV = xOverlap && (Math.abs(a.y + a.h - b.y) <= T || Math.abs(b.y + b.h - a.y) <= T);
    const touchH = yOverlap && (Math.abs(a.x + a.w - b.x) <= T || Math.abs(b.x + b.w - a.x) <= T);
    if (touchV || touchH || (xOverlap && yOverlap)) parent.set(find(a.id), find(b.id));
  }
  const widest = new Map();
  for (const p of pools) { const r = find(p.id); widest.set(r, Math.max(widest.get(r) || 0, poolOwnHeadW(p))); }
  poolHeadW = new Map(pools.map(p => [p.id, widest.get(find(p.id))]));
}

/* ---------- Flow geometry ---------- */
const center = e => ({ x: e.x + e.w / 2, y: e.y + e.h / 2 });

function boundary(e, tx, ty) {
  const c = center(e), dx = tx - c.x, dy = ty - c.y;
  if (!dx && !dy) return c;
  const kind = kindOf(e);
  let t;
  if (kind === 'event') t = (e.w / 2) / Math.hypot(dx, dy);
  else if (kind === 'gateway') t = 1 / (Math.abs(dx) / (e.w / 2) + Math.abs(dy) / (e.h / 2));
  else t = Math.min(dx ? (e.w / 2) / Math.abs(dx) : Infinity, dy ? (e.h / 2) / Math.abs(dy) : Infinity);
  return { x: c.x + dx * t, y: c.y + dy * t };
}

function flowKind(a, b) {
  const ka = kindOf(a), kb = kindOf(b);
  if (ka === 'annotation' || kb === 'annotation') return 'annotation';
  if (ka === 'data' || kb === 'data') return 'data';
  return 'sequence';
}

/* Connection sides: n / e / s / w. A flow may pin its ends with fromSide / toSide; otherwise they're automatic. */
const SIDE_DIR = { n: { x: 0, y: -1 }, e: { x: 1, y: 0 }, s: { x: 0, y: 1 }, w: { x: -1, y: 0 } };
/** Point on a side; `off` shifts it along the side from the middle (used to fan out shared sides). */
function sideAnchor(e, side, off = 0) {
  const c = center(e);
  return side === 'n' ? { x: c.x + off, y: e.y } : side === 's' ? { x: c.x + off, y: e.y + e.h }
       : side === 'e' ? { x: e.x + e.w, y: c.y + off } : { x: e.x, y: c.y + off };
}
/** Side of element e that faces point p. */
function nearestSide(e, p) {
  const c = center(e), dx = (p.x - c.x) / Math.max(e.w, 1), dy = (p.y - c.y) / Math.max(e.h, 1);
  return Math.abs(dx) > Math.abs(dy) ? (dx > 0 ? 'e' : 'w') : (dy > 0 ? 's' : 'n');
}

/** Drop repeated points and middle points of straight segments. */
function simplifyPath(pts) {
  const out = [];
  for (const p of pts) {
    const q = out[out.length - 1];
    if (q && Math.abs(q.x - p.x) < 0.5 && Math.abs(q.y - p.y) < 0.5) continue;
    out.push(p);
  }
  for (let i = out.length - 2; i > 0; i--) {
    const a = out[i - 1], b = out[i], c = out[i + 1];
    if ((Math.abs(a.x - b.x) < 0.5 && Math.abs(b.x - c.x) < 0.5) || (Math.abs(a.y - b.y) < 0.5 && Math.abs(b.y - c.y) < 0.5)) out.splice(i, 1);
  }
  return out;
}

/**
 * Push a straight segment (at coordinate `pos` on `axis`, spanning `from`..`to` on the other axis)
 * outwards in direction `dir` until it no longer crosses any element (pools excluded).
 */
function clearLine(axis, dir, pos, from, to, G) {
  const lo = Math.min(from, to), hi = Math.max(from, to);
  for (let guard = 0; guard < 50; guard++) {
    const hit = state.elements.find(e => kindOf(e) !== 'pool' && (axis === 'y'
      ? e.x < hi && e.x + e.w > lo && e.y - G / 2 < pos && e.y + e.h + G / 2 > pos
      : e.y < hi && e.y + e.h > lo && e.x - G / 2 < pos && e.x + e.w + G / 2 > pos));
    if (!hit) break;
    pos = axis === 'y' ? (dir < 0 ? hit.y - G : hit.y + hit.h + G) : (dir < 0 ? hit.x - G : hit.x + hit.w + G);
  }
  return pos;
}

/** Orthogonal route between two pinned sides: leave/enter each side with a short straight stub. */
function routeSides(a, sa, b, sb, off1 = 0, off2 = 0) {
  const G = 20, p1 = sideAnchor(a, sa, off1), p2 = sideAnchor(b, sb, off2), d1 = SIDE_DIR[sa], d2 = SIDE_DIR[sb];
  const h1 = d1.x !== 0, h2 = d2.x !== 0;
  // Sides facing each other with room in between: straight, or one jog halfway.
  // Fanned-out neighbours get their jogs staggered so that parallel flows nest instead of crossing.
  const clampMid = (m, u, v) => Math.abs(u - v) < 12 ? (u + v) / 2 : Math.min(Math.max(m, Math.min(u, v) + 6), Math.max(u, v) - 6);
  if (h1 && h2 && d1.x === -d2.x && (p2.x - p1.x) * d1.x > 0) {
    const mx = clampMid((p1.x + p2.x) / 2 - off1 * Math.sign(p2.y - p1.y) * d1.x * 0.6, p1.x, p2.x);
    return simplifyPath([p1, { x: mx, y: p1.y }, { x: mx, y: p2.y }, p2]);
  }
  if (!h1 && !h2 && d1.y === -d2.y && (p2.y - p1.y) * d1.y > 0) {
    const my = clampMid((p1.y + p2.y) / 2 - off1 * Math.sign(p2.x - p1.x) * d1.y * 0.6, p1.y, p2.y);
    return simplifyPath([p1, { x: p1.x, y: my }, { x: p2.x, y: my }, p2]);
  }
  // One horizontal and one vertical side: a single corner when it lies in front of both.
  if (h1 !== h2) {
    const c = h1 ? { x: p2.x, y: p1.y } : { x: p1.x, y: p2.y };
    const ahead1 = h1 ? (c.x - p1.x) * d1.x > 0 : (c.y - p1.y) * d1.y > 0;
    const ahead2 = h2 ? (c.x - p2.x) * d2.x > 0 : (c.y - p2.y) * d2.y > 0;
    if (ahead1 && ahead2) return [p1, c, p2];
  }
  // Try the normal stub length and shorter ones (needed when elements sit close together); keep the cleanest.
  let best = null;
  for (const [g, penalty] of [[G, 0], [12, 15], [6, 30]]) {
    if (best && best.pts.length <= 5) break;                       // already clean (≤ 3 bends): skip shorter stubs
    const r = gridRoute(a, b, p1, d1, p2, d2, g);
    if (r && (!best || r.cost + penalty < best.cost)) best = { pts: r.pts, cost: r.cost + penalty };
  }
  return best ? best.pts : routeSidesSimple(a, sa, b, sb);
}

/**
 * Shortest orthogonal path with few bends that keeps clear of both end elements and of other
 * elements nearby. Searches a sparse grid made of lines just outside every obstacle.
 * Returns { pts, cost } or null when there is no such path.
 */
const routeCache = new Map();
function gridRoute(a, b, p1, d1, p2, d2, G) {
  // Cached by the geometry involved, so dragging one element doesn't re-route every other flow.
  const reg0 = { x1: Math.min(a.x, b.x) - 200, y1: Math.min(a.y, b.y) - 200, x2: Math.max(a.x + a.w, b.x + b.w) + 200, y2: Math.max(a.y + a.h, b.y + b.h) + 200 };
  const near = state.elements.filter(e => e !== a && e !== b && kindOf(e) !== 'pool'
    && e.x < reg0.x2 && e.x + e.w > reg0.x1 && e.y < reg0.y2 && e.y + e.h > reg0.y1);
  const key = [a, b, ...near].map(e => `${e.x},${e.y},${e.w},${e.h}`).join(';') + `|${p1.x},${p1.y},${d1.x},${d1.y}|${p2.x},${p2.y},${d2.x},${d2.y}|${G}`;
  if (routeCache.has(key)) return routeCache.get(key);
  const res = gridRouteSearch(a, b, near, p1, d1, p2, d2, G);
  if (routeCache.size > 2000) routeCache.clear();
  routeCache.set(key, res);
  return res;
}
function gridRouteSearch(a, b, near, p1, d1, p2, d2, G) {
  const s1 = { x: p1.x + d1.x * G, y: p1.y + d1.y * G }, s2 = { x: p2.x + d2.x * G, y: p2.y + d2.y * G };
  const M = G / 2, BEND = 30;
  const obst = [a, b, ...near];
  const inside = (x, y, o) => x > o.x - M && x < o.x + o.w + M && y > o.y - M && y < o.y + o.h + M;
  // The stubs themselves must be free, otherwise the elements are too close for a clean route.
  if (obst.some(o => inside(s1.x, s1.y, o) || inside(s2.x, s2.y, o))) return null;

  const xsSet = new Set([s1.x, s2.x]), ysSet = new Set([s1.y, s2.y]);
  for (const o of obst) { xsSet.add(o.x - G); xsSet.add(o.x + o.w + G); ysSet.add(o.y - G); ysSet.add(o.y + o.h + G); }
  if (a.x + a.w < b.x) xsSet.add((a.x + a.w + b.x) / 2); if (b.x + b.w < a.x) xsSet.add((b.x + b.w + a.x) / 2);
  if (a.y + a.h < b.y) ysSet.add((a.y + a.h + b.y) / 2); if (b.y + b.h < a.y) ysSet.add((b.y + b.h + a.y) / 2);
  const xs = [...xsSet].sort((m, n) => m - n), ys = [...ysSet].sort((m, n) => m - n);
  const NX = xs.length, NY = ys.length;
  const free = new Uint8Array(NX * NY);
  for (let ix = 0; ix < NX; ix++) for (let iy = 0; iy < NY; iy++) free[iy * NX + ix] = obst.some(o => inside(xs[ix], ys[iy], o)) ? 0 : 1;
  const segFree = (x1, y1, x2, y2) => !obst.some(o => {
    const lx = Math.min(x1, x2), hx = Math.max(x1, x2), ly = Math.min(y1, y2), hy = Math.max(y1, y2);
    return lx < o.x + o.w + M && hx > o.x - M && ly < o.y + o.h + M && hy > o.y - M;
  });
  const DIRS = [{ x: 1, y: 0 }, { x: 0, y: 1 }, { x: -1, y: 0 }, { x: 0, y: -1 }];
  const dirIdx = d => DIRS.findIndex(q => q.x === d.x && q.y === d.y);
  const si = xs.indexOf(s1.x), sj = ys.indexOf(s1.y), gi = xs.indexOf(s2.x), gj = ys.indexOf(s2.y);
  const startDir = dirIdx(d1), goalDir = dirIdx({ x: -d2.x, y: -d2.y });

  // Dijkstra over (grid node, heading) with a small binary heap.
  const N = NX * NY * 4, dist = new Float64Array(N).fill(Infinity), prev = new Int32Array(N).fill(-1);
  const heap = [];
  const push = (c, st) => { heap.push([c, st]); let i = heap.length - 1; while (i) { const p = (i - 1) >> 1; if (heap[p][0] <= heap[i][0]) break; [heap[p], heap[i]] = [heap[i], heap[p]]; i = p; } };
  const pop = () => { const top = heap[0], last = heap.pop(); if (heap.length) { heap[0] = last; let i = 0; for (;;) { const l = 2 * i + 1, r = l + 1; let m = i; if (l < heap.length && heap[l][0] < heap[m][0]) m = l; if (r < heap.length && heap[r][0] < heap[m][0]) m = r; if (m === i) break; [heap[m], heap[i]] = [heap[i], heap[m]]; i = m; } } return top; };
  const sid = ((sj * NX) + si) * 4 + startDir;
  dist[sid] = 0; push(0, sid);
  let best = -1, bestCost = Infinity;
  while (heap.length) {
    const [c, st] = pop();
    if (c > dist[st] || c >= bestCost) continue;
    const dir = st & 3, node = st >> 2, ix = node % NX, iy = (node / NX) | 0;
    if (ix === gi && iy === gj) {
      if (dir === (goalDir + 2) % 4) continue;                     // would arrive backwards
      const total = c + (dir === goalDir ? 0 : BEND);
      if (total < bestCost) { bestCost = total; best = st; }
      continue;
    }
    for (let nd = 0; nd < 4; nd++) {
      if (nd === (dir + 2) % 4) continue;                          // no U-turns
      const jx = ix + DIRS[nd].x, jy = iy + DIRS[nd].y;
      if (jx < 0 || jy < 0 || jx >= NX || jy >= NY || !free[jy * NX + jx]) continue;
      if (!segFree(xs[ix], ys[iy], xs[jx], ys[jy])) continue;
      const nst = ((jy * NX) + jx) * 4 + nd;
      const nc = c + Math.abs(xs[jx] - xs[ix]) + Math.abs(ys[jy] - ys[iy]) + (nd === dir ? 0 : BEND);
      if (nc < dist[nst]) { dist[nst] = nc; prev[nst] = st; push(nc, nst); }
    }
  }
  if (best < 0) return null;
  const pts = [];
  for (let st = best; st >= 0; st = prev[st]) { const node = st >> 2; pts.push({ x: xs[node % NX], y: ys[(node / NX) | 0] }); }
  pts.reverse();
  return { pts: simplifyPath([p1, ...pts, p2]), cost: bestCost };
}

/** Heuristic fallback when the grid search finds no path (e.g. boxes closer than the stub length). */
function routeSidesSimple(a, sa, b, sb) {
  const G = 20, p1 = sideAnchor(a, sa), p2 = sideAnchor(b, sb), d1 = SIDE_DIR[sa], d2 = SIDE_DIR[sb];
  const s1 = { x: p1.x + d1.x * G, y: p1.y + d1.y * G }, s2 = { x: p2.x + d2.x * G, y: p2.y + d2.y * G };
  const h1 = d1.x !== 0, h2 = d2.x !== 0;
  let mid;
  if (h1 && h2) {
    if (d1.x === -d2.x && (p2.x - p1.x) * d1.x > 0) {             // facing each other: one vertical jog in between
      // Measured between the sides themselves, not the stubs – boxes closer than two stubs must not loop.
      const mx = (p1.x + p2.x) / 2;
      return simplifyPath([p1, { x: mx, y: p1.y }, { x: mx, y: p2.y }, p2]);
    } else if (d1.x === d2.x) {                                     // same direction: go round the outer edge
      const x = clearLine('x', d1.x, d1.x > 0 ? Math.max(s1.x, s2.x) : Math.min(s1.x, s2.x), s1.y, s2.y, G);
      mid = [{ x, y: s1.y }, { x, y: s2.y }];
    } else {                                                        // back to back: pass between or around the boxes
      const my = a.y + a.h + G <= b.y ? (a.y + a.h + b.y) / 2 : b.y + b.h + G <= a.y ? (b.y + b.h + a.y) / 2
               : Math.max(a.y + a.h, b.y + b.h) + G;
      mid = [{ x: s1.x, y: my }, { x: s2.x, y: my }];
    }
  } else if (!h1 && !h2) {
    if (d1.y === -d2.y && (p2.y - p1.y) * d1.y > 0) {
      const my = (p1.y + p2.y) / 2;
      return simplifyPath([p1, { x: p1.x, y: my }, { x: p2.x, y: my }, p2]);
    } else if (d1.y === d2.y) {
      const y = clearLine('y', d1.y, d1.y > 0 ? Math.max(s1.y, s2.y) : Math.min(s1.y, s2.y), s1.x, s2.x, G);
      mid = [{ x: s1.x, y }, { x: s2.x, y }];
    } else {
      const mx = a.x + a.w + G <= b.x ? (a.x + a.w + b.x) / 2 : b.x + b.w + G <= a.x ? (b.x + b.w + a.x) / 2
               : Math.max(a.x + a.w, b.x + b.w) + G;
      mid = [{ x: mx, y: s1.y }, { x: mx, y: s2.y }];
    }
  } else {
    // One horizontal, one vertical end: a single corner if it lies in front of both sides.
    const c = h1 ? { x: p2.x, y: p1.y } : { x: p1.x, y: p2.y };
    const ahead1 = h1 ? (c.x - p1.x) * d1.x > 0 : (c.y - p1.y) * d1.y > 0;
    const ahead2 = h2 ? (c.x - p2.x) * d2.x > 0 : (c.y - p2.y) * d2.y > 0;
    if (ahead1 && ahead2) return [p1, c, p2];
    mid = [h1 ? { x: s1.x, y: s2.y } : { x: s2.x, y: s1.y }];
  }
  return simplifyPath([p1, s1, ...mid, s2, p2]);
}

/** Waypoints of flow f between a and b: orthogonal for sequence flows, straight for associations. */
function flowPoints(a, b, kind, f) {
  const port = f && kind === 'sequence' ? ports.get(f.id) : null;
  if (port && (port.off1 || port.off2)) return routeSides(a, port.sa, b, port.sb, port.off1, port.off2);
  if (f && (f.fromSide || f.toSide)) {
    const { sa, sb } = flowSides(a, b, f);
    if (kind !== 'sequence') return [sideAnchor(a, sa), sideAnchor(b, sb)];
    return routeSides(a, sa, b, sb);
  }
  if (kind !== 'sequence') {
    return [boundary(a, center(b).x, center(b).y), boundary(b, center(a).x, center(a).y)];
  }
  const ca = center(a), cb = center(b), GAP = 20;
  if (b.x >= a.x + a.w + GAP || b.x + b.w <= a.x - GAP) {
    const right = b.x >= a.x + a.w + GAP;
    const x1 = right ? a.x + a.w : a.x, x2 = right ? b.x : b.x + b.w;
    if (Math.abs(ca.y - cb.y) < 1) return [{ x: x1, y: ca.y }, { x: x2, y: ca.y }];
    const mx = (x1 + x2) / 2;
    return [{ x: x1, y: ca.y }, { x: mx, y: ca.y }, { x: mx, y: cb.y }, { x: x2, y: cb.y }];
  }
  const down = cb.y >= ca.y;
  const y1 = down ? a.y + a.h : a.y, y2 = down ? b.y : b.y + b.h;
  if (Math.abs(ca.x - cb.x) < 1) return [{ x: ca.x, y: y1 }, { x: ca.x, y: y2 }];
  const my = (y1 + y2) / 2;
  return [{ x: ca.x, y: y1 }, { x: ca.x, y: my }, { x: cb.x, y: my }, { x: cb.x, y: y2 }];
}
/** Sides a sequence flow leaves and enters by: pinned ones, otherwise what the automatic route uses. */
function flowSides(a, b, f) {
  if (f.fromSide || f.toSide) {
    const sa = f.fromSide || nearestSide(a, f.toSide ? sideAnchor(b, f.toSide) : center(b));
    return { sa, sb: f.toSide || nearestSide(b, sideAnchor(a, sa)) };
  }
  const GAP = 20;
  if (b.x >= a.x + a.w + GAP) return { sa: 'e', sb: 'w' };
  if (b.x + b.w <= a.x - GAP) return { sa: 'w', sb: 'e' };
  return center(b).y >= center(a).y ? { sa: 's', sb: 'n' } : { sa: 'n', sb: 's' };
}

/**
 * When several sequence flows meet the same side of an activity, spread their connection points
 * along that side (ordered by where the other end is, so they don't cross) instead of stacking them.
 */
let ports = new Map(), portsKey = '';
function computePorts() {
  // Only recompute when the geometry or the flows changed (not on mere selection changes).
  const key = state.elements.filter(e => kindOf(e) !== 'pool').map(e => `${e.id}:${e.x},${e.y},${e.w},${e.h}`).join(';')
    + '|' + state.flows.map(f => `${f.id}:${f.from}>${f.to}:${f.fromSide || ''}${f.toSide || ''}`).join(';');
  if (key === portsKey) return;
  portsKey = key;
  ports = new Map();
  const groups = new Map();
  for (const f of state.flows) {
    const a = getEl(f.from), b = getEl(f.to);
    if (!a || !b || flowKind(a, b) !== 'sequence') continue;
    const { sa, sb } = flowSides(a, b, f);
    ports.set(f.id, { sa, sb, off1: 0, off2: 0 });
    for (const [e, side, other, end] of [[a, sa, b, 'off1'], [b, sb, a, 'off2']]) {
      if (kindOf(e) !== 'activity') continue;
      const k = e.id + ':' + side;
      if (!groups.has(k)) groups.set(k, { e, side, list: [] });
      groups.get(k).list.push({ f, other, end });
    }
  }
  const shared = [...groups.values()].filter(g => g.list.length > 1);
  const place = (g, order) => {
    const vertical = g.side === 'n' || g.side === 's', len = vertical ? g.e.w : g.e.h;
    const step = Math.min(30, (len - 16) / order.length);
    order.forEach((it, i) => { ports.get(it.f.id)[it.end] = (i - (order.length - 1) / 2) * step; });
  };
  // Start from the natural order (by where the other end is)…
  for (const g of shared) {
    const vertical = g.side === 'n' || g.side === 's';
    g.list.sort((p, q) => (vertical ? center(p.other).x - center(q.other).x : center(p.other).y - center(q.other).y)
      || (p.f.id < q.f.id ? -1 : 1));
    place(g, g.list);
  }
  if (!shared.length) return;
  // …then, side by side, pick the order that gives the fewest crossings with all other flows.
  const routes = new Map();
  const routeOf = f => flowPoints(getEl(f.from), getEl(f.to), flowKind(getEl(f.from), getEl(f.to)), f);
  for (const f of state.flows) if (ports.has(f.id)) routes.set(f.id, routeOf(f));   // sequence flows only (orthogonal)
  const score = flows => {
    let n = 0;
    for (const f of flows) for (const [id, pts] of routes) {
      if (id === f.id || (flows.includes(getFlow(id)) && id < f.id)) continue;
      n += crossings(routes.get(f.id), pts);
    }
    return n;
  };
  for (let pass = 0; pass < 2; pass++) {
    for (const g of shared) {
      if (g.list.length > 4) continue;                              // keep the natural order for big fans
      const flows = g.list.map(it => it.f);
      let bestOrder = g.list, best = score(flows);
      for (const order of permutations(g.list)) {
        if (!best) break;
        place(g, order);
        flows.forEach(f => routes.set(f.id, routeOf(f)));
        const sc = score(flows);
        if (sc < best) { best = sc; bestOrder = order; }
      }
      g.list = bestOrder;
      place(g, bestOrder);
      flows.forEach(f => routes.set(f.id, routeOf(f)));
    }
  }
}

function* permutations(arr) {
  if (arr.length <= 1) { yield arr.slice(); return; }
  for (let i = 0; i < arr.length; i++) {
    const rest = [...arr.slice(0, i), ...arr.slice(i + 1)];
    for (const p of permutations(rest)) yield [arr[i], ...p];
  }
}

/** Number of places where two polylines cross or run on top of each other. */
function crossings(p, q) {
  let n = 0;
  const E = 0.5;
  for (let i = 0; i < p.length - 1; i++) {
    const a1 = p[i], a2 = p[i + 1];
    for (let j = 0; j < q.length - 1; j++) {
      const b1 = q[j], b2 = q[j + 1];
      const aH = Math.abs(a1.y - a2.y) < E, bH = Math.abs(b1.y - b2.y) < E;
      const ax1 = Math.min(a1.x, a2.x), ax2 = Math.max(a1.x, a2.x), ay1 = Math.min(a1.y, a2.y), ay2 = Math.max(a1.y, a2.y);
      const bx1 = Math.min(b1.x, b2.x), bx2 = Math.max(b1.x, b2.x), by1 = Math.min(b1.y, b2.y), by2 = Math.max(b1.y, b2.y);
      if (aH !== bH) {                                             // perpendicular: proper crossing
        const [h, v] = aH ? [[ax1, ax2, a1.y], [bx1, by1, by2]] : [[bx1, bx2, b1.y], [ax1, ay1, ay2]];
        if (v[0] > h[0] + E && v[0] < h[1] - E && h[2] > v[1] + E && h[2] < v[2] - E) n++;
      } else if (aH) {                                             // both horizontal: overlapping on one line
        if (Math.abs(a1.y - b1.y) < E && Math.min(ax2, bx2) - Math.max(ax1, bx1) > 1) n++;
      } else if (Math.abs(a1.x - b1.x) < E && Math.min(ay2, by2) - Math.max(ay1, by1) > 1) n++;
    }
  }
  return n;
}

const flowPath = (a, b, kind, f) => 'M' + flowPoints(a, b, kind, f).map(p => `${p.x},${p.y}`).join(' L');

/* ---------- Rendering ---------- */
function renderElements(parent = layerEls) {
  parent.replaceChildren();
  computePoolHeads();
  const ordered = [...state.elements].sort((a, b) => (b.type === 'pool') - (a.type === 'pool'));
  for (const e of ordered) {
    const g = el('g', { class: `el el-${kindOf(e)}`, 'data-id': e.id, transform: `translate(${e.x},${e.y})` }, parent);
    drawShape(g, e.type, e.w, e.h);
    drawLabel(g, e);
  }
}

function renderFlows(parent = layerFlows, interactive = true) {
  parent.replaceChildren();
  computePorts();
  for (const f of state.flows) {
    const a = getEl(f.from), b = getEl(f.to);
    if (!a || !b) continue;
    const kind = flowKind(a, b), sel = interactive && selection.has(f.id), d = flowPath(a, b, kind, f);
    const secondary = kind === 'sequence' && f.style === 'secondary';
    const g = el('g', { class: `flow flow-${kind}${secondary ? ' flow-secondary' : ''}${sel ? ' selected' : ''}`, 'data-flow': f.id }, parent);
    if (interactive) el('path', { d, class: 'flow-hit' }, g);
    const marker = kind === 'sequence' ? (secondary && !sel ? 'arrow-sec' : 'arrow') : kind === 'data' ? 'arrow-open' : null;
    el('path', { d, class: 'flow-line', 'marker-end': marker ? `url(#${marker}${sel ? '-sel' : ''})` : null }, g);
  }
}

function renderOverlay() {
  layerOv.replaceChildren();
  const k = view.k, sel = selectedEls(), pad = 4 / k;
  for (const e of sel) {
    el('rect', { x: e.x - pad, y: e.y - pad, width: e.w + 2 * pad, height: e.h + 2 * pad, class: 'sel-box' }, layerOv);
  }
  const showHandles = sel.length === 1 && !(drag && drag.mode === 'move' && drag.moved) && tool === 'select';
  if (showHandles) {
    const e = sel[0], t = TYPES[e.type];
    if (t.resizable) drawResizeHandles(e, k, pad);
    if (t.kind !== 'pool' && !FREE_KINDS.has(t.kind) && !(drag && drag.mode === 'connect')) {
      // One connector per side; dragging from it pins the flow to that side.
      const u = 1 / k, ANG = { e: 0, s: 90, w: 180, n: 270 };
      for (const side of ['n', 'e', 's', 'w']) {
        const a = sideAnchor(e, side), d = SIDE_DIR[side];
        const hx = a.x + d.x * 20 * u, hy = a.y + d.y * 20 * u;
        const hg = el('g', { class: 'handle conn', 'data-handle': 'connect', 'data-side': side,
          transform: `translate(${hx},${hy}) rotate(${ANG[side]}) scale(${u})` }, layerOv);
        el('circle', { cx: 0, cy: 0, r: 8 }, hg);
        el('path', { d: 'M-3.5,0 H3.5 M0.5,-3 L3.5,0 L0.5,3' }, hg);
      }
    }
  }
  // Ends of a single selected flow can be dragged to another side or another element.
  const selFlows = state.flows.filter(f => selection.has(f.id));
  if (tool === 'select' && selFlows.length === 1 && !sel.length && !(drag && drag.mode === 'endpoint')) {
    const f = selFlows[0], a = getEl(f.from), b = getEl(f.to);
    if (a && b) {
      const pts = flowPoints(a, b, flowKind(a, b), f);
      [['from', pts[0]], ['to', pts[pts.length - 1]]].forEach(([end, q]) =>
        el('circle', { cx: q.x, cy: q.y, r: 5 / k, class: 'handle flow-end', 'data-handle': 'endpoint', 'data-end': end }, layerOv));
    }
  }
  if (commentDrag?.target) {
    const t = getEl(commentDrag.target);
    if (t) el('rect', { x: t.x - pad, y: t.y - pad, width: t.w + 2 * pad, height: t.h + 2 * pad, rx: 4 / k, class: 'conn-target' }, layerOv);
  }
  if (drag && (drag.mode === 'connect' || drag.mode === 'endpoint') && drag.cur) {
    const tgt = drag.target && getEl(drag.target);
    if (tgt) {
      el('rect', { x: tgt.x - pad, y: tgt.y - pad, width: tgt.w + 2 * pad, height: tgt.h + 2 * pad, rx: 4 / k, class: 'conn-target' }, layerOv);
      const q = sideAnchor(tgt, drag.side);
      el('circle', { cx: q.x, cy: q.y, r: 5 / k, class: 'side-dot' }, layerOv);
    }
    const end = tgt ? sideAnchor(tgt, drag.side) : drag.cur;
    if (drag.mode === 'connect') {
      const a = getEl(drag.from), p1 = sideAnchor(a, drag.fromSide);
      el('line', { x1: p1.x, y1: p1.y, x2: end.x, y2: end.y, class: 'conn-temp', 'marker-end': 'url(#arrow-sel)' }, layerOv);
    } else {
      const f = getFlow(drag.flow), fixed = getEl(drag.end === 'from' ? f.to : f.from);
      const fixedSide = drag.end === 'from' ? f.toSide : f.fromSide;
      const q = fixedSide ? sideAnchor(fixed, fixedSide) : boundary(fixed, end.x, end.y);
      const [x1, y1, x2, y2] = drag.end === 'from' ? [end.x, end.y, q.x, q.y] : [q.x, q.y, end.x, end.y];
      el('line', { x1, y1, x2, y2, class: 'conn-temp', 'marker-end': 'url(#arrow-sel)' }, layerOv);
    }
  }
}

const RESIZE_CURSOR = { n: 'ns-resize', s: 'ns-resize', e: 'ew-resize', w: 'ew-resize', nw: 'nwse-resize', se: 'nwse-resize', ne: 'nesw-resize', sw: 'nesw-resize' };

/** Invisible strips along all four edges + visible squares in the corners. */
function drawResizeHandles(e, k, pad) {
  const x1 = e.x - pad, y1 = e.y - pad, x2 = e.x + e.w + pad, y2 = e.y + e.h + pad;
  const t = 8 / k, s = 9 / k;
  const edges = {
    n: [x1, y1 - t / 2, x2 - x1, t], s: [x1, y2 - t / 2, x2 - x1, t],
    w: [x1 - t / 2, y1, t, y2 - y1], e: [x2 - t / 2, y1, t, y2 - y1],
  };
  for (const [dir, [x, y, w, h]] of Object.entries(edges)) {
    el('rect', { x, y, width: w, height: h, class: 'handle resize-edge', 'data-handle': 'resize', 'data-dir': dir, style: `cursor:${RESIZE_CURSOR[dir]}` }, layerOv);
  }
  const corners = { nw: [x1, y1], ne: [x2, y1], sw: [x1, y2], se: [x2, y2] };
  for (const [dir, [cx, cy]] of Object.entries(corners)) {
    el('rect', { x: cx - s / 2, y: cy - s / 2, width: s, height: s, class: 'handle resize', 'data-handle': 'resize', 'data-dir': dir, style: `cursor:${RESIZE_CURSOR[dir]}` }, layerOv);
  }
}

function render() {
  renderElements();
  renderFlows();
  renderOverlay();
  renderComments();
  scheduleMinimap();
}
function renderSelection() { renderFlows(); renderOverlay(); }

function applyView() {
  const tr = `translate(${view.x},${view.y}) scale(${view.k})`;
  world.setAttribute('transform', tr);
  gridPat.setAttribute('patternTransform', tr);
  bg.setAttribute('fill', !prefs.grid || view.k < 0.35 ? 'transparent' : 'url(#grid)');
  zoomLabel.textContent = Math.round(view.k * 100) + ' %';
  renderOverlay();
  positionComments();
  if (editor) positionEditor();
  scheduleMinimap();
  saveViewLater();
}

/* ---------- View: zoom & pan ---------- */
function zoomAt(sx, sy, k) {
  k = Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, k));
  const r = svg.getBoundingClientRect();
  const px = sx - r.left, py = sy - r.top;
  const wx = (px - view.x) / view.k, wy = (py - view.y) / view.k;
  view.k = k; view.x = px - wx * k; view.y = py - wy * k;
  applyView();
}
function zoomCenter(k) {
  zoomTarget = null;
  const r = svg.getBoundingClientRect();
  zoomAt(r.left + r.width / 2, r.top + r.height / 2, k);
}
function centerOn(wx, wy) {
  const r = svg.getBoundingClientRect();
  view.x = r.width / 2 - wx * view.k;
  view.y = r.height / 2 - wy * view.k;
  applyView();
}
function contentBounds(els = state.elements) {
  if (!els.length) return null;
  let x1 = Infinity, y1 = Infinity, x2 = -Infinity, y2 = -Infinity;
  for (const e of els) {
    const below = ['event', 'gateway', 'data'].includes(kindOf(e)) && e.label;
    const lx = below ? Math.min(e.x, e.x + e.w / 2 - 72) : e.x, rx = below ? Math.max(e.x + e.w, e.x + e.w / 2 + 72) : e.x + e.w;
    const lines = below ? wrap(e.label, 140).length : 0;
    x1 = Math.min(x1, lx); y1 = Math.min(y1, e.y);
    x2 = Math.max(x2, rx); y2 = Math.max(y2, e.y + e.h + (below ? 8 + lines * 19 : 0));
  }
  return { x: x1, y: y1, w: x2 - x1, h: y2 - y1 };
}
function zoomToFit() {
  zoomTarget = null;
  const b = contentBounds(), r = svg.getBoundingClientRect();
  if (!b) { view = { x: 260, y: 120, k: 1 }; applyView(); return; }
  const k = Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, Math.min((r.width - 520) / b.w, (r.height - 240) / b.h, 1.5)));
  view.k = k;
  view.x = r.width / 2 - (b.x + b.w / 2) * k;
  view.y = r.height / 2 - (b.y + b.h / 2) * k;
  applyView();
}

svg.addEventListener('wheel', ev => {
  ev.preventDefault();
  const scale = ev.deltaMode === 1 ? 16 : 1;
  if (ev.shiftKey && !ev.ctrlKey) {
    view.x -= (ev.deltaY || ev.deltaX) * scale;
    applyView();
    return;
  }
  wheelZoom(ev.clientX, ev.clientY, ev.deltaY * (ev.deltaMode === 2 ? 400 : scale), ev.ctrlKey);
}, { passive: false });

// Smooth zoom. Trackpads and smooth-scrolling mice send many small deltas,
// which are applied immediately. Classic wheel notches (~100 px each) would
// jump, so they only move a target that the view eases toward frame by frame.
function wheelZoom(cx, cy, dy, pinch) {
  if (pinch && Math.abs(dy) >= 40) {            // Ctrl + mouse wheel notch: fixed 20 % step
    const base = zoomTarget ?? view.k;
    zoomTarget = Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, dy < 0 ? base * 1.2 : base / 1.2));
    zoomAnchor = { x: cx, y: cy };
    if (!zoomRaf) zoomRaf = requestAnimationFrame(zoomStep);
    return;
  }
  if (pinch) {                                  // trackpad pinch (ctrlKey wheel, small deltas)
    zoomTarget = null;
    zoomAt(cx, cy, view.k * Math.exp(-dy * 0.012));
    return;
  }
  dy = Math.max(-150, Math.min(150, dy));
  const base = zoomTarget ?? view.k;
  const k = Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, base * Math.exp(-dy * 0.0022)));
  if (Math.abs(dy) < 40 && zoomTarget === null) { zoomAt(cx, cy, k); return; }
  zoomTarget = k; zoomAnchor = { x: cx, y: cy };
  if (!zoomRaf) zoomRaf = requestAnimationFrame(zoomStep);
}
function zoomStep() {
  zoomRaf = 0;
  if (zoomTarget === null) return;
  const lk = Math.log(view.k), lt = Math.log(zoomTarget);
  if (Math.abs(lt - lk) < 0.002) { zoomAt(zoomAnchor.x, zoomAnchor.y, zoomTarget); zoomTarget = null; return; }
  zoomAt(zoomAnchor.x, zoomAnchor.y, Math.exp(lk + (lt - lk) * 0.28));
  zoomRaf = requestAnimationFrame(zoomStep);
}

/* ---------- History & persistence ---------- */
const snapshot = () => JSON.stringify(state);
function pushHistory() {
  undoStack.push(snapshot());
  if (undoStack.length > 200) undoStack.shift();
  redoStack = [];
}
function restore(json) {
  state = JSON.parse(json);
  const ids = new Set([...state.elements.map(e => e.id), ...state.flows.map(f => f.id)]);
  selection = new Set([...selection].filter(id => ids.has(id)));
  if (commentPop?.id && !state.comments.some(c => c.id === commentPop.id)) commentPop = null;
  changed();
}
function undo() { if (undoStack.length) { redoStack.push(snapshot()); restore(undoStack.pop()); } }
function redo() { if (redoStack.length) { undoStack.push(snapshot()); restore(redoStack.pop()); } }

function syncComments() {
  for (const c of state.comments) {
    if (!c.attachedTo) continue;
    const e = getEl(c.attachedTo);
    if (e) { c.x = e.x + c.ox; c.y = e.y + c.oy; }
    else { delete c.attachedTo; delete c.ox; delete c.oy; }
  }
}
let editSeq = 0, saving = false;
let deletedDoc = false;                               // deleted by its creator: nothing is saved any more
function changed() { editSeq++; syncPools(); syncComments(); render(); save(); }

/**
 * Take over the comment list as the server has it (other people's new
 * comments and replies). Only called when there are no unsaved local edits.
 */
function applyRemoteComments(list) {
  if (!Array.isArray(list) || JSON.stringify(list) === JSON.stringify(state.comments)) return;
  state.comments = list;
  syncComments();
  if (commentPop?.id && !list.some(c => c.id === commentPop.id)) commentPop = null;
  const focused = document.activeElement?.closest?.('.comment-pop');
  if (commentPop?.editing || commentDrag) { renderCommentsPanel(); return; }   // don't disturb an edit in progress
  const wasComposing = focused && document.activeElement.closest('.cp-compose');
  renderComments();
  if (wasComposing) focusComposer();
}

/* Other tabs, other people and AI clients (MCP) may change the same diagram. `rev` is the server's revision this
   tab is based on and `synced` the content at that point, so that only real local edits are merged into newer content. */
let rev = 0, synced = { name: docName, data: state };
const markSynced = (r, json) => { rev = r; synced = JSON.parse(json); };
const adoptComments = list => { applyRemoteComments(list); synced.data.comments = JSON.parse(JSON.stringify(state.comments)); };
const interacting = () => !!(drag || editor || commentDrag || commentPop?.editing);

/** Remote list with the local additions, changes and deletions (compared with `base`) applied to it. */
function mergeList(base, local, remote) {
  const byId = list => new Map(list.map(i => [i.id, i]));
  const B = byId(base), L = byId(local), R = byId(remote);
  const edited = i => JSON.stringify(i) !== JSON.stringify(B.get(i.id));      // true for additions as well
  return [
    ...remote.filter(i => L.has(i.id) || !B.has(i.id)).map(i => { const l = L.get(i.id); return l && edited(l) ? l : i; }),
    ...local.filter(i => !R.has(i.id) && edited(i)),
  ];
}

/** Take over a newer version from the server, keeping unsaved local edits. One undo step. */
function applyRemote(j) {
  const remote = { name: j.name || 'Nový diagram', data: normalize(j.data) };
  const before = snapshot();
  const merged = normalize({
    elements: mergeList(synced.data.elements, state.elements, remote.data.elements),
    flows: mergeList(synced.data.flows, state.flows, remote.data.flows),
    comments: mergeList(synced.data.comments, state.comments, remote.data.comments),
  });
  if (docName === synced.name && document.activeElement !== docNameInput) {
    docName = docNameInput.value = remote.name;
    document.title = docName + ' – FlowArchitect';
  }
  const shape = d => JSON.stringify([d.elements, d.flows]);
  if (shape(merged) !== shape(state)) { undoStack.push(before); redoStack = []; }
  markSynced(j.rev, JSON.stringify(remote));
  state = merged;
  const ids = new Set([...state.elements, ...state.flows].map(i => i.id));
  selection = new Set([...selection].filter(id => ids.has(id)));
  if (commentPop?.id && !state.comments.some(c => c.id === commentPop.id)) commentPop = null;
  const wasComposing = document.activeElement?.closest?.('.cp-compose');
  syncComments();
  render();
  if (wasComposing && commentPop) focusComposer();
}

// Poll for changes made elsewhere while the tab is visible.
setInterval(async () => {
  if (document.hidden || saveTimer || saving || deletedDoc) return;
  const seq = editSeq;
  try {
    const r = await fetch(API + '&comments=1');
    if (!r.ok) return;
    const j = await r.json();
    const idle = () => seq === editSeq && !saveTimer && !saving;
    if (!idle()) return;
    if (j.rev === rev) { adoptComments(j.comments); return; }
    if (interacting()) return;                            // next time
    const full = await fetch(API);
    if (!full.ok) return;
    const doc = await full.json();
    if (doc.data && idle() && !interacting()) applyRemote(doc);
  } catch {}
}, 15000);

let saveTimer = null;
function setStatus(text, cls = '') { statusEl.textContent = text; statusEl.className = 'panel ' + cls; }
/** The diagram was deleted (here or elsewhere): stop saving, so it can't come back. */
function markDeleted() {
  deletedDoc = true;
  clearTimeout(saveTimer);
  saveTimer = null;
  localStorage.setItem('fa-recent', JSON.stringify(getRecent().filter(r => r.slug !== diagramId)));
  setStatus('Diagram byl smazán – změny se neukládají', 'error');
}
function save() {
  if (deletedDoc) { markDeleted(); return; }
  setStatus('Ukládám…', 'saving');
  clearTimeout(saveTimer);
  saveTimer = setTimeout(doSave, 600);
}
const payload = () => JSON.stringify({ name: docName, data: state, rev });
async function doSave() {
  saveTimer = null;
  const seq = editSeq;
  saving = true;
  const body = payload();
  try {
    const r = await fetch(API, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body });
    if (r.status === 401) { setStatus('Přihlášení vypršelo', 'error'); toLogin(); return; }
    if (r.status === 410) { markDeleted(); return; }
    if (r.status === 409) {                                // changed elsewhere meanwhile: merge and save again
      const newer = await r.json();
      if (interacting()) { if (!saveTimer) saveTimer = setTimeout(doSave, 600); return; }
      applyRemote(newer);
      clearTimeout(saveTimer);
      saving = false;
      return await doSave();
    }
    if (!r.ok) throw new Error(r.status);
    const j = await r.json();
    markSynced(j.rev, body);
    // The server merges comments (authors, other people's replies) – adopt its version if nothing changed meanwhile.
    if (seq === editSeq && !saveTimer) adoptComments(j.comments);
    if (!saveTimer) setStatus('Uloženo');
    rememberRecent();
  } catch (e) {
    setStatus('Chyba při ukládání', 'error');
  } finally {
    saving = false;
  }
}
window.addEventListener('beforeunload', () => {
  if (saveTimer && !deletedDoc) navigator.sendBeacon(API, new Blob([payload()], { type: 'application/json' }));
});

let viewTimer = null;
function saveViewLater() {
  clearTimeout(viewTimer);
  viewTimer = setTimeout(() => localStorage.setItem('fa-view-' + diagramId, JSON.stringify(view)), 300);
}

function normalize(d) {
  const elements = (Array.isArray(d?.elements) ? d.elements : []).filter(e => e && TYPES[e.type]);
  const ids = new Set(elements.map(e => e.id));
  return {
    elements,
    flows: (Array.isArray(d?.flows) ? d.flows : []).filter(f => f && ids.has(f.from) && ids.has(f.to)),
    comments: Array.isArray(d?.comments) ? d.comments : [],
  };
}

function sampleDiagram() {
  return {
    elements: [
      { id: 'e_start', type: 'startEvent', x: 0, y: 22, w: 36, h: 36, label: 'Start' },
      { id: 'e_task', type: 'userTask', x: 100, y: 0, w: 120, h: 80, label: 'Zpracovat požadavek' },
      { id: 'e_end', type: 'endEvent', x: 290, y: 22, w: 36, h: 36, label: 'Konec' },
    ],
    flows: [
      { id: 'f_1', from: 'e_start', to: 'e_task' },
      { id: 'f_2', from: 'e_task', to: 'e_end' },
    ],
    comments: [],
  };
}

async function load() {
  setStatus('Načítám…', 'saving');
  let isNew = false;
  try {
    const r = await fetch(API);
    if (r.status === 401) { toLogin(); return; }
    if (r.status === 410) { state = normalize(null); docNameInput.value = ''; render(); markDeleted(); return; }
    if (!r.ok) throw new Error(r.status);
    const j = await r.json();
    docName = j.name || 'Nový diagram';
    if (j.data) { state = normalize(j.data); rememberRecent(); }
    else { state = sampleDiagram(); isNew = true; }
    markSynced(j.rev, payload());
    setStatus('Uloženo');
  } catch (e) {
    setStatus('Nepodařilo se načíst diagram', 'error');
  }
  docNameInput.value = docName;
  document.title = docName + ' – FlowArchitect';
  render();
  const saved = localStorage.getItem('fa-view-' + diagramId);
  if (saved && !isNew) { try { view = JSON.parse(saved); } catch {} applyView(); }
  else zoomToFit();
}

/* ---------- Mutations ---------- */
function placeAt(type, p, avoidOverlap = false) {
  if (type === 'image') { pickImages(p); return; }
  const t = TYPES[type];
  let x = snap(p.x - t.w / 2), y = snap(p.y - t.h / 2);
  if (avoidOverlap) while (state.elements.some(e => e.x === x && e.y === y)) { x += 20; y += 20; }
  const e = { id: uid('e_'), type, x, y, w: t.w, h: t.h, label: t.text || '' };
  pushHistory();
  state.elements.push(e);
  selection = new Set([e.id]);
  setTool('select');
  changed();
  if (t.kind === 'activity' || t.kind === 'annotation' || t.kind === 'pool' || t.kind === 'text') openEditor(e.id);
}

function deleteSelection() {
  if (!selection.size) return;
  pushHistory();
  state.elements = state.elements.filter(e => !selection.has(e.id));
  const ids = new Set(state.elements.map(e => e.id));
  state.flows = state.flows.filter(f => !selection.has(f.id) && ids.has(f.from) && ids.has(f.to));
  selection.clear();
  changed();
}

function duplicateSelection() {
  const sel = selectedEls();
  if (!sel.length) return;
  pushHistory();
  const map = new Map();
  for (const e of sel) {
    const n = { ...e, id: uid('e_'), x: e.x + 20, y: e.y + 20 };
    map.set(e.id, n.id);
    state.elements.push(n);
  }
  remapPools(state.elements.slice(-sel.length), map);
  for (const f of [...state.flows]) {
    if (map.has(f.from) && map.has(f.to)) state.flows.push({ ...f, id: uid('f_'), from: map.get(f.from), to: map.get(f.to) });
  }
  selection = new Set(map.values());
  changed();
}

/* ---------- Clipboard (copy / cut / paste) ---------- */
// The payload goes to the system clipboard as JSON text, so it can be pasted
// into another diagram or browser tab. `localClip` is a fallback for when the
// browser denies clipboard access (e.g. menu commands without permission).
const CLIP_TAG = 'flowarchitect/clip';
let localClip = null, pasteCount = 0, lastClipText = '';

function clipPayload() {
  const sel = selectedEls();
  if (!sel.length) return null;
  const ids = new Set(sel.map(e => e.id));
  syncPools();
  // A copied pool takes its contents along, like a frame in Figma.
  for (const p of sel.filter(e => kindOf(e) === 'pool'))
    for (const c of poolChildren(p)) ids.add(c.id);
  const elements = state.elements.filter(e => ids.has(e.id));
  const flows = state.flows.filter(f => ids.has(f.from) && ids.has(f.to));
  return JSON.parse(JSON.stringify({ [CLIP_TAG]: 1, elements, flows }));
}

function parseClip(text) {
  try {
    const d = JSON.parse(text);
    if (d && d[CLIP_TAG] && Array.isArray(d.elements)) return d;
  } catch {}
  return null;
}

function storeClip(data) {
  localClip = data;
  lastClipText = JSON.stringify(data);
  pasteCount = 0;
}

/** Copies keep belonging to the copy of their pool, never to the original one. */
function remapPools(copies, map) {
  for (const n of copies) { if (map.has(n.pool)) n.pool = map.get(n.pool); else delete n.pool; }
}

/** Paste the clipboard; with `at` (a world point) its top-left corner goes there ("Vložit zde"). */
function pasteClip(data, at = null) {
  const els = (data.elements || []).filter(e => e && TYPES[e.type]);
  if (!els.length) return;
  pushHistory();
  const x1 = Math.min(...els.map(e => e.x)), y1 = Math.min(...els.map(e => e.y));
  const x2 = Math.max(...els.map(e => e.x + e.w)), y2 = Math.max(...els.map(e => e.y + e.h));
  let dx, dy;
  if (at) {
    dx = Math.round(at.x - x1); dy = Math.round(at.y - y1);
  } else {
    // Place in the same spot shifted by 20 px per paste; if that spot is off
    // screen (or we're in another diagram far away), center it in the viewport.
    pasteCount++;
    dx = 20 * pasteCount; dy = 20 * pasteCount;
    const r = svg.getBoundingClientRect();
    const vx1 = -view.x / view.k, vy1 = -view.y / view.k;
    const vx2 = (r.width - view.x) / view.k, vy2 = (r.height - view.y) / view.k;
    const visible = x1 + dx < vx2 && x2 + dx > vx1 && y1 + dy < vy2 && y2 + dy > vy1;
    if (!visible) {
      dx = Math.round((vx1 + vx2) / 2 - (x1 + x2) / 2);
      dy = Math.round((vy1 + vy2) / 2 - (y1 + y2) / 2);
    }
  }
  const map = new Map(), copies = [];
  for (const e of els) {
    const n = { ...JSON.parse(JSON.stringify(e)), id: uid('e_'), x: e.x + dx, y: e.y + dy };
    map.set(e.id, n.id);
    copies.push(n);
    state.elements.push(n);
  }
  remapPools(copies, map);
  for (const f of data.flows || []) {
    if (map.has(f.from) && map.has(f.to))
      state.flows.push({ ...JSON.parse(JSON.stringify(f)), id: uid('f_'), from: map.get(f.from), to: map.get(f.to) });
  }
  selection = new Set(map.values());
  changed();
}

// Keyboard ⌘C / ⌘X / ⌘V go through the native clipboard events.
const clipTargetIsText = ev => ev.target.closest && ev.target.closest('input, textarea, [contenteditable]');
let clipEventSeen = false;
document.addEventListener('copy', ev => {
  clipEventSeen = true;
  if (clipTargetIsText(ev)) return;
  const data = clipPayload();
  if (!data) return;
  ev.preventDefault();
  storeClip(data);
  ev.clipboardData.setData('text/plain', lastClipText);
});
document.addEventListener('cut', ev => {
  clipEventSeen = true;
  if (clipTargetIsText(ev)) return;
  const data = clipPayload();
  if (!data) return;
  ev.preventDefault();
  storeClip(data);
  ev.clipboardData.setData('text/plain', lastClipText);
  deleteSelection();
});
document.addEventListener('paste', ev => {
  clipEventSeen = true;
  if (clipTargetIsText(ev)) return;
  const text = ev.clipboardData.getData('text/plain');
  const data = parseClip(text);
  const files = [...ev.clipboardData.files].filter(f => f.type.startsWith('image/'));
  if (!data && files.length) { ev.preventDefault(); insertImages(files, lastPointer || viewCenter()); return; }
  if (!data) return;
  ev.preventDefault();
  if (text !== lastClipText) { lastClipText = text; pasteCount = 0; }
  pasteClip(data);
});

// Menu commands use the async Clipboard API, with the local copy as fallback.
async function copyCmd(cut) {
  const data = clipPayload();
  if (!data) return;
  storeClip(data);
  try { await navigator.clipboard.writeText(lastClipText); } catch {}
  if (cut) deleteSelection();
}
async function pasteCmd(at = null) {
  let data = null, text = '';
  try { text = await navigator.clipboard.readText(); data = parseClip(text); } catch {}
  if (data) { if (text !== lastClipText) { lastClipText = text; pasteCount = 0; } }
  else data = localClip;
  if (data) pasteClip(data, at);
}

function nudge(dx, dy) {
  const sel = selectedEls();
  if (!sel.length) return;
  pushHistory();
  for (const e of sel) { e.x += dx; e.y += dy; }
  changed();
}

/* ---------- Canvas pointer interaction ---------- */
let lastPointer = null;   // world point under the mouse, where pasted pictures go
svg.addEventListener('pointermove', ev => { lastPointer = toWorld(ev); });
svg.addEventListener('pointerleave', () => { lastPointer = null; });
function setCursor() {
  const t = spaceDown ? 'hand' : tool;
  svg.setAttribute('class', `tool-${t}${drag && drag.mode === 'pan' ? ' panning' : ''}`);
}

const insidePool = (e, pool) => e.x >= pool.x && e.y >= pool.y && e.x + e.w <= pool.x + pool.w && e.y + e.h <= pool.y + pool.h;

/**
 * Every element remembers the pool it belongs to (`e.pool`), so that overlapping pools – e.g. a pasted
 * copy lying over the original – don't take each other's elements along when dragged. An element keeps
 * its pool while it stays inside it; otherwise it joins the smallest pool it lies in (or none).
 */
function syncPools() {
  const order = new Map(state.elements.map((e, i) => [e.id, i]));
  const pools = state.elements.filter(e => e.type === 'pool');
  const byId = new Map(pools.map(p => [p.id, p]));
  for (const e of state.elements) {
    if (e.type === 'pool') { delete e.pool; continue; }
    const cur = byId.get(e.pool);
    if (cur && insidePool(e, cur)) continue;
    // Smallest pool wins. Between equal ones (a copy lying over its original, saved before pools were
    // remembered) prefer the last pool created before the element: a copy's elements follow its pool.
    const at = order.get(e.id);
    const rank = p => [p.w * p.h, order.get(p.id) < at ? at - order.get(p.id) : Infinity];
    let best = null, bestRank = null;
    for (const p of pools) {
      if (!insidePool(e, p)) continue;
      const r = rank(p);
      if (!best || r[0] < bestRank[0] || (r[0] === bestRank[0] && r[1] < bestRank[1])) { best = p; bestRank = r; }
    }
    if (best) e.pool = best.id; else delete e.pool;
  }
}

function poolChildren(pool) {
  syncPools();
  return state.elements.filter(e => e.type !== 'pool' && e.pool === pool.id);
}

svg.addEventListener('pointerdown', ev => {
  if (editor) closeEditor(true);
  const p = toWorld(ev);

  if (ev.button === 1 || (ev.button === 0 && (tool === 'hand' || spaceDown))) {
    ev.preventDefault();
    svg.setPointerCapture(ev.pointerId);
    drag = { mode: 'pan', sx: ev.clientX, sy: ev.clientY, vx: view.x, vy: view.y };
    setCursor();
    return;
  }
  if (ev.button !== 0) return;

  if (tool === 'comment') {
    if (commentPop) closeCommentPop();
    else openCommentPop(null, p.x, p.y);
    return;
  }

  svg.setPointerCapture(ev.pointerId);
  const handle = ev.target.closest('[data-handle]');
  if (handle) {
    const e = selectedEls()[0], kindH = handle.dataset.handle;
    if (kindH === 'resize') {
      drag = { mode: 'resize', id: e.id, dir: handle.dataset.dir || 'se', box: { x: e.x, y: e.y, w: e.w, h: e.h }, p0: p, moved: false };
    } else if (kindH === 'endpoint') {
      const f = state.flows.find(f => selection.has(f.id));
      drag = { mode: 'endpoint', flow: f.id, end: handle.dataset.end, cur: p, target: null, side: null };
    } else {
      drag = { mode: 'connect', from: e.id, fromSide: handle.dataset.side || 'e', cur: p, target: null, side: null };
    }
    renderOverlay();
    return;
  }

  const elG = ev.target.closest('[data-id]');
  const flG = ev.target.closest('[data-flow]');
  // Empty area of a pool that isn't selected yet: click selects the pool, drag starts a marquee
  // (so elements inside the pool can still be box-selected). Header and selected pools drag normally.
  const poolBody = elG && ev.target.classList.contains('pool') && !selection.has(elG.dataset.id);
  if (poolBody && !ev.shiftKey) {
    selection.clear();
    drag = { mode: 'marquee', sx: ev.clientX, sy: ev.clientY, p0: p, base: new Set(), clickPool: elG.dataset.id };
    renderSelection();
    return;
  }
  if (elG) {
    const id = elG.dataset.id;
    if (ev.shiftKey) {
      selection.has(id) ? selection.delete(id) : selection.add(id);
    } else if (!selection.has(id)) {
      selection = new Set([id]);
    }
    const moving = new Set(selectedEls().map(e => e.id));
    for (const e of selectedEls()) if (e.type === 'pool') poolChildren(e).forEach(c => moving.add(c.id));
    drag = {
      mode: 'move', p0: p, moved: false, clickId: id, shift: ev.shiftKey,
      starts: new Map([...moving].map(mid => { const m = getEl(mid); return [mid, { x: m.x, y: m.y }]; })),
    };
    renderSelection();
    return;
  }
  if (flG) {
    const id = flG.dataset.flow;
    if (ev.shiftKey) selection.has(id) ? selection.delete(id) : selection.add(id);
    else selection = new Set([id]);
    renderSelection();
    return;
  }

  if (!ev.shiftKey) selection.clear();
  drag = { mode: 'marquee', sx: ev.clientX, sy: ev.clientY, p0: p, base: new Set(selection) };
  renderSelection();
});

svg.addEventListener('pointermove', ev => {
  if (!drag) return;
  const p = toWorld(ev);
  switch (drag.mode) {
    case 'pan':
      view.x = drag.vx + ev.clientX - drag.sx;
      view.y = drag.vy + ev.clientY - drag.sy;
      applyView();
      break;

    case 'move': {
      let dx = p.x - drag.p0.x, dy = p.y - drag.p0.y;
      if (!drag.moved) {
        if (Math.hypot(dx, dy) * view.k < 3) return;
        if (!selection.has(drag.clickId)) return; // shift-click deselected it
        pushHistory();
        drag.moved = true;
      }
      const s0 = drag.starts.get(drag.clickId);
      if (!ev.altKey) { dx = snap(s0.x + dx) - s0.x; dy = snap(s0.y + dy) - s0.y; }
      for (const [id, s] of drag.starts) { const e = getEl(id); e.x = s.x + dx; e.y = s.y + dy; }
      renderElements(); renderFlows(); renderOverlay(); positionComments(); scheduleMinimap();
      break;
    }

    case 'resize': {
      const e = getEl(drag.id), [mw, mh] = MIN_SIZE[kindOf(e)] || [30, 30];
      if (!drag.moved) { pushHistory(); drag.moved = true; }
      const b = drag.box, dir = drag.dir, dx = p.x - drag.p0.x, dy = p.y - drag.p0.y;
      const right = b.x + b.w, bottom = b.y + b.h;
      if (dir.includes('e')) e.w = Math.max(mw, snap(right + dx) - b.x);
      if (dir.includes('s')) e.h = Math.max(mh, snap(bottom + dy) - b.y);
      if (dir.includes('w')) { e.x = Math.min(snap(b.x + dx), right - mw); e.w = right - e.x; }
      if (dir.includes('n')) { e.y = Math.min(snap(b.y + dy), bottom - mh); e.h = bottom - e.y; }
      if (kindOf(e) === 'image' && e.ratio && dir.length === 2) {
        e.w = Math.max(mw, Math.round(e.w)); e.h = Math.max(mh, Math.round(e.w / e.ratio));
        if (dir.includes('w')) e.x = right - e.w;
        if (dir.includes('n')) e.y = bottom - e.h;
      }
      renderElements(); renderFlows(); renderOverlay(); positionComments(); scheduleMinimap();
      break;
    }

    case 'connect':
    case 'endpoint': {
      drag.cur = p;
      const hit = document.elementFromPoint(ev.clientX, ev.clientY)?.closest('[data-id]');
      const tid = hit?.dataset.id;
      const f = drag.mode === 'endpoint' && getFlow(drag.flow);
      const other = drag.mode === 'connect' ? drag.from : drag.end === 'from' ? f.to : f.from;
      drag.target = tid && tid !== other && kindOf(getEl(tid)) !== 'pool' && !isFree(getEl(tid)) ? tid : null;
      drag.side = drag.target ? nearestSide(getEl(drag.target), p) : null;
      renderOverlay();
      break;
    }

    case 'marquee': {
      if (!drag.dragged && Math.hypot(ev.clientX - drag.sx, ev.clientY - drag.sy) < 3) return;
      drag.dragged = true;
      const x = Math.min(drag.sx, ev.clientX), y = Math.min(drag.sy, ev.clientY);
      const w = Math.abs(ev.clientX - drag.sx), h = Math.abs(ev.clientY - drag.sy);
      const r = svg.getBoundingClientRect();
      Object.entries({ x: x - r.left, y: y - r.top, width: w, height: h }).forEach(([k, v]) => marquee.setAttribute(k, v));
      marquee.style.display = 'block';
      const wr = { x: Math.min(drag.p0.x, p.x), y: Math.min(drag.p0.y, p.y), w: Math.abs(p.x - drag.p0.x), h: Math.abs(p.y - drag.p0.y) };
      selection = new Set(drag.base);
      for (const e of state.elements) {
        const hit = e.type === 'pool'
          ? e.x >= wr.x && e.y >= wr.y && e.x + e.w <= wr.x + wr.w && e.y + e.h <= wr.y + wr.h
          : e.x < wr.x + wr.w && e.x + e.w > wr.x && e.y < wr.y + wr.h && e.y + e.h > wr.y;
        if (hit) selection.add(e.id);
      }
      renderSelection();
      break;
    }
  }
});

function endDrag() {
  if (!drag) return;
  const d = drag;
  drag = null;
  switch (d.mode) {
    case 'pan': setCursor(); break;
    case 'move':
      if (d.moved) changed();
      else if (!d.shift && selection.size > 1) { selection = new Set([d.clickId]); renderSelection(); }
      else renderOverlay();
      break;
    case 'resize': if (d.moved) changed(); else renderOverlay(); break;
    case 'connect':
      if (d.target && !state.flows.some(f => f.from === d.from && f.to === d.target)) {
        pushHistory();
        state.flows.push({ id: uid('f_'), from: d.from, to: d.target, fromSide: d.fromSide, toSide: d.side });
        changed();
      } else renderOverlay();
      break;
    case 'endpoint': {
      const f = getFlow(d.flow);
      if (f && d.target) {
        const [elKey, sideKey] = d.end === 'from' ? ['from', 'fromSide'] : ['to', 'toSide'];
        const from = d.end === 'from' ? d.target : f.from, to = d.end === 'from' ? f.to : d.target;
        if (state.flows.some(o => o !== f && o.from === from && o.to === to)) { toast('Tato spojnice už existuje'); renderOverlay(); break; }
        pushHistory();
        f[elKey] = d.target; f[sideKey] = d.side;
        changed();
      } else renderOverlay();
      break;
    }
    case 'marquee':
      marquee.style.display = 'none';
      if (d.clickPool && !d.dragged) selection = new Set([d.clickPool]);
      renderSelection();
      break;
  }
}
svg.addEventListener('pointerup', endDrag);
svg.addEventListener('pointercancel', endDrag);

svg.addEventListener('dblclick', ev => {
  if (tool !== 'select') return;
  const hit = document.elementFromPoint(ev.clientX, ev.clientY)?.closest('[data-id]');
  if (hit) { selection = new Set([hit.dataset.id]); renderSelection(); openEditor(hit.dataset.id); }
});

/* ---------- Inline label editor ---------- */
function openEditor(id) {
  const e = getEl(id);
  if (!e || kindOf(e) === 'image') return;
  if (editor) closeEditor(true);
  const ta = document.createElement('textarea');
  ta.className = 'label-editor kind-' + kindOf(e) + ' type-' + e.type;
  ta.value = e.label || '';
  ta.spellcheck = false;
  document.body.appendChild(ta);
  editor = { id, ta, orig: e.label || '' };
  positionEditor();
  renderElements();
  ta.focus();
  ta.select();
  ta.addEventListener('keydown', ev => {
    ev.stopPropagation();
    if (ev.key === 'Enter' && !ev.shiftKey) { ev.preventDefault(); closeEditor(true); }
    else if (ev.key === 'Escape') { ev.preventDefault(); closeEditor(false); }
  });
  ta.addEventListener('blur', () => closeEditor(true));
}

function positionEditor() {
  const e = getEl(editor.id);
  if (!e) return closeEditor(false);
  const r = svg.getBoundingClientRect(), k = view.k;
  let bx = e.x, by = e.y, bw = e.w, bh = e.h;
  const kind = kindOf(e);
  if (kind === 'event' || kind === 'gateway' || kind === 'data') { bx = e.x + e.w / 2 - 80; by = e.y + e.h + 4; bw = 160; bh = 44; }
  else if (kind === 'pool') { bx = e.x + 36; by = e.y + 6; bw = Math.min(260, e.w - 42); bh = 26; }
  const fs = (TYPES[e.type].font || LABEL_PX) * k, lines = Math.max(1, editor.ta.value.split('\n').length);
  const padTop = kind === 'activity' ? Math.max(2, (bh * k - fs * 1.25 * lines) / 2) : 4 * k;
  if (kind === 'text') bh = Math.max(bh, lines * TYPES[e.type].lh + 8);
  Object.assign(editor.ta.style, {
    left: r.left + view.x + bx * k + 'px', top: r.top + view.y + by * k + 'px',
    width: bw * k + 'px', height: bh * k + 'px', fontSize: fs + 'px',
    padding: `${padTop}px ${6 * k}px 0`,
  });
}

function closeEditor(commit) {
  if (!editor) return;
  const { id, ta, orig } = editor;
  editor = null;
  ta.remove();
  const e = getEl(id), val = ta.value.trim();
  if (e && commit && val !== orig) {
    pushHistory();
    e.label = val;
    if (kindOf(e) === 'text') e.h = Math.max(MIN_SIZE.text[1], freeTextHeight(e));   // grow / shrink to the text
    changed();
  } else renderElements();
}

/* ---------- Palette ---------- */
(function buildPalette() {
  const host = $('#palette-groups');
  const groups = [...new Set(Object.values(TYPES).map(t => t.group))];
  for (const group of groups) {
    const wrapEl = document.createElement('div');
    wrapEl.innerHTML = `<div class="pal-title">${group}</div><div class="pal-grid"></div>`;
    const grid = $('.pal-grid', wrapEl);
    for (const [type, t] of Object.entries(TYPES)) {
      if (t.group !== group) continue;
      const btn = document.createElement('button');
      btn.className = 'pal-item';
      btn.dataset.type = type;
      btn.title = t.name;
      const s = el('svg', { viewBox: '0 0 36 36' }, btn);
      const [iw, ih] = t.icon;
      drawShape(el('g', { transform: `translate(${(36 - iw) / 2},${(36 - ih) / 2})` }, s), type, iw, ih, true);
      grid.appendChild(btn);
    }
    host.appendChild(wrapEl);
  }
})();

function makeGhost(type) {
  const t = TYPES[type], k = view.k;
  const g = el('svg', { class: 'ghost', width: t.w * k, height: t.h * k, viewBox: `0 0 ${t.w} ${t.h}` });
  if (FREE_KINDS.has(t.kind)) el('rect', { x: 1, y: 1, width: t.w - 2, height: t.h - 2, class: 'image-missing' }, g);
  else drawShape(el('g', {}, g), type, t.w, t.h);
  document.body.appendChild(g);
  return g;
}

$('#palette').addEventListener('pointerdown', ev => {
  const item = ev.target.closest('.pal-item');
  if (!item || ev.button !== 0) return;
  ev.preventDefault();
  if (editor) closeEditor(true);
  const type = item.dataset.type, t = TYPES[type], sx = ev.clientX, sy = ev.clientY;
  let ghost = null;
  const move = e2 => {
    if (!ghost && Math.hypot(e2.clientX - sx, e2.clientY - sy) > 4) ghost = makeGhost(type);
    if (ghost) ghost.style.transform = `translate(${e2.clientX - t.w * view.k / 2}px, ${e2.clientY - t.h * view.k / 2}px)`;
  };
  const up = e2 => {
    window.removeEventListener('pointermove', move);
    window.removeEventListener('pointerup', up);
    if (ghost) {
      ghost.remove();
      const target = document.elementFromPoint(e2.clientX, e2.clientY);
      if (target && svg.contains(target)) placeAt(type, toWorld(e2));
    } else {
      const r = svg.getBoundingClientRect();
      placeAt(type, toWorld({ clientX: r.left + r.width / 2, clientY: r.top + r.height / 2 }), true);
    }
  };
  window.addEventListener('pointermove', move);
  window.addEventListener('pointerup', up);
});

docNameInput.addEventListener('change', () => {
  docName = docNameInput.value.trim() || 'Nový diagram';
  docNameInput.value = docName;
  document.title = docName + ' – FlowArchitect';
  save();
});
$('#copy-link').addEventListener('click', async () => {
  const btn = $('#copy-link span'), url = location.origin + '/d/' + diagramId;
  try { await navigator.clipboard.writeText(url); }
  catch {
    const t = document.createElement('textarea');
    t.value = url; document.body.appendChild(t); t.select(); document.execCommand('copy'); t.remove();
  }
  btn.textContent = 'Zkopírováno ✓';
  setTimeout(() => { btn.textContent = 'Kopírovat odkaz'; }, 1600);
});

docNameInput.addEventListener('keydown', ev => { if (ev.key === 'Enter' || ev.key === 'Escape') docNameInput.blur(); });

/* ---------- Toolbar ---------- */
function setTool(t) {
  if (tool === t) return;
  tool = t;
  document.querySelectorAll('.tool').forEach(b => b.classList.toggle('active', b.dataset.tool === t));
  if (t !== 'comment') commentPop = null;
  setCursor();
  renderOverlay();
  renderComments();
}
document.querySelectorAll('.tool').forEach(b => b.addEventListener('click', () => {
  const t = b.dataset.tool;
  setTool(t === 'comment' && tool === 'comment' ? 'select' : t);
}));
$('#cpanel-close').addEventListener('click', () => setTool('select'));
$('#cpanel-show-resolved').addEventListener('change', toggleShowResolved);

/* ---------- Flow context menu ---------- */
let ctxMenu = null;
function closeCtxMenu() { ctxMenu?.remove(); ctxMenu = null; }

svg.addEventListener('contextmenu', ev => {
  if (tool !== 'select') return;
  ev.preventDefault();
  const flG = ev.target.closest('[data-flow]');
  if (flG) {
    if (!selection.has(flG.dataset.flow)) selection = new Set([flG.dataset.flow]);
    renderSelection();
    openFlowMenu(ev.clientX, ev.clientY);
    return;
  }
  const elG = ev.target.closest('[data-id]');
  if (elG && !selection.has(elG.dataset.id)) { selection = new Set([elG.dataset.id]); renderSelection(); }
  else if (!elG && selectedEls().length) { selection.clear(); renderSelection(); }
  openCanvasMenu(ev.clientX, ev.clientY, toWorld(ev));
});

/**
 * Change elements to another type of the same kind (e.g. user task → service task). Size and position stay;
 * a label that is still the old type's default text becomes the new type's default text.
 */
function changeType(els, type) {
  const todo = els.filter(e => e.type !== type && kindOf(e) === TYPES[type].kind);
  if (!todo.length) return;
  pushHistory();
  for (const e of todo) {
    if (TYPES[e.type].text && e.label === TYPES[e.type].text) e.label = TYPES[type].text || '';
    e.type = type;
    if (kindOf(e) === 'text') e.h = Math.max(MIN_SIZE.text[1], freeTextHeight(e));
  }
  changed();
}

/** Context menu of elements and of the empty canvas: clipboard commands, "Vložit zde" pastes at the cursor. */
function openCanvasMenu(x, y, at) {
  closeCtxMenu();
  closeMenus();
  const selEls = selectedEls(), sel = selEls.length;
  // Change type: offered when the selection is all of one kind that has variants (tasks, events, gateways, data).
  const kinds = new Set(selEls.map(kindOf));
  const kind = kinds.size === 1 ? [...kinds][0] : null;
  const variants = kind ? Object.keys(TYPES).filter(t => TYPES[t].kind === kind) : [];
  const typeItems = variants.length > 1 ? `
    <div class="sep"></div>
    <div class="mh">Změnit typ</div>` + variants.map(t =>
      `<button class="mi check${selEls.every(e => e.type === t) ? ' on' : ''}" data-act="type" data-type="${t}"><span class="tick"></span><span>${TYPES[t].name}</span></button>`).join('') : '';
  const m = document.createElement('div');
  m.id = 'ctx-menu';
  m.className = 'menu-pop ctx';
  m.innerHTML = (sel ? `
    <button class="mi" data-act="cut"><span>Vyjmout</span><kbd>⌘X</kbd></button>
    <button class="mi" data-act="copy"><span>Kopírovat</span><kbd>⌘C</kbd></button>
    <button class="mi" data-act="dup"><span>Duplikovat</span><kbd>⌘D</kbd></button>` : '') + `
    <button class="mi" data-act="copy-png"><span>Kopírovat jako PNG</span></button>
    <button class="mi" data-act="copy-svg"><span>Kopírovat jako SVG</span></button>
    <button class="mi" data-act="paste-here"><span>Vložit zde</span></button>` + typeItems + (sel ? `
    <div class="sep"></div>
    <button class="mi" data-act="delete"><span>Smazat</span><kbd>Del</kbd></button>` : `
    <div class="sep"></div>
    <button class="mi" data-act="select-all"><span>Vybrat vše</span><kbd>⌘A</kbd></button>`);
  m.addEventListener('pointerdown', ev => ev.stopPropagation());
  m.addEventListener('contextmenu', ev => ev.preventDefault());
  m.addEventListener('click', ev => {
    const act = ev.target.closest('[data-act]')?.dataset.act;
    if (!act) return;
    closeCtxMenu();
    if (act === 'type') changeType(selEls, ev.target.closest('[data-act]').dataset.type);
    else if (act === 'paste-here') pasteCmd(at);
    else if (act === 'copy-png' || act === 'copy-svg') copyAsImage(act.slice(5));
    else runCommand({ cut: 'cut', copy: 'copy', dup: 'dup-sel', delete: 'delete-sel', 'select-all': 'select-all' }[act]);
  });
  document.body.appendChild(m);
  const r = m.getBoundingClientRect();
  m.style.left = Math.min(x, innerWidth - r.width - 8) + 'px';
  m.style.top = Math.min(y, innerHeight - r.height - 8) + 'px';
  ctxMenu = m;
}

function openFlowMenu(x, y) {
  closeCtxMenu();
  closeMenus();
  const flows = state.flows.filter(f => selection.has(f.id));
  if (!flows.length) return;
  const seq = flows.filter(f => { const a = getEl(f.from), b = getEl(f.to); return a && b && flowKind(a, b) === 'sequence'; });
  const allSec = seq.length && seq.every(f => f.style === 'secondary');
  const allPri = seq.length && seq.every(f => f.style !== 'secondary');
  const pinned = flows.some(f => f.fromSide || f.toSide);
  const n = flows.length;

  const m = document.createElement('div');
  m.id = 'ctx-menu';
  m.className = 'menu-pop ctx';
  m.innerHTML = `
    <div class="mh">${n > 1 ? `Spojnice (${n})` : 'Spojnice'}</div>
    ${seq.length ? `
    <button class="mi check two${allPri ? ' on' : ''}" data-act="primary"><span class="tick"></span><span>Primární<small>hlavní průchod procesem</small></span><span class="swatch pri"></span></button>
    <button class="mi check two${allSec ? ' on' : ''}" data-act="secondary"><span class="tick"></span><span>Sekundární<small>vedlejší nebo výjimečná cesta</small></span><span class="swatch sec"></span></button>
    <div class="sep"></div>` : ''}
    <button class="mi" data-act="reverse"><span>Obrátit směr</span></button>
    <button class="mi${pinned ? '' : ' disabled'}" data-act="auto"><span>Automatické připojení</span><kbd>zruší pevné strany</kbd></button>
    <div class="sep"></div>
    <button class="mi" data-act="delete"><span>Smazat</span><kbd>Del</kbd></button>`;
  m.addEventListener('pointerdown', ev => ev.stopPropagation());
  m.addEventListener('contextmenu', ev => ev.preventDefault());
  m.addEventListener('click', ev => {
    const act = ev.target.closest('[data-act]')?.dataset.act;
    if (!act || ev.target.closest('.disabled')) return;
    closeCtxMenu();
    if (act === 'delete') { deleteSelection(); return; }
    pushHistory();
    for (const f of flows) {
      if (act === 'primary') delete f.style;
      if (act === 'secondary' && seq.includes(f)) f.style = 'secondary';
      if (act === 'auto') { delete f.fromSide; delete f.toSide; }
      if (act === 'reverse') {
        [f.from, f.to] = [f.to, f.from];
        [f.fromSide, f.toSide] = [f.toSide, f.fromSide];
        if (!f.fromSide) delete f.fromSide;
        if (!f.toSide) delete f.toSide;
      }
    }
    changed();
  });
  document.body.appendChild(m);
  // Keep the menu on screen.
  const r = m.getBoundingClientRect();
  m.style.left = Math.min(x, innerWidth - r.width - 8) + 'px';
  m.style.top = Math.min(y, innerHeight - r.height - 8) + 'px';
  ctxMenu = m;
}
document.addEventListener('pointerdown', () => closeCtxMenu());
window.addEventListener('keydown', ev => { if (ev.key === 'Escape') closeCtxMenu(); }, true);
window.addEventListener('wheel', () => closeCtxMenu(), { passive: true });
window.addEventListener('blur', () => closeCtxMenu());

/* ---------- Comments ---------- */
function openCommentPop(id, x, y) {
  commentPop = id ? { id } : { id: null, x, y };
  renderComments();
  focusComposer();
}
function closeCommentPop() { commentPop = null; renderComments(); }

/** Resolved threads are hidden (Figma-style) unless the user chose to show them. They still follow their element. */
const isResolved = c => !!c.resolved;
const commentShown = c => !isResolved(c) || prefs.showResolved;

/** Mark a thread as resolved, or reopen it. Anyone may do so; the server records who resolved it. */
function setResolved(id, on) {
  const c = state.comments.find(c => c.id === id);
  if (!c || isResolved(c) === on) return;
  pushHistory();
  if (on) c.resolved = { by: { id: ME.id, name: ME.name }, at: new Date().toISOString() };
  else delete c.resolved;
  if (on && !prefs.showResolved && commentPop?.id === id) commentPop = null;   // the thread disappears, like in Figma
  changed();
}
function toggleShowResolved() {
  prefs.showResolved = !prefs.showResolved;
  savePrefs();
  renderComments();
}

function renderComments() {
  commentsLayer.replaceChildren();
  // Comment tool always shows comments; otherwise View › Comments decides.
  commentsLayer.classList.toggle('visible', tool === 'comment' || prefs.comments);
  const open = state.comments.filter(c => !isResolved(c)).length;
  const badge = $('#comment-count');
  badge.hidden = !open;
  badge.textContent = open;
  // A thread resolved elsewhere (another tab, person, undo) closes when resolved threads are hidden.
  const popC = commentPop?.id && state.comments.find(c => c.id === commentPop.id);
  if (popC && !commentShown(popC) && !commentPop.editing) commentPop = null;

  state.comments.forEach((c, i) => {
    if (!commentShown(c)) return;
    const pin = document.createElement('div');
    pin.className = 'comment-pin' + (commentPop?.id === c.id ? ' active' : '') + (isResolved(c) ? ' resolved' : '');
    pin.dataset.cid = c.id;
    pin.textContent = i + 1;
    if (!isResolved(c)) pin.style.background = userColor(c.author?.id);
    pin.title = (isResolved(c) ? '✓ Vyřešeno – ' : '') + authorName(c) + ': ' + c.text + (replyCount(c) ? `\n(${repliesLabel(replyCount(c))})` : '');
    pin.addEventListener('pointerdown', ev => startCommentDrag(ev, c, pin));
    commentsLayer.appendChild(pin);
  });

  if (commentPop) renderCommentPop();
  positionComments();
  renderCommentsPanel();
}

function fmtWhen(iso) {
  const d = new Date(iso);
  return isNaN(d) ? '' : d.toLocaleString('cs-CZ', { dateStyle: 'short', timeStyle: 'short' });
}
function replyCount(c) { return (c.replies || []).length; }
function repliesLabel(n) { return n + ' ' + (n === 1 ? 'odpověď' : n >= 2 && n <= 4 ? 'odpovědi' : 'odpovědí'); }

/**
 * Comment popover. For an existing comment it shows the whole thread (the
 * original comment followed by replies, Figma-style) and a reply box anyone can
 * use; authors can edit or delete their own messages. Deleting the first
 * message deletes the whole thread.
 */
function renderCommentPop() {
  const existing = commentPop.id && state.comments.find(c => c.id === commentPop.id);
  const pos = existing ? commentPos(existing) : { x: commentPop.x, y: commentPop.y };
  if (!existing) {
    const pin = document.createElement('div');
    pin.className = 'comment-pin draft active';
    pin.dataset.x = pos.x; pin.dataset.y = pos.y;
    pin.textContent = '+';
    commentsLayer.appendChild(pin);
  }
  const pop = document.createElement('div');
  pop.className = 'comment-pop';
  pop.dataset.x = pos.x; pop.dataset.y = pos.y; pop.dataset.pop = '1';
  if (existing) pop.dataset.cid = existing.id;

  const head = document.createElement('div');
  head.className = 'cp-head';
  head.innerHTML = '<span class="cp-title"></span><span class="cp-head-acts"><button class="cp-close" title="Zavřít">×</button></span>';
  if (existing) {
    const done = isResolved(existing);
    const rb = document.createElement('button');
    rb.className = 'cp-resolve' + (done ? ' on' : '');
    rb.title = done ? 'Znovu otevřít vlákno' : 'Označit jako vyřešené';
    rb.setAttribute('aria-pressed', done);
    rb.innerHTML = '<svg viewBox="0 0 16 16" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><circle cx="8" cy="8" r="6.5"/><path d="M5.2 8.2l1.9 1.9 3.7-3.9"/></svg>';
    rb.addEventListener('click', () => setResolved(existing.id, !done));
    $('.cp-head-acts', head).prepend(rb);
  }
  $('.cp-title', head).textContent = existing
    ? `Komentář #${state.comments.indexOf(existing) + 1}` + (replyCount(existing) ? ' · ' + repliesLabel(replyCount(existing)) : '')
    : 'Nový komentář';
  $('.cp-close', head).addEventListener('click', closeCommentPop);
  pop.appendChild(head);

  if (existing && isResolved(existing)) {
    const note = document.createElement('div');
    note.className = 'cp-resolved-note';
    const r = existing.resolved;
    note.textContent = '✓ Vyřešeno' + (r.by?.name ? ' – ' + r.by.name : '') + (r.at ? ', ' + fmtWhen(r.at) : '');
    pop.appendChild(note);
  }

  if (existing) {
    const thread = document.createElement('div');
    thread.className = 'cp-thread';
    [existing, ...(existing.replies || [])].forEach((m, i) => thread.appendChild(commentMessage(existing, m, i === 0)));
    pop.appendChild(thread);
  }

  // Composer: a new comment, or a reply to the thread.
  const compose = document.createElement('div');
  compose.className = 'cp-compose';
  compose.innerHTML = `<span class="avatar sm"></span><div class="cp-compose-body"><textarea rows="1"></textarea>
    <div class="cp-actions"><small class="cp-hint">⌘↵ odeslat</small><button class="btn btn-primary" data-act="send"></button></div></div>`;
  const av = $('.avatar', compose);
  av.textContent = initials(ME.name); av.style.background = userColor(ME.id);
  const ta = $('textarea', compose);
  ta.placeholder = existing ? 'Odpovědět…' : 'Napište komentář…';
  ta.value = commentPop.draft || '';
  const send = $('[data-act="send"]', compose);
  send.textContent = existing ? 'Odpovědět' : 'Přidat';
  const autosize = () => { ta.style.height = 'auto'; ta.style.height = Math.min(160, ta.scrollHeight + 2) + 'px'; };
  const syncSend = () => { send.disabled = !ta.value.trim(); };
  ta.addEventListener('input', () => { commentPop.draft = ta.value; autosize(); syncSend(); });
  syncSend();
  const submit = () => {
    const text = ta.value.trim();
    if (!text) return;
    pushHistory();
    const now = new Date().toISOString(), author = { id: ME.id, name: ME.name };
    const cur = existing && state.comments.find(c => c.id === existing.id);
    if (cur) {
      (cur.replies ||= []).push({ id: uid('r_'), text, created: now, author });
      commentPop = { id: cur.id };                       // keep the thread open, clear the box
    } else {
      const nc = { id: uid('c_'), x: pos.x, y: pos.y, text, created: now, author };
      placeComment(nc, pos.x, pos.y, elementAtPoint(pos.x, pos.y)?.id);
      state.comments.push(nc);
      commentPop = { id: nc.id };                        // open the new thread, like Figma
    }
    changed();
    focusComposer();
  };
  send.addEventListener('click', submit);
  ta.addEventListener('keydown', ev => {
    if (ev.key === 'Enter' && (ev.metaKey || ev.ctrlKey)) { ev.preventDefault(); submit(); }
  });
  pop.appendChild(compose);

  pop.addEventListener('keydown', ev => {
    ev.stopPropagation();
    if (ev.key === 'Escape') { if (commentPop?.editing) { commentPop.editing = null; renderComments(); } else closeCommentPop(); }
  });
  pop.addEventListener('pointerdown', ev => ev.stopPropagation());
  commentsLayer.appendChild(pop);
  requestAnimationFrame(() => {
    autosize();
    const th = $('.cp-thread', pop);
    if (th && !commentPop?.editing) th.scrollTop = th.scrollHeight;
  });
}

function focusComposer() {
  setTimeout(() => { const t = $('.comment-pop .cp-compose textarea'); if (t) { t.focus(); t.setSelectionRange(t.value.length, t.value.length); } });
}

/** One message of a thread (the root comment or a reply). */
function commentMessage(root, m, isRoot) {
  const row = document.createElement('div');
  row.className = 'cp-msg';
  row.innerHTML = `<span class="avatar sm"></span><div class="cp-msg-body">
    <div class="cp-msg-head"><strong></strong><small></small><span class="cp-msg-acts"></span></div></div>`;
  const av = $('.avatar', row);
  av.textContent = m.author ? initials(m.author.name) : '?';
  av.style.background = userColor(m.author?.id);
  $('strong', row).textContent = authorName(m);
  $('small', row).textContent = fmtWhen(m.created);
  const body = $('.cp-msg-body', row);
  const editing = commentPop.editing === m.id;

  if (canEdit(m) && !editing) {
    const acts = $('.cp-msg-acts', row);
    const edit = document.createElement('button');
    edit.className = 'cp-link'; edit.textContent = 'Upravit';
    edit.addEventListener('click', () => {
      commentPop.editing = m.id; renderComments();
      setTimeout(() => { const t = $('.comment-pop .cp-edit textarea'); if (t) { t.focus(); t.setSelectionRange(t.value.length, t.value.length); } });
    });
    const del = document.createElement('button');
    del.className = 'cp-link danger';
    del.textContent = 'Smazat';
    del.title = isRoot && replyCount(root) ? 'Smaže celé vlákno včetně odpovědí (vrátit lze přes ⌘Z)' : 'Smazat (vrátit lze přes ⌘Z)';
    del.addEventListener('click', () => {
      pushHistory();
      if (isRoot) { state.comments = state.comments.filter(c => c.id !== root.id); commentPop = null; }
      else {
        const cur = state.comments.find(c => c.id === root.id);
        if (cur) cur.replies = (cur.replies || []).filter(r => r.id !== m.id);
      }
      changed();
    });
    acts.append(edit, del);
  }

  if (editing) {
    const box = document.createElement('div');
    box.className = 'cp-edit';
    box.innerHTML = '<textarea></textarea><div class="cp-actions"><span></span><span><button class="btn" data-act="cancel">Zrušit</button> <button class="btn btn-primary" data-act="save">Uložit</button></span></div>';
    const ta = $('textarea', box);
    ta.value = m.text;
    const save = () => {
      const text = ta.value.trim();
      if (!text) return;
      pushHistory();
      const cur = state.comments.find(c => c.id === root.id);
      const target = isRoot ? cur : (cur?.replies || []).find(r => r.id === m.id);
      if (target) target.text = text;
      commentPop.editing = null;
      changed();
    };
    $('[data-act="save"]', box).addEventListener('click', save);
    $('[data-act="cancel"]', box).addEventListener('click', () => { commentPop.editing = null; renderComments(); });
    ta.addEventListener('keydown', ev => { if (ev.key === 'Enter' && (ev.metaKey || ev.ctrlKey)) { ev.preventDefault(); save(); } });
    body.appendChild(box);
  } else {
    const t = document.createElement('div');
    t.className = 'cp-text';
    t.textContent = m.text;
    body.appendChild(t);
  }
  return row;
}

/** Smallest element under a world point (so a task inside a pool wins over the pool). */
function elementAtPoint(x, y, M = 4) {
  const hits = state.elements.filter(e => x >= e.x - M && x <= e.x + e.w + M && y >= e.y - M && y <= e.y + e.h + M);
  hits.sort((a, b) => a.w * a.h - b.w * b.h);
  return hits[0] || null;
}

/** Current world position of a comment – attached comments follow their element. */
function commentPos(c) {
  const e = c.attachedTo && getEl(c.attachedTo);
  return e ? { x: e.x + c.ox, y: e.y + c.oy } : { x: c.x, y: c.y };
}

/** Set a comment's position and (de)attach it to an element. */
function placeComment(c, x, y, targetId) {
  c.x = x; c.y = y;
  const e = targetId && getEl(targetId);
  if (e) { c.attachedTo = e.id; c.ox = x - e.x; c.oy = y - e.y; }
  else { delete c.attachedTo; delete c.ox; delete c.oy; }
}

/** Label of the element a comment is attached to. */
function commentTarget(c) {
  const e = c.attachedTo && getEl(c.attachedTo);
  return e ? (e.label || TYPES[e.type].name) : null;
}

/** Drag a comment pin; a click without movement opens the comment instead. */
function startCommentDrag(ev, c, pin) {
  ev.stopPropagation();
  ev.preventDefault();
  if (ev.button !== 0) return;
  pin.setPointerCapture(ev.pointerId);
  const start = commentPos(c), sx = ev.clientX, sy = ev.clientY;
  let moved = false;
  const move = e2 => {
    if (!moved) {
      if (Math.hypot(e2.clientX - sx, e2.clientY - sy) < 3) return;
      moved = true;
      pushHistory();
      commentPop = null;
      commentsLayer.querySelector('.comment-pop')?.remove();
      pin.classList.add('dragging');
    }
    const x = start.x + (e2.clientX - sx) / view.k, y = start.y + (e2.clientY - sy) / view.k;
    commentDrag = { id: c.id, x, y, target: elementAtPoint(x, y)?.id || null };
    positionComments();
    renderOverlay();
  };
  const up = () => {
    pin.removeEventListener('pointermove', move);
    pin.removeEventListener('pointerup', up);
    pin.removeEventListener('pointercancel', up);
    if (!moved) { openCommentPop(c.id); return; }
    const { x, y, target } = commentDrag;
    commentDrag = null;
    placeComment(c, x, y, target);
    changed();
  };
  pin.addEventListener('pointermove', move);
  pin.addEventListener('pointerup', up);
  pin.addEventListener('pointercancel', up);
}

function renderCommentsPanel() {
  const open = tool === 'comment';
  const panel = $('#comments-panel'), list = $('#cpanel-list');
  panel.hidden = !open;
  document.body.classList.toggle('comments-open', open);
  if (!open) return;
  const resolvedCount = state.comments.filter(isResolved).length;
  $('#cpanel-count').textContent = state.comments.length - resolvedCount;
  const sr = $('#cpanel-show-resolved');
  sr.checked = prefs.showResolved;
  $('#cpanel-resolved-count').textContent = resolvedCount ? `(${resolvedCount})` : '';
  list.replaceChildren();
  if (!state.comments.some(commentShown)) {
    const empty = document.createElement('div');
    empty.className = 'cpanel-empty';
    empty.textContent = state.comments.length
      ? 'Všechna vlákna jsou vyřešená. Zapněte „Zobrazit vyřešené“, pokud je chcete vidět.'
      : 'Zatím tu nejsou žádné komentáře. Klikněte kamkoli na plátno a přidejte první.';
    list.appendChild(empty);
    return;
  }
  let activeItem = null;
  state.comments.forEach((c, i) => {
    if (!commentShown(c)) return;
    const item = document.createElement('div');
    item.tabIndex = 0;
    item.setAttribute('role', 'button');
    item.className = 'cpanel-item' + (commentPop?.id === c.id ? ' active' : '') + (isResolved(c) ? ' resolved' : '');
    item.innerHTML = '<span class="cpanel-num"></span><span class="cpanel-body"><span class="cpanel-author"></span><span class="cpanel-meta"><span class="when"></span><span class="on"></span></span><span class="cpanel-text"></span></span>';
    $('.cpanel-num', item).textContent = i + 1;
    if (!isResolved(c)) $('.cpanel-num', item).style.background = userColor(c.author?.id);
    const rb = document.createElement('button');
    rb.className = 'cp-resolve cpanel-resolve' + (isResolved(c) ? ' on' : '');
    rb.title = isResolved(c) ? 'Znovu otevřít vlákno' : 'Označit jako vyřešené';
    rb.innerHTML = '<svg viewBox="0 0 16 16" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><circle cx="8" cy="8" r="6.5"/><path d="M5.2 8.2l1.9 1.9 3.7-3.9"/></svg>';
    rb.addEventListener('click', ev => { ev.stopPropagation(); setResolved(c.id, !isResolved(c)); });
    item.appendChild(rb);
    $('.cpanel-author', item).textContent = authorName(c);
    $('.when', item).textContent = fmtWhen(c.created);
    const on = commentTarget(c);
    if (on) { $('.on', item).textContent = '· ' + on; $('.on', item).title = on; }
    $('.cpanel-text', item).textContent = c.text;
    if (replyCount(c)) {
      const rc = document.createElement('span');
      rc.className = 'cpanel-replies';
      rc.textContent = repliesLabel(replyCount(c));
      $('.cpanel-body', item).appendChild(rc);
    }
    item.addEventListener('click', () => focusComment(c.id));
    item.addEventListener('keydown', ev => { if (ev.key === 'Enter' || ev.key === ' ') { ev.preventDefault(); focusComment(c.id); } });
    list.appendChild(item);
    if (commentPop?.id === c.id) activeItem = item;
  });
  activeItem?.scrollIntoView({ block: 'nearest' });
}

/** Smoothly animate the viewport to a target view. */
let viewAnim = null;
function animateView(target, duration = 380) {
  cancelAnimationFrame(viewAnim);
  const from = { ...view }, t0 = performance.now();
  const ease = t => 1 - Math.pow(1 - t, 3);
  const step = now => {
    const t = Math.min(1, (now - t0) / duration), e = ease(t);
    view.x = from.x + (target.x - from.x) * e;
    view.y = from.y + (target.y - from.y) * e;
    view.k = from.k + (target.k - from.k) * e;
    applyView();
    if (t < 1) viewAnim = requestAnimationFrame(step);
  };
  viewAnim = requestAnimationFrame(step);
}

/** Pan (and zoom in if needed) so the comment and its popover sit in the middle of the free canvas area. */
function focusComment(id) {
  const c = state.comments.find(c => c.id === id);
  if (!c || !commentShown(c)) return;
  const r = svg.getBoundingClientRect();
  const left = $('#palette').getBoundingClientRect().right;
  const right = $('#comments-panel').getBoundingClientRect().left || r.right;
  const k = view.k < 0.6 ? 1 : view.k;
  const sx = (left + right) / 2 - 165 - r.left;   // pin + 300px popover centred
  const sy = r.height / 2 + 40;
  const cp = commentPos(c);
  animateView({ x: sx - cp.x * k, y: sy - cp.y * k, k });
  openCommentPop(id);
}

function positionComments() {
  const r = svg.getBoundingClientRect();
  for (const n of commentsLayer.children) {
    let wx = +n.dataset.x, wy = +n.dataset.y;
    if (n.dataset.cid) {
      if (commentDrag?.id === n.dataset.cid) { wx = commentDrag.x; wy = commentDrag.y; }
      else {
        const c = state.comments.find(c => c.id === n.dataset.cid);
        if (c) ({ x: wx, y: wy } = commentPos(c));
      }
    }
    const sx = r.left + view.x + wx * view.k, sy = r.top + view.y + wy * view.k;
    if (n.dataset.pop) {
      const limit = tool === 'comment' ? $('#comments-panel').getBoundingClientRect().left - 8 : window.innerWidth - 12;
      // Right of the pin if it fits, else left of it – but never under the palette.
      const minLeft = ($('#palette')?.getBoundingClientRect().right || 0) + 8;
      let left = sx + 38 + 300 > limit ? sx - 300 - 10 : sx + 38;
      if (left < minLeft) left = Math.min(minLeft, limit - 300);
      n.style.left = left + 'px';
      // Long threads: keep the popover on screen.
      n.style.top = Math.max(12, Math.min(sy - 40, window.innerHeight - n.offsetHeight - 12)) + 'px';
    }
    else { n.style.left = sx + 'px'; n.style.top = sy + 'px'; }
  }
}

/* ---------- Minimap ---------- */
const MW = 220, MH = 140;
const mmCtx = mm.getContext('2d');
let mmT = null, mmFrozen = null, mmQueued = false;
(function setupMinimap() {
  const dpr = window.devicePixelRatio || 1;
  mm.width = MW * dpr; mm.height = MH * dpr;
  mmCtx.scale(dpr, dpr);
})();

function scheduleMinimap() {
  if (mmQueued) return;
  mmQueued = true;
  requestAnimationFrame(() => { mmQueued = false; drawMinimap(); });
}

function drawMinimap() {
  const r = svg.getBoundingClientRect(), k = view.k;
  const vp = { x: -view.x / k, y: -view.y / k, w: r.width / k, h: r.height / k };
  let T = mmFrozen;
  if (!T) {
    const c = contentBounds() || { x: vp.x, y: vp.y, w: 1, h: 1 };
    const x1 = Math.min(c.x, vp.x), y1 = Math.min(c.y, vp.y);
    const x2 = Math.max(c.x + c.w, vp.x + vp.w), y2 = Math.max(c.y + c.h, vp.y + vp.h);
    const PAD = 40, bw = x2 - x1 + PAD * 2, bh = y2 - y1 + PAD * 2;
    const s = Math.min(MW / bw, MH / bh);
    T = { s, ox: (MW - bw * s) / 2 - (x1 - PAD) * s, oy: (MH - bh * s) / 2 - (y1 - PAD) * s };
  }
  mmT = T;
  const X = x => T.ox + x * T.s, Y = y => T.oy + y * T.s;
  mmCtx.clearRect(0, 0, MW, MH);

  mmCtx.strokeStyle = '#94a3b8'; mmCtx.lineWidth = 1;
  for (const f of state.flows) {
    const a = getEl(f.from), b = getEl(f.to);
    if (!a || !b) continue;
    const ca = center(a), cb = center(b);
    mmCtx.beginPath(); mmCtx.moveTo(X(ca.x), Y(ca.y)); mmCtx.lineTo(X(cb.x), Y(cb.y)); mmCtx.stroke();
  }
  for (const e of state.elements) {
    const x = X(e.x), y = Y(e.y), w = e.w * T.s, h = e.h * T.s, kind = kindOf(e);
    mmCtx.beginPath();
    if (kind === 'event') mmCtx.arc(x + w / 2, y + h / 2, Math.max(1.5, w / 2), 0, Math.PI * 2);
    else if (kind === 'gateway') { mmCtx.moveTo(x + w / 2, y); mmCtx.lineTo(x + w, y + h / 2); mmCtx.lineTo(x + w / 2, y + h); mmCtx.lineTo(x, y + h / 2); mmCtx.closePath(); }
    else mmCtx.rect(x, y, Math.max(1, w), Math.max(1, h));
    if (kind === 'pool') { mmCtx.strokeStyle = '#94a3b8'; mmCtx.stroke(); }
    else if (kind !== 'annotation' && kind !== 'text') {
      mmCtx.fillStyle = kind === 'image' ? '#e2e8f0' : kind === 'event' ? (e.type === 'startEvent' ? '#86efac' : e.type === 'endEvent' ? '#fca5a5' : '#fcd34d')
        : kind === 'gateway' ? '#fde68a' : '#cbd5e1';
      mmCtx.fill();
    }
  }
  mmCtx.fillStyle = 'rgba(13,153,255,.08)'; mmCtx.strokeStyle = '#0d99ff'; mmCtx.lineWidth = 1.5;
  mmCtx.beginPath(); mmCtx.rect(X(vp.x), Y(vp.y), vp.w * T.s, vp.h * T.s); mmCtx.fill(); mmCtx.stroke();
}

function mmNavigate(ev) {
  const T = mmFrozen || mmT, r = mm.getBoundingClientRect();
  centerOn((ev.clientX - r.left - T.ox) / T.s, (ev.clientY - r.top - T.oy) / T.s);
}
let mmDragging = false;
mm.addEventListener('pointerdown', ev => { mm.setPointerCapture(ev.pointerId); mmDragging = true; mmFrozen = { ...mmT }; mmNavigate(ev); });
mm.addEventListener('pointermove', ev => { if (mmDragging) mmNavigate(ev); });
const mmEnd = () => { mmDragging = false; mmFrozen = null; scheduleMinimap(); };
mm.addEventListener('pointerup', mmEnd);
mm.addEventListener('pointercancel', mmEnd);

document.querySelectorAll('[data-zoom]').forEach(b => b.addEventListener('click', () => {
  const z = b.dataset.zoom;
  if (z === 'in') zoomCenter(view.k * 1.25);
  else if (z === 'out') zoomCenter(view.k / 1.25);
  else if (z === 'reset') zoomCenter(1);
  else zoomToFit();
}));

/* ---------- Keyboard ---------- */
window.addEventListener('keydown', ev => {
  if (ev.target.closest && ev.target.closest('input, textarea')) return;
  const mod = ev.metaKey || ev.ctrlKey, key = ev.key.toLowerCase();

  if (ev.code === 'Space') {
    ev.preventDefault();
    if (!spaceDown) { spaceDown = true; setCursor(); }
    return;
  }
  if (mod) {
    if (key === 'z') { ev.preventDefault(); ev.shiftKey ? redo() : undo(); }
    else if (key === 'y') { ev.preventDefault(); redo(); }
    else if (key === 'a') { ev.preventDefault(); selection = new Set(state.elements.map(e => e.id)); renderSelection(); }
    else if (key === 'd') { ev.preventDefault(); duplicateSelection(); }
    else if (key === 'c' || key === 'x' || key === 'v') {
      // Some browsers (Safari) skip the copy/cut/paste event when no text is
      // selected; fall back to the async Clipboard API in that case.
      clipEventSeen = false;
      setTimeout(() => { if (!clipEventSeen) key === 'v' ? pasteCmd() : copyCmd(key === 'x'); }, 60);
    }
    else if (key === '0') { ev.preventDefault(); zoomCenter(1); }
    else if (key === '=' || key === '+') { ev.preventDefault(); zoomCenter(view.k * 1.25); }
    else if (key === '-') { ev.preventDefault(); zoomCenter(view.k / 1.25); }
    return;
  }
  if (ev.shiftKey && ev.code === 'Digit1') { zoomToFit(); return; }
  switch (key) {
    case 'v': setTool('select'); break;
    case 'h': setTool('hand'); break;
    case 'c': setTool(tool === 'comment' ? 'select' : 'comment'); break;
    case 'delete': case 'backspace': ev.preventDefault(); deleteSelection(); break;
    case 'escape':
      if (commentPop) closeCommentPop();
      else { selection.clear(); renderSelection(); }
      break;
    case 'enter': {
      const sel = selectedEls();
      if (sel.length === 1) { ev.preventDefault(); openEditor(sel[0].id); }
      break;
    }
    case 'arrowleft':  ev.preventDefault(); nudge(ev.shiftKey ? -10 : -1, 0); break;
    case 'arrowright': ev.preventDefault(); nudge(ev.shiftKey ? 10 : 1, 0); break;
    case 'arrowup':    ev.preventDefault(); nudge(0, ev.shiftKey ? -10 : -1); break;
    case 'arrowdown':  ev.preventDefault(); nudge(0, ev.shiftKey ? 10 : 1); break;
  }
});
window.addEventListener('keyup', ev => {
  if (ev.code === 'Space') { spaceDown = false; setCursor(); }
});
window.addEventListener('blur', () => { spaceDown = false; setCursor(); });
window.addEventListener('resize', () => { positionComments(); scheduleMinimap(); });


/* ---------- Recent diagrams (per browser) ---------- */
function getRecent() {
  try { return JSON.parse(localStorage.getItem('fa-recent') || '[]').filter(r => r && r.slug); } catch { return []; }
}
function rememberRecent() {
  const list = getRecent().filter(r => r.slug !== diagramId);
  list.unshift({ slug: diagramId, name: docName, ts: Date.now() });
  localStorage.setItem('fa-recent', JSON.stringify(list.slice(0, 10)));
}
function timeAgo(ts) {
  const rtf = new Intl.RelativeTimeFormat('cs', { numeric: 'auto' });
  const sec = Math.round((ts - Date.now()) / 1000);
  for (const [unit, n] of [['day', 86400], ['hour', 3600], ['minute', 60]]) {
    if (Math.abs(sec) >= n) return rtf.format(Math.round(sec / n), unit);
  }
  return 'právě teď';
}
function renderRecent() {
  const host = $('#recent-list');
  host.replaceChildren();
  const list = getRecent();
  if (!list.length) {
    host.innerHTML = '<div class="mi-empty">Zatím žádné otevřené diagramy</div>';
    return;
  }
  for (const r of list) {
    const a = document.createElement('a');
    a.className = 'mi recent' + (r.slug === diagramId ? ' current' : '');
    a.href = '/d/' + r.slug;
    a.innerHTML = '<span class="name"></span><span class="when"></span>';
    $('.name', a).textContent = r.name || 'Bez názvu';
    $('.when', a).textContent = timeAgo(r.ts);
    a.title = r.name;
    host.appendChild(a);
  }
}

/* ---------- Menubar ---------- */
const menus = [...document.querySelectorAll('.menu')];
function closeMenus() { menus.forEach(m => m.classList.remove('open')); }
function openMenu(m) {
  closeMenus();
  if (m.dataset.menu === 'file') renderRecent();
  if (m.dataset.menu === 'view') {
    $('[data-cmd="toggle-comments"]').classList.toggle('on', prefs.comments);
    $('[data-cmd="toggle-resolved"]').classList.toggle('on', prefs.showResolved);
    $('[data-cmd="toggle-grid"]').classList.toggle('on', prefs.grid);
  }
  m.classList.add('open');
}
for (const m of menus) {
  const btn = $('.menu-btn', m);
  btn.addEventListener('click', () => m.classList.contains('open') ? closeMenus() : openMenu(m));
  btn.addEventListener('mouseenter', () => { if (menus.some(o => o.classList.contains('open')) && !m.classList.contains('open')) openMenu(m); });
}
document.addEventListener('pointerdown', ev => { if (!ev.target.closest('.menu')) closeMenus(); });
window.addEventListener('keydown', ev => { if (ev.key === 'Escape') closeMenus(); }, true);

document.querySelectorAll('[data-cmd]').forEach(b => b.addEventListener('click', () => {
  closeMenus();
  runCommand(b.dataset.cmd);
}));

function runCommand(cmd) {
  switch (cmd) {
    case 'new': window.open('/new', '_blank'); break;
    case 'duplicate': duplicateDiagram(); break;
    case 'import': importCmd(); break;
    case 'my-diagrams': openMyDiagrams(); break;
    case 'connect-ai': openConnectAi(); break;
    case 'undo': undo(); break;
    case 'redo': redo(); break;
    case 'cut': copyCmd(true); break;
    case 'copy': copyCmd(false); break;
    case 'paste': pasteCmd(); break;
    case 'dup-sel': duplicateSelection(); break;
    case 'delete-sel': deleteSelection(); break;
    case 'select-all': selection = new Set(state.elements.map(e => e.id)); renderSelection(); break;
    case 'toggle-comments': prefs.comments = !prefs.comments; savePrefs(); renderComments(); break;
    case 'toggle-resolved': toggleShowResolved(); break;
    case 'toggle-grid': prefs.grid = !prefs.grid; savePrefs(); applyView(); break;
    case 'zoom-fit': zoomToFit(); break;
    case 'zoom-100': zoomCenter(1); break;
    default:
      if (cmd.startsWith('export-')) runExport(cmd.slice(7));
  }
}

let toastTimer = null;
function toast(msg) {
  let t = $('#toast');
  if (!t) { t = document.createElement('div'); t.id = 'toast'; document.body.appendChild(t); }
  t.textContent = msg;
  t.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => t.classList.remove('show'), 2200);
}

async function duplicateDiagram() {
  // Open the tab synchronously so the popup blocker allows it, then point it at the copy.
  const win = window.open('about:blank', '_blank');
  try {
    // The server copies the stored diagram (so comment authors stay genuine) – save pending changes first.
    clearTimeout(saveTimer);
    await doSave();
    const r = await fetch('/api.php?action=create', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: docName + ' (kopie)', from: diagramId }),
    });
    if (!r.ok) throw new Error(r.status);
    const { slug } = await r.json();
    if (win) win.location.href = '/d/' + slug; else location.href = '/d/' + slug;
  } catch (e) {
    win?.close();
    toast('Duplikace se nepodařila');
  }
}

/* ---------- Import ---------- */
// JSON (our own export) and BPMN 2.0 XML. The file is parsed first, then a dialog asks
// whether to add it to this canvas or to open it as a new diagram.
const IMPORT_MAX = 5 * 1024 * 1024;                       // the server accepts 8 MB per save
class ImportError extends Error {}                        // message is shown to the user

/**
 * Clean data from a file: known types and fields only, numeric geometry, fresh ids
 * (so importing the same file twice never clashes).
 */
function sanitizeImport(d) {
  const num = v => (typeof v === 'number' || typeof v === 'string') && v !== '' && Number.isFinite(+v) ? +v : null;
  const list = v => Array.isArray(v) ? v.filter(i => i && typeof i === 'object') : [];
  const text = v => typeof v === 'string' ? v.slice(0, 10000) : '';
  const map = new Map(), elements = [], flows = [], comments = [];
  for (const e of list(d.elements)) {
    const x = num(e.x), y = num(e.y);
    if (!Object.hasOwn(TYPES, e.type) || x === null || y === null) continue;
    const t = TYPES[e.type], w = num(e.w), h = num(e.h), id = uid('e_');
    map.set(String(e.id), id);
    const n = { id, type: e.type, x, y, w: w > 0 ? w : t.w, h: h > 0 ? h : t.h, label: text(e.label) };
    if (e.type === 'image' && /^[0-9a-f]{20}$/.test(e.img)) { n.img = e.img; if (num(e.ratio) > 0) n.ratio = num(e.ratio); }
    elements.push(n);
  }
  for (const f of list(d.flows)) {
    const from = map.get(String(f.from)), to = map.get(String(f.to));
    if (!from || !to || from === to) continue;
    const n = { id: uid('f_'), from, to };
    if (Object.hasOwn(SIDE_DIR, f.fromSide)) n.fromSide = f.fromSide;
    if (Object.hasOwn(SIDE_DIR, f.toSide)) n.toSide = f.toSide;
    if (f.style === 'secondary') n.style = 'secondary';
    flows.push(n);
  }
  // The server signs every new comment with the current user, so keep the name of another
  // author in the text. Compare names: user ids differ between installations.
  const now = new Date().toISOString(), author = { id: ME.id, name: ME.name };
  const message = (m, prefix) => {
    const who = text(m.author?.name);
    return { id: uid(prefix), text: (who && who !== ME.name ? `[${who}] ` : '') + text(m.text), created: now, author };
  };
  for (const c of list(d.comments)) {
    const x = num(c.x), y = num(c.y), ox = num(c.ox), oy = num(c.oy);
    if (x === null || y === null || !text(c.text)) continue;
    const n = { ...message(c, 'c_'), x, y };
    const target = c.attachedTo && map.get(String(c.attachedTo));
    if (target && ox !== null && oy !== null) Object.assign(n, { attachedTo: target, ox, oy });
    if (c.resolved) n.resolved = { by: author, at: now };
    const replies = list(c.replies).filter(r => text(r.text)).map(r => message(r, 'r_'));
    if (replies.length) n.replies = replies;
    comments.push(n);
  }
  return { elements, flows, comments };
}

const BPMN_TYPES = {
  startEvent: 'startEvent', endEvent: 'endEvent', intermediateThrowEvent: 'intermediateEvent',
  intermediateCatchEvent: 'intermediateEvent', boundaryEvent: 'intermediateEvent',
  task: 'task', sendTask: 'task', receiveTask: 'task', userTask: 'userTask', manualTask: 'userTask',
  serviceTask: 'serviceTask', scriptTask: 'serviceTask', businessRuleTask: 'serviceTask',
  subProcess: 'subProcess', adHocSubProcess: 'subProcess', transaction: 'subProcess', callActivity: 'subProcess',
  exclusiveGateway: 'exclusiveGateway', eventBasedGateway: 'exclusiveGateway',
  parallelGateway: 'parallelGateway', inclusiveGateway: 'inclusiveGateway', complexGateway: 'inclusiveGateway',
  dataObjectReference: 'dataObject', dataStoreReference: 'dataStore',
  textAnnotation: 'textAnnotation', participant: 'pool',
};

/** BPMN 2.0 XML → { data, notes }; positions come from its diagram part (BPMNDI). */
function parseBpmn(doc) {
  const all = (tag, root = doc) => [...root.getElementsByTagNameNS('*', tag)];
  const child = (n, tag) => [...n.children].find(c => c.localName === tag);
  const plane = all('BPMNPlane')[0];                      // further planes = insides of collapsed subprocesses
  const bounds = new Map();
  for (const s of plane ? all('BPMNShape', plane) : []) {
    const b = child(s, 'Bounds');
    if (b) bounds.set(s.getAttribute('bpmnElement'), b);
  }
  if (!bounds.size) throw new ImportError('Soubor BPMN neobsahuje rozmístění prvků');

  const elements = [], flows = [];
  let named = 0, lanes = 0;
  for (const n of doc.getElementsByTagName('*')) {
    const id = n.getAttribute('id'), tag = n.localName;
    if (Object.hasOwn(BPMN_TYPES, tag) && bounds.has(id)) {
      const b = bounds.get(id);
      let type = BPMN_TYPES[tag];
      if (type === 'intermediateEvent') {
        if (child(n, 'timerEventDefinition')) type = 'timerEvent';
        else if (child(n, 'messageEventDefinition')) type = 'messageEvent';
      }
      const label = tag === 'textAnnotation' ? child(n, 'text')?.textContent : n.getAttribute('name');
      elements.push({ id, type, label: label || '', x: b.getAttribute('x'), y: b.getAttribute('y'), w: b.getAttribute('width'), h: b.getAttribute('height') });
    } else if (tag === 'sequenceFlow' || tag === 'messageFlow' || tag === 'association') {
      flows.push({ from: n.getAttribute('sourceRef'), to: n.getAttribute('targetRef') });
      if (n.getAttribute('name')) named++;
    } else if (tag === 'dataInputAssociation') {
      flows.push({ from: child(n, 'sourceRef')?.textContent.trim(), to: n.parentNode.getAttribute('id') });
    } else if (tag === 'dataOutputAssociation') {
      flows.push({ from: n.parentNode.getAttribute('id'), to: child(n, 'targetRef')?.textContent.trim() });
    } else if (tag === 'lane') lanes++;
  }
  const notes = [];
  if (named) notes.push(`popisky spojnic (${named})`);
  if (lanes) notes.push(`dráhy uvnitř poolů (${lanes})`);
  return { data: { elements, flows }, notes };
}

/** File text → { name, data, notes }; throws ImportError with a message for the user. */
function parseImport(text, fileName) {
  let name = fileName.replace(/\.(json|bpmn|xml)$/i, ''), raw, notes = [];
  text = text.replace(/^﻿/, '').trim();
  if (text.startsWith('<')) {
    const doc = new DOMParser().parseFromString(text, 'application/xml');
    if (doc.getElementsByTagName('parsererror').length) throw new ImportError('Soubor XML je poškozený');
    if (doc.documentElement.localName !== 'definitions') throw new ImportError('Soubor není BPMN 2.0. Importovat lze .json a .bpmn');
    ({ data: raw, notes } = parseBpmn(doc));
  } else {
    let j;
    try { j = JSON.parse(text); } catch { throw new ImportError('Soubor není platný JSON ani BPMN'); }
    raw = j?.data ?? j;
    if (!Array.isArray(raw?.elements)) throw new ImportError('Soubor není export z FlowArchitectu');
    if (typeof j.name === 'string' && j.name.trim()) name = j.name.trim();
  }
  const data = sanitizeImport(raw);
  if (!data.elements.length) throw new ImportError('V souboru nejsou žádné prvky k importu');
  return { name: name.slice(0, 255), data, notes };
}

function importCmd() {
  const input = document.createElement('input');
  input.type = 'file';
  input.accept = '.json,.bpmn,.xml,application/json,application/xml,text/xml';
  input.addEventListener('change', async () => {
    const file = input.files[0];
    if (!file) return;
    try {
      if (file.size > IMPORT_MAX) throw new ImportError('Soubor je větší než 5 MB');
      openImportDialog(parseImport(await file.text(), file.name), file.name);
    } catch (e) {
      if (!(e instanceof ImportError)) console.error(e);
      toast(e instanceof ImportError ? e.message : 'Import se nepodařil');
    }
  });
  input.click();
}

function openImportDialog(imp, fileName) {
  const dlg = document.createElement('dialog');
  dlg.id = 'import-dialog';
  dlg.setAttribute('aria-labelledby', 'import-title');
  dlg.innerHTML = `<h2 id="import-title">Kam diagram importovat?</h2>
    <p class="imp-file"></p><p class="imp-notes" hidden></p>
    <button class="imp-opt" data-to="current"><strong>Do stávajícího plátna</strong><small>Přidá se pod současný obsah, nic se nepřepíše</small></button>
    <button class="imp-opt" data-to="new"><strong>Do nového plátna</strong><small>Vytvoří nový diagram a otevře ho v nové záložce</small></button>
    <div class="imp-actions"><button class="btn" data-to="">Zrušit</button></div>`;
  $('.imp-file', dlg).textContent = `${fileName} · prvky: ${imp.data.elements.length}, spojnice: ${imp.data.flows.length}`
    + (imp.data.comments.length ? `, komentáře: ${imp.data.comments.length}` : '');
  if (imp.notes.length) {
    $('.imp-notes', dlg).hidden = false;
    $('.imp-notes', dlg).textContent = 'Nepřenese se: ' + imp.notes.join(', ') + '.';
  }
  // Keep canvas shortcuts (Delete, ⌘V, …) away while the dialog is open.
  for (const t of ['keydown', 'copy', 'cut', 'paste']) dlg.addEventListener(t, ev => ev.stopPropagation());
  dlg.addEventListener('close', () => dlg.remove());
  dlg.addEventListener('click', ev => {
    const btn = ev.target.closest('[data-to]');
    if (!btn) return;
    dlg.close();
    dlg.remove();                                         // the close event is late once a new tab takes focus
    if (btn.dataset.to === 'current') importIntoCurrent(imp);
    else if (btn.dataset.to === 'new') importIntoNew(imp);
  });
  document.body.appendChild(dlg);
  dlg.showModal();
}

/** Add the imported diagram below the current content, as one undo step. */
function importIntoCurrent({ data }) {
  if (editor) closeEditor(true);
  const cur = contentBounds(), add = contentBounds(data.elements);
  const dx = cur ? snap(cur.x - add.x) : 0, dy = cur ? snap(cur.y + cur.h + 80 - add.y) : 0;
  pushHistory();
  for (const i of [...data.elements, ...data.comments]) { i.x += dx; i.y += dy; }
  state.elements.push(...data.elements);
  state.flows.push(...data.flows);
  state.comments.push(...data.comments);
  selection = new Set(data.elements.map(e => e.id));
  changed();
  zoomToFit();
  toast('Import dokončen');
}

/** Save the imported diagram under a fresh address and open it in a new tab. */
async function importIntoNew({ name, data }) {
  // Open the tab synchronously so the popup blocker allows it.
  const win = window.open('about:blank', '_blank');
  const abc = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789';
  const slug = [...crypto.getRandomValues(new Uint32Array(12))].map(n => abc[n % 62]).join('');   // like new_slug() in db.php
  try {
    const r = await fetch('/api.php?d=' + slug, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name, data }),
    });
    if (r.status === 401) { win?.close(); toLogin(); return; }
    if (!r.ok) throw new Error(r.status);
    if (win) win.location.href = '/d/' + slug; else location.href = '/d/' + slug;
  } catch (e) {
    console.error(e);
    win?.close();
    toast('Import se nepodařil');
  }
}

/* ---------- My diagrams ---------- */
// Diagrams the signed-in user created (server: created_by), with open and delete.
async function openMyDiagrams() {
  const dlg = document.createElement('dialog');
  dlg.id = 'mine-dialog';
  dlg.setAttribute('aria-labelledby', 'mine-title');
  dlg.innerHTML = `<h2 id="mine-title">Moje diagramy</h2>
    <p class="mine-sub">Diagramy, které jste založili. Smazat je může jen jejich autor.</p>
    <div class="mine-list"><div class="mine-empty">Načítám…</div></div>
    <div class="imp-actions"><button class="btn" data-close>Zavřít</button></div>`;
  for (const t of ['keydown', 'copy', 'cut', 'paste']) dlg.addEventListener(t, ev => ev.stopPropagation());
  dlg.addEventListener('close', () => dlg.remove());
  $('[data-close]', dlg).addEventListener('click', () => dlg.close());
  document.body.appendChild(dlg);
  dlg.showModal();

  const host = $('.mine-list', dlg);
  const empty = text => { host.innerHTML = '<div class="mine-empty"></div>'; $('.mine-empty', host).textContent = text; };
  let list;
  try {
    const r = await fetch('/api.php?action=mine');
    if (r.status === 401) { toLogin(); return; }
    if (!r.ok) throw new Error(r.status);
    list = (await r.json()).diagrams || [];
  } catch (e) {
    empty('Seznam se nepodařilo načíst');
    return;
  }
  if (!list.length) { empty('Zatím jste nezaložili žádný diagram'); return; }
  host.replaceChildren();
  for (const d of list) {
    const row = document.createElement('div');
    row.className = 'mine-row' + (d.slug === diagramId ? ' current' : '');
    row.innerHTML = `<a class="mine-open"><span class="name"></span><small></small></a>
      <button class="btn btn-danger mine-del" type="button">Smazat</button>`;
    const a = $('.mine-open', row);
    a.href = '/d/' + d.slug;
    a.title = d.name;
    $('.name', a).textContent = d.name || 'Bez názvu';
    $('small', a).textContent = (d.slug === diagramId ? 'otevřený · ' : '') + 'upraveno ' + timeAgo(d.updated * 1000);
    const del = $('.mine-del', row);
    let armed = false;
    del.addEventListener('click', async () => {
      if (!armed) {                                       // two clicks instead of a blocking confirm()
        armed = true;
        del.textContent = 'Opravdu smazat?';
        del.classList.add('armed');
        setTimeout(() => { if (armed && del.isConnected && !del.disabled) { armed = false; del.textContent = 'Smazat'; del.classList.remove('armed'); } }, 4000);
        return;
      }
      del.disabled = true;
      try {
        const r = await fetch('/api.php?action=delete', {
          method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ slug: d.slug }),
        });
        if (r.status === 401) { toLogin(); return; }
        if (!r.ok && r.status !== 404) throw new Error(r.status);
        localStorage.setItem('fa-recent', JSON.stringify(getRecent().filter(x => x.slug !== d.slug)));
        if (d.slug === diagramId) { markDeleted(); dlg.close(); location.assign('/'); return; }
        row.remove();
        if (!host.children.length) empty('Zatím jste nezaložili žádný diagram');
        toast('Diagram smazán');
      } catch (e) {
        del.disabled = false;
        armed = false;
        del.textContent = 'Smazat';
        del.classList.remove('armed');
        toast('Smazání se nepodařilo');
      }
    });
    host.appendChild(row);
  }
}

/* ---------- AI clients (MCP) ---------- */
/** How to connect Claude or another AI client, and the connections the user has approved. */
async function openConnectAi() {
  const dlg = document.createElement('dialog');
  dlg.id = 'ai-dialog';
  dlg.setAttribute('aria-labelledby', 'ai-title');
  dlg.innerHTML = `<h2 id="ai-title">Připojit AI</h2>
    <p>Claude nebo jiný klient s podporou MCP pak může vaše diagramy číst, zakládat i upravovat. Při připojení se přihlásíte a přístup potvrdíte.</p>
    <p class="ai-label">Adresa MCP serveru (v Claude: Nastavení › Konektory › Přidat vlastní konektor)</p>
    <div class="ai-copy"><code data-v="url"></code><button class="btn" type="button">Kopírovat</button></div>
    <p class="ai-label">Claude Code</p>
    <div class="ai-copy"><code data-v="cli"></code><button class="btn" type="button">Kopírovat</button></div>
    <p class="ai-label">Připojené aplikace</p>
    <div class="mine-list"><div class="mine-empty">Načítám…</div></div>
    <div class="imp-actions"><button class="btn" data-close>Zavřít</button></div>`;
  for (const t of ['keydown', 'copy', 'cut', 'paste']) dlg.addEventListener(t, ev => ev.stopPropagation());
  dlg.addEventListener('close', () => dlg.remove());
  $('[data-close]', dlg).addEventListener('click', () => dlg.close());
  for (const row of dlg.querySelectorAll('.ai-copy')) {
    const btn = $('button', row);
    btn.addEventListener('click', async () => {
      try { await navigator.clipboard.writeText($('code', row).textContent); btn.textContent = 'Zkopírováno'; }
      catch { getSelection().selectAllChildren($('code', row)); }
    });
  }
  document.body.appendChild(dlg);
  dlg.showModal();

  const host = $('.mine-list', dlg);
  const empty = text => { host.innerHTML = '<div class="mine-empty"></div>'; $('.mine-empty', host).textContent = text; };
  let info;
  try {
    const r = await fetch('/api.php?action=connections');
    if (r.status === 401) { toLogin(); return; }
    if (!r.ok) throw new Error(r.status);
    info = await r.json();
  } catch (e) {
    empty('Připojení se nepodařilo načíst');
    return;
  }
  $('[data-v="url"]', dlg).textContent = info.url;
  $('[data-v="cli"]', dlg).textContent = 'claude mcp add --transport http flowarchitect ' + info.url;
  if (!info.connections.length) { empty('Zatím není připojená žádná aplikace'); return; }
  host.replaceChildren();
  for (const c of info.connections) {
    const row = document.createElement('div');
    row.className = 'mine-row';
    row.innerHTML = '<div class="mine-open"><span class="name"></span><small></small></div><button class="btn btn-danger" type="button">Odpojit</button>';
    $('.name', row).textContent = c.name;
    $('small', row).textContent = c.used ? 'naposledy použito ' + timeAgo(c.used * 1000) : 'zatím nepoužito';
    const btn = $('button', row);
    btn.addEventListener('click', async () => {
      btn.disabled = true;
      try {
        const r = await fetch('/api.php?action=disconnect', {
          method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ id: c.id }),
        });
        if (!r.ok) throw new Error(r.status);
        row.remove();
        if (!host.children.length) empty('Zatím není připojená žádná aplikace');
      } catch (e) {
        btn.disabled = false;
        toast('Odpojení se nepodařilo');
      }
    });
    host.appendChild(row);
  }
}

/* ---------- Export ---------- */
const fileBase = () => (docName || 'diagram').replace(/[\\/:*?"<>|]+/g, '').replace(/\s+/g, ' ').trim() || 'diagram';
function download(blob, filename) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 4000);
}
const xmlEsc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&apos;' }[c]));

async function runExport(fmt) {
  if (!state.elements.length) { toast('Diagram je prázdný, není co exportovat'); return; }
  if (editor) closeEditor(true);
  try {
    if (fmt === 'svg' || fmt === 'png' || fmt === 'pdf') await preloadImages();
    const base = fileBase();
    switch (fmt) {
      case 'svg':  download(new Blob([buildExportSvg().svg], { type: 'image/svg+xml' }), base + '.svg'); break;
      case 'png':  download(await rasterize('image/png'), base + '.png'); break;
      case 'pdf':  download(await buildPdf(), base + '.pdf'); break;
      case 'bpmn': download(new Blob([buildBpmn()], { type: 'application/xml' }), base + '.bpmn'); break;
      case 'drawio': download(new Blob([buildDrawio()], { type: 'application/xml' }), base + '.drawio'); break;
      case 'json': download(new Blob([JSON.stringify({ format: 'flowarchitect', version: 1, name: docName, data: state }, null, 2)], { type: 'application/json' }), base + '.json'); break;
    }
    toast('Export dokončen');
  } catch (e) {
    console.error(e);
    toast('Export se nepodařil');
  }
}

/** Selected elements (a pool with its contents), or the whole diagram when nothing is selected. */
function exportPart() {
  const sel = selectedEls();
  if (!sel.length) return null;
  const ids = new Set(sel.map(e => e.id));
  for (const p of sel.filter(e => kindOf(e) === 'pool')) for (const c of poolChildren(p)) ids.add(c.id);
  return ids;
}

/** "Kopírovat jako PNG / SVG": a picture of the selection to the clipboard. */
async function copyAsImage(fmt) {
  if (!state.elements.length) { toast('Diagram je prázdný, není co kopírovat'); return; }
  if (editor) closeEditor(true);
  const only = exportPart();
  try {
    if (fmt === 'png') {
      // The promise keeps the click's user activation (Safari requires the item before awaiting).
      await navigator.clipboard.write([new ClipboardItem({ 'image/png': rasterize('image/png', undefined, only) })]);
    } else {
      await preloadImages();
      const text = buildExportSvg(false, only).svg;
      try {
        await navigator.clipboard.write([new ClipboardItem({
          'image/svg+xml': new Blob([text], { type: 'image/svg+xml' }),
          'text/plain': new Blob([text], { type: 'text/plain' }),
        })]);
      } catch { await navigator.clipboard.writeText(text); }   // browsers without SVG clipboard support get the markup
    }
    toast(`Zkopírováno jako ${fmt.toUpperCase()}`);
  } catch (e) {
    console.error(e);
    toast('Kopírování do schránky se nepodařilo');
  }
}

/** Shape styles from app.css, with CSS variables resolved, for a standalone SVG. */
function exportCss() {
  const ok = /^\.(shape|line|ev-start|ev-end|ev-mid|ev-mid-line|gateway|data|pool|pool-head|hit|label|pool-label|image-missing|glyph|activity|flow-line|flow-data|flow-annotation|flow-sequence|flow-secondary|flow)(?![\w-])/;
  const root = getComputedStyle(document.documentElement);
  let css = '';
  for (const sheet of document.styleSheets) {
    let rules;
    try { rules = sheet.cssRules; } catch { continue; }
    for (const r of rules) {
      if (!r.selectorText) continue;
      const parts = r.selectorText.split(',').map(p => p.trim());
      if (!parts.every(p => ok.test(p) && !/[:#]|\.selected|\.tool-|\.pal-/.test(p))) continue;
      css += r.cssText.replace(/var\((--[\w-]+)\)/g, (_, v) => root.getPropertyValue(v).trim()) + '\n';
    }
  }
  return css;
}

/** Standalone SVG of the whole diagram, or only of the elements in `only` (no selection, no comments). */
function buildExportSvg(background = true, only = null) {
  if (only) {
    // Draw just the part: swap in a state with those elements and the flows between them.
    const full = state;
    state = { ...full, elements: full.elements.filter(e => only.has(e.id)), flows: full.flows.filter(f => only.has(f.from) && only.has(f.to)) };
    try { return buildExportSvg(background); }
    finally { state = full; computePoolHeads(); computePorts(); }
  }
  const b = contentBounds(), P = 32;
  const W = Math.ceil(b.w + 2 * P), H = Math.ceil(b.h + 2 * P);
  const s = el('svg', { xmlns: NS, width: W, height: H, viewBox: `0 0 ${W} ${H}` });
  el('style', {}, s).textContent = exportCss();
  const defs = el('defs', {}, s);
  ['arrow', 'arrow-sec', 'arrow-open'].forEach(id => defs.appendChild(document.getElementById(id).cloneNode(true)));
  if (background) el('rect', { width: W, height: H, fill: '#ffffff' }, s);
  const g = el('g', { transform: `translate(${P - b.x},${P - b.y})` }, s);
  const savedEditor = editor; editor = null;           // make sure every label is drawn
  inlineImages = true;
  try {
    renderElements(el('g', {}, g));
    renderFlows(el('g', {}, g), false);
  } finally { editor = savedEditor; inlineImages = false; }
  return { svg: '<?xml version="1.0" encoding="UTF-8"?>\n' + new XMLSerializer().serializeToString(s), W, H };
}

async function rasterize(type, quality, only = null) {
  await preloadImages();
  const { svg: str, W, H } = buildExportSvg(true, only);
  const scale = Math.max(1, Math.min(3, 12000 / Math.max(W, H)));
  const img = new Image();
  img.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(str);
  await img.decode();
  const c = document.createElement('canvas');
  c.width = Math.round(W * scale); c.height = Math.round(H * scale);
  const ctx = c.getContext('2d');
  ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, c.width, c.height);
  ctx.drawImage(img, 0, 0, c.width, c.height);
  const blob = await new Promise(res => c.toBlob(res, type, quality));
  blob.meta = { W, H, pxW: c.width, pxH: c.height };
  return blob;
}

/** Minimal single-page PDF with the diagram embedded as a high-resolution JPEG. */
async function buildPdf() {
  const jpeg = await rasterize('image/jpeg', 0.93);
  const bytes = new Uint8Array(await jpeg.arrayBuffer());
  const { W, H, pxW, pxH } = jpeg.meta;
  let pw = W * 0.75, ph = H * 0.75;                     // CSS px → pt
  const f = Math.min(1, 14400 / Math.max(pw, ph));    // PDF page size limit
  pw = +(pw * f).toFixed(2); ph = +(ph * f).toFixed(2);

  const enc = new TextEncoder(), chunks = [], offsets = [];
  let len = 0;
  const push = d => { const b = typeof d === 'string' ? enc.encode(d) : d; chunks.push(b); len += b.length; };
  const obj = (n, body) => { offsets[n] = len; push(`${n} 0 obj\n`); body(); push('\nendobj\n'); };
  const content = `q ${pw} 0 0 ${ph} 0 0 cm /Im0 Do Q`;

  push('%PDF-1.4\n%\u00e2\u00e3\u00cf\u00d3\n');
  obj(1, () => push('<< /Type /Catalog /Pages 2 0 R >>'));
  obj(2, () => push('<< /Type /Pages /Kids [3 0 R] /Count 1 >>'));
  obj(3, () => push(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${pw} ${ph}] /Resources << /XObject << /Im0 4 0 R >> >> /Contents 5 0 R >>`));
  obj(4, () => {
    push(`<< /Type /XObject /Subtype /Image /Width ${pxW} /Height ${pxH} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${bytes.length} >>\nstream\n`);
    push(bytes);
    push('\nendstream');
  });
  obj(5, () => push(`<< /Length ${content.length} >>\nstream\n${content}\nendstream`));
  // Title as UTF-16BE hex string so diacritics survive
  const title = 'FEFF' + [...docName].map(ch => { const c = ch.codePointAt(0); return c > 0xffff ? '' : c.toString(16).padStart(4, '0'); }).join('').toUpperCase();
  obj(6, () => push(`<< /Title <${title}> /Producer (FlowArchitect) >>`));
  const xref = len;
  push(`xref\n0 7\n0000000000 65535 f \n${offsets.slice(1).map(o => String(o).padStart(10, '0') + ' 00000 n \n').join('')}`);
  push(`trailer\n<< /Size 7 /Root 1 0 R /Info 6 0 R >>\nstartxref\n${xref}\n%%EOF\n`);
  return new Blob(chunks, { type: 'application/pdf' });
}

/** Offset so exported coordinates start near (50, 50) – some tools dislike negatives. */
function exportOffset() {
  const b = contentBounds();
  return { dx: 50 - Math.min(...state.elements.map(e => e.x)), dy: 50 - Math.min(...state.elements.map(e => e.y)), b };
}
const poolsList = () => state.elements.filter(e => e.type === 'pool');
function poolOf(e) {
  const pools = poolsList();
  const inside = pools.filter(p => e.x >= p.x && e.y >= p.y && e.x + e.w <= p.x + p.w && e.y + e.h <= p.y + p.h);
  inside.sort((a, b) => a.w * a.h - b.w * b.h);
  return inside[0] || pools[0] || null;
}

/** BPMN 2.0 XML with diagram interchange (BPMNDI), so tools keep the layout. */
function buildBpmn() {
  computePorts();
  const { dx, dy } = exportOffset();
  const X = v => Math.round(v + dx), Y = v => Math.round(v + dy);
  const pools = poolsList();
  const nodes = state.elements.filter(e => e.type !== 'pool' && !isFree(e));    // headings, texts and pictures aren't BPMN
  const procs = new Map();                                    // processId -> { items: [] }
  const procIdOf = e => pools.length ? 'Process_' + poolOf(e).id : 'Process_1';
  if (pools.length) pools.forEach(p => procs.set('Process_' + p.id, []));
  else procs.set('Process_1', []);

  const inc = {}, out = {}, dIn = {}, dOut = {};
  const seqFlows = [], msgFlows = [], assocs = [], edges = [];
  for (const f of state.flows) {
    const a = getEl(f.from), b = getEl(f.to);
    if (!a || !b) continue;
    const kind = flowKind(a, b), pts = flowPoints(a, b, kind, f);
    edges.push({ id: f.id, pts });
    if (kind === 'sequence') {
      if (pools.length && poolOf(a) !== poolOf(b)) { msgFlows.push(f); continue; }
      seqFlows.push(f);
      (out[a.id] ||= []).push(f.id); (inc[b.id] ||= []).push(f.id);
    } else if (kind === 'data' && kindOf(a) === 'activity' && kindOf(b) === 'data') {
      (dOut[a.id] ||= []).push({ id: f.id, ref: b.id });
    } else if (kind === 'data' && kindOf(a) === 'data' && kindOf(b) === 'activity') {
      (dIn[b.id] ||= []).push({ id: f.id, ref: a.id });
    } else {
      assocs.push(f);
    }
  }

  const TAG = {
    startEvent: 'startEvent', endEvent: 'endEvent', intermediateEvent: 'intermediateThrowEvent',
    timerEvent: 'intermediateCatchEvent', messageEvent: 'intermediateCatchEvent',
    task: 'task', userTask: 'userTask', serviceTask: 'serviceTask', subProcess: 'subProcess',
    exclusiveGateway: 'exclusiveGateway', parallelGateway: 'parallelGateway', inclusiveGateway: 'inclusiveGateway',
  };
  const ind = '    ';
  for (const e of nodes) {
    const items = procs.get(procIdOf(e));
    const name = e.label ? ` name="${xmlEsc(e.label)}"` : '';
    if (e.type === 'dataObject') {
      items.push(`${ind}<bpmn:dataObjectReference id="${e.id}"${name} dataObjectRef="DataObject_${e.id}" />`);
      items.push(`${ind}<bpmn:dataObject id="DataObject_${e.id}" />`);
    } else if (e.type === 'dataStore') {
      items.push(`${ind}<bpmn:dataStoreReference id="${e.id}"${name} />`);
    } else if (e.type === 'textAnnotation') {
      items.push(`${ind}<bpmn:textAnnotation id="${e.id}">\n${ind}  <bpmn:text>${xmlEsc(e.label)}</bpmn:text>\n${ind}</bpmn:textAnnotation>`);
    } else {
      const tag = TAG[e.type], body = [];
      (inc[e.id] || []).forEach(id => body.push(`<bpmn:incoming>${id}</bpmn:incoming>`));
      (out[e.id] || []).forEach(id => body.push(`<bpmn:outgoing>${id}</bpmn:outgoing>`));
      (dIn[e.id] || []).forEach(d => body.push(`<bpmn:dataInputAssociation id="${d.id}"><bpmn:sourceRef>${d.ref}</bpmn:sourceRef></bpmn:dataInputAssociation>`));
      (dOut[e.id] || []).forEach(d => body.push(`<bpmn:dataOutputAssociation id="${d.id}"><bpmn:targetRef>${d.ref}</bpmn:targetRef></bpmn:dataOutputAssociation>`));
      if (e.type === 'timerEvent') body.push(`<bpmn:timerEventDefinition id="TimerDef_${e.id}" />`);
      if (e.type === 'messageEvent') body.push(`<bpmn:messageEventDefinition id="MessageDef_${e.id}" />`);
      items.push(body.length
        ? `${ind}<bpmn:${tag} id="${e.id}"${name}>\n${body.map(l => ind + '  ' + l).join('\n')}\n${ind}</bpmn:${tag}>`
        : `${ind}<bpmn:${tag} id="${e.id}"${name} />`);
    }
  }
  for (const f of seqFlows) procs.get(procIdOf(getEl(f.from))).push(`${ind}<bpmn:sequenceFlow id="${f.id}" sourceRef="${f.from}" targetRef="${f.to}" />`);
  for (const f of assocs) procs.get(procIdOf(getEl(f.from))).push(`${ind}<bpmn:association id="${f.id}" sourceRef="${f.from}" targetRef="${f.to}" />`);

  const out_ = [];
  out_.push('<?xml version="1.0" encoding="UTF-8"?>');
  out_.push('<bpmn:definitions xmlns:bpmn="http://www.omg.org/spec/BPMN/20100524/MODEL" xmlns:bpmndi="http://www.omg.org/spec/BPMN/20100524/DI" xmlns:dc="http://www.omg.org/spec/DD/20100524/DC" xmlns:di="http://www.omg.org/spec/DD/20100524/DI" id="Definitions_' + diagramId + '" targetNamespace="http://bpmn.io/schema/bpmn" exporter="FlowArchitect" exporterVersion="1.0">');
  let planeRef = 'Process_1';
  if (pools.length) {
    planeRef = 'Collaboration_1';
    out_.push('  <bpmn:collaboration id="Collaboration_1">');
    pools.forEach(p => out_.push(`    <bpmn:participant id="${p.id}" name="${xmlEsc(p.label)}" processRef="Process_${p.id}" />`));
    msgFlows.forEach(f => out_.push(`    <bpmn:messageFlow id="${f.id}" sourceRef="${f.from}" targetRef="${f.to}" />`));
    out_.push('  </bpmn:collaboration>');
  }
  for (const [pid, items] of procs) {
    out_.push(`  <bpmn:process id="${pid}" isExecutable="false">`);
    out_.push(...items);
    out_.push('  </bpmn:process>');
  }
  out_.push('  <bpmndi:BPMNDiagram id="BPMNDiagram_1">');
  out_.push(`    <bpmndi:BPMNPlane id="BPMNPlane_1" bpmnElement="${planeRef}">`);
  for (const e of [...pools, ...nodes]) {
    const extra = e.type === 'pool' ? ' isHorizontal="true"' : e.type === 'subProcess' ? ' isExpanded="false"' : '';
    out_.push(`      <bpmndi:BPMNShape id="${e.id}_di" bpmnElement="${e.id}"${extra}>`);
    out_.push(`        <dc:Bounds x="${X(e.x)}" y="${Y(e.y)}" width="${Math.round(e.w)}" height="${Math.round(e.h)}" />`);
    out_.push('      </bpmndi:BPMNShape>');
  }
  for (const ed of edges) {
    out_.push(`      <bpmndi:BPMNEdge id="${ed.id}_di" bpmnElement="${ed.id}">`);
    ed.pts.forEach(p => out_.push(`        <di:waypoint x="${X(p.x)}" y="${Y(p.y)}" />`));
    out_.push('      </bpmndi:BPMNEdge>');
  }
  out_.push('    </bpmndi:BPMNPlane>');
  out_.push('  </bpmndi:BPMNDiagram>');
  out_.push('</bpmn:definitions>');
  return out_.join('\n') + '\n';
}

/** draw.io / diagrams.net file (uncompressed mxGraph XML) using its BPMN shapes. */
function buildDrawio() {
  const { dx, dy } = exportOffset();
  const EV = 'shape=mxgraph.bpmn.shape;html=1;verticalLabelPosition=bottom;labelBackgroundColor=#ffffff;verticalAlign=top;align=center;perimeter=ellipsePerimeter;outlineConnect=0;';
  const GW = 'shape=mxgraph.bpmn.shape;html=1;verticalLabelPosition=bottom;labelBackgroundColor=#ffffff;verticalAlign=top;align=center;perimeter=rhombusPerimeter;outlineConnect=0;outline=none;';
  const TASK = 'shape=mxgraph.bpmn.task;whiteSpace=wrap;html=1;rectStyle=rounded;size=10;';
  const STYLE = {
    startEvent: EV + 'outline=standard;symbol=general;',
    endEvent: EV + 'outline=end;symbol=general;',
    intermediateEvent: EV + 'outline=throwing;symbol=general;',
    timerEvent: EV + 'outline=catching;symbol=timer;',
    messageEvent: EV + 'outline=catching;symbol=message;',
    task: TASK + 'taskMarker=abstract;',
    userTask: TASK + 'taskMarker=user;',
    serviceTask: TASK + 'taskMarker=service;',
    subProcess: TASK + 'taskMarker=abstract;isLoopSub=1;',
    exclusiveGateway: GW + 'symbol=exclusiveGw;',
    parallelGateway: GW + 'symbol=parallelGw;',
    inclusiveGateway: GW + 'symbol=inclusiveGw;',
    dataObject: 'shape=note;whiteSpace=wrap;html=1;size=10;verticalLabelPosition=bottom;verticalAlign=top;labelBackgroundColor=#ffffff;',
    dataStore: 'shape=datastore;whiteSpace=wrap;html=1;verticalLabelPosition=bottom;verticalAlign=top;labelBackgroundColor=#ffffff;',
    textAnnotation: 'shape=partialRectangle;html=1;whiteSpace=wrap;top=1;bottom=1;left=1;right=0;fillColor=none;align=left;spacingLeft=6;',
    heading: 'text;html=1;whiteSpace=wrap;align=left;verticalAlign=top;fontSize=28;fontStyle=1;',
    text: 'text;html=1;whiteSpace=wrap;align=left;verticalAlign=top;fontSize=16;',
    pool: 'swimlane;horizontal=0;startSize=30;html=1;whiteSpace=wrap;fillColor=none;strokeColor=#94a3b8;',
  };
  const EDGE = {
    sequence: 'edgeStyle=orthogonalEdgeStyle;rounded=0;html=1;endArrow=block;endFill=1;',
    message: 'edgeStyle=orthogonalEdgeStyle;rounded=0;html=1;dashed=1;dashPattern=8 4;startArrow=oval;startFill=0;endArrow=block;endFill=0;',
    data: 'html=1;dashed=1;endArrow=open;endFill=0;',
    annotation: 'html=1;dashed=1;dashPattern=1 3;endArrow=none;',
  };
  const val = s => xmlEsc(s).replace(/\n/g, '&lt;br&gt;');
  const cells = ['<mxCell id="0" />', '<mxCell id="1" parent="0" />'];
  const ordered = [...state.elements].filter(e => e.type !== 'image').sort((a, b) => (b.type === 'pool') - (a.type === 'pool'));
  for (const e of ordered) {
    cells.push(`<mxCell id="${e.id}" value="${val(e.label)}" style="${STYLE[e.type]}" vertex="1" parent="1"><mxGeometry x="${Math.round(e.x + dx)}" y="${Math.round(e.y + dy)}" width="${Math.round(e.w)}" height="${Math.round(e.h)}" as="geometry" /></mxCell>`);
  }
  const pools = poolsList();
  for (const f of state.flows) {
    const a = getEl(f.from), b = getEl(f.to);
    if (!a || !b) continue;
    let kind = flowKind(a, b);
    if (kind === 'sequence' && pools.length && poolOf(a) !== poolOf(b)) kind = 'message';
    const SIDE_XY = { n: [0.5, 0], e: [1, 0.5], s: [0.5, 1], w: [0, 0.5] };
    let st = EDGE[kind];
    if (f.fromSide) st += `exitX=${SIDE_XY[f.fromSide][0]};exitY=${SIDE_XY[f.fromSide][1]};exitDx=0;exitDy=0;`;
    if (f.toSide) st += `entryX=${SIDE_XY[f.toSide][0]};entryY=${SIDE_XY[f.toSide][1]};entryDx=0;entryDy=0;`;
    if (kind === 'sequence') st += f.style === 'secondary' ? 'strokeColor=#94a3b8;strokeWidth=1;' : 'strokeWidth=3;';
    cells.push(`<mxCell id="${f.id}" style="${st}" edge="1" parent="1" source="${f.from}" target="${f.to}"><mxGeometry relative="1" as="geometry" /></mxCell>`);
  }
  return `<?xml version="1.0" encoding="UTF-8"?>
<mxfile host="FlowArchitect" type="device">
  <diagram id="${diagramId}" name="${xmlEsc(docName)}">
    <mxGraphModel grid="1" gridSize="10" guides="1" tooltips="1" connect="1" arrows="1" fold="1" page="0" pageScale="1" math="0" shadow="0">
      <root>
        ${cells.join('\n        ')}
      </root>
    </mxGraphModel>
  </diagram>
</mxfile>
`;
}

load();
})();
