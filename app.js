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
// Links to other people's finished games on the same site (game.yaml `publish.links`, checked by publish.py).
for (const l of PUB?.links || []) {
  const a = document.createElement('a');
  a.className = 'other-game'; a.href = `${ROOT}${l.to}/?view=story`; a.textContent = `${l.label} ↗`; a.target = '_blank';
  document.querySelector('header .controls').append(a);
}
itemsBox.checked = params.get('items') === '1';
factsBox.checked = params.get('facts') !== '0';

let data = null, loaded = null, cy = null, selected = params.get('select'), fitted = false, past = null;
let players = null, pid = PUB?.player || params.get('player'), byId = new Map();
const isGM = () => gmBox.checked && !PLAYER_ONLY;
const file = () => isGM() ? 'gm.json' : `player-${pid}.json`;
gmBox.addEventListener('change', () => { fitted = false; poll(); });
itemsBox.addEventListener('change', render);
factsBox.addEventListener('change', () => data && select(selected));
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
  document.body.classList.remove('view-map', 'view-story', 'view-stats', 'view-debrief', 'view-info');
  document.body.classList.add('view-' + v);
  document.querySelectorAll('#tabs button').forEach(b => b.setAttribute('aria-selected', b.dataset.view === v));
  if (v === 'map' && cy) { cy.resize(); if (!fitted) { cy.fit(undefined, 50); fitted = true; } }
  if (v === 'story') renderStory(true);
  if (v === 'stats') renderStats(true);
  if (v === 'debrief') renderDebrief(true);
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
// In the GM view the Timeline (K-48) can show an earlier turn: `past` is then that turn's state, and every view of
// where people and items are reads it through castOf / whereOf.
const castOf = id => past ? past.cast(id) : (data.cast || []).find(c => c.id === id);
const whereOf = it => past ? past.where(it.id) : it.where;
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
  past = pastState();
  const k = past ? knowledgeAt(knowledge(), past.turn) : knowledge();
  document.body.classList.toggle('gm', gm);
  const ex = document.getElementById('explore');   // GM World Explorer (explorer.html); never on a player or published page
  if (ex) { ex.hidden = !gm || PLAYER_ONLY; ex.href = `explorer.html?game=${encodeURIComponent(GAME)}`; }
  document.getElementById('title').textContent = data.title;
  const who = data.players.length > 1 ? ` · as ${nameOf(pid)}` : '';
  document.getElementById('meta').textContent =
    (past ? `As of ${turnName(past.turn).toLowerCase()}${past.time ? ' · ' + past.time : ''} (latest: turn ${data.turn})` : `Turn ${data.turn}${data.time ? ' · ' + data.time : ''}`)
    + `${who} · ${gm ? 'GM VIEW: spoilers' : 'Player view'} · built ${data.generated.slice(11)}`;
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

  showTimeline(gm);
  showDetail(gm, k);
  showInventory(gm, k);
  showPaths(gm);
  renderStory();
  renderStats();
  // Debrief tab: a player snapshot has `debrief` only once the game has ended; the GM view always (as a preview).
  document.getElementById('debrief-tab').hidden = !data.debrief;
  if (!data.debrief && view === 'debrief') setView('map');
  renderDebrief();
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
  const personAt = n => gm ? castOf(n.id)?.location : n.id === pid ? data.playerState[pid].location : lastAt[n.id];
  const persons = data.nodes.filter(n => n.type === 'character' || n.type === 'player');
  // A route (`a>b`: someone on the way) is drawn only while someone is on it.
  const locs = data.nodes.filter(n => n.type === 'location' && (gm || known.has(n.id))
    && (!n.route || persons.some(p => (gm || known.has(p.id)) && personAt(p) === n.id)));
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
    const loc = personAt(n);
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
      const w = whereOf(it);
      const loc = gm ? where(w) : lastAt[it.id];
      if (!placed[loc]) continue;
      const holder = gm && node(w) && node(w).type !== 'location' ? ` (${nameOf(w).split(' ')[0]})` : '';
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
  showDetail(data.view === 'gm', past ? knowledgeAt(knowledge(), past.turn) : knowledge());
}

document.addEventListener('click', e => {
  const a = e.target.closest('a.ref');
  if (!a) return;
  select(a.dataset.id);
  if (cy) { cy.$(':selected').unselect(); cy.$id(a.dataset.id).select(); }
  if (mobile.matches) setView('info');
});

function factLine(f, gm) {
  const later = past && f.turn > past.turn ? ' later' : '';    // Timeline: written after the turn shown
  const tags = (f.belief ? '<span class="tag">belief</span> ' : '') + (f.thought ? '<span class="tag">thought</span> ' : '') + (f.dormant ? '<span class="tag">dormant</span> ' : '') + (gm && f.only?.length ? `<span class="tag">${esc(f.only.join(', '))} only</span> ` : '');
  return `<li class="${f.belief ? 'belief' : f.thought ? 'thought' : ''}${f.dormant ? ' dormant' : ''}${later}"><span class="turn">${turnTag(f.turn)}</span> ${tags}${fmt(f.text)}</li>`;
}

function showDetail(gm, { known, lastAt, visited, lastSeen, present }) {
  const el = document.getElementById('detail');
  if (gm && TLdata() && String(selected).startsWith('@clock:')) { el.innerHTML = clockHistory(selected.slice(7)); return; }
  const n = selected && node(selected);
  if (!n || (!gm && !known.has(n.id))) { el.innerHTML = '<p class="muted">Click a node or link.</p>'; return; }

  let html = `<h3>${esc(n.name)}</h3><p class="muted">${n.type}`;
  const c = castOf(n.id);
  if (gm && c) html += ` · <span class="gm-tag">${esc(c.status)}</span> at ${ref(c.location)}${c.note ? ' · ' + esc(c.note) : ''}`;
  if (gm && n.type === 'item') {
    const w = whereOf(n), note = past ? past.get('item', n.id, 'note') : n.note;
    html += ` · <span class="gm-tag">GM</span> ${w === undefined ? 'not in play yet' : 'at ' + (w === 'gone' ? 'gone' : ref(w))}${note ? ' · ' + esc(note) : ''}`;
  }
  if (n.type === 'location' && known.has(n.id)) html += visited.has(n.id) ? ' · visited' : ' · heard of, never visited';
  if (n.type === 'item' && lastAt[n.id]) html += ` · last known at ${ref(lastAt[n.id])}`;
  if (!gm && n.type !== 'item' && n.type !== 'location' && n.id !== pid) {
    html += present.has(n.id) ? ' · here with you'
      : lastAt[n.id] ? ` · last seen at ${ref(lastAt[n.id])}${lastSeen[n.id] !== undefined ? ' (' + turnTag(lastSeen[n.id]) + ')' : ''}` : ' · whereabouts unknown';
  }
  if (gm && !known.has(n.id)) html += ' · <em>unknown to player</em>';
  html += '</p>';
  if (gm && TLdata()) html += entityHistory(n);

  const facts = data.ledger.filter(e => e.links.includes(n.id) && (!e.only?.length || e.only.includes(pid) || gm));
  if (factsBox.checked) html += '<h4>Known facts</h4>' + (facts.length ? '<ul>' + facts.map(f => factLine(f, gm)).join('') + '</ul>' : '<p class="muted">Nothing in the ledger yet.</p>');

  if (gm && n.type === 'location') {
    const here = data.nodes.filter(x => x.type === 'item' && whereOf(x) === n.id);
    if (here.length) html += `<h4>Items here <span class="gm-tag">GM</span></h4><ul>${here.map(x => `<li class="${known.has(x.id) ? '' : 'unknown'}">${ref(x.id)}</li>`).join('')}</ul>`;
  }
  if (n.type === 'player' && n.body) html += `<div class="gm-block" style="border-color:var(--accent)">${marked.parse(n.body)}</div>`;
  else if (gm && n.body) html += `<h4>World file <span class="gm-tag">GM</span></h4><div class="gm-block">${marked.parse(n.body)}</div>`;
  el.innerHTML = html;
}

