// Dev viewer: renders data/<game>/{gm,player-<id>}.json (built by build.py into Game/<game>/.viewer/; the server maps the URL). Read-only.
// Player view loads only player-<id>.json, which holds nothing the player doesn't know.
const params = new URLSearchParams(location.search);
// Published page (publish.py, one per game and player): player view only, no GM file exists, game and player fixed;
// `root` is the path from the page to the site root, where the code and data/ live.
const PUB = window.VIEWER_PUBLISHED || null;
const GAME = PUB?.game || params.get('game');
const ROOT = PUB?.root || '';
if (!GAME) document.body.innerHTML = '<p style="padding:2em">No game given: open the page with <code>?game=&lt;game&gt;</code> (build.py --serve does this).</p>';
if (!GAME) throw new Error('no ?game= given');
const PLAYER_ONLY = !!PUB || params.get('mode') === 'player';
const gmBox = document.getElementById('gm');
const itemsBox = document.getElementById('items');
const factsBox = document.getElementById('facts');
const picker = document.getElementById('player');
if (PLAYER_ONLY) document.getElementById('gm-wrap').hidden = true;
else if (params.get('gm') === '1') gmBox.checked = true;
itemsBox.checked = params.get('items') === '1';
factsBox.checked = params.get('facts') !== '0';

let data = null, loaded = null, cy = null, selected = params.get('select'), fitted = false;
let players = null, pid = PUB?.player || params.get('player'), byId = new Map();
const isGM = () => gmBox.checked && !PLAYER_ONLY;
const file = () => isGM() ? 'gm.json' : `player-${pid}.json`;
gmBox.addEventListener('change', () => { fitted = false; poll(); });
itemsBox.addEventListener('change', render);
factsBox.addEventListener('change', () => data && showDetail(data.view === 'gm', knowledge()));
picker.addEventListener('change', () => { pid = picker.value; fitted = false; poll(); });

async function getJSON(name) {
  // no-cache: the browser revalidates with the ETag, and unchanged snapshots come back as 304s.
  const r = await fetch(`${ROOT}data/${GAME}/${name}`, { cache: 'no-cache' });
  if (!r.ok) throw new Error(PUB ? `not published yet (${r.status})` : `${r.status}: run python Tools/viewer/build.py ${GAME}`);
  return r.json();
}

async function poll() {
  try {
    if (!players) {
      players = (await getJSON('index.json')).players;
      if (!players.some(p => p.id === pid)) pid = players[0].id;
      picker.innerHTML = players.map(p => `<option value="${esc(p.id)}">${esc(p.name)}</option>`).join('');
      picker.value = pid;
      picker.hidden = PLAYER_ONLY || players.length < 2;
    }
    const name = file();
    const d = await getJSON(name);
    if (`${name}:${d.version}` !== loaded) {
      data = d; loaded = `${name}:${d.version}`;
      byId = new Map(data.nodes.map(n => [n.id, n]));
      render();
    }
  } catch (e) {
    document.getElementById('meta').textContent = `No data: ${e.message}`;
  }
}
poll();
setInterval(poll, PUB ? 30000 : 3000);  // a published page waits on turns that can take days

// ---------- view (map / story / info), theme ----------
// Map or Story fills the main pane; the aside stays beside it. On a phone one pane shows at a time and
// Info (the aside) is a third tab. Choices persist in localStorage; ?view= and ?story= override them.
const store = (k, v) => { try { v === undefined ? v = localStorage.getItem('viewer.' + k) : localStorage.setItem('viewer.' + k, v); } catch { } return v; };
const mobile = matchMedia('(max-width: 760px)');
let view = params.get('view') || store('view') || 'map';
let storyMode = params.get('story') || store('story') || 'full';
function setView(v) {
  if (v === 'info' && !mobile.matches) v = 'map';
  view = v; store('view', v);
  document.body.classList.remove('view-map', 'view-story', 'view-info');
  document.body.classList.add('view-' + v);
  document.querySelectorAll('#tabs button').forEach(b => b.setAttribute('aria-selected', b.dataset.view === v));
  if (v === 'map' && cy) { cy.resize(); if (!fitted) { cy.fit(undefined, 50); fitted = true; } }
  if (v === 'story') renderStory(true);
}
document.querySelectorAll('#tabs button').forEach(b => b.addEventListener('click', () => setView(b.dataset.view)));
mobile.addEventListener('change', () => setView(view === 'info' ? 'map' : view));
setView(view);

const themeBtn = document.getElementById('theme');
const theme = () => document.documentElement.dataset.theme;
function setTheme(t) {
  document.documentElement.dataset.theme = t; store('theme', t);
  themeBtn.textContent = t === 'dark' ? '☀' : '☾';
  themeBtn.title = t === 'dark' ? 'Light mode' : 'Dark mode';
  if (cy) cy.style(styles());
  if (data && data.view === 'gm') showPaths(true);
}
themeBtn.addEventListener('click', () => setTheme(theme() === 'dark' ? 'light' : 'dark'));
setTheme(theme());

// ---------- helpers ----------
const esc = s => String(s ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const LINK = /(@?)\[\[([^\]|]+)(?:\|([^\]]+))?\]\]/g;
const node = id => byId.get(id);
const nameOf = id => node(id)?.name || id;
const ref = (id, text) => `<a class="ref" data-id="${esc(id)}">${esc(text ?? nameOf(id))}</a>`;
const fmt = text => esc(text).replace(LINK, (_, at, id, label) => (at ? '📍' : '') + ref(id.trim(), label || nameOf(id.trim())));
const castOf = id => (data.cast || []).find(c => c.id === id);
const cls = s => String(s).replace(/[^\w-]/g, '_');
const turnTag = t => `T${String(t).padStart(3, '0')}`;

// Knowledge is computed by build.py (Tools/engine/state.py: knowledge()) for each player.
function knowledge() {
  const k = data.knowledge[pid] || { known: [], last_at: {}, visited: [] };
  return { known: new Set(k.known), lastAt: k.last_at, visited: new Set(k.visited),
    lastSeen: k.last_seen || {}, present: new Set(k.present || []) };
}

// ---------- render ----------
function render() {
  if (!data) return;
  const gm = data.view === 'gm';
  const k = knowledge();
  document.body.classList.toggle('gm', gm);
  document.getElementById('title').textContent = data.title;
  const who = data.players.length > 1 ? ` · as ${nameOf(pid)}` : '';
  document.getElementById('meta').textContent =
    `Turn ${data.turn}${data.time ? ' · ' + data.time : ''}${who} · ${gm ? 'GM VIEW: spoilers' : 'Player view'} · built ${data.generated.slice(11)}`;
  const itemKey = itemsBox.checked ? '<span style="color:#81a1c1">◆ item</span>' : '';
  const statusKey = Object.entries(data.statuses || {}).map(([s, v]) => `<span style="color:${esc(v.color || '#a3be8c')}">● ${esc(s)}</span>`).join('');
  document.getElementById('legend').innerHTML = gm
    ? `<span>★ player</span>${statusKey}${itemKey}<span>▭ visited</span><span>┅ heard of</span><span style="opacity:.5">faded = unknown to player</span><span style="color:var(--warn)">amber line = player's false belief</span>`
    : `<span>★ you</span><span>● here with you</span><span style="opacity:.45">● last seen (turn)</span>${itemKey}<span>▭ visited</span><span>┅ heard of</span>`;

  const els = elements(gm, k);
  if (!cy) {
    cy = cytoscape({ container: document.getElementById('map'), style: styles(), elements: els, layout: { name: 'preset' }, wheelSensitivity: 0.3 });
    cy.on('tap', 'node', e => { if (!e.target.hasClass('note')) { select(e.target.id()); if (mobile.matches) setView('info'); } });
    cy.on('tap', e => { if (e.target === cy) select(null); });
  } else {
    cy.style(styles());
    cy.elements().remove();
    cy.add(els);
  }
  if (!fitted && view !== 'story' && view !== 'info') { cy.fit(undefined, 50); fitted = true; }
  if (selected) cy.$id(selected).select();

  showDetail(gm, k);
  showInventory(gm, k);
  showPaths(gm);
  renderStory();
  const w = gm ? data.warnings : [];
  document.getElementById('warn-panel').hidden = !w.length;
  document.getElementById('warnings').innerHTML = w.map(x => `<li>${esc(x)}</li>`).join('');
}

// Positions: `pos` from front matter; missing ones are placed next to a placed neighbour
// (connection or sibling), spiralling out to avoid overlaps. Parents (locations with
// children) are compound boxes sized by their children.
function layout(locs) {
  const ids = new Set(locs.map(n => n.id));
  const isParent = new Set(locs.filter(n => ids.has(n.parent)).map(n => n.parent));
  const pos = {};
  locs.forEach(n => { if (n.pos && !isParent.has(n.id)) pos[n.id] = { ...n.pos }; });
  const adj = {};
  const link = (a, b) => { (adj[a] ||= []).push(b); (adj[b] ||= []).push(a); };
  data.edges.forEach(e => link(e.source, e.target));
  locs.forEach(n => locs.forEach(m => { if (n !== m && n.parent && n.parent === m.parent) link(n.id, m.id); }));
  const free = p => Object.values(pos).every(q => Math.hypot(p.x - q.x, p.y - q.y) > 170);
  let pending = locs.filter(n => !pos[n.id] && !isParent.has(n.id)).map(n => n.id);
  while (pending.length) {
    const id = pending.find(i => (adj[i] || []).some(j => pos[j])) || pending[0];
    const anchor = (adj[id] || []).map(j => pos[j]).find(Boolean);
    if (!anchor && !Object.keys(pos).length) pos[id] = { x: 0, y: 0 };
    else if (!anchor) {
      const xs = Object.values(pos).map(p => p.x), ys = Object.values(pos).map(p => p.y);
      let p = { x: Math.max(...xs) + 260, y: Math.min(...ys) };
      while (!free(p)) p = { x: p.x, y: p.y + 120 };
      pos[id] = p;
    } else {
      for (let k = 0; ; k++) {
        const a = k * 2.4, r = 240 + 40 * Math.floor(k / 6);
        const p = { x: anchor.x + r * Math.cos(a), y: anchor.y + r * Math.sin(a) };
        if (free(p) || k > 60) { pos[id] = p; break; }
      }
    }
    pending = pending.filter(i => i !== id);
  }
  // A parent's anchor point (for its people/items) sits under its children.
  for (const p of isParent) {
    const kids = locs.filter(n => n.parent === p && pos[n.id]).map(n => pos[n.id]);
    if (kids.length) pos[p] = { x: kids.reduce((s, q) => s + q.x, 0) / kids.length, y: Math.max(...kids.map(q => q.y)) + 150 };
  }
  return { pos, isParent };
}