function showInventory(gm, { known }) {
  const el = document.getElementById('inventory');
  const me = data.playerState[pid];
  const carries = past ? past.carried(pid) : me.inventory;
  let html = `<h4>${esc(me.name)} carries${past ? ` <span class="muted small">(${turnName(past.turn).toLowerCase()})</span>` : ''}</h4><ul>${carries.map(i => `<li>${fmt(i)}</li>`).join('')}</ul>`;
  const items = data.nodes.filter(n => n.type === 'item');
  const knownItems = items.filter(i => known.has(i.id));
  html += '<h4>Known items</h4>' + (knownItems.length ? `<ul>${knownItems.map(i => `<li>${ref(i.id)}</li>`).join('')}</ul>` : '<p class="muted">None yet.</p>');
  if (gm) {
    html += `<h4>All items <span class="gm-tag">GM</span></h4><table>${items.map(i =>
      `<tr class="${known.has(i.id) ? '' : 'unknown'}"><td>${ref(i.id)}</td><td>${(w => w === undefined ? '<span class="muted">not yet</span>' : w === 'gone' ? 'gone' : ref(w))(whereOf(i))}</td><td class="muted">${esc(past ? past.get('item', i.id, 'note') : i.note)}</td></tr>`).join('')}</table>`;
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
  const P = pathsAt();
  const clocks = P.clocks.map(c => `<li><b>${TLdata() ? `<a class="ref" data-id="@clock:${esc(c.id)}">${esc(c.name)}</a>` : esc(c.name)}</b> <span class="seg">${'▮'.repeat(c.value)}${'▯'.repeat(Math.max(0, c.max - c.value))}</span> ${c.value}/${c.max}`
    + (c.kind === 'time' ? ` <span class="muted">time clock</span>` : '') + '</li>').join('');
  const flags = Object.entries(P.flags || {}).filter(([, v]) => v).map(([k]) => `<code>${esc(k)}</code>`).join(' ');
  const icon = { met: '✓', open: '○', blocked: '✗' };
  const endings = P.paths.map((e, i) => {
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
  document.getElementById('paths').innerHTML = (past ? `<p class="asof-note small">As of ${turnName(past.turn).toLowerCase()} (Timeline). Routes are as they are now.</p>` : '') +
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
// Pixel: each word resolves through a mask of square cells (PIX × PIX per tile, the tile PIX_TILE em so cells scale
// with the text) that fill in, in one random order. Two phases: dust (PIX_DUST_MS before the word's turn, a few
// scattered cells, up to PIX_DUST of them, so dust runs several words ahead of the text) then resolve (PIX_RESOLVE_MS,
// the rest of the cells, with a slight drop). The frames are SVG masks built once here and stepped through by
// @keyframes pixel-in; each word gets a random mask offset so neighbours don't flicker in step.
const PIX = 4, PIX_TILE = 0.6, PIX_DUST = 0.2, PIX_DUST_MS = 450, PIX_RESOLVE_MS = 750;
document.documentElement.style.setProperty('--pix-tile', PIX_TILE + 'em');
document.documentElement.style.setProperty('--pix-ms', PIX_DUST_MS + PIX_RESOLVE_MS + 'ms');
(() => {
  const cells = PIX * PIX;
  const order = [...Array(cells).keys()].sort(() => Math.random() - 0.5);
  const rank = []; order.forEach((cell, i) => { rank[cell] = i; });
  const mask = n => {
    let rects = '';
    for (let c = 0; c < cells; c++) if (rank[c] < n) rects += `<rect x="${c % PIX}" y="${(c / PIX) | 0}" width="1.02" height="1.02"/>`;
    return `url("data:image/svg+xml,${encodeURIComponent(`<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 ${PIX} ${PIX}' shape-rendering='crispEdges'>${rects}</svg>`)}")`;
  };
  const dustEnd = PIX_DUST_MS / (PIX_DUST_MS + PIX_RESOLVE_MS);   // fraction of the animation that is dust
  const dustCells = Math.max(1, Math.round(cells * PIX_DUST));
  const frames = [];
  for (let n = 0; n <= dustCells; n++) frames.push({ at: dustEnd * n / dustCells, n, drop: 1 });          // dust: sparse, high
  for (let n = dustCells + 1; n <= cells; n++) {                                                            // resolve: fill and land
    const f = (n - dustCells) / (cells - dustCells);
    frames.push({ at: dustEnd + (1 - dustEnd) * f, n, drop: (1 - f) ** 2 });
  }
  let css = '@keyframes pixel-in {';
  for (const fr of frames) {
    const m = mask(fr.n);
    css += ` ${(fr.at * 100).toFixed(2)}% { -webkit-mask-image:${m}; mask-image:${m}; transform:translateY(${(-0.22 * fr.drop).toFixed(3)}em); }`;
  }
  const st = document.createElement('style'); st.textContent = css + ' }'; document.head.append(st);
})();
const NOISE = '▓▒░█#%&@$*?/<>';
// Decode: a word appears at its turn with about DEC_SUB of its letters wrong (same case: a capital stays a capital;
// digits for digits; punctuation never). Each wrong letter flicks through DEC_FLICKS random substitutes, DEC_MS apart,
// and then locks to the right letter; letters settle independently. Wrong letters show in the accent colour.
const DEC_SUB = 0.5, DEC_FLICKS = [2, 20], DEC_MS = [90, 170];
const DEC_SETS = { lower: 'abcdefghijklmnopqrstuvwxyz', upper: 'ABCDEFGHIJKLMNOPQRSTUVWXYZ', digit: '0123456789' };
const rnd = (a, b) => a + Math.random() * (b - a);
function decodePlan(text, d) {
  // per letter: [{at, ch}], the substitutes in order and then the real letter; a letter with no steps is right from the start
  const chars = [...text].map(ch => {
    const set = /\p{Ll}/u.test(ch) ? DEC_SETS.lower : /\p{Lu}/u.test(ch) ? DEC_SETS.upper : /\d/.test(ch) ? DEC_SETS.digit : null;
    if (!set || Math.random() >= DEC_SUB) return { ch, steps: [] };
    const steps = [], n = Math.round(rnd(DEC_FLICKS[0], DEC_FLICKS[1]));
    let at = d, prev = ch;
    for (let i = 0; i < n; i++) {
      let c; do { c = set[Math.random() * set.length | 0]; } while (c === prev || c === ch);
      steps.push({ at, ch: c }); prev = c; at += rnd(DEC_MS[0], DEC_MS[1]);
    }
    steps.push({ at, ch, real: true });
    return { ch, steps };
  });
  const end = Math.max(d, ...chars.flatMap(c => c.steps.map(s => s.at)));
  return { chars, end };
}
const revealBtn = document.getElementById('reveal');
const fxPick = document.getElementById('reveal-fx');
fxPick.value = store('fx') || 'redact';
fxPick.addEventListener('change', () => store('fx', fxPick.value));
let revealTimers = [], revealFrame = 0;
const noise = n => Array.from({ length: n }, () => NOISE[Math.random() * NOISE.length | 0]).join('');
function stopReveal() {
  revealTimers.forEach(clearTimeout); revealTimers = [];
  cancelAnimationFrame(revealFrame);
  storyEl.querySelectorAll('.w').forEach(w => { w.classList.add('done'); w.querySelector('.noise')?.remove(); if (w.dataset.t) w.textContent = w.dataset.t; });
  storyEl.classList.remove('revealing');
}
// Every press starts the effect again from the first word: the story is re-rendered first, so the words are plain
// text again (a run leaves them wrapped, and wrapped words are skipped).
function reveal() {
  stopReveal();
  if (view !== 'story') setView('story');
  if (storyMode !== 'latest') setStoryMode('latest');
  else { storyKey = null; renderStory(true); }
  const narr = [...storyEl.querySelectorAll('.narration')].pop();
  if (!narr || matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  toEntry(narr.closest('.entry'));
  const fx = fxPick.value, words = [];
  let t = 0;
  for (const block of narr.querySelectorAll('h1, h2, h3, p, li, blockquote > p')) {
    if (block.closest('li') && block.tagName === 'P') continue;           // loose list items: count once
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
        if (fx === 'pixel') {   // start the dust early, so the word lands at its turn
          w.style.setProperty('--d', t - PIX_DUST_MS + 'ms');
          w.style.setProperty('--mp', `${(Math.random() * PIX | 0) * PIX_TILE / PIX}em ${(Math.random() * PIX | 0) * PIX_TILE / PIX}em`);
        }
        if (fx === 'decode') { w.dataset.t = part; words.push({ w, text: part, d: t, ...decodePlan(part, t), shown: '' }); }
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
  const last = fx === 'decode' ? Math.max(t, ...words.map(x => x.end)) : t;   // decode letters settle after their word's turn
  revealTimers.push(setTimeout(stopReveal, last + 800));
  if (fx === 'decode') {
    // Each frame redraws only the words that have started and not finished, and only when one of its letters changes.
    // A wrong letter is drawn as <i>real<b>sub</b></i>: the real letter, transparent, keeps its width and the
    // substitute sits centred over it, so the line never shifts. A finished word gets its plain text back.
    const t0 = performance.now();
    let next = 0;
    const tick = now => {
      const el = now - t0;
      for (let i = next; i < words.length && words[i].d <= el; i++) {
        const x = words[i];
        if (x.gone) continue;
        if (el >= x.end) { x.w.textContent = x.text; x.w.classList.add('done'); x.gone = true; continue; }
        x.w.classList.add('live');
        let html = '';
        for (const c of x.chars) {
          let cur = null;
          for (const st of c.steps) if (st.at <= el) cur = st; else break;
          html += !c.steps.length || cur?.real ? esc(c.ch) : `<i>${esc(c.ch)}<b aria-hidden="true">${esc((cur || c.steps[0]).ch)}</b></i>`;
        }
        if (html !== x.shown) { x.w.innerHTML = html; x.shown = html; }
      }
      while (next < words.length && words[next].gone) next++;
      if (next < words.length) revealFrame = requestAnimationFrame(tick);
    };
    revealFrame = requestAnimationFrame(tick);
  }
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

// ---------- chapter index ----------
// One line per turn: the clock after it (data.clock) and "Turn NNN: <title>" (chapterTitle). Picking one switches to Full and scrolls to it. Esc or a click elsewhere closes it.
const chapBtn = document.getElementById('chapters-btn');
const chapEl = document.getElementById('chapters');
// A chapter is "Turn NNN: <title>": the narration heading's title, or else the first sentence of the scene (with the next ones while under 40 characters), after any free answers (Think:/Look:/GM:)
// at the top; a turn that is only free answers takes the first answer instead.
function chapterTitle(t) {
  const tag = `Turn ${String(t.turn).padStart(3, '0')}`;
  const narr = t.narrations[pid];
  if (narr === undefined) return `${tag}: awaiting narration`;
  // The narrator's own title, from the heading `# Turn NNN: <title>` (narrator.md "Chapter title").
  const head = narr.match(/^\s*#\s*Turn\s+\d+\s*[:–—-]\s*(.+?)\s*$/m);
  if (head) return `${tag}: ${plain(head[1]).trim()}`;
  if (t.turn === 0) return `${tag}: Opening`;
  return `${tag}: ${firstLine(narr)}`;
}
// Untitled (older) narrations: the first sentence of the scene, as below.
function firstLine(narr) {
  const paras = plain(narr).split(/\n\s*\n/).map(p => p.replace(/[*_>]/g, '').replace(/\s+/g, ' ').trim()).filter(p => p && !/^-{3,}$/.test(p));
  const free = /^(Think|Look|GM):\s*/i;
  const pick = paras.find(p => !free.test(p)) || (paras[0] || '').replace(free, '');
  const sentences = pick.match(/.+?(?:[.!?…]["”’)]?(?=\s|$)|$)/g) || [pick];
  let first = '';
  for (const x of sentences) { first = (first + ' ' + x.trim()).trim(); if (first.length >= 40) break; }   // run short openings on
  return first.length > 80 ? first.slice(0, 78).replace(/\s+\S*$/, '') + '…' : first || '(empty)';
}
function openChapters(open) {
  chapEl.hidden = !open; chapBtn.setAttribute('aria-expanded', open);
  if (!open) return;
  chapEl.style.top = document.querySelector('.story-bar').offsetHeight + 4 + 'px';   // the bar wraps on a phone
  const clock = new Map((data.clock || []).map(c => [c.turn, c.time]));
  const turns = (data.transcript || []).filter(t => t.moves[pid] !== undefined || t.narrations[pid] !== undefined);
  // the turn whose entry is at the top of the reading pane now
  const shown = [...storyEl.querySelectorAll('.entry')].filter(e => e.offsetTop - storyEl.offsetTop <= scrollEl.scrollTop + 40).pop();
  chapEl.innerHTML = '<ol>' + turns.map(t => `<li><button data-chapter="${t.turn}" class="${shown?.id === 'turn-' + t.turn && storyMode === 'full' ? 'here' : ''}">`
    + `<span class="c-time">${esc(clock.get(t.turn) || '')}</span>`
    + `<span class="c-title${t.narrations[pid] === undefined ? ' muted' : ''}">${esc(chapterTitle(t))}</span></button></li>`).join('') + '</ol>';
  chapEl.querySelector('.here')?.scrollIntoView({ block: 'center' });
}
chapBtn.addEventListener('click', e => { e.stopPropagation(); openChapters(chapEl.hidden); });
chapEl.addEventListener('click', e => {
  const b = e.target.closest('[data-chapter]');
  if (!b) return;
  openChapters(false);
  if (storyMode !== 'full') setStoryMode('full');
  toEntry(document.getElementById('turn-' + b.dataset.chapter));
});
document.addEventListener('click', e => { if (!chapEl.hidden && !chapEl.contains(e.target)) openChapters(false); });
document.addEventListener('keydown', e => { if (e.key === 'Escape' && !chapEl.hidden) { openChapters(false); chapBtn.focus(); } });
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

// ---------- stats (player-safe analytics) ----------
// Built only from what the picked player knows: their moves and narrations, their visible ledger lines, their known
// nodes and the game clock they saw (data.clock). Never history, paths, cast or changelogs, so it reads the same in
// the GM view and in a published player page. Click a column, cell or dot to open that turn in the story.
const statsEl = document.getElementById('stats');
const tipEl = document.getElementById('tip');
let statsKey = null;
const TITLES = new Set(['dr', 'mr', 'mrs', 'ms', 'prof', 'sir', 'the']);
const escRe = s => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const plain = text => (text || '').replace(/<!--[\s\S]*?-->/g, '').replace(/^#.*$/gm, '').replace(LINK, (_, at, id, label) => label || nameOf(id.trim()));
const wordCount = text => plain(text).split(/\s+/).filter(w => /[\p{L}\p{N}]/u.test(w)).length;
const fmtN = n => n.toLocaleString('en');
const fmtMin = (m, unit) => unit !== 'min' ? `${+m.toFixed(1)} ${unit}${m === 1 ? '' : 's'}` : m < 60 ? `${Math.round(m)} min` : `${Math.floor(m / 60)} h ${Math.round(m % 60)} min`;

function niceTicks(max) {
  if (max <= 0) return [0, 1];
  const step = [1, 2, 5, 10, 20, 25, 50, 100, 200, 250, 500, 1000, 2000, 5000].find(s => max / s <= 4) || Math.ceil(max / 4);
  const top = Math.ceil(max / step) * step;
  return Array.from({ length: top / step + 1 }, (_, i) => i * step);
}

function statsData() {
  const turns = (data.transcript || []).filter(t => t.moves[pid] !== undefined || t.narrations[pid] !== undefined).map(t => t.turn);
  const T = [...new Set(turns)].sort((a, b) => a - b);
  const byTurn = new Map((data.transcript || []).map(t => [t.turn, t]));
  const k = knowledge();
  const ledger = data.ledger.filter(e => !e.only?.length || e.only.includes(pid));
  const clock = new Map((data.clock || []).map(c => [c.turn, c]));
  const unit = (data.clock || [])[0]?.unit || 'min';
  const row = t => {
    const tr = byTurn.get(t) || { moves: {}, narrations: {} };
    const move = tr.moves[pid] !== undefined ? moveBody(tr.moves[pid]) : '';
    const narr = tr.narrations[pid] || '';
    const lines = ledger.filter(e => e.turn === t);
    return {
      turn: t, move, narr, clock: clock.get(t),
      moveWords: wordCount(move), narrWords: wordCount(narr),
      facts: lines.filter(e => !e.belief && !e.thought).length,
      beliefs: lines.filter(e => e.belief).length,
      thoughts: lines.filter(e => e.thought && !e.belief).length,
      spoke: /(^|[\s(])["“‘']\s*\w[^"”’]{2,}/.test(move),
      asked: (move.match(/\?/g) || []).length,
      thought: /^\s*(\*\*)?think\b/im.test(move),
      looked: /^\s*(\*\*)?look\b/im.test(move),
    };
  };
  const rows = T.map(row);
  // First turn each known node appears in a visible ledger line: when the player learned of it.
  const first = {};
  for (const e of [...ledger].sort((a, b) => a.turn - b.turn))
    for (const id of e.links) if (first[id] === undefined && k.known.has(id) && id !== pid) first[id] = e.turn;
  const kinds = [['character', 'People'], ['location', 'Places'], ['item', 'Things']];
  const finds = kinds.map(([type, label]) => ({ type, label,
    byTurn: T.map(t => data.nodes.filter(n => n.type === type && !n.route && first[n.id] === t).map(n => n.name)) }));
  // Known characters named in each narration (any name part of 3+ letters, titles dropped), plus ledger links.
  const people = data.nodes.filter(n => n.type === 'character' && k.known.has(n.id) && n.id !== pid).map(n => {
    const parts = n.name.replace(/[.,"“”()]/g, ' ').split(/\s+/).filter(p => p.length >= 3 && !TITLES.has(p.toLowerCase()));
    const re = parts.length ? new RegExp(`\\b(${parts.map(escRe).join('|')})\\b`, 'g') : null;
    const counts = rows.map(r => (re ? (plain(r.narr).match(re) || []).length : 0));
    const facts = T.map(t => ledger.filter(e => e.turn === t && e.links.includes(n.id)).length);
    const firstAt = counts.findIndex(c => c > 0);
    return { id: n.id, name: n.name, counts, facts, total: counts.reduce((a, b) => a + b, 0), firstAt: firstAt < 0 ? 1e9 : firstAt };
  }).filter(p => p.total).sort((a, b) => a.firstAt - b.firstAt || b.total - a.total);
  return { T, rows, ledger, k, finds, people, unit };
}

// Shared turn axis: one column per turn, the same x in every chart so they line up down the page.
function axis(T) {
  const L = 104, R = 16, cw = Math.max(16, Math.min(30, 640 / Math.max(1, T.length)));
  const W = L + T.length * cw + R;
  const x = i => L + (i + 0.5) * cw;
  const every = cw >= 22 ? 1 : cw >= 14 ? 2 : 5;
  const labels = (y) => T.map((t, i) => (t % every === 0 || i === T.length - 1) ? `<text x="${x(i)}" y="${y}" class="axis" text-anchor="middle">${t}</text>` : '').join('');
  return { L, R, cw, W, x, labels, bw: Math.min(16, cw - 6) };
}

// A column from baseline y0 up to y (y < y0), 4px rounded data-end, square at the baseline.
function colPath(cx, w, y0, y, r = 4) {
  const h = y0 - y; if (h <= 0) return '';
  const rr = Math.min(r, h, w / 2), x0 = cx - w / 2, x1 = cx + w / 2;
  return `M${x0},${y0}V${y + rr}Q${x0},${y} ${x0 + rr},${y}H${x1 - rr}Q${x1},${y} ${x1},${y + rr}V${y0}Z`;
}

const hitCol = (A, i, top, bottom, tip, turn) =>
  `<rect x="${A.x(i) - A.cw / 2}" y="${top}" width="${A.cw}" height="${bottom - top}" fill="transparent" class="hit" data-turn="${turn}" data-tip="${esc(tip)}"/>`;

function yGrid(A, ticks, y, fmt = fmtN) {
  return ticks.map(v => `<line x1="${A.L}" x2="${A.W - A.R}" y1="${y(v)}" y2="${y(v)}" class="grid"/><text x="${A.L - 6}" y="${y(v) + 3}" class="axis" text-anchor="end">${fmt(v)}</text>`).join('');
}

function chartLearned(S, A) {
  const H = 170, T0 = 10, B = 22, y0 = H - B;
  const max = Math.max(1, ...S.rows.map(r => r.facts + r.beliefs + r.thoughts));
  const ticks = niceTicks(max), y = v => y0 - v / ticks[ticks.length - 1] * (y0 - T0);
  const series = [['facts', 'Facts', 'var(--s1)'], ['beliefs', 'Beliefs', 'var(--s2)'], ['thoughts', 'Thoughts', 'var(--s3)']];
  let svg = yGrid(A, ticks, y);
  S.rows.forEach((r, i) => {
    let base = 0;
    const segs = series.filter(([key]) => r[key]);
    segs.forEach(([key, , color], j) => {
      const top = y(base + r[key]), bot = y(base) - (base ? 2 : 0);   // 2px surface gap between segments
      svg += `<path d="${colPath(A.x(i), A.bw, bot, top, j === segs.length - 1 ? 4 : 0)}" fill="${color}"/>`;
      base += r[key];
    });
    const tip = `${turnName(r.turn)}: ${base} new line${base === 1 ? '' : 's'}` + (base ? ` (${series.filter(([k]) => r[k]).map(([k, n]) => `${r[k]} ${n.toLowerCase()}`).join(', ')})` : '');
    svg += hitCol(A, i, T0, y0, tip, r.turn);
  });
  svg += A.labels(H - 6);
  const total = S.ledger.length;
  return figure('What you learned each turn', `New lines in your ledger. ${fmtN(total)} in all; the opening briefing is turn 0.`,
    svg, A.W, H, legend(series.map(([, n, c]) => [n, c])));
}

function chartFinds(S, A) {
  const rowsH = S.finds.map(f => Math.max(1, ...f.byTurn.map(l => l.length)) * 11 + 12);
  const H = rowsH.reduce((a, b) => a + b, 0) + 22;
  let svg = '', top = 0;
  S.finds.forEach((f, fi) => {
    const h = rowsH[fi];
    svg += `<line x1="${A.L}" x2="${A.W - A.R}" y1="${top + h}" y2="${top + h}" class="grid"/>`
      + `<text x="${A.L - 8}" y="${top + h / 2 + 4}" class="axis lbl" text-anchor="end">${f.label} · ${f.byTurn.flat().length}</text>`;
    f.byTurn.forEach((names, i) => {
      names.forEach((_, j) => { svg += `<circle cx="${A.x(i)}" cy="${top + h - 10 - j * 11}" r="4" fill="var(--s1)" class="dot"/>`; });
      if (names.length) svg += hitCol(A, i, top, top + h, `${turnName(S.T[i])}, first heard of: ${names.join(', ')}`, S.T[i]);
    });
    top += h;
  });
  svg += A.labels(H - 6);
  return figure('When you came across people, places and things', 'One dot for each, at the turn it first appears in your ledger.', svg, A.W, H);
}

function chartPeople(S, A) {
  if (!S.people.length) return '';
  const ch = 18, gap = 2, top = 4, H = top + S.people.length * (ch + gap) + 22;
  const max = Math.max(1, ...S.people.flatMap(p => p.counts));
  const step = v => v ? Math.min(4, Math.floor((v / max) * 5 - 1e-9)) : -1;   // 5 bins of the sequential ramp
  let svg = '';
  S.people.forEach((p, pi) => {
    const yy = top + pi * (ch + gap);
    svg += `<text x="${A.L - 8}" y="${yy + ch / 2 + 4}" class="axis lbl" text-anchor="end">${esc(p.name.length > 16 ? p.name.split(' ').slice(-1)[0] : p.name)}</text>`;
    p.counts.forEach((c, i) => {
      const w = A.cw - gap, s = step(c);
      const tip = `${p.name}, ${turnName(S.T[i])}: named ${c} time${c === 1 ? '' : 's'} in the narration` + (p.facts[i] ? `, in ${p.facts[i]} new ledger line${p.facts[i] === 1 ? '' : 's'}` : '');
      svg += `<rect x="${A.x(i) - w / 2}" y="${yy}" width="${w}" height="${ch}" rx="3" class="${s < 0 ? 'cell0' : 'seq' + s}" data-turn="${S.T[i]}" data-tip="${esc(tip)}"/>`;
    });
  });
  svg += A.labels(H - 6);
  const key = `<span class="seq-key">fewer ${[0, 1, 2, 3, 4].map(s => `<i class="seq${s}"></i>`).join('')} more</span>`;
  return figure('Who the story was about', 'How often each person you know is named in each turn\'s narration.', svg, A.W, H, key);
}

function chartTime(S, A) {
  const pts = S.rows.filter(r => r.clock?.elapsed != null);
  if (!pts.length) return '';
  const H = 150, T0 = 10, B = 22, y0 = H - B;
  const ticks = niceTicks(Math.max(1, ...pts.map(r => r.clock.elapsed))), y = v => y0 - v / ticks[ticks.length - 1] * (y0 - T0);
  let svg = yGrid(A, ticks, y);
  S.rows.forEach((r, i) => {
    if (r.clock?.elapsed == null) return;
    svg += `<path d="${colPath(A.x(i), A.bw, y0, y(r.clock.elapsed))}" fill="var(--s1)"/>`;
    svg += hitCol(A, i, T0, y0, `${turnName(r.turn)}: ${fmtMin(r.clock.elapsed, S.unit)}, clock then ${r.clock.time}`, r.turn);
  });
  svg += A.labels(H - 6);
  const total = pts.reduce((a, r) => a + r.clock.elapsed, 0);
  return figure('In-game time each turn', `${S.unit === 'min' ? 'Minutes' : S.unit[0].toUpperCase() + S.unit.slice(1) + 's'} on the clock per turn. ${fmtMin(total, S.unit)} in all.`, svg, A.W, H);
}

// Running total of the clock: a 2px line through each turn's cumulative time, the latest point marked and labelled.
// Minutes switch to hours on the axis once the total passes two hours.
function chartTimeTotal(S, A) {
  let sum = 0;
  const pts = S.rows.map((r, i) => r.clock?.elapsed != null ? { i, r, v: (sum += r.clock.elapsed) } : null).filter(Boolean);
  if (pts.length < 2) return '';
  const hours = S.unit === 'min' && sum >= 120, k = hours ? 1 / 60 : 1;
  const H = 150, T0 = 14, B = 22, y0 = H - B;
  const ticks = niceTicks(Math.max(1, sum * k)), y = v => y0 - v * k / ticks[ticks.length - 1] * (y0 - T0);
  let svg = yGrid(A, ticks, v => y0 - v / ticks[ticks.length - 1] * (y0 - T0), v => hours ? `${fmtN(v)} h` : fmtN(v));
  svg += `<path d="${pts.map((p, j) => `${j ? 'L' : 'M'}${A.x(p.i).toFixed(1)},${y(p.v).toFixed(1)}`).join('')}" fill="none" stroke="var(--s1)" stroke-width="2" stroke-linejoin="round" stroke-linecap="round"/>`;
  pts.forEach(p => { svg += hitCol(A, p.i, T0, y0, `${turnName(p.r.turn)}: ${fmtMin(p.v, S.unit)} so far, clock then ${p.r.clock.time}`, p.r.turn); });
  const last = pts[pts.length - 1];
  svg += `<circle cx="${A.x(last.i)}" cy="${y(last.v)}" r="4" fill="var(--s1)" class="dot" data-turn="${last.r.turn}" data-tip="${esc(`${turnName(last.r.turn)}: ${fmtMin(last.v, S.unit)} so far`)}"/>`
    + `<text x="${A.x(last.i) - 8}" y="${y(last.v) - 2}" class="axis lbl" text-anchor="end">${fmtMin(last.v, S.unit)}</text>`;
  svg += A.labels(H - 6);
  return figure('In-game time so far', 'The clock\'s running total at the end of each turn. A steep stretch is where time flew.', svg, A.W, H);
}

function chartWords(S, A) {
  const one = (key, label, color) => {
    const H = 110, T0 = 8, B = 4, y0 = H - B;
    const ticks = niceTicks(Math.max(1, ...S.rows.map(r => r[key]))), y = v => y0 - v / ticks[ticks.length - 1] * (y0 - T0);
    let svg = yGrid(A, ticks, y);
    S.rows.forEach((r, i) => {
      svg += `<path d="${colPath(A.x(i), A.bw, y0, y(r[key]))}" fill="${color}"/>`;
      svg += hitCol(A, i, T0, y0, `${turnName(r.turn)}: ${label.toLowerCase()} ${fmtN(r[key])} words`, r.turn);
    });
    return `<div class="sub-label">${label}</div><div class="chart-scroll"><svg class="stat-chart" viewBox="0 0 ${A.W} ${H}" style="--w:${A.W}px">${svg}</svg></div>`;
  };
  const you = S.rows.reduce((a, r) => a + r.moveWords, 0), them = S.rows.reduce((a, r) => a + r.narrWords, 0);
  const H = 20;
  const ax = `<div class="chart-scroll"><svg class="stat-chart" viewBox="0 0 ${A.W} ${H}" style="--w:${A.W}px">${A.labels(H - 6)}</svg></div>`;
  return `<figure class="stat"><figcaption><h3>Your moves and the replies</h3><p class="muted">Words per turn, each on its own scale. You wrote ${fmtN(you)}; the narrator ${fmtN(them)}${you ? `, about ${Math.round(them / you)} for each of yours` : ''}.</p></figcaption>`
    + one('moveWords', 'Your move', 'var(--s1)') + one('narrWords', 'Narration', 'var(--s2)') + ax + '</figure>';
}

function chartStyle(S, A) {
  const kinds = [['spoke', 'Spoke aloud'], ['asked', 'Questions'], ['thought', 'Think: line'], ['looked', 'Look: line']]
    .filter(([key]) => S.rows.some(r => r[key]));
  if (!kinds.length) return '';
  const rh = 22, H = kinds.length * rh + 22;
  let svg = '';
  kinds.forEach(([key, label], ki) => {
    const yy = ki * rh + rh / 2;
    const n = S.rows.filter(r => r[key]).length;
    svg += `<line x1="${A.L}" x2="${A.W - A.R}" y1="${yy}" y2="${yy}" class="grid"/><text x="${A.L - 8}" y="${yy + 4}" class="axis lbl" text-anchor="end">${label} · ${n}</text>`;
    S.rows.forEach((r, i) => {
      if (!r[key]) return;
      const tip = key === 'asked' ? `${turnName(r.turn)}: ${r.asked} question mark${r.asked === 1 ? '' : 's'} in your move` : `${turnName(r.turn)}: ${label.toLowerCase()}`;
      svg += `<circle cx="${A.x(i)}" cy="${yy}" r="${key === 'asked' ? Math.min(7, 3 + r.asked) : 4.5}" fill="var(--s1)" class="dot" data-turn="${r.turn}" data-tip="${esc(tip)}"/>`;
    });
  });
  svg += A.labels(H - 6);
  return figure('How you played', 'Read from your move text, so it is rough: quoted speech, question marks, and Think: or Look: lines.', svg, A.W, H);
}

const turnName = t => t === 0 ? 'Opening' : `Turn ${t}`;
const legend = items => `<div class="chart-legend">${items.map(([n, c]) => `<span><span class="swatch" style="background:${c}"></span>${esc(n)}</span>`).join('')}</div>`;
const figure = (title, sub, svg, W, H, extra = '') =>
  `<figure class="stat"><figcaption><h3>${title}</h3><p class="muted">${sub}</p>${extra}</figcaption><div class="chart-scroll"><svg class="stat-chart" viewBox="0 0 ${W} ${H}" style="--w:${W}px" role="img" aria-label="${esc(title)}">${svg}</svg></div></figure>`;

function tiles(S) {
  const played = S.rows.filter(r => r.turn > 0 && r.narr).length;
  const elapsed = S.rows.reduce((a, r) => a + (r.clock?.elapsed || 0), 0);
  const known = type => data.nodes.filter(n => n.type === type && !n.route && S.k.known.has(n.id) && n.id !== pid).length;
  const visited = data.nodes.filter(n => n.type === 'location' && S.k.visited.has(n.id)).length;
  const beliefs = S.ledger.filter(e => e.belief).length, thoughts = S.ledger.filter(e => e.thought && !e.belief).length;
  const you = S.rows.reduce((a, r) => a + r.moveWords, 0), them = S.rows.reduce((a, r) => a + r.narrWords, 0);
  const tile = (label, value, sub) => `<div class="tile"><div class="t-label">${label}</div><div class="t-value">${value}</div><div class="t-sub muted">${sub}</div></div>`;
  return '<div class="tiles">'
    + tile('Turns played', fmtN(played), data.time ? `clock now ${esc(data.time)}` : '')
    + (data.clock?.length ? tile('In-game time', fmtMin(elapsed, S.unit), `about ${fmtMin(elapsed / Math.max(1, data.clock.length), S.unit)} a turn`) : '')
    + tile('Ledger lines', fmtN(S.ledger.length), `${beliefs} beliefs · ${thoughts} thoughts`)
    + tile('People · places · things', `${known('character')} · ${known('location')} · ${known('item')}`, `known; ${visited} place${visited === 1 ? '' : 's'} visited`)
    + tile('Words', fmtN(you + them), `${fmtN(you)} yours · ${fmtN(them)} narration`)
    + '</div>';
}

function statsTable(S) {
  const head = ['Turn', 'Clock', 'Time', 'So far', 'New lines', 'Your words', 'Narration words', 'People named'];
  let sum = 0;
  const body = S.rows.map((r, i) => [turnName(r.turn), r.clock?.time || '', r.clock?.elapsed != null ? fmtMin(r.clock.elapsed, S.unit) : '',
    r.clock?.elapsed != null ? fmtMin(sum += r.clock.elapsed, S.unit) : '',
    r.facts + r.beliefs + r.thoughts, fmtN(r.moveWords), fmtN(r.narrWords),
    S.people.filter(p => p.counts[i]).map(p => `${p.name.split(' ').slice(-1)[0]} ${p.counts[i]}`).join(', ')]);
  return `<details class="stat-table"><summary class="muted">Table</summary><table><tr>${head.map(h => `<th>${h}</th>`).join('')}</tr>`
    + body.map(r => `<tr>${r.map(c => `<td>${esc(c)}</td>`).join('')}</tr>`).join('') + '</table></details>';
}

// ---------- word cloud ----------
// The most used words, common English words dropped, sized by count (square root, so the top word doesn't swamp
// the rest) and set in alphabetical order so a word is easy to find. Text tokens only; size and weight carry the count.
const STOP = new Set(('a about above after again against all almost along already also although always am among an and another any anyone '
  + 'anything are around as at away back be because been before behind being below between both but by can cannot could did do does doing '
  + 'done down during each either else enough even ever every everything few for from further get gets getting go goes going gone got had '
  + 'has have having he her here hers herself him himself his how however i if in into is it its itself just keep know last least less let '
  + 'like little long look looks made make many may me might more most much must my myself near need never next no nobody none nor not '
  + 'nothing now of off on once one only onto or other others our ours out over own perhaps put quite rather really right said same say '
  + 'says see seems she should since so some someone something still such than that the their theirs them themselves then there these '
  + 'they thing things this those though through till to too toward towards two under until up upon us very was way we well were what '
  + 'when where whether which while who whom whose why will with within without would yes yet you your yours yourself yourselves '
  + 'don didn doesn isn wasn weren won wouldn couldn shouldn can\'t ll ve re im it\'s that\'s there\'s he\'s she\'s you\'re i\'m i\'ve i\'ll '
  + 'you\'ve you\'ll we\'re they\'re don\'t didn\'t doesn\'t isn\'t wasn\'t won\'t can\'t couldn\'t wouldn\'t haven\'t hasn\'t ain\'t '
  + 'youre cant lets dont im ive thats theres whats isnt wasnt didnt doesnt wont wouldnt couldnt hes shes theyre were weve '
  + 'turn think look gm move again three four five first second').split(/\s+/));
let cloudSrc = 'narr';
function wordCloud(S) {
  const key = cloudSrc === 'move' ? 'move' : 'narr';
  const counts = new Map(), forms = new Map(), turnsOf = new Map();
  S.rows.forEach(r => {
    const words = plain(r[key]).replace(/[’‘]/g, "'").match(/[\p{L}][\p{L}'-]*[\p{L}]/gu) || [];
    for (let w of words) {
      w = w.replace(/'s$/i, '');
      const lc = w.toLowerCase();
      if (lc.length < 3 || STOP.has(lc)) continue;
      counts.set(lc, (counts.get(lc) || 0) + 1);
      const f = forms.get(lc) || new Map(); f.set(w, (f.get(w) || 0) + 1); forms.set(lc, f);
      (turnsOf.get(lc) || turnsOf.set(lc, new Set()).get(lc)).add(r.turn);
    }
  });
  const top = [...counts].sort((a, b) => b[1] - a[1]).slice(0, 70);
  if (!top.length) return '';
  const max = top[0][1], min = top[top.length - 1][1];
  const size = n => 12 + 26 * (Math.sqrt(n) - Math.sqrt(min)) / Math.max(1e-9, Math.sqrt(max) - Math.sqrt(min));
  const form = lc => [...forms.get(lc)].sort((a, b) => b[1] - a[1])[0][0];   // the spelling used most (keeps names capitalised)
  const words = top.map(([lc, n]) => ({ w: form(lc), n, turns: turnsOf.get(lc).size })).sort((a, b) => a.w.localeCompare(b.w));
  const toggle = `<div class="seg-ctl cloud-src" role="group" aria-label="Word source">${[['narr', 'Narration'], ['move', 'Your moves']].map(([v, l]) =>
    `<button data-cloud="${v}" aria-pressed="${cloudSrc === v}">${l}</button>`).join('')}</div>`;
  return `<figure class="stat"><figcaption><h3>Words that keep coming up</h3><p class="muted">The ${top.length} most used words in ${cloudSrc === 'move' ? 'your moves' : 'the narration'}, common words left out. Bigger means more often.</p>${toggle}</figcaption>`
    + `<div class="cloud">${words.map(x => { const s = size(x.n); return `<span style="font-size:${s.toFixed(1)}px" class="${s > 22 ? 'big' : s < 15 ? 'small' : ''}" data-tip="${esc(`${x.w}: ${x.n} time${x.n === 1 ? '' : 's'}, in ${x.turns} turn${x.turns === 1 ? '' : 's'}`)}">${esc(x.w)}</span>`; }).join(' ')}</div></figure>`;
}

function renderStats(force) {
  if (!data || view !== 'stats' && !force) return;
  const key = `${loaded}|${pid}`;
  if (key === statsKey && !force) return;
  statsKey = key;
  const S = statsData();
  if (!S.T.length) { statsEl.innerHTML = '<p class="story-empty">No turns yet.</p>'; return; }
  const A = axis(S.T);
  const who = data.players.length > 1 || data.view === 'gm' ? ` for ${esc(nameOf(pid))}` : '';
  statsEl.innerHTML = `<p class="muted small stats-note">Only what you have seen${who}: your moves, the narration, your ledger and the clock. Hover for numbers; click a turn to read it.</p>`
    + tiles(S) + chartLearned(S, A) + chartFinds(S, A) + chartPeople(S, A) + chartTime(S, A) + chartTimeTotal(S, A) + chartWords(S, A) + chartStyle(S, A)
    + wordCloud(S) + statsTable(S) + (data.view === 'gm' ? gmStats(S, A) : '');
}

statsEl.addEventListener('mousemove', e => {
  const t = e.target.closest('[data-tip]');
  if (!t) { tipEl.hidden = true; return; }
  tipEl.textContent = t.dataset.tip; tipEl.hidden = false;
  const r = tipEl.getBoundingClientRect();
  tipEl.style.left = Math.min(innerWidth - r.width - 8, e.clientX + 14) + 'px';
  tipEl.style.top = (e.clientY + 18 + r.height > innerHeight ? e.clientY - r.height - 10 : e.clientY + 18) + 'px';
});
statsEl.addEventListener('mouseleave', () => { tipEl.hidden = true; });
statsEl.addEventListener('click', e => {
  const c = e.target.closest('[data-cloud]');
  if (c) { cloudSrc = c.dataset.cloud; renderStats(true); return; }
  const t = e.target.closest('[data-turn]');
  if (!t) return;
  tipEl.hidden = true;
  if (storyMode !== 'full') setStoryMode('full');
  setView('story');
  toEntry(document.getElementById('turn-' + t.dataset.turn));
});

// ---------- GM analytics (Stats tab, GM view only; K-30, K-45) ----------
// From gm.json only: history (likelihood, slack, clues, scene), director (band, beats), threads and clues. None of it
// is in a player snapshot, so it never reaches a published page. Same turn axis as the player charts above, so a
// column lines up down the whole page; click a turn to read it.
const idxOf = (ix, T, t) => ix.has(t) ? ix.get(t) : (() => { const i = T.findIndex(x => x >= t); return i < 0 ? T.length - 1 : i; })();
const clip = (s, n) => s.length > n ? s.slice(0, n - 1) + '…' : s;
const tickRange = (lo, hi) => {
  const step = [1, 2, 5, 10, 20, 25, 50, 100, 200, 250, 500, 1000].find(s => (hi - lo) / s <= 5) || Math.ceil((hi - lo) / 5);
  const a = Math.floor(lo / step) * step, b = Math.ceil(hi / step) * step;
  return Array.from({ length: Math.round((b - a) / step) + 1 }, (_, i) => a + i * step);
};
const endingName = id => (data.paths || []).find(e => e.id === id)?.name || id;
const lvClass = rank => rank < 0 ? 'cell0' : 'seq' + Math.round(rank * 4 / (LIKELY.length - 1));

function gmStats(S, A) {
  const ix = new Map(S.T.map((t, i) => [t, i]));
  const hist = (data.history || []).filter(h => h.turn !== undefined);
  return `<section class="gm-stats"><h2>GM analytics <span class="gm-tag">GM</span></h2>`
    + `<p class="muted small">Spoilers. Built from the history, the director's file, the threads and the clues, not from what ${esc(nameOf(pid))} saw. Never in a player view.</p>`
    + gmTension(S, A, ix) + gmLikelihood(S, A, ix, hist) + gmThreads(S, A, ix) + gmClues(S, A, ix, hist) + gmScene(S, A, ix, hist) + gmCost(S, A, ix) + '</section>';
}

// Slack on the followed path against the director's band (shaded floor to ceiling), with every beat below it as a
// line from the turn it was written to the turn it was used, declined or withdrawn (or its `by`), and the runs.
function gmTension(S, A, ix) {
  const dir = data.director || { band: [], beats: [], runs: [] };
  const pts = dir.band.filter(b => b.slack != null && ix.has(b.turn)).map(b => ({ ...b, i: ix.get(b.turn) }));
  if (!pts.length) return '';
  const H = 180, T0 = 16, B = 8, y0 = H - B;
  const ticks = tickRange(Math.min(0, ...pts.flatMap(b => [b.slack, b.floor])), Math.max(1, ...pts.flatMap(b => [b.slack, b.ceiling])));
  const lo = ticks[0], hi = ticks[ticks.length - 1], y = v => y0 - (v - lo) / (hi - lo) * (y0 - T0);
  let svg = yGrid(A, ticks, y);
  svg += `<path class="band" d="M${pts.map(p => `${A.x(p.i)},${y(p.ceiling)}`).join('L')}L${[...pts].reverse().map(p => `${A.x(p.i)},${y(p.floor)}`).join('L')}Z"/>`;
  if (lo < 0) svg += `<line class="zero" x1="${A.L}" x2="${A.W - A.R}" y1="${y(0)}" y2="${y(0)}"/>`;
  svg += `<path d="${pts.map((p, j) => `${j ? 'L' : 'M'}${A.x(p.i).toFixed(1)},${y(p.slack).toFixed(1)}`).join('')}" fill="none" stroke="var(--s1)" stroke-width="2" stroke-linejoin="round"/>`;
  pts.forEach((p, j) => {
    if (j === 0 || p.path !== pts[j - 1].path)   // the followed path changed: name it
      svg += `<line x1="${A.x(p.i)}" x2="${A.x(p.i)}" y1="${T0 - 4}" y2="${y0}" class="grid"/><text x="${A.x(p.i) + 3}" y="${T0 - 6}" class="axis">${esc(endingName(p.path))}</text>`;
    const where = p.slack > p.ceiling ? 'above the band' : p.slack < p.floor ? 'below the band' : 'in the band';
    svg += hitCol(A, p.i, T0, y0, `${turnName(p.turn)}: slack ${p.slack > 0 ? '+' : ''}${p.slack} on ${endingName(p.path)}, band ${p.floor} to ${p.ceiling} (${where})`, p.turn);
  });
  // runs and beats lane
  const rh = 14, beats = dir.beats || [], last = S.T.length - 1;
  const lane = 6 + (1 + beats.length) * rh + 22;
  let low = `<text x="${A.L - 8}" y="${6 + rh / 2 + 4}" class="axis lbl" text-anchor="end">Runs · ${dir.runs.length}</text>`;
  (dir.runs || []).forEach(r => {
    if (!ix.has(r.turn)) return;
    low += `<rect x="${A.x(ix.get(r.turn)) - 3}" y="${6 + 2}" width="6" height="${rh - 4}" rx="1" fill="${r.why === 'push' ? 'var(--s2)' : 'var(--muted)'}" data-turn="${r.turn}" data-tip="${esc(`${turnName(r.turn)}: director ran (${r.why}), slack ${r.slack} against ceiling ${r.ceiling}`)}"/>`;
  });
  const mark = { used: 'var(--s3)', declined: 'var(--s2)', withdrawn: 'var(--muted)', heralded: 'var(--s1)', open: 'var(--s1)' };
  beats.forEach((b, k) => {
    const yy = 6 + (k + 1) * rh + rh / 2, end = b.used ?? b.declined ?? b.withdrawn ?? b.by;
    const i0 = idxOf(ix, S.T, b.turn), i1 = Math.min(last, idxOf(ix, S.T, end));
    const tip = `${b.id} (${b.kind}, ${b.lever}): ${b.status}. Written ${turnTag(b.turn)}` + (b.heralded ? `, heralded ${turnTag(b.heralded)}` : '')
      + (b.used ? `, used ${turnTag(b.used)}` : '') + (b.declined ? `, declined ${turnTag(b.declined)}` : '') + (b.withdrawn ? `, withdrawn ${turnTag(b.withdrawn)}` : '')
      + (b.reason ? `. Why: ${b.reason}` : '') + (b.aim ? `. Aim: ${b.aim}` : '') + (b.beat ? `. ${clip(b.beat, 220)}` : '');
    low += `<text x="${A.L - 8}" y="${yy + 4}" class="axis lbl" text-anchor="end">${esc(b.id)} ${esc(b.kind || '')}</text>`
      + `<line x1="${A.x(i0)}" x2="${A.x(i1)}" y1="${yy}" y2="${yy}" stroke="${mark[b.status] || 'var(--muted)'}" stroke-width="2" stroke-opacity=".55"/>`
      + `<circle cx="${A.x(i0)}" cy="${yy}" r="3" fill="var(--page)" stroke="var(--muted)" stroke-width="1.5"/>`;
    if (b.heralded && ix.has(b.heralded)) low += `<circle cx="${A.x(ix.get(b.heralded))}" cy="${yy}" r="3.5" fill="var(--s1)"/>`;
    if (b.status !== 'open' && b.status !== 'heralded') low += `<circle cx="${A.x(i1)}" cy="${yy}" r="5" fill="${mark[b.status]}" class="dot" data-turn="${end}" data-tip="${esc(tip)}"/>`;
    low += `<rect x="${A.x(i0) - 4}" y="${yy - rh / 2}" width="${A.x(i1) - A.x(i0) + 8}" height="${rh}" fill="transparent" data-turn="${b.turn}" data-tip="${esc(tip)}"/>`;
  });
  low += A.labels(lane - 6);
  const sub = `Slack in game minutes on the path the player is on (the ending rated most likely), against the director's band (shaded). Below: the director's runs, then ${dir.on ? 'each beat from the turn it was written (hollow), through its herald (blue), to its outcome' : 'no beats: the director is off in this game'}.`;
  return `<figure class="stat"><figcaption><h3>Tension and the director</h3><p class="muted">${sub}</p>`
    + legend([['Slack', 'var(--s1)'], ['Band', 'var(--q3)'], ['Used', 'var(--s3)'], ['Declined', 'var(--s2)'], ['Withdrawn', 'var(--muted)']]) + '</figcaption>'
    + `<div class="chart-scroll"><svg class="stat-chart" viewBox="0 0 ${A.W} ${H}" style="--w:${A.W}px" role="img" aria-label="Slack against the director's band">${svg}</svg></div>`
    + `<div class="chart-scroll"><svg class="stat-chart" viewBox="0 0 ${A.W} ${lane}" style="--w:${A.W}px" role="img" aria-label="Director beats">${low}</svg></div></figure>`;
}

// The narrator's likelihood for each ending, each turn, as a heatmap (free turns have none: left blank).
function gmLikelihood(S, A, ix, hist) {
  const ends = data.paths || [];
  if (!ends.length || !hist.some(h => h.likelihood)) return '';
  const ch = 18, gap = 2, H = 4 + ends.length * (ch + gap) + 22;
  const byTurn = new Map(hist.map(h => [h.turn, h]));
  let svg = '';
  ends.forEach((e, k) => {
    const yy = 4 + k * (ch + gap);
    svg += `<text x="${A.L - 8}" y="${yy + ch / 2 + 4}" class="axis lbl" text-anchor="end">${esc(clip(e.name, 16))}</text>`;
    S.T.forEach((t, i) => {
      const h = byTurn.get(t), v = h?.likelihood?.[e.id], r = LIKELY.indexOf(v), m = h?.endings?.[e.id] || {};
      const tip = `${e.name}, ${turnName(t)}: ${v || 'no judgment (free turn or opening)'}` + (m.total ? `, ${m.done}/${m.total} steps` : '') + (m.slack_time != null ? `, slack ${m.slack_time} min` : '');
      svg += `<rect x="${A.x(i) - (A.cw - gap) / 2}" y="${yy}" width="${A.cw - gap}" height="${ch}" rx="3" class="${lvClass(r)}" data-turn="${t}" data-tip="${esc(tip)}"/>`;
    });
  });
  svg += A.labels(H - 6);
  const key = `<span class="seq-key">very low ${[0, 1, 2, 3, 4].map(s => `<i class="seq${s}"></i>`).join('')} very high</span>`;
  return figure('Where the story turned', 'The narrator\'s likelihood for each ending after each turn. A colour change is a turning point.', svg, A.W, H, key);
}

// Thread timeline (K-30): open threads over time, then one row per thread from the turn it opened to the turn it
// closed (still open: to the right edge, lighter). Diamonds: director beats whose `ties` name the thread.
function gmThreads(S, A, ix) {
  const th = [...(data.threads || [])].sort((a, b) => a.open - b.open || (a.close ?? 1e9) - (b.close ?? 1e9));
  if (!th.length) return '';
  const counts = S.T.map(t => th.filter(x => x.open <= t && (x.close == null || x.close > t)).length);
  const H1 = 90, T0 = 8, y0 = H1 - 4;
  const ticks = niceTicks(Math.max(1, ...counts)), y = v => y0 - v / ticks[ticks.length - 1] * (y0 - T0);
  let top = yGrid(A, ticks, y);
  top += `<path d="${counts.map((c, i) => `${i ? 'L' : 'M'}${A.x(i) - A.cw / 2},${y(c)}H${A.x(i) + A.cw / 2}`).join('')}" fill="none" stroke="var(--s1)" stroke-width="2"/>`;
  counts.forEach((c, i) => { top += hitCol(A, i, T0, y0, `${turnName(S.T[i])}: ${c} open thread${c === 1 ? '' : 's'}`, S.T[i]); });
  const rh = 15, H2 = th.length * rh + 24, right = A.W - A.R, CHW = 5.6;
  const beatFill = { used: 'var(--s3)', declined: 'var(--s2)', withdrawn: 'var(--muted)' };
  let rows = '';
  th.forEach((x, k) => {
    const yy = k * rh + 2, i0 = idxOf(ix, S.T, x.open);
    const x0 = A.x(i0) - A.cw / 2 + 1, x1 = x.close == null ? right : A.x(idxOf(ix, S.T, x.close));
    const tip = `${x.text} · opened ${turnName(x.open)}` + (x.close == null ? ', still open' : `, closed ${turnName(x.close)}`)
      + (x.beats.length ? ` · revived by ${x.beats.map(b => `${b.id} (${b.status})`).join(', ')}` : '');
    rows += `<rect x="${A.L}" y="${yy}" width="${right - A.L}" height="${rh}" class="hit" fill="transparent" data-turn="${x.open}" data-tip="${esc(tip)}"/>`
      + `<rect x="${x0}" y="${yy + 3}" width="${Math.max(4, x1 - x0)}" height="${rh - 6}" rx="3" class="${x.close == null ? 'bar-open' : 'bar-closed'}" pointer-events="none"/>`;
    const label = clip(x.text, 56), w = label.length * CHW;
    const bxs = x.beats.map(b => A.x(idxOf(ix, S.T, b.used ?? b.turn)));       // keep labels clear of the diamonds
    const after = Math.max(x1, ...bxs.map(v => v + 6)), before = Math.min(x0, ...bxs.map(v => v - 6));
    const lx = right - after > w + 6 ? after + 5 : before - A.L > w + 6 ? before - 5 : null;
    rows += `<text x="${lx ?? x0 + 4}" y="${yy + rh / 2 + 3.5}" class="tlbl" text-anchor="${lx !== null && lx <= x0 ? 'end' : 'start'}" pointer-events="none">${esc(label)}</text>`;
    x.beats.forEach(b => {
      if (!ix.has(b.turn) && b.turn > S.T[S.T.length - 1]) return;
      const bx = A.x(idxOf(ix, S.T, b.used ?? b.turn));
      rows += `<rect x="${bx - 4}" y="${yy + rh / 2 - 4}" width="8" height="8" transform="rotate(45 ${bx} ${yy + rh / 2})" fill="${beatFill[b.status] || 'var(--s1)'}" class="dot" data-turn="${b.used ?? b.turn}" data-tip="${esc(`${b.id} (${b.kind}) ties this thread: ${b.status}`)}"/>`;
    });
  });
  rows += `<text x="${A.L - 8}" y="12" class="axis lbl" text-anchor="end">${th.length} threads</text>` + A.labels(H2 - 6);
  const open = th.filter(x => x.close == null).length;
  return `<figure class="stat"><figcaption><h3>Threads</h3><p class="muted">Open threads after each turn (top), and each thread from the turn it opened to the turn it closed. ${open} still open; light bars run to the end. Diamonds: director beats tied to the thread.</p></figcaption>`
    + `<div class="chart-scroll"><svg class="stat-chart" viewBox="0 0 ${A.W} ${H1}" style="--w:${A.W}px" role="img" aria-label="Open threads per turn">${top}</svg></div>`
    + `<div class="chart-scroll"><svg class="stat-chart" viewBox="0 0 ${A.W} ${H2}" style="--w:${A.W}px" role="img" aria-label="Thread timeline">${rows}</svg></div></figure>`;
}

// Clue funnel: how far each clue got (its best level), then one row per clue with its level on every turn it came up.
const CLUE_LV = ['shown', 'noticed', 'named', 'acknowledged'];
function gmClues(S, A, ix, hist) {
  const cl = data.debrief?.clues || [];
  if (!cl.length) return '';
  const stages = [['never shown', c => !c.best], ['shown only', c => c.best === 'shown'], ['noticed', c => c.best === 'noticed'],
    ['named', c => c.best === 'named'], ['acknowledged', c => c.best === 'acknowledged'], ['in the briefing', c => c.best === 'given']];
  const n = stages.map(([l, f]) => [l, cl.filter(f)]);
  const max = Math.max(1, ...n.map(([, a]) => a.length)), bw = A.W - A.L - A.R - 30;
  let funnel = '';
  n.forEach(([l, a], k) => {
    const yy = k * 20 + 2, w = a.length / max * bw;
    funnel += `<text x="${A.L - 8}" y="${yy + 13}" class="axis lbl" text-anchor="end">${l}</text>`
      + (a.length ? `<rect x="${A.L}" y="${yy + 3}" width="${Math.max(2, w)}" height="14" rx="3" class="${k === 0 ? 'cell0' : 'seq' + Math.min(4, k)}" data-tip="${esc(`${l}: ${a.map(c => c.id).join(', ')}`)}"/>` : '')
      + `<text x="${A.L + w + 6}" y="${yy + 13}" class="axis">${a.length}</text>`;
  });
  const order = [...cl].sort((a, b) => (a.first ?? 1e9) - (b.first ?? 1e9));
  const ch = 13, gap = 2, H = order.length * (ch + gap) + 22;
  let strip = '';
  order.forEach((c, k) => {
    const yy = k * (ch + gap);
    strip += `<text x="${A.L - 8}" y="${yy + ch / 2 + 4}" class="axis lbl" text-anchor="end" data-tip="${esc(`${c.tell} → ${c.steps.join('; ')}`)}">${esc(clip(c.id, 17))}</text>`;
    if (c.opening && ix.has(0)) strip += `<rect x="${A.x(ix.get(0)) - (A.cw - gap) / 2}" y="${yy}" width="${A.cw - gap}" height="${ch}" rx="2" class="seq4" data-turn="0" data-tip="${esc(`${c.id}: given in the briefing. ${c.tell}`)}"/>`;
    hist.forEach(h => {
      const lv = h.clues?.[c.id];
      if (!lv || !ix.has(h.turn)) return;
      strip += `<rect x="${A.x(ix.get(h.turn)) - (A.cw - gap) / 2}" y="${yy}" width="${A.cw - gap}" height="${ch}" rx="2" class="seq${CLUE_LV.indexOf(lv) + 1}" data-turn="${h.turn}" data-tip="${esc(`${c.id}, ${turnName(h.turn)}: ${lv}. ${c.tell}`)}"/>`;
    });
    if (!c.best) strip += `<text x="${A.L + 6}" y="${yy + ch / 2 + 4}" class="axis">never shown</text>`;
  });
  strip += A.labels(H - 6);
  const key = `<span class="seq-key">${CLUE_LV.map((l, i) => `<i class="seq${i + 1}"></i> ${l} `).join('')}</span>`;
  return `<figure class="stat"><figcaption><h3>Clues</h3><p class="muted">How far each clue got (its best level), then each clue's level on every turn it came up. A clue that keeps being shown and never noticed is a tell that doesn't read.</p>${key}</figcaption>`
    + `<div class="chart-scroll"><svg class="stat-chart" viewBox="0 0 ${A.W} ${n.length * 20 + 4}" style="--w:${A.W}px" role="img" aria-label="Clue funnel">${funnel}</svg></div>`
    + `<div class="chart-scroll"><svg class="stat-chart" viewBox="0 0 ${A.W} ${H}" style="--w:${A.W}px" role="img" aria-label="Clues by turn">${strip}</svg></div></figure>`;
}

// NPC co-presence: who was at the player's location at the end of each turn (history `scene`, living NPCs).
function gmScene(S, A, ix, hist) {
  const rows = new Map();
  hist.forEach(h => (h.scene?.[pid] || []).forEach(id => {
    if (!ix.has(h.turn)) return;
    (rows.get(id) || rows.set(id, new Set()).get(id)).add(h.turn);
  }));
  if (!rows.size) return '';
  const list = [...rows].map(([id, set]) => ({ id, set, first: Math.min(...set) })).sort((a, b) => a.first - b.first || b.set.size - a.set.size);
  const timed = hist.filter(h => ix.has(h.turn)).length;
  const ch = 16, gap = 2, H = list.length * (ch + gap) + 22;
  let svg = '';
  list.forEach((r, k) => {
    const yy = k * (ch + gap);
    svg += `<text x="${A.L - 8}" y="${yy + ch / 2 + 4}" class="axis lbl" text-anchor="end">${esc(clip(nameOf(r.id).split(' ').slice(-1)[0], 12))} · ${r.set.size}</text>`;
    S.T.forEach((t, i) => {
      const on = r.set.has(t);
      svg += `<rect x="${A.x(i) - (A.cw - gap) / 2}" y="${yy}" width="${A.cw - gap}" height="${ch}" rx="3" class="${on ? 'seq3' : 'cell0'}" data-turn="${t}" data-tip="${esc(`${nameOf(r.id)}, ${turnName(t)}: ${on ? 'with' : 'not with'} ${nameOf(pid)}`)}"/>`;
    });
  });
  svg += A.labels(H - 6);
  return figure('Who was with the player', `NPCs at ${esc(nameOf(pid))}'s location at the end of each turn (${timed} recorded turns). Someone met mid-turn and gone by its end doesn't show (Scorecard M6).`, svg, A.W, H);
}

// ---------- Context and cost (GM view; K-52) ----------
// From gm.json `cost` (Tools/engine/cost.py): per turn, the narrator's context and tokens from the session logs, each
// agent's tokens, the size of each brief section and of the files that grow. Tokens are the API's own counts; brief
// and file sizes are characters / 4. Series keep fixed slots: narrator 1, reader 2, minds 3, the rest 4.
const fmtK = n => n >= 1e6 ? `${+(n / 1e6).toFixed(1)}M` : n >= 1e3 ? `${+(n / 1e3).toFixed(n < 1e4 ? 1 : 0)}k` : fmtN(Math.round(n));
const COST_AGENTS = [['narrator', 'Narrator', 'var(--s1)'], ['reader', 'Second reader', 'var(--s2)'], ['minds', 'NPC minds', 'var(--s3)'], ['rest', 'Director and other', 'var(--s4)']];
const agentOf = k => ['reader', 'minds'].includes(k) ? k : 'rest';
const BRIEF_GROUPS = [['state', 'State and plans', 'var(--s1)'], ['pencil', 'Pencil and beats', 'var(--s2)'], ['ink', 'Ink', 'var(--s3)'], ['minds', 'Minds', 'var(--s4)']];
const briefGroup = sec => /^minds/i.test(sec) ? 'minds' : /pencil|director/i.test(sec) ? 'pencil' : /ink/i.test(sec) ? 'ink' : 'state';
const GROWING = [['ledger.md', 'Ledger'], ['history.yaml', 'History'], ['minds.yaml', 'Minds'], ['story-so-far.md', 'Story so far']];

function costIn(r) {
  const out = { narrator: r.narrator?.input || 0, reader: 0, minds: 0, rest: 0 };
  Object.entries(r.agents || {}).forEach(([k, v]) => { out[agentOf(k)] += v.input || 0; });
  return out;
}

function gmCost(S, A, ix) {
  const rows = (data.cost || []).filter(r => ix.has(r.turn));
  if (!rows.length) return '';
  return `<h2>Context and cost</h2><p class="muted small">What the narrator and its agents read each turn, from the session logs (Tools/engine/cost.py; recorded at every apply). Every model call re-reads the whole context, so a long session costs more each turn.</p>`
    + costTiles(rows) + costContext(A, ix, rows) + costAgents(A, ix, rows) + costBrief(A, ix, rows) + costFiles(A, ix, rows) + costQuality(A, ix, rows);
}

function costTiles(rows) {
  const tile = (label, value, sub) => `<div class="tile"><div class="t-label">${label}</div><div class="t-value">${value}</div><div class="t-sub muted">${sub}</div></div>`;
  const nr = rows.filter(r => r.narrator?.ctx);
  const tot = rows.reduce((a, r) => a + Object.values(costIn(r)).reduce((x, y) => x + y, 0), 0);
  const cached = rows.reduce((a, r) => a + (r.narrator?.cache_read || 0) + Object.values(r.agents || {}).reduce((x, v) => x + (v.cache_read || 0), 0), 0);
  const steps = nr.slice(1).map((r, j) => r.narrator.new_session || r.narrator.session !== nr[j].narrator.session ? null : r.narrator.ctx - nr[j].narrator.ctx).filter(v => v !== null);
  const growth = steps.length ? steps.reduce((a, b) => a + b, 0) / steps.length : null;
  const sessions = new Set(nr.map(r => r.narrator.session)).size;
  const runs = rows.reduce((a, r) => a + Object.values(r.agents || {}).reduce((x, v) => x + (v.runs || 0), 0), 0);
  const last = nr[nr.length - 1];
  return '<div class="tiles">'
    + (last ? tile('Narrator context', fmtK(last.narrator.ctx), `at ${turnTag(last.turn)} · peak ${fmtK(Math.max(...nr.map(r => r.narrator.ctx)))}`) : '')
    + (growth !== null ? tile('Growth per turn', `+${fmtK(growth)}`, 'tokens, within a session') : '')
    + tile('Tokens read', fmtK(tot), `${tot ? Math.round(cached / tot * 100) : 0}% from cache · ${fmtK(tot / rows.length)} a turn`)
    + tile('Sessions · agent runs', `${sessions} · ${runs}`, `${nr.length} turns with narrator logs`)
    + '</div>';
}

// A divider before each turn a fresh narrator session applied; labelled where the label has room before the next one.
function sessionLines(A, idx, T0, y0) {
  const xs = idx.map(i => A.x(i) - A.cw / 2);
  return xs.map((xx, k) => `<line x1="${xx}" x2="${xx}" y1="${T0 - 8}" y2="${y0}" class="grid"/>`
    + ((xs[k + 1] ?? Infinity) - xx >= 74 ? `<text x="${xx + 3}" y="${T0 - 10}" class="axis">new session</text>` : '')).join('');
}

function costContext(A, ix, rows) {
  const pts = rows.filter(r => r.narrator?.ctx).map(r => ({ r, i: ix.get(r.turn), v: r.narrator.ctx }));
  if (!pts.length) return '';
  const H = 180, T0 = 18, B = 22, y0 = H - B;
  const ticks = niceTicks(Math.max(1, ...pts.map(p => p.v / 1000))), y = v => y0 - v / 1000 / ticks[ticks.length - 1] * (y0 - T0);
  let svg = yGrid(A, ticks, v => y0 - v / ticks[ticks.length - 1] * (y0 - T0), v => `${fmtN(v)}k`);
  svg += sessionLines(A, pts.filter((p, j) => !j || p.r.narrator.new_session || p.r.narrator.session !== pts[j - 1].r.narrator.session).map(p => p.i), T0 + 2, y0);
  const d = pts.map((p, j) => `${j && !p.r.narrator.new_session && p.r.narrator.session === pts[j - 1].r.narrator.session ? 'L' : 'M'}${A.x(p.i).toFixed(1)},${y(p.v).toFixed(1)}`).join('');
  svg += `<path d="${d}" fill="none" stroke="var(--s1)" stroke-width="2" stroke-linejoin="round" stroke-linecap="round"/>`;
  pts.forEach(p => {
    const n = p.r.narrator;
    svg += hitCol(A, p.i, T0, y0, `${turnName(p.r.turn)}: ${fmtN(n.ctx)} tokens in context when the turn was applied · session ${n.session} · ${n.calls} calls this turn, ${fmtK(n.input)} tokens read (${n.input ? Math.round(n.cache_read / n.input * 100) : 0}% from cache), ${fmtK(n.output)} written · ${n.model}`, p.r.turn);
  });
  const last = pts[pts.length - 1];
  svg += `<circle cx="${A.x(last.i)}" cy="${y(last.v)}" r="4" fill="var(--s1)" class="dot" data-turn="${last.r.turn}" data-tip="${esc(`${turnName(last.r.turn)}: ${fmtN(last.v)} tokens`)}"/>`
    + `<text x="${A.x(last.i) - 8}" y="${y(last.v) - 4}" class="axis lbl" text-anchor="end">${fmtK(last.v)}</text>`;
  svg += A.labels(H - 6);
  return figure('Narrator context', 'Tokens in the narrator\'s context when it applied each turn. Each call re-reads all of it; a new session starts small again (turn.md "Compaction": a fresh narrator every 10 turns).', svg, A.W, H);
}

function costAgents(A, ix, rows) {
  const vals = rows.map(r => ({ r, i: ix.get(r.turn), v: costIn(r) }));
  const max = Math.max(1, ...vals.map(x => Object.values(x.v).reduce((a, b) => a + b, 0)));
  if (max <= 1) return '';
  const H = 170, T0 = 10, B = 22, y0 = H - B;
  const ticks = niceTicks(max / 1000), top = ticks[ticks.length - 1] * 1000, y = v => y0 - v / top * (y0 - T0);
  let svg = yGrid(A, ticks, v => y0 - v / ticks[ticks.length - 1] * (y0 - T0), v => v >= 1000 ? `${fmtN(v / 1000)}M` : `${fmtN(v)}k`);
  vals.forEach(({ r, i, v }) => {
    let base = 0;
    const segs = COST_AGENTS.filter(([k]) => v[k]);
    segs.forEach(([k, , color], j) => {
      const t = y(base + v[k]), b = y(base) - (base ? 2 : 0);
      svg += `<path d="${colPath(A.x(i), A.bw, b, t, j === segs.length - 1 ? 4 : 0)}" fill="${color}"/>`;
      base += v[k];
    });
    const parts = [`narrator ${fmtK(v.narrator)}${r.narrator ? ` (${r.narrator.calls} calls)` : ''}`]
      .concat(Object.entries(r.agents || {}).map(([k, a]) => `${k} ${fmtK(a.input)} (${a.runs} run${a.runs === 1 ? '' : 's'}, peak ${fmtK(a.peak)}, ${a.model})`));
    svg += hitCol(A, i, T0, y0, `${turnName(r.turn)}: ${fmtK(base)} tokens read · ${parts.join(' · ')}`, r.turn);
  });
  svg += A.labels(H - 6);
  return figure('Tokens read each turn, by agent', 'Input tokens over every call of the turn (fresh, cache write and cache read; cache reads cost about a tenth). The reader counts toward the turn it checked; the director and minds toward the turn they ran after.',
    svg, A.W, H, legend(COST_AGENTS.map(([, n, c]) => [n, c])));
}

function costBrief(A, ix, rows) {
  const vals = rows.filter(r => r.brief).map(r => {
    const g = { state: 0, pencil: 0, ink: 0, minds: 0 };
    Object.entries(r.brief).forEach(([sec, n]) => { g[briefGroup(sec)] += n / 4; });
    return { r, i: ix.get(r.turn), g };
  });
  if (!vals.length) return '';
  const H = 150, T0 = 10, B = 22, y0 = H - B;
  const ticks = niceTicks(Math.max(1, ...vals.map(x => Object.values(x.g).reduce((a, b) => a + b, 0)))), y = v => y0 - v / ticks[ticks.length - 1] * (y0 - T0);
  let svg = yGrid(A, ticks, y);
  vals.forEach(({ r, i, g }) => {
    let base = 0;
    const segs = BRIEF_GROUPS.filter(([k]) => g[k] >= 1);
    segs.forEach(([k, , color], j) => {
      const t = y(base + g[k]), b = y(base) - (base ? 2 : 0);
      svg += `<path d="${colPath(A.x(i), A.bw, b, t, j === segs.length - 1 ? 4 : 0)}" fill="${color}"/>`;
      base += g[k];
    });
    const secs = Object.entries(r.brief).sort((a, b) => b[1] - a[1]).map(([sec, n]) => `${sec} ${fmtK(n / 4)}`);
    svg += hitCol(A, i, T0, y0, `${turnName(r.turn)}: brief ≈${fmtK(base)} tokens · ${secs.join(' · ')}`, r.turn);
  });
  svg += A.labels(H - 6);
  return figure('What the brief is made of', 'apply.py --brief as the game stood after each turn, in tokens (characters / 4). It should follow the scene, not the length of the game. Turns before the record began are replayed (cost.py --backfill); their pencil is today\'s.',
    svg, A.W, H, legend(BRIEF_GROUPS.map(([, n, c]) => [n, c])));
}

function costFiles(A, ix, rows) {
  const series = GROWING.map(([f, n], k) => [f, n, `var(--s${k + 1})`]).filter(([f]) => rows.some(r => r.files?.[f]));
  if (!series.length) return '';
  const H = 156, T0 = 18, B = 22, y0 = H - B;
  const max = Math.max(1, ...rows.flatMap(r => series.map(([f]) => (r.files?.[f] || 0) / 4)));
  const ticks = niceTicks(max / 1000), top = ticks[ticks.length - 1] * 1000, y = v => y0 - v / top * (y0 - T0);
  let svg = yGrid(A, ticks, v => y0 - v / ticks[ticks.length - 1] * (y0 - T0), v => `${fmtN(v)}k`);
  const ends = [];
  series.forEach(([f, n, color]) => {
    const pts = rows.filter(r => r.files?.[f]).map(r => ({ i: ix.get(r.turn), v: r.files[f] / 4, t: r.turn }));
    if (!pts.length) return;
    svg += `<path d="${pts.map((p, j) => `${j ? 'L' : 'M'}${A.x(p.i).toFixed(1)},${y(p.v).toFixed(1)}`).join('')}" fill="none" stroke="${color}" stroke-width="2" stroke-linejoin="round"/>`;
    const last = pts[pts.length - 1];
    ends.push({ n, x: A.x(last.i) - 6, y: y(last.v) });
  });
  // End labels: the top line's above it, the rest below theirs, pushed apart where they would touch.
  ends.sort((a, b) => a.y - b.y).forEach((e, k) => {
    e.ly = k === 0 ? e.y - 6 : Math.max(e.y + 14, ends[k - 1].ly + 13);
    svg += `<text x="${e.x}" y="${e.ly}" class="axis lbl" text-anchor="end">${e.n}</text>`;
  });
  rows.forEach(r => {
    if (!r.files) return;
    const tip = series.filter(([f]) => r.files[f]).map(([f, n]) => `${n} ≈${fmtK(r.files[f] / 4)}`).join(' · ');
    if (tip) svg += hitCol(A, ix.get(r.turn), T0, y0, `${turnName(r.turn)}: ${tip} tokens`, r.turn);
  });
  svg += A.labels(H - 6);
  return figure('Files that grow with the game', 'Their size in tokens (characters / 4). They cost the narrator only when read in full: at the start of a session, or on demand; the brief takes only what the scene needs.',
    svg, A.W, H, series.length > 1 ? legend(series.map(([, n, c]) => [n, c])) : '');
}

// Quality by turn (K-62): what the second reader and the tracker found in each draft, by kind, and whether the narrator
// took or rejected each finding (filled or hollow). Session starts are marked, and a table sets the findings against how
// far into its session the narrator was: if quality falls as context grows, later turns of a session should find more.
const READER_GROUPS = [['continuity', 'Continuity', 'var(--s1)', ['continuity']], ['know', 'What the character can know', 'var(--s2)', ['perception', 'leak']],
  ['voice', 'Agency and dialogue', 'var(--s3)', ['agency', 'dialogue']], ['summary', 'Summary', 'var(--s4)', ['summary']]];
const TRACKER_GROUPS = [['all', 'Tracker finding', 'var(--s1)', null]];
const groupOf = (groups, kind) => (groups.find(g => !g[3] || g[3].includes(kind)) || groups[groups.length - 1])[0];

// Each session's turns in order: 1 for the first turn a fresh narrator applied.
function sessionPos(rows) {
  const pos = new Map();
  let prev = null, n = 0;
  rows.forEach(r => {
    const s = r.narrator?.session;
    if (!s) return;
    n = r.narrator.new_session || s !== prev ? 1 : n + 1;
    prev = s;
    pos.set(r.turn, n);
  });
  return pos;
}

function findingsChart(A, ix, rows, pos, agent, title, sub, groups) {
  const has = rows.filter(r => r.quality?.[agent]);
  if (!has.length) return '';
  const H = 170, T0 = 22, B = 22, y0 = H - B;
  const max = Math.max(1, ...has.map(r => r.quality[agent].length));
  const ticks = niceTicks(max), top = ticks[ticks.length - 1], y = v => y0 - v / top * (y0 - T0);
  let svg = yGrid(A, ticks, y);
  svg += sessionLines(A, rows.filter(r => pos.get(r.turn) === 1 && ix.has(r.turn)).map(r => ix.get(r.turn)), T0, y0);
  const order = { taken: 0, null: 1, rejected: 2 };
  has.forEach(r => {
    const i = ix.get(r.turn), f = r.quality[agent];
    const sorted = [...f].sort((a, b) => groups.findIndex(g => g[0] === groupOf(groups, a.kind)) - groups.findIndex(g => g[0] === groupOf(groups, b.kind))
      || order[a.verdict] - order[b.verdict]);
    const step = (y0 - y(1));
    sorted.forEach((x, k) => {
      const color = groups.find(g => g[0] === groupOf(groups, x.kind))[2];
      const b = y0 - k * step - (k ? 2 : 0), tp = y0 - (k + 1) * step, last = k === sorted.length - 1;
      const d = colPath(A.x(i), A.bw, b, tp, last ? 4 : 0);
      svg += x.verdict === 'rejected'
        ? `<path d="${colPath(A.x(i), A.bw - 2, b - 1, tp + 1, last ? 3 : 0)}" fill="none" stroke="${color}" stroke-width="2"/>`
        : `<path d="${d}" fill="${color}"${x.verdict ? '' : ' fill-opacity="0.4"'}/>`;
    });
    const by = groups.map(([g, n]) => {
      const mine = f.filter(x => groupOf(groups, x.kind) === g);
      if (!mine.length) return '';
      const tk = mine.filter(x => x.verdict === 'taken').length, rj = mine.filter(x => x.verdict === 'rejected').length;
      return `${n.toLowerCase()} ${mine.length}` + (tk || rj ? ` (${[tk && `${tk} taken`, rj && `${rj} rejected`].filter(Boolean).join(', ')})` : '');
    }).filter(Boolean);
    const mf = f.filter(x => x.level === 'must-fix').length;
    const tip = `${turnName(r.turn)}: ${f.length ? `${f.length} finding${f.length === 1 ? '' : 's'}, ${mf} must-fix · ${by.join(' · ')}` : 'clean'}`
      + (pos.has(r.turn) ? ` · turn ${pos.get(r.turn)} of its session, ${fmtK(r.narrator.ctx)} tokens in context` : '')
      + (f.some(x => !x.verdict) ? ' · not marked taken or rejected' : '');
    svg += hitCol(A, i, T0, y0, tip, r.turn);
  });
  svg += A.labels(H - 6);
  const ring = c => `<span><span class="swatch" style="background:transparent;box-shadow:inset 0 0 0 2px ${c}"></span>Rejected</span>`;
  const leg = `<div class="chart-legend">${groups.map(([, n, c]) => `<span><span class="swatch" style="background:${c}"></span>${esc(n)}</span>`).join('')}`
    + `${ring('var(--muted)')}</div>`;
  return figure(title, sub, svg, A.W, H, leg);
}

function sessionTable(rows, pos) {
  const read = rows.filter(r => r.quality?.reader && pos.has(r.turn));
  if (!read.length) return '';
  const bucket = n => Math.min(n, 4), label = ['', '1st', '2nd', '3rd', '4th or later'];
  const per = (n, d) => d ? (n / d).toFixed(1) : '–';
  const out = [1, 2, 3, 4].map(b => {
    const rs = read.filter(r => bucket(pos.get(r.turn)) === b);
    if (!rs.length) return '';
    const f = rs.flatMap(r => r.quality.reader), took = f.filter(x => x.verdict !== 'rejected');
    const tr = rs.filter(r => r.quality.tracker), tf = tr.flatMap(r => r.quality.tracker).filter(x => x.verdict !== 'rejected');
    const ctx = rs.reduce((a, r) => a + r.narrator.ctx, 0) / rs.length;
    return `<tr><td>${label[b]}</td><td>${rs.length}</td><td>${fmtK(ctx)}</td><td>${per(took.length, rs.length)}</td>`
      + `<td>${per(took.filter(x => x.level === 'must-fix').length, rs.length)}</td><td>${per(took.filter(x => x.kind === 'continuity').length, rs.length)}</td>`
      + `<td>${f.length ? Math.round((f.length - took.length) / f.length * 100) + '%' : '–'}</td><td>${tr.length ? per(tf.length, tr.length) : '–'}</td></tr>`;
  }).join('');
  const head = ['Turn of the session', 'Turns', 'Context (mean)', 'Findings taken, a turn', 'Must-fix taken, a turn', 'Continuity taken, a turn', 'Rejected', 'Tracker findings taken, a turn'];
  const few = read.length < 10 ? ` Only ${read.length} turn${read.length === 1 ? '' : 's'} checked: too few to read a trend.` : '';
  return `<figure class="stat"><figcaption><h3>Findings by turn of the session</h3><p class="muted">Means over the turns the second reader checked, grouped by how many turns the narrator's session had applied (1st = a fresh narrator). If quality falls as context grows, the later rows find more, continuity most of all. Findings not marked count as taken; "Rejected" is the share the narrator turned down.${few}</p></figcaption>`
    + `<table class="session-table"><tr>${head.map(h => `<th>${h}</th>`).join('')}</tr>${out}</table></figure>`;
}

function costQuality(A, ix, rows) {
  const pos = sessionPos(rows);
  const body = findingsChart(A, ix, rows, pos, 'reader', "What the second reader found",
    'Findings on each turn\'s draft, by kind: filled if the narrator took it, hollow if it rejected it (faded: the turn predates the marks). A turn the reader skipped has no column.', READER_GROUPS)
    + findingsChart(A, ix, rows, pos, 'tracker', 'What the tracker found',
      'Where the chapter and the summary disagree about who and what ends up where, and tagged clues the chapter doesn\'t show (K-61): filled if taken, hollow if rejected.', TRACKER_GROUPS)
    + sessionTable(rows, pos);
  return body || '<figure class="stat"><figcaption><h3>What the second reader found</h3></figcaption><p class="muted small">No turn has a second-reader report yet.</p></figure>';
}

// ---------- debrief (after the game; I-16, K-44) ----------
// data.debrief is in a player snapshot only once the game has ended (build.py, checked again by publish.py), so a
// player sees this tab only then. The GM view always has it, marked as a preview while the game runs.
const debriefEl = document.getElementById('debrief');
let debriefKey = null;
function renderDebrief(force) {
  if (!data || !data.debrief || (view !== 'debrief' && !force)) return;
  if (loaded === debriefKey && !force) return;
  debriefKey = loaded;
  const D = data.debrief, hT = Math.max(1, D.turns);
  const turnA = t => `<a data-turn="${t}">${t === 0 ? 'the briefing' : 'turn ' + t}</a>`;
  const end = D.ended
    ? `<p class="db-end">${D.ended.reason === 'cap' ? `The game stopped at the turn limit, turn ${D.ended.turn}.` : (D.ended.endings || []).length ? `The game ended at turn ${D.ended.turn}: <b>${esc(D.ended.endings.join(' and '))}</b>.` : `The game ended at turn ${D.ended.turn}, in an outcome no ending names.`}</p>`
    : '';
  // K-54: a player who changed aim is measured against both (Project/Outcomes.md "Changing aim")
  const aims = (D.aims || []).length ? `<p class="db-end">${D.ended && D.ended.reason !== 'cap' ? `Against the briefing's aim: <b>${D.briefing_won ? 'won' : 'lost'}</b>. ` : ''}`
    + D.aims.map(a => `${esc(a.player)} played for their own aim from ${turnA(a.from)}: <b>${esc(a.ending)}</b>${D.ended ? (a.reached ? ', reached' : ', not reached') : ''}.`).join(' ') + '</p>' : '';
  // K-54 step 6: how each question the story asked was answered, and when (answers read from the state each turn)
  const qs = (D.stakes || []).length ? `<h2>How the questions were answered</h2><div class="db-stakes">${D.stakes.map(s =>
    `<div class="db-stake"><div class="q">${esc(s.question)}</div><div class="a"><b>${esc(s.answer)}</b>${s.final ? ' <span class="muted small">for good</span>' : ''}</div>`
    + `<div class="small muted">${s.all_game ? 'all game' : s.changes.map(c => `${esc(c.answer)} from ${turnA(c.turn)}`).join(' → ')}</div>`
    + '</div>').join('')}</div>`
    + ((D.curtains || []).length ? `<ul class="db-curtains small">${D.curtains.map(c => `<li>Curtain at ${turnA(c.turn)}: ${esc(c.why)}${c.soft ? ' (you chose whether to go on)' : ''}</li>`).join('')}</ul>` : '') : '';
  const preview = data.debrief.preview ? '<p class="preview">GM preview: this game hasn\'t ended, so players don\'t see this tab yet.</p>' : '';
  const icon = { met: '✓', open: '○', blocked: '✗' };
  const cards = D.endings.map((e, k) => {
    const color = SERIES[k % SERIES.length];
    const badge = e.reached ? '<span class="db-badge reached">reached</span>' : e.closed ? '<span class="db-badge closed">closed off</span>' : '<span class="db-badge">not reached</span>';
    const steps = e.total ? `<div class="bar"><div style="width:${100 * e.done / e.total}%;background:${color}"></div></div><div class="small">${e.done} of ${e.total} steps done${e.peak_done > e.done ? ` (${e.peak_done} at most)` : ''}</div>` : '';
    const pts = e.likelihood.map(p => ({ t: p.t ?? p.turn, r: LIKELY.indexOf(p.v) })).filter(p => p.r >= 0);
    const spark = pts.length > 1 ? `<svg class="spark" viewBox="0 0 200 34" preserveAspectRatio="none"><polyline stroke="${color}" points="${pts.map(p => `${(p.t / hT * 200).toFixed(1)},${(31 - p.r / (LIKELY.length - 1) * 28).toFixed(1)}`).join(' ')}"/></svg>` : '';
    const peak = e.peak ? `<div class="small muted">Best odds the narrator gave it: ${esc(e.peak.v)}, at ${turnA(e.peak.turn)}</div>` : '';
    const list = e.steps.length ? `<details><summary>Steps and the ways to do them</summary><ul class="steps">${e.steps.map(s =>
      `<li><span class="ico">${icon[s.status]}</span> ${esc(s.name)}${s.routes.length ? `<ul>${s.routes.map(r => `<li>· ${esc(r.name)}</li>`).join('')}</ul>` : ''}</li>`).join('')}</ul></details>` : '';
    const text = e.text ? `<details><summary>What this ending is</summary><div class="ending-text">${md(e.text)}</div></details>` : '';
    return `<div class="db-ending${e.reached ? ' reached' : ''}"><h3>${esc(e.name)} <span class="muted small">${e.player ? `${esc(e.player)}'s own aim` : esc(e.kind)}</span> ${badge}</h3>${steps}${spark}${peak}${list}${text}</div>`;
  }).join('');
  const truth = D.truth || D.timeline ? `<h2>What was really going on</h2><div class="db-truth">${D.truth ? md(D.truth) : ''}${D.timeline ? `<h4>Timeline</h4>${md(D.timeline)}` : ''}</div>` : '';
  const secrets = D.secrets.length ? `<h2>What they were hiding</h2><ul class="db-secrets">${D.secrets.map(x => `<li><b>${esc(x.name)}</b>: ${esc(x.secret)}${x.wants ? ` <span class="muted">Wanted: ${esc(x.wants)}</span>` : ''}</li>`).join('')}</ul>` : '';
  const groups = [['Found', c => c.found], ['Glimpsed', c => c.best === 'shown'], ['Missed', c => !c.best]];
  const clueLi = c => `<li>${esc(c.tell)}<div class="meta">${c.opening ? 'Given in the briefing' : c.best ? `First seen at ${turnA(c.first)}${c.best !== 'shown' ? `; ${c.best} at ${turnA(c.best_turn)}` : ', never picked up'}` : 'Never came up'}`
    + `${c.source ? ` · from ${esc(c.source)}` : ''}${c.steps.length ? ` · points to ${esc(c.steps.join('; '))}` : ''}</div></li>`;
  const clues = D.clues.length ? `<h2>Clues</h2><div class="db-counts">${groups.map(([l, f]) => `<div class="tile"><div class="t-label">${l}</div><div class="t-value">${D.clues.filter(f).length}</div></div>`).join('')}</div>`
    + groups.map(([l, f]) => { const a = D.clues.filter(f); return a.length ? `<h3>${l}</h3><ul class="db-clues">${a.map(clueLi).join('')}</ul>` : ''; }).join('') : '';
  debriefEl.innerHTML = `${preview}<h2>Debrief</h2>${end}${aims}<p class="muted small">Everything that was hidden. Click a turn to read it.</p>`
    + qs + `<h2>How close you came</h2><div class="db-endings">${cards}</div>${truth}${secrets}${clues}`;
}
debriefEl.addEventListener('click', e => {
  const t = e.target.closest('[data-turn]');
  if (!t) return;
  if (storyMode !== 'full') setStoryMode('full');
  setView('story');
  toEntry(document.getElementById('turn-' + t.dataset.turn));
});

// ---------- timeline (GM view only; K-48) ----------
// gm.json `timeline` is the K-47 change table (Engine.md "Timeline"): {first, turns, rows: [{turn, kind, id, field,
// old, new}]}, the first turn's rows holding the start values; null without projection/start.yaml, {error} if the
// replay failed. Picking a turn folds the rows up to it (as timeline.py's state_at does), and the map, cast, items,
// inventory, detail and Paths panels show that turn (castOf / whereOf / pathsAt read `past`). The Changes list shows
// what a turn changed; a node's detail shows its own history. A player snapshot never has `timeline` (build.py, and
// publish.py's guard), so none of this reaches a player or a published page.
let tlTurn = params.has('turn') ? +params.get('turn') : null;   // the turn picked (&turn=N); null = the latest (new turns are followed)
let tlTimer = 0;
const tlRange = document.getElementById('tl-range');
const TLdata = () => data?.view === 'gm' && !PLAYER_ONLY && data.timeline?.rows ? data.timeline : null;
const tlTurns = () => { const t = TLdata(); return t ? [t.first, ...t.turns] : []; };
const tlKey = (kind, id, field) => `${kind}\u0001${id}\u0001${field}`;
// HH:MM from a stored date-time; the turn's shown time (data.clock) when there is one.
const tlTime = (v, turn) => (turn !== undefined && (data.clock || []).find(c => c.turn === turn)?.time)
  || (String(v ?? '').match(/^\d{4}-\d\d-\d\d[ T](\d\d:\d\d)/)?.[1]) || (v ?? '');

let tlFold = { key: null, turn: null, map: null };
function tlStateAt(turn) {
  if (tlFold.key === loaded && tlFold.turn === turn) return tlFold.map;
  const m = new Map();
  for (const r of TLdata().rows) {
    if (r.turn > turn) break;
    const k = tlKey(r.kind, r.id, r.field);
    if (r.new === null || r.new === undefined) m.delete(k); else m.set(k, r.new);
  }
  tlFold = { key: loaded, turn, map: m };
  return m;
}

// The state at the picked turn, or null when showing the latest (or no timeline).
function pastState() {
  const T = tlTurns();
  if (!T.length || tlTurn === null) return null;
  if (!T.includes(tlTurn) || tlTurn === T[T.length - 1]) { tlTurn = null; return null; }   // gone (undo) or latest
  const m = tlStateAt(tlTurn), turn = tlTurn;
  const get = (kind, id, field) => m.get(tlKey(kind, id, field));
  const isPlayer = id => data.players.some(p => p.id === id);
  return {
    turn, get, time: tlTime(get('time', '', 'time'), turn),
    cast(id) {
      if (isPlayer(id)) return { id, location: get('player', id, 'location'), status: get('player', id, 'status'), note: get('player', id, 'condition') };
      const c = { id, location: get('cast', id, 'location'), status: get('cast', id, 'status'), note: get('cast', id, 'note') };
      return c.location === undefined && c.status === undefined ? undefined : c;
    },
    where: id => get('item', id, 'where'),
    carried(p) {
      const out = data.nodes.filter(n => n.type === 'item' && get('item', n.id, 'where') === p).map(n => `[[${n.id}|${get('item', n.id, 'name') || n.name}]]`);
      for (const k of m.keys()) { const [kind, id, field] = k.split('\u0001'); if (kind === 'inventory' && id === p) out.push(field); }
      return out;
    },
    rowsOf(kind) { const o = {}; for (const [k, v] of m) { const [kd, id, f] = k.split('\u0001'); if (kd === kind) (o[id] ||= {})[f] = v; } return o; },
  };
}

// What the player knew by then: known nodes first named in a visible ledger line after the turn drop out (nodes
// known from the player file stay), and visited places come from the timeline's `visited` rows.
function knowledgeAt(k, turn) {
  const first = {};
  for (const e of data.ledger) {
    if (e.only?.length && !e.only.includes(pid)) continue;
    for (const id of e.links) if (first[id] === undefined || e.turn < first[id]) first[id] = e.turn;
  }
  const visited = new Set(Object.keys(past.rowsOf('visited')[pid] || {}));
  return { ...k, known: new Set([...k.known].filter(id => first[id] === undefined || first[id] <= turn)), visited };
}

// Clocks, flags and endings at the shown turn, for the Paths panel. Routes stay as they are now (not in the table).
function pathsAt() {
  if (!past) return { clocks: data.clocks, flags: data.flags, paths: data.paths };
  const cl = past.rowsOf('clock'), fl = past.rowsOf('flag'), en = past.rowsOf('ending'), st = past.rowsOf('step');
  const h = (data.history || []).find(x => x.turn === past.turn);
  return {
    clocks: data.clocks.filter(c => cl[c.id]).map(c => ({ ...c, value: cl[c.id].value, max: cl[c.id].max ?? c.max })),
    flags: Object.fromEntries(Object.entries(fl).map(([k, v]) => [k, v.value])),
    paths: data.paths.map(e => {
      const v = en[e.id] || {};
      return { ...e, done: v.done, total: v.total ?? e.total, slack: v.slack, slack_time: v.slack_time, closed: !!v.closed,
        triggered: v.triggered, likelihood: h?.likelihood?.[e.id],
        steps: e.steps.map(x => ({ ...x, status: st[`${e.id}/${x.id}`]?.status || x.status })) };
    }),
  };
}

// ---------- change rows as text ----------
const clockName = id => (data.clocks || []).find(c => c.id === id)?.name || id;
const clockRef = id => `<a class="ref" data-id="@clock:${esc(id)}">${esc(clockName(id))}</a>`;
const place = id => id === undefined || id === null ? '—' : id === 'gone' ? 'gone' : node(id) ? ref(id) : esc(id);
function stepName(id) {
  const [e, x] = String(id).includes('/') ? String(id).split('/') : [null, String(id)];
  for (const p of data.paths || []) {
    if (e && p.id !== e) continue;
    const s = p.steps.find(y => y.id === x);
    if (s) return `${esc(p.name)}: ${esc(s.name)}`;
  }
  return esc(id);
}
const q = v => `“${esc(v)}”`;
const STEP_ICON = { met: '✓', open: '○', blocked: '✗' };

// One row as a line of text, or '' for rows that say nothing on their own (an ending's slack in turns when its
// slack in minutes is there too). `start`: the first turn's rows are start values, said as "is" rather than "→".
function rowText(r, start, sameTurn) {
  const { kind, id, field, old, new: nw } = r;
  const who = node(id) ? ref(id) : esc(id);
  switch (kind) {
    case 'time': return start ? `Clock at ${esc(tlTime(nw))}` : `Clock ${esc(tlTime(old))} → ${esc(tlTime(nw))}`;
    case 'cast': case 'player':
      if (field === 'location') return start ? `${who} at ${place(nw)}` : nw == null ? `${who} leaves play` : `${who} to ${place(nw)}${old != null ? ` <span class="muted">from ${place(old)}</span>` : ''}`;
      if (field === 'note' || field === 'condition') return nw == null ? `${who}: ${field} cleared` : `${who}${field === 'condition' ? '' : ' (note)'}: ${q(nw)}`;
      return start ? `${who}: ${esc(nw)}` : `${who}: ${esc(old ?? '—')} → <b>${esc(nw ?? '—')}</b>`;
    case 'item':
      if (field === 'where') return start ? `${who} at ${place(nw)}` : `${who}: ${place(old)} → ${place(nw)}`;
      if (field === 'name') return start ? '' : `${who} renamed ${q(nw)}`;
      return nw == null ? `${who}: note cleared` : `${who} (note): ${q(nw)}`;
    case 'inventory': return nw ? `${who} <span class="plus">+</span> ${esc(field)}` : `${who} <span class="minus">−</span> ${esc(field)}`;
    case 'visited': return nw ? `${who} ${start ? 'has been to' : 'first visits'} ${place(field)}` : `${who}: ${place(field)} no longer visited`;
    case 'flag': return nw === true ? `<code>${esc(id)}</code> set` : nw == null || nw === false ? `<code>${esc(id)}</code> cleared` : `<code>${esc(id)}</code> = ${esc(nw)}`;
    case 'clock': {
      if (field === 'value') return start ? `${clockRef(id)} at ${esc(nw)}` : `${clockRef(id)} ${esc(old ?? 0)} → <b>${esc(nw ?? '—')}</b>`;
      if (field === 'due') return start ? `${clockRef(id)} due ${esc(tlTime(nw))}` : `${clockRef(id)} due moved ${esc(tlTime(old))} → ${esc(tlTime(nw))}`;
      return start ? `${clockRef(id)} out of ${esc(nw)}` : `${clockRef(id)} ${esc(field)} ${esc(old ?? '—')} → ${esc(nw ?? '—')}`;
    }
    case 'progress': return `${stepName(id)}: ${nw == null ? 'progress done' : `${esc(nw)} min done`}`;
    case 'thread': return nw === 'open' ? `${start ? 'Open' : 'Opened'}: ${esc(id)}` : nw === 'closed' ? `${start ? 'Closed' : 'Closed'}: ${esc(id)}` : `Dropped: ${esc(id)}`;
    case 'step': return `<span class="ico ${esc(nw)}">${STEP_ICON[nw] || '·'}</span> ${stepName(id)}${start ? '' : `: ${esc(old ?? '—')} → <b>${esc(nw ?? '—')}</b>`}`;
    case 'ending': {
      const e = esc(endingName(id));
      if (field === 'slack' && sameTurn.some(x => x.kind === 'ending' && x.id === id && x.field === 'slack_time')) return '';
      if (field === 'total') return start ? '' : `${e}: ${esc(nw)} steps in all`;
      if (field === 'done') { const tot = (data.paths || []).find(p => p.id === id)?.total; return `${e}: ${esc(nw ?? 0)}${tot ? '/' + tot : ''} steps done`; }
      if (field === 'slack_time') return start ? `${e}: slack ${esc(nw)} min` : `${e}: slack ${esc(old ?? '—')} → <b class="${nw < 0 ? 'neg' : ''}">${esc(nw ?? '—')}</b> min`;
      if (field === 'slack') return start ? `${e}: slack ${esc(nw)} turns` : `${e}: slack ${esc(old ?? '—')} → <b>${esc(nw ?? '—')}</b> turns`;
      if (field === 'closed') return nw ? `${e} <span class="badge bad">closed off</span>` : start ? '' : `${e} open again`;
      if (field === 'triggered') return nw ? `${e} <span class="badge bad">triggered</span>` : start ? '' : `${e} no longer triggered`;
      return `${e}: ${esc(field)} ${esc(old ?? '—')} → ${esc(nw ?? '—')}`;
    }
    case 'beat': return `Beat <b>${esc(id)}</b>: ${start ? esc(nw) : `${esc(old ?? 'new')} → <b>${esc(nw ?? '—')}</b>`}`;
  }
  return `${esc(kind)} ${esc(id)} ${esc(field)}: ${esc(old)} → ${esc(nw)}`;
}

// Groups for the Changes list, in reading order.
const TL_GROUPS = [
  ['Moves', r => (r.kind === 'cast' || r.kind === 'player') && r.field === 'location' || r.kind === 'visited'],
  ['People', r => r.kind === 'cast' || r.kind === 'player'],
  ['Items', r => r.kind === 'item' || r.kind === 'inventory'],
  ['Flags', r => r.kind === 'flag'],
  ['Clocks', r => r.kind === 'clock'],
  ['Threads', r => r.kind === 'thread'],
  ['Steps', r => r.kind === 'step' || r.kind === 'progress'],
  ['Endings and slack', r => r.kind === 'ending'],
  ['Director beats', r => r.kind === 'beat'],
];

function turnChanges(turn) {
  const T = TLdata(), start = turn === T.first;
  const rows = T.rows.filter(r => r.turn === turn);
  const time = rows.find(r => r.kind === 'time');
  const clock = (data.clock || []).find(c => c.turn === turn);
  const left = rows.filter(r => r.kind !== 'time');
  let html = `<div class="tl-head">${start ? 'Start values' : time ? `Clock ${esc(tlTime(time.old))} → <b>${esc(tlTime(time.new, turn))}</b>` : 'No time passed'}`
    + `${!start && clock?.elapsed ? ` <span class="muted">(+${fmtMin(clock.elapsed, clock.unit)})</span>` : ''}`
    + `${(data.transcript || []).some(t => t.turn === turn) ? ` · <a class="tl-read" data-read="${turn}">Read ${turnName(turn).toLowerCase()} ›</a>` : ''}</div>`;
  if (!left.length) return html + `<p class="muted small">Nothing tracked changed${start ? '' : ' in this turn (talk and looking change only the ledger)'}.</p>`;
  const used = new Set();
  for (const [label, test] of TL_GROUPS) {
    const g = left.filter(r => !used.has(r) && test(r));
    g.forEach(r => used.add(r));
    const lines = g.map(r => rowText(r, start, rows)).filter(Boolean);
    if (!lines.length) continue;
    html += `<details class="tl-group"${start ? '' : ' open'}><summary>${label} <span class="muted">${lines.length}</span></summary><ul>${lines.map(l => `<li>${l}</li>`).join('')}</ul></details>`;
  }
  const rest = left.filter(r => !used.has(r)).map(r => rowText(r, start, rows)).filter(Boolean);
  if (rest.length) html += `<details class="tl-group" open><summary>Other <span class="muted">${rest.length}</span></summary><ul>${rest.map(l => `<li>${l}</li>`).join('')}</ul></details>`;
  return html;
}

function showTimeline(gm) {
  const panel = document.getElementById('tl-panel'), banner = document.getElementById('asof');
  const tl = gm && !PLAYER_ONLY ? data.timeline : null;
  panel.hidden = !tl;
  banner.hidden = !past;
  if (!tl) { tlStop(); return; }
  const bar = document.getElementById('tl-bar'), ch = document.getElementById('tl-changes');
  if (tl.error) { bar.hidden = true; ch.innerHTML = `<p class="neg small">The timeline replay failed: ${esc(tl.error)}. Run <code>python Tools/engine/timeline.py ${esc(GAME)} --check</code>.</p>`; return; }
  bar.hidden = false;
  const T = tlTurns(), turn = past ? past.turn : T[T.length - 1], i = T.indexOf(turn);
  tlRange.max = T.length - 1; tlRange.value = i;
  document.getElementById('tl-prev').disabled = i <= 0;
  document.getElementById('tl-next').disabled = i >= T.length - 1;
  document.getElementById('tl-latest').disabled = !past;
  const tr = (data.transcript || []).find(t => t.turn === turn);
  const title = tr && tr.narrations[pid] !== undefined ? chapterTitle(tr).replace(/^Turn \d+:\s*/, '') : '';
  const time = tlTime(tlStateAt(turn).get(tlKey('time', '', 'time')), turn);
  document.getElementById('tl-label').innerHTML = `<b>${turnName(turn)}</b>${time ? ` · ${esc(time)}` : ''}${title ? ` · <span class="muted">${esc(clip(title, 60))}</span>` : ''}`
    + `<span class="muted small tl-of">${i + 1} of ${T.length}${past ? '' : ' · latest'}</span>`;
  ch.innerHTML = turnChanges(turn);
  if (past) banner.innerHTML = `Showing <b>${turnName(past.turn).toLowerCase()}</b>${past.time ? ` · ${esc(past.time)}` : ''}, not the latest (turn ${T[T.length - 1]}) <button data-tl-latest>Latest</button>`;
}

function tlGo(turn) {
  const T = tlTurns();
  if (!T.length) return;
  tlTurn = turn === T[T.length - 1] ? null : turn;
  render();
}
const tlStep = d => { const T = tlTurns(), i = T.indexOf(past ? past.turn : T[T.length - 1]); tlGo(T[Math.max(0, Math.min(T.length - 1, i + d))]); };
function tlStop() { clearInterval(tlTimer); tlTimer = 0; document.getElementById('tl-play').textContent = 'Play'; }
function tlPlay() {
  if (tlTimer) { tlStop(); return; }
  const T = tlTurns();
  if (!past) tlGo(T[0]);                        // from the latest, play from the start
  document.getElementById('tl-play').textContent = 'Pause';
  tlTimer = setInterval(() => { tlStep(1); if (!past) tlStop(); }, 1200);
}
tlRange.addEventListener('input', () => { tlStop(); tlGo(tlTurns()[+tlRange.value]); });
document.getElementById('tl-prev').addEventListener('click', () => { tlStop(); tlStep(-1); });
document.getElementById('tl-next').addEventListener('click', () => { tlStop(); tlStep(1); });
document.getElementById('tl-play').addEventListener('click', tlPlay);
document.getElementById('tl-latest').addEventListener('click', () => { tlStop(); tlGo(null); });
gmBox.addEventListener('change', () => { tlStop(); tlTurn = null; });
document.addEventListener('click', e => {
  const go = e.target.closest('[data-tl]');
  if (go) { tlStop(); tlGo(+go.dataset.tl); return; }
  if (e.target.closest('[data-tl-latest]')) { tlStop(); tlGo(null); return; }
  const rd = e.target.closest('[data-read]');
  if (rd) {
    if (storyMode !== 'full') setStoryMode('full');
    setView('story');
    toEntry(document.getElementById('turn-' + rd.dataset.read));
  }
});

// ---------- entity history (detail panel) ----------
// Every change to one node across the game: a character's moves, status and notes, and items handed to or taken
// from them; a player's moves, condition, gear and first visits; an item's places; a location's comings and goings.
function historyRows(n) {
  const id = n.id, rows = TLdata().rows;
  const holds = r => r.kind === 'item' && r.field === 'where' && (r.new === id || r.old === id);
  if (n.type === 'item') return rows.filter(r => r.kind === 'item' && r.id === id);
  if (n.type === 'location') return rows.filter(r => ((r.kind === 'cast' || r.kind === 'player') && r.field === 'location' || holds(r)) && (r.new === id || r.old === id)
    || r.kind === 'visited' && r.field === id);
  if (n.type === 'player') return rows.filter(r => ['player', 'inventory', 'visited'].includes(r.kind) && r.id === id || holds(r));
  return rows.filter(r => r.kind === 'cast' && r.id === id || holds(r));
}

function historyList(rows) {
  const T = TLdata(), cur = past ? past.turn : T.turns[T.turns.length - 1] ?? T.first;
  const byTurn = new Map();
  rows.forEach(r => (byTurn.get(r.turn) || byTurn.set(r.turn, []).get(r.turn)).push(r));
  let html = '';
  for (const [t, rs] of byTurn) {
    const all = T.rows.filter(r => r.turn === t);
    const lines = rs.map(r => rowText(r, t === T.first, all)).filter(Boolean);
    if (!lines.length) continue;
    html += `<li class="${t === cur ? 'now' : t > cur ? 'later' : ''}"><a class="turn tl-turn" data-tl="${t}" title="Show the map at this turn">${t === T.first ? 'start' : turnTag(t)}</a> ${lines.join('; ')}</li>`;
  }
  return html ? `<ul class="tl-hist">${html}</ul>` : '<p class="muted small">No tracked changes.</p>';
}

function entityHistory(n) {
  const rows = historyRows(n);
  const moves = rows.filter(r => r.turn !== TLdata().first).length;
  return `<details class="tl-history" open><summary><h4>History <span class="gm-tag">GM</span> <span class="muted small">${moves} change${moves === 1 ? '' : 's'}</span></h4></summary>`
    + `<p class="muted small">From the timeline. Click a turn to see the map then.</p>${historyList(rows)}</details>`;
}

function clockHistory(cid) {
  const c = (data.clocks || []).find(x => x.id === cid);
  const rows = TLdata().rows.filter(r => r.kind === 'clock' && r.id === cid);
  const vals = rows.filter(r => r.field === 'value');
  // a step line of the clock's value per turn
  const T = tlTurns(), max = Math.max(1, c?.max || 0, ...vals.map(r => +r.new || 0));
  let v = 0, svg = '';
  if (T.length > 1 && vals.length) {
    const W = 330, H = 70, L = 8, R = 8, top = 6, bot = 14, x = i => L + i * (W - L - R) / (T.length - 1), y = k => H - bot - k / max * (H - top - bot);
    const pts = T.map((t, i) => { const r = vals.find(z => z.turn === t); if (r) v = +r.new || 0; return [x(i), y(v), t, v]; });
    svg = `<svg class="chart" viewBox="0 0 ${W} ${H}" role="img" aria-label="${esc(c?.name || cid)} by turn"><line x1="${L}" x2="${W - R}" y1="${y(max)}" y2="${y(max)}" class="grid"/>`
      + `<line x1="${L}" x2="${W - R}" y1="${y(0)}" y2="${y(0)}" class="grid"/>`
      + `<path d="${pts.map(([px, py], i) => `${i ? 'H' + px + 'V' : 'M' + px + ','}${py}`).join('')}" fill="none" stroke="var(--s1)" stroke-width="2"/>`
      + (cur => cur ? `<line x1="${cur[0]}" x2="${cur[0]}" y1="${top}" y2="${H - bot}" class="tl-now"/><circle cx="${cur[0]}" cy="${cur[1]}" r="3.5" fill="var(--gm)"/>` : '')(past && pts.find(p => p[2] === past.turn))
      + pts.map(([px, py, t, k]) => `<circle cx="${px}" cy="${py}" r="6" fill="transparent" data-tl="${t}"><title>${turnName(t)}: ${k} of ${max}</title></circle>`).join('')
      + `<text x="${W - R}" y="${y(max) - 2}" class="axis" text-anchor="end">${max}</text><text x="${L}" y="${H - 2}" class="axis">${T[0]}</text><text x="${W - R}" y="${H - 2}" class="axis" text-anchor="end">${T[T.length - 1]}</text></svg>`;
  }
  return `<h3>${esc(c?.name || cid)}</h3><p class="muted">clock · ${esc(c?.kind || '')}${c ? ` · now ${c.value}/${c.max}` : ''}${c?.full ? ` · full: ${esc(c.full)}` : ''}</p>`
    + svg + `<h4>History <span class="gm-tag">GM</span></h4>${historyList(rows)}`;
}