function elements(gm, { known, lastAt, visited, lastSeen, present }) {
  const els = [], placed = {};
  const locs = data.nodes.filter(n => n.type === 'location' && (gm || known.has(n.id)));
  const { pos, isParent } = layout(locs);
  const shown = new Set(locs.map(n => n.id));
  [...locs].sort((a, b) => isParent.has(b.id) - isParent.has(a.id)).forEach(n => {
    placed[n.id] = pos[n.id];
    const tier = !known.has(n.id) ? ' unknown' : visited.has(n.id) ? '' : ' heard';
    const d = { id: n.id, label: n.name };
    if (n.parent && shown.has(n.parent)) d.parent = n.parent;
    els.push(isParent.has(n.id) ? { data: d, classes: 'location' + tier } : { data: d, position: { ...pos[n.id] }, classes: 'location' + tier });
  });

  data.edges.forEach(e => {
    if (!placed[e.source] || !placed[e.target]) return;
    if (e.until) {  // GM only: a false belief, shown until the truth node is known
      if (known.has(e.until)) return;
      els.push({ data: { id: `${e.source}~~${e.target}`, source: e.source, target: e.target, label: `${e.label} (believed)` }, classes: 'believed' });
      return;
    }
    const kn = known.has(e.source) && known.has(e.target);
    const label = gm && e.note ? `${e.label} · ${e.note}` : e.label;
    els.push({ data: { id: `${e.source}--${e.target}`, source: e.source, target: e.target, label },
      classes: [kn ? '' : 'unknown', gm && e.note ? 'noted' : ''].join(' ') });
  });

  // People: grouped under their location (true position in GM, last-known in player view).
  const people = data.nodes.filter(n => n.type === 'character' || n.type === 'player');
  const groups = {}, unplaced = [];
  for (const n of people) {
    if (!gm && !known.has(n.id)) continue;
    const loc = gm ? castOf(n.id)?.location : n.id === pid ? data.playerState[pid].location : lastAt[n.id];
    (placed[loc] ? (groups[loc] ||= []) : unplaced).push(n);
  }
  const personEl = (n, x, y) => {
    const c = castOf(n.id);
    const cl = [n.type === 'player' ? 'player' : 'character'];
    if (n.id === pid && data.players.length > 1) cl.push('me');
    if (gm && c?.status && n.type !== 'player') cl.push('status-' + cls(c.status));  // players keep the star colour
    if (!known.has(n.id)) cl.push('unknown');
    // Player view: anyone not here with the player is drawn where they were last seen, faded.
    const stale = !gm && n.id !== pid && !present.has(n.id);
    if (stale) cl.push('stale');
    const label = n.name.split(' ')[0] + (stale && lastSeen[n.id] !== undefined ? ` · ${turnTag(lastSeen[n.id])}` : '');
    els.push({ data: { id: n.id, label }, position: { x, y }, classes: cl.join(' ') });
  };
  for (const [loc, list] of Object.entries(groups)) {
    const p = placed[loc], gap = 48;
    list.forEach((n, i) => personEl(n, p.x + (i - (list.length - 1) / 2) * gap, p.y + 62));
  }
  if (itemsBox.checked) {
    const where = id => { const n = node(id); return n?.type === 'location' ? id : castOf(id)?.location; };
    const rows = {};
    for (const it of data.nodes.filter(n => n.type === 'item')) {
      if (!gm && !known.has(it.id)) continue;
      const loc = gm ? where(it.where) : lastAt[it.id];
      if (!placed[loc]) continue;
      const holder = gm && node(it.where) && node(it.where).type !== 'location' ? ` (${nameOf(it.where).split(' ')[0]})` : '';
      (rows[loc] ||= []).push({ it, label: it.name + holder });
    }
    for (const [loc, list] of Object.entries(rows)) {
      const p = placed[loc], gap = 78;
      list.forEach(({ it, label }, i) => els.push({ data: { id: it.id, label }, position: { x: p.x + (i - (list.length - 1) / 2) * gap, y: p.y + 108 },
        classes: 'item' + (known.has(it.id) ? '' : ' unknown') }));
    }
  }
  if (unplaced.length) {
    const xs = Object.values(placed).map(p => p.x), ys = Object.values(placed).map(p => p.y);
    const x = (xs.length ? Math.min(...xs) : 0) - 260, y0 = ys.length ? Math.min(...ys) : 0;
    els.push({ data: { id: '__unplaced', label: 'Whereabouts unknown' }, position: { x, y: y0 }, classes: 'note' });
    unplaced.forEach((n, i) => personEl(n, x, y0 + 50 + i * 55));
  }
  return els;
}

function select(id) {
  selected = id;
  showDetail(data.view === 'gm', knowledge());
}

document.addEventListener('click', e => {
  const a = e.target.closest('a.ref');
  if (!a) return;
  select(a.dataset.id);
  if (cy) { cy.$(':selected').unselect(); cy.$id(a.dataset.id).select(); }
  if (mobile.matches) setView('info');
});

function factLine(f, gm) {
  const tags = (f.belief ? '<span class="tag">belief</span> ' : '') + (f.thought ? '<span class="tag">thought</span> ' : '') + (f.dormant ? '<span class="tag">dormant</span> ' : '') + (gm && f.only?.length ? `<span class="tag">${esc(f.only.join(', '))} only</span> ` : '');
  return `<li class="${f.belief ? 'belief' : f.thought ? 'thought' : ''}${f.dormant ? ' dormant' : ''}"><span class="turn">${turnTag(f.turn)}</span> ${tags}${fmt(f.text)}</li>`;
}

function showDetail(gm, { known, lastAt, visited, lastSeen, present }) {
  const el = document.getElementById('detail');
  const n = selected && node(selected);
  if (!n || (!gm && !known.has(n.id))) { el.innerHTML = '<p class="muted">Click a node or link.</p>'; return; }

  let html = `<h3>${esc(n.name)}</h3><p class="muted">${n.type}`;
  const c = castOf(n.id);
  if (gm && c) html += ` · <span class="gm-tag">${esc(c.status)}</span> at ${ref(c.location)}${c.note ? ' · ' + esc(c.note) : ''}`;
  if (gm && n.type === 'item') html += ` · <span class="gm-tag">GM</span> at ${n.where === 'gone' ? 'gone' : ref(n.where)}${n.note ? ' · ' + esc(n.note) : ''}`;
  if (n.type === 'location' && known.has(n.id)) html += visited.has(n.id) ? ' · visited' : ' · heard of, never visited';
  if (n.type === 'item' && lastAt[n.id]) html += ` · last known at ${ref(lastAt[n.id])}`;
  if (!gm && n.type !== 'item' && n.type !== 'location' && n.id !== pid) {
    html += present.has(n.id) ? ' · here with you'
      : lastAt[n.id] ? ` · last seen at ${ref(lastAt[n.id])}${lastSeen[n.id] !== undefined ? ' (' + turnTag(lastSeen[n.id]) + ')' : ''}` : ' · whereabouts unknown';
  }
  if (gm && !known.has(n.id)) html += ' · <em>unknown to player</em>';
  html += '</p>';

  const facts = data.ledger.filter(e => e.links.includes(n.id) && (!e.only?.length || e.only.includes(pid) || gm));
  if (factsBox.checked) html += '<h4>Known facts</h4>' + (facts.length ? '<ul>' + facts.map(f => factLine(f, gm)).join('') + '</ul>' : '<p class="muted">Nothing in the ledger yet.</p>');

  if (gm && n.type === 'location') {
    const here = data.nodes.filter(x => x.type === 'item' && x.where === n.id);
    if (here.length) html += `<h4>Items here <span class="gm-tag">GM</span></h4><ul>${here.map(x => `<li class="${known.has(x.id) ? '' : 'unknown'}">${ref(x.id)}</li>`).join('')}</ul>`;
  }
  if (n.type === 'player' && n.body) html += `<div class="gm-block" style="border-color:var(--accent)">${marked.parse(n.body)}</div>`;
  else if (gm && n.body) html += `<h4>World file <span class="gm-tag">GM</span></h4><div class="gm-block">${marked.parse(n.body)}</div>`;
  el.innerHTML = html;
}

function showInventory(gm, { known }) {
  const el = document.getElementById('inventory');
  const me = data.playerState[pid];
  let html = `<h4>${esc(me.name)} carries</h4><ul>${me.inventory.map(i => `<li>${fmt(i)}</li>`).join('')}</ul>`;
  const items = data.nodes.filter(n => n.type === 'item');
  const knownItems = items.filter(i => known.has(i.id));
  html += '<h4>Known items</h4>' + (knownItems.length ? `<ul>${knownItems.map(i => `<li>${ref(i.id)}</li>`).join('')}</ul>` : '<p class="muted">None yet.</p>');
  if (gm) {
    html += `<h4>All items <span class="gm-tag">GM</span></h4><table>${items.map(i =>
      `<tr class="${known.has(i.id) ? '' : 'unknown'}"><td>${ref(i.id)}</td><td>${i.where === 'gone' ? 'gone' : ref(i.where)}</td><td class="muted">${esc(i.note)}</td></tr>`).join('')}</table>`;
  }
  el.innerHTML = html;
}

// ---------- paths panel (GM) ----------
const LIKELY = ['very low', 'low', 'low-medium', 'medium', 'medium-high', 'high', 'very high'];
const SERIES = ['#338ced', '#e76624', '#00a888', '#d28e05', '#e24d8b', '#0aac23'];  // dataviz categorical, dark steps; fixed order

function showPaths(gm) {
  const panel = document.getElementById('paths-panel');
  panel.hidden = !gm;
  if (!gm) return;
  const clocks = data.clocks.map(c => `<li><b>${esc(c.name)}</b> <span class="seg">${'▮'.repeat(c.value)}${'▯'.repeat(Math.max(0, c.max - c.value))}</span> ${c.value}/${c.max}`
    + (c.kind === 'time' ? ` <span class="muted">time clock</span>` : '') + '</li>').join('');
  const flags = Object.entries(data.flags || {}).filter(([, v]) => v).map(([k]) => `<code>${esc(k)}</code>`).join(' ');
  const icon = { met: '✓', open: '○', blocked: '✗' };
  const endings = data.paths.map((e, i) => {
    const badges = [e.closed && '<span class="badge bad">closed</span>', e.triggered && '<span class="badge bad">triggered</span>'].filter(Boolean).join(' ');
    const stats = [];
    if (e.total) stats.push(`${e.done}/${e.total} steps`);
    if (e.slack !== undefined && e.timed && e.slack_time !== undefined) stats.push(`slack <b class="${e.slack < 0 ? 'neg' : ''}">${e.slack_time > 0 ? '+' : ''}${e.slack_time}</b> min (${e.slack > 0 ? '+' : ''}${e.slack} turns) vs ${esc(e.deadline)}`);
    else if (e.slack !== undefined) stats.push(`slack <b class="${e.slack < 0 ? 'neg' : ''}">${e.slack > 0 ? '+' : ''}${e.slack}</b> turns vs ${esc(e.deadline)}`);
    if (e.likelihood) stats.push(`likelihood ${esc(e.likelihood)}`);
    if (e.triggered === false && !e.closed) stats.push('not triggered');
    const bar = e.total ? `<div class="bar"><div style="width:${100 * e.done / e.total}%;background:${SERIES[i % SERIES.length]}"></div></div>` : '';
    const steps = e.steps.map(s => {
      const tip = s.routes.map(r => `${r.open ? '○' : '✗'} ${r.name}`).join('\n');
      const extra = s.status === 'open' && s.routes.length ? ` <span class="muted">${s.open_routes}/${s.routes.length} routes</span>` : s.status === 'blocked' ? ' <b class="neg">no open routes</b>' : '';
      return `<li class="step ${s.status}" title="${esc(tip)}"><span class="ico">${icon[s.status]}</span> ${esc(s.name)}${extra}</li>`;
    }).join('');
    return `<div class="ending"><div><span class="swatch" style="background:${SERIES[i % SERIES.length]}"></span><b>${esc(e.name)}</b> <span class="muted">${esc(e.kind)}</span> ${badges}</div>
      <div class="muted small">${stats.join(' · ')}</div>${bar}${steps ? `<ul class="steps">${steps}</ul>` : ''}</div>`;
  }).join('');
  document.getElementById('paths').innerHTML =
    `<h4>Clocks</h4><ul class="clocks">${clocks}</ul>${flags ? `<p class="small">Flags: ${flags}</p>` : ''}
     <h4>Endings</h4>${endings}<h4>Likelihood over turns</h4>${chart()}`;
}

// Likelihood (narrator's judgment, ordinal) per ending across turns. One y-scale; hover a point for values.
function chart() {
  const H = data.history || [];
  if (!H.length) return '<p class="muted">No history yet (apply.py records one point per turn).</p>';
  const ends = data.paths.map((e, i) => ({ id: e.id, name: e.name, color: SERIES[i % SERIES.length] }));
  const W = 340, Ht = 170, L = 70, R = 92, T = 8, B = 24;
  const turns = H.map(h => h.turn), t0 = Math.min(...turns), t1 = Math.max(...turns);
  const x = t => L + (t1 === t0 ? (W - L - R) / 2 : (t - t0) / (t1 - t0) * (W - L - R));
  const y = lv => T + (1 - lv / (LIKELY.length - 1)) * (Ht - T - B);
  let svg = `<svg class="chart" viewBox="0 0 ${W} ${Ht}" role="img" aria-label="Ending likelihood by turn">`;
  LIKELY.forEach((lv, i) => {
    svg += `<line x1="${L}" x2="${W - R}" y1="${y(i)}" y2="${y(i)}" class="grid"/><text x="${L - 6}" y="${y(i) + 3}" class="axis" text-anchor="end">${lv}</text>`;
  });
  [...new Set(turns)].forEach(t => { svg += `<text x="${x(t)}" y="${Ht - 6}" class="axis" text-anchor="middle">${turnTag(t)}</text>`; });
  const lastY = [];
  ends.forEach(e => {
    const pts = H.map(h => ({ t: h.turn, lv: LIKELY.indexOf(h.likelihood?.[e.id]), h })).filter(p => p.lv >= 0);
    if (!pts.length) return;
    if (pts.length > 1) svg += `<polyline fill="none" stroke="${e.color}" stroke-width="2" points="${pts.map(p => `${x(p.t)},${y(p.lv)}`).join(' ')}"/>`;
    pts.forEach(p => {
      const m = p.h.endings?.[e.id] || {};
      const tip = `${e.name}, ${turnTag(p.t)}: ${LIKELY[p.lv]}` + (m.total ? `, ${m.done}/${m.total} steps` : '') + (m.slack_time !== undefined ? `, slack ${m.slack_time} min` : m.slack !== undefined ? `, slack ${m.slack}` : '');
      svg += `<circle cx="${x(p.t)}" cy="${y(p.lv)}" r="4" fill="${e.color}" style="stroke:var(--panel)" stroke-width="2"><title>${esc(tip)}</title></circle>`
        + `<circle cx="${x(p.t)}" cy="${y(p.lv)}" r="10" fill="transparent"><title>${esc(tip)}</title></circle>`;
    });
    const last = pts[pts.length - 1];
    let ly = y(last.lv) + 3;
    while (lastY.some(v => Math.abs(v - ly) < 11)) ly += 11;   // keep end labels apart
    lastY.push(ly);
    svg += `<text x="${x(last.t) + 8}" y="${ly}" class="label">${esc(e.name)}</text>`;
  });
  svg += '</svg>';
  const table = `<details><summary class="muted small">Table</summary><table><tr><td></td>${ends.map(e => `<td>${esc(e.name)}</td>`).join('')}</tr>`
    + H.map(h => `<tr><td>${turnTag(h.turn)}</td>${ends.map(e => {
      const m = h.endings?.[e.id] || {};
      return `<td>${esc(h.likelihood?.[e.id] || '—')}${m.total ? ` · ${m.done}/${m.total}` : ''}${m.slack !== undefined ? ` · ${m.slack}` : ''}</td>`;
    }).join('')}</tr>`).join('') + '</table></details>';
  return svg + `<div class="chart-legend">${ends.map(e => `<span><span class="swatch" style="background:${e.color}"></span>${esc(e.name)}</span>`).join('')}</div>` + table;
}

// ---------- styles ----------
const PALETTE = {
  dark: { text: '#d8dee9', loc: '#24303f', locBorder: '#5e81ac', char: '#a3be8c', player: '#ebcb8b', stale: '#d8dee9', me: '#ffffff',
    heardBg: '#1b2230', soft: '#a9b4c4', item: '#81a1c1', unknown: '#8a96a8', edge: '#4c566a', edgeText: '#8a96a8', bg: '#141a24',
    noted: '#e5989b', believed: '#ebcb8b', sel: '#88c0d0' },
  light: { text: '#2b303a', loc: '#e6ebf1', locBorder: '#5e81ac', char: '#5f8f3e', player: '#d08a00', stale: '#4c566a', me: '#2b303a',
    heardBg: '#fbfaf7', soft: '#4c566a', item: '#4f77a3', unknown: '#8a96a8', edge: '#a3adba', edgeText: '#5b6472', bg: '#f3f1ec',
    noted: '#b5484f', believed: '#b07d00', sel: '#2f6f8f' },
};
const baseStyle = (c = PALETTE[theme()] || PALETTE.dark) => [
  { selector: 'node', style: { label: 'data(label)', color: c.text, 'font-size': 11, 'text-valign': 'bottom', 'text-margin-y': 4 } },
  { selector: 'node.location', style: { shape: 'round-rectangle', width: 130, height: 56, 'background-color': c.loc, 'border-width': 2, 'border-color': c.locBorder, 'text-valign': 'center', 'text-margin-y': 0, 'font-size': 13, 'font-weight': 'bold' } },
  { selector: 'node.location:parent', style: { 'text-valign': 'top', 'text-margin-y': -4, 'background-opacity': 0.35, padding: 24 } },
  { selector: 'node.character', style: { width: 24, height: 24, 'background-color': c.char } },
  { selector: 'node.player', style: { shape: 'star', width: 32, height: 32, 'background-color': c.player } },
  { selector: 'node.stale', style: { opacity: 0.45, 'border-width': 2, 'border-style': 'dashed', 'border-color': c.stale } },
  { selector: 'node.me', style: { width: 40, height: 40, 'border-width': 2, 'border-color': c.me } },
  { selector: 'node.heard', style: { 'border-style': 'dashed', 'background-color': c.heardBg, color: c.soft } },
  { selector: 'node.item', style: { shape: 'diamond', width: 14, height: 14, 'background-color': c.item, 'font-size': 8, color: c.soft, 'text-wrap': 'wrap', 'text-max-width': 72 } },
  { selector: 'node.unknown', style: { opacity: 0.5, 'border-style': 'dashed', 'border-width': 2, 'border-color': c.unknown } },
  { selector: 'node.note', style: { 'background-opacity': 0, 'border-width': 0, color: c.item, 'font-style': 'italic', 'text-valign': 'center', events: 'no' } },
  { selector: 'edge', style: { width: 2, 'line-color': c.edge, label: 'data(label)', 'font-size': 9, color: c.edgeText, 'text-rotation': 'autorotate', 'text-background-color': c.bg, 'text-background-opacity': 1, 'text-background-padding': 2, 'curve-style': 'bezier' } },
  { selector: 'edge.noted', style: { color: c.noted } },
  { selector: 'edge.believed', style: { 'line-style': 'dashed', 'line-color': c.believed, color: c.believed, 'curve-style': 'unbundled-bezier', 'control-point-distances': 90, 'control-point-weights': 0.5 } },
  { selector: 'edge.unknown', style: { 'line-style': 'dashed', opacity: 0.5 } },
  { selector: 'node:selected', style: { 'overlay-color': c.sel, 'overlay-opacity': 0.25, 'overlay-padding': 6 } },
];

// Status styles come from the game's game.yaml (`statuses: {name: {color, border}}`); GM view only.
function styles() {
  const extra = Object.entries(data?.statuses || {}).map(([s, v]) => ({
    selector: `node.status-${cls(s)}`,
    style: { 'background-color': v.color || '#a3be8c', ...(v.border ? { 'border-width': 2, 'border-color': v.border } : {}) },
  }));
  const base = baseStyle();
  const tail = base.filter(s => s.selector === 'node.unknown' || s.selector === 'node:selected');
  return [...base.filter(s => !tail.includes(s)), ...extra, ...tail];
}

// ---------- story (transcript) ----------
// data.transcript: [{turn, moves: {pid: md}, narrations: {pid: md}, changelog?}] from build.py.
// Full: every turn. Latest: the newest narration and the move that led to it, plus any move awaiting narration.
const storyEl = document.getElementById('story');
const scrollEl = document.getElementById('story-scroll');
let storyKey = null;
const FONT = { min: 14, max: 28, step: 2 };
let fontSize = +store('font') || 18;
function setFont(px) {
  fontSize = Math.max(FONT.min, Math.min(FONT.max, px)); store('font', fontSize);
  // keep the reader's place: remember how far through the text they are, restore after the reflow
  const frac = scrollEl.scrollTop / Math.max(1, scrollEl.scrollHeight - scrollEl.clientHeight);
  storyEl.style.setProperty('--story-size', fontSize + 'px');
  scrollEl.scrollTop = frac * (scrollEl.scrollHeight - scrollEl.clientHeight);
  document.getElementById('font-down').disabled = fontSize <= FONT.min;
  document.getElementById('font-up').disabled = fontSize >= FONT.max;
}
document.getElementById('font-down').addEventListener('click', () => setFont(fontSize - FONT.step));
document.getElementById('font-up').addEventListener('click', () => setFont(fontSize + FONT.step));
setFont(fontSize);
function setStoryMode(m) {
  storyMode = m; store('story', m);
  document.querySelectorAll('[data-story]').forEach(b => b.setAttribute('aria-pressed', b.dataset.story === m));
  storyKey = null; renderStory(true);
}
document.querySelectorAll('[data-story]').forEach(b => b.addEventListener('click', () => setStoryMode(b.dataset.story)));
storyEl.addEventListener('click', e => { if (e.target.closest('.earlier')) setStoryMode('full'); });
setStoryMode(storyMode);

// [[id|label]] links become refs when the node is in this snapshot, plain text otherwise.
const storyLinks = md => md.replace(LINK, (_, at, id, label) => {
  id = id.trim();
  const text = label || nameOf(id);
  return byId.has(id) ? ref(id, text) : esc(text);
});
const md = text => marked.parse(storyLinks(text || ''));
const moveBody = text => (text || '').replace(/^\s*#\s*Move\b[^\n]*\n?/i, '').trim();

function entryHTML(t, who, gm) {
  const move = t.moves[pid], narr = t.narrations[pid];
  let h = `<section class="entry" id="turn-${t.turn}"><div class="turn-mark">${t.turn === 0 ? 'Opening' : 'Turn ' + t.turn}</div>`;
  if (move !== undefined) {
    const body = moveBody(move);
    h += `<div class="move"><div class="who">${esc(who)}</div>${body ? md(body) : '<p class="pending">(empty move)</p>'}</div>`;
  }
  h += narr !== undefined ? `<div class="narration">${md(narr)}</div>`
    : '<p class="pending">Awaiting narration.</p>';
  if (gm && t.changelog) h += `<details class="changelog"><summary>Changelog <span class="gm-tag">GM</span></summary>${md(t.changelog)}</details>`;
  return h + '</section>';
}

const toEntry = el => { if (el) scrollEl.scrollTop = el.offsetTop - storyEl.offsetTop; };

// ---------- reveal: replay the latest narration word by word ----------
// Wraps each word of the newest narration in <span class="w fx-<effect>"> with --d = its start time, with a short
// extra pause between paragraphs. Blur and Redact are pure CSS; Scramble runs a frame loop that turns each word's
// noise into its letters. Tap the text or the button to skip.
const WORD_MS = 70, BLOCK_MS = 350, SCRAMBLE_MS = 380;
const NOISE = '▓▒░█#%&@$*?/<>';
const revealBtn = document.getElementById('reveal');
const fxPick = document.getElementById('reveal-fx');
fxPick.value = store('fx') || 'redact';
fxPick.addEventListener('change', () => store('fx', fxPick.value));
let revealTimers = [], revealFrame = 0;
const noise = n => Array.from({ length: n }, () => NOISE[Math.random() * NOISE.length | 0]).join('');
function stopReveal() {
  revealTimers.forEach(clearTimeout); revealTimers = [];
  cancelAnimationFrame(revealFrame);
  storyEl.querySelectorAll('.w').forEach(w => { w.classList.add('done'); w.querySelector('.noise')?.remove(); });
  storyEl.classList.remove('revealing');
  revealBtn.textContent = 'Reveal'; revealBtn.setAttribute('aria-pressed', false);
}
function reveal() {
  if (storyEl.classList.contains('revealing')) return stopReveal();
  if (view !== 'story') setView('story');
  if (storyMode !== 'latest') setStoryMode('latest');
  const narr = [...storyEl.querySelectorAll('.narration')].pop();
  if (!narr || matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  toEntry(narr.closest('.entry'));
  const fx = fxPick.value, words = [];
  let t = 0;
  for (const block of narr.querySelectorAll('h1, h2, h3, p, li, blockquote > p')) {
    if (block.closest('li') && block.tagName === 'P') continue;           // loose list items: count once
    const at = t;
    revealTimers.push(setTimeout(() => {                                   // keep the block being revealed in view
      const r = block.getBoundingClientRect(), box = scrollEl.getBoundingClientRect();
      if (r.bottom > box.bottom - 40) scrollEl.scrollBy({ top: r.top - box.top - box.height / 3, behavior: 'smooth' });
    }, at));
    const walker = document.createTreeWalker(block, NodeFilter.SHOW_TEXT);
    const texts = []; for (let n; (n = walker.nextNode());) texts.push(n);
    for (const n of texts) {
      if (n.parentElement.closest('.w')) continue;
      const frag = document.createDocumentFragment();
      for (const part of n.textContent.split(/(\s+)/)) {
        if (!part) continue;
        if (/^\s+$/.test(part)) { frag.append(part); continue; }
        const w = document.createElement('span');
        w.className = 'w fx-' + fx; w.textContent = part; w.style.setProperty('--d', t + 'ms');
        if (fx === 'scramble') {
          const nz = document.createElement('span');
          nz.className = 'noise'; nz.setAttribute('aria-hidden', 'true'); nz.textContent = noise(part.length);
          w.append(nz); words.push({ w, nz, text: part, d: t });
        }
        frag.append(w); t += WORD_MS;
      }
      n.replaceWith(frag);
    }
    t += BLOCK_MS;
  }
  storyEl.classList.add('revealing');
  revealBtn.textContent = 'Skip'; revealBtn.setAttribute('aria-pressed', true);
  revealTimers.push(setTimeout(stopReveal, t + 800));
  if (fx === 'scramble') {
    // Words before their start show still noise; during their window the letters lock in left to right
    // while the rest keeps flickering; then the noise is removed. Only words in their window are touched.
    const t0 = performance.now();
    let next = 0, frame = 0;
    const tick = now => {
      const el = now - t0;
      frame++;
      for (let i = next; i < words.length && words[i].d <= el; i++) {
        const x = words[i];
        if (x.gone) continue;
        const p = (el - x.d) / SCRAMBLE_MS;
        if (p >= 1) { x.nz.remove(); x.w.classList.add('done'); x.gone = true; if (i === next) next++; continue; }
        x.w.classList.add('live');
        if (frame % 2) x.nz.textContent = x.text.slice(0, p * x.text.length | 0) + noise(x.text.length - (p * x.text.length | 0));
      }
      while (next < words.length && words[next].gone) next++;
      if (next < words.length) revealFrame = requestAnimationFrame(tick);
    };
    revealFrame = requestAnimationFrame(tick);
  }
}
revealBtn.addEventListener('click', reveal);
storyEl.addEventListener('click', e => { if (storyEl.classList.contains('revealing') && !e.target.closest('a.ref')) stopReveal(); });

function renderStory(force) {
  if (!data || view !== 'story' && !force) return;
  const gm = data.view === 'gm';
  const turns = (data.transcript || []).filter(t => t.moves[pid] !== undefined || t.narrations[pid] !== undefined);
  const key = `${loaded}|${pid}|${storyMode}|${theme()}`;
  if (key === storyKey) return;
  const first = storyKey === null;
  const atEnd = scrollEl.scrollHeight - scrollEl.scrollTop - scrollEl.clientHeight < 80;
  storyKey = key;
  const who = gm || data.players.length > 1 ? nameOf(pid) : 'You';
  let shown = turns;
  if (storyMode === 'latest') {
    let i = turns.map(t => t.narrations[pid] !== undefined).lastIndexOf(true);
    shown = i < 0 ? turns : turns.slice(i);
  }
  let html = '';
  if (storyMode === 'latest' && shown.length < turns.length) html += `<button class="earlier">Show the full transcript (${turns.length} turns)</button>`;
  html += shown.map(t => entryHTML(t, who, gm)).join('') || '<p class="story-empty">No turns yet.</p>';
  const before = new Set([...storyEl.querySelectorAll('.entry')].map(e => e.id));
  stopReveal();
  storyEl.innerHTML = html;
  // Full: open at the start of the newest entry; when a turn arrives and the reader was at the end, move to
  // the start of the new entry (so it reads from its first line). Latest: start at the top.
  const entries = [...storyEl.querySelectorAll('.entry')];
  if (storyMode === 'latest') { if (first || force) scrollEl.scrollTop = 0; }
  else if (first || force) toEntry(entries[entries.length - 1]);
  else if (atEnd) toEntry(entries.find(e => !before.has(e.id)));
}
