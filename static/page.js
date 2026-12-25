{
// One page, one tab per broad topic (topics/<id>/), discussions inside a topic.
const $ = id => document.getElementById(id);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const fetchJ = async (u, json) => { const r = await fetch(u, {cache: 'no-store'}); if (!r.ok) throw new Error(u + ' ' + r.status); return json ? r.json() : r.text(); };

const T = {};              // topic id -> {D, answers, stamp, frag}
let lastGeneral = null, order = [], cur = null, lastTool = null, draft = {};
let openSet = new Set();
const tabState = {};   // PG1 (G3): tab -> {open: Set, y}, kept while the page is open
const pathTopic = location.pathname.split('/')[1] === 't' ? location.pathname.split('/')[2] : null;
// PG4 (S1): the Settings page is a view of its own (not a topic): polling never resets it
let renderedSettings = false;
let view = location.pathname.replace(/\/$/, '') === '/settings' ? 'settings' : null, settings = null, lastSettings = null;
const base = () => `/t/${cur}/`;
const D = () => T[cur].D;
// Drafts: one entry per topic, per question (not per round), merged field by field,
// so a new round, another tab or a second open page never wipes unsent input.
const dkey = (id = cur) => `discuss:draft:${id}`;
const readDraft = id => {
  let d = {}; try { d = JSON.parse(localStorage.getItem(dkey(id)) || '{}'); } catch (e) {}
  try {  // take over drafts of the old per-round keys once
    for (const k of Object.keys(localStorage)) if (k.startsWith(`discuss:${id}:`)) {
      const o = JSON.parse(localStorage.getItem(k) || '{}');
      for (const [q, v] of Object.entries(o)) if (!(q in d)) d[q] = v;
      localStorage.removeItem(k);
    }
    localStorage.setItem(dkey(id), JSON.stringify(d));
  } catch (e) {}
  return d;
};
const loadDraft = () => { draft = readDraft(cur); };
const setDraft = (q, field, value) => {   // q = question id, or 'gen' with field null
  const d = readDraft(cur);
  if (field) (d[q] ||= {})[field] = value; else d[q] = value;
  try { localStorage.setItem(dkey(), JSON.stringify(d)); } catch (e) {}
  draft = d;
};
const clearSent = ids => {
  const d = readDraft(cur);
  for (const q of ids) delete d[q];
  try { localStorage.setItem(dkey(), JSON.stringify(d)); } catch (e) {}
  draft = d;
};
const openQs = d => withDeps(d.questions.filter(q => q.state !== 'resolved'));
// PG8 (G14): a question that names another in `follows` comes right after it (when both are in the list)
function withDeps(qs) {
  const ids = new Set(qs.map(q => q.id)), kids = {}, out = [];
  qs.forEach(q => { if (q.follows && ids.has(q.follows) && q.follows !== q.id) (kids[q.follows] ||= []).push(q); });
  const put = (q, seen) => { if (seen.has(q.id)) return; seen.add(q.id); out.push(q); (kids[q.id] || []).forEach(k => put(k, seen)); };
  const seen = new Set();
  qs.forEach(q => { if (!(q.follows && ids.has(q.follows) && q.follows !== q.id)) put(q, seen); });
  qs.forEach(q => put(q, seen));   // cycles: whatever is left, in its own order
  return out;
}
const isDep = q => !!(q.follows && T[cur]?.D?.questions.some(x => x.id === q.follows && x.state !== 'resolved'));
const sentRound = t => t.answers.some(a => a.round === t.D.round);
const turn = t => t.D && openQs(t.D).length && !sentRound(t);

// <div data-tree="a" data-vs="b" data-l1="Today" data-l2="New"></div>: configuration trees
// from blocks/<id>.tree; with data-vs two columns, added lines green, removed lines struck.
async function trees(html) {
  // <div data-uml="id"></div>: PlantUML diagram blocks/<id>.svg (rendered by `discuss.sh uml`), source below
  for (const m of [...html.matchAll(/<div data-uml="([a-z0-9-]+)"><\/div>/g)]) {
    const src = await fetchJ(base() + `blocks/${m[1]}.puml`).catch(() => '');
    html = html.replace(m[0], `<figure class="uml"><img src="${base()}blocks/${m[1]}.svg?${encodeURIComponent(T[cur].stamp || '')}" alt="Diagram ${esc(m[1])}"><details data-dk="uml-${m[1]}"><summary class="small2">PlantUML source</summary><div class="pre">${esc(src)}</div></details></figure>`);
  }
  for (const m of [...html.matchAll(/<div data-tree="([a-z0-9-]+)"(?: data-vs="([a-z0-9-]+)")?(?: data-l1="([^"]*)")?(?: data-l2="([^"]*)")?><\/div>/g)]) {
    const get = id => fetchJ(base() + `blocks/${id}.tree`).catch(() => `(missing ${id}.tree)`);
    const a = (await get(m[1])).replace(/\n$/, '').split('\n');
    let out;
    if (!m[2]) out = `<div class="pre">${a.map(esc).join('\n')}</div>`;
    else {
      const b = (await get(m[2])).replace(/\n$/, '').split('\n');
      const sa = new Set(a.map(x => x.trim())), sb = new Set(b.map(x => x.trim()));
      const col = (ls, other, cls, lab) => `<div><div class="small2">${esc(lab)}</div><div class="pre">${ls.map(x => x.trim() && !other.has(x.trim()) ? `<span class="${cls}">${esc(x)}</span>` : esc(x)).join('\n')}</div></div>`;
      out = `<div class="grid2">${col(a, sb, 'tdel', m[3] || 'Today')}${col(b, sa, 'tadd', m[4] || 'New')}</div>`;
    }
    html = html.replace(m[0], out);
  }
  return html;
}

async function fragment(kind, id) {
  const t = T[cur], k = kind + '/' + id;
  if (k in t.frag) return t.frag[k];
  const v = await fetchJ(base() + `${kind}/${id}.html`).then(trees).catch(() => `<p class="small2">Missing ${esc(k)}.html</p>`);
  t.frag[k] = v;   // t.frag may have been replaced by a load() meanwhile: return v, not t.frag[k]
  return v;
}
const discs = d => d.discussions?.length ? d.discussions : [{id: '', title: '', background: d.background || []}];
const allBg = d => discs(d).flatMap(x => x.background || []);

async function withBlocks(html) {
  const ids = [...html.matchAll(/<div data-block="([a-z0-9-]+)"><\/div>/g)].map(m => m[1]);
  for (const id of ids) {
    const b = allBg(D()).find(x => x.id === id);
    html = html.replace(`<div data-block="${id}"></div>`,
      `<details class="blk" data-dk="blk-${id}"><summary>Show: ${esc(b ? b.title : id)}</summary>${await fragment('blocks', id)}</details>`);
  }
  return html;
}

// "new" marker: hash of an item's content per topic; first sight is recorded silently,
// a later change shows "new" until the user opens the item.
const hash = s => { let h = 0; for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) | 0; return String(h); };
// v2: the content counted for "new" changed on 2026-12-14; old fingerprints are dropped once.
const skey = (id = cur) => `discuss:seen2:${id}`;
try { for (const k of Object.keys(localStorage)) if (k.startsWith('discuss:seen:')) localStorage.removeItem(k); } catch (e) {}
const seenGet = () => { try { return JSON.parse(localStorage.getItem(skey()) || '{}'); } catch (e) { return {}; } };
const seenSet = (id, h) => { const s = seenGet(); s[id] = h; try { localStorage.setItem(skey(), JSON.stringify(s)); } catch (e) {} };
// PG3 (G6): two marks. "new" = never opened; "changed" = text differs from when you last
// opened it. seen2 keeps the fingerprint of the last open, opened whether it was ever opened.
// Once per topic the old store seeds "opened" (everything shown before counts as opened),
// so the switch does not flood the page with marks.
const okey = (id = cur) => `discuss:opened:${id}`;
const openedGet = () => { try { return JSON.parse(localStorage.getItem(okey()) || '{}'); } catch (e) { return {}; } };
function markOpened(id, h) {
  const o = openedGet(); o[id] = 1; try { localStorage.setItem(okey(), JSON.stringify(o)); } catch (e) {}
  if (h !== undefined) seenSet(id, h);
}
function migrateMarks() {
  const f = `discuss:marks3:${cur}`;
  try { if (localStorage.getItem(f)) return;
    const o = openedGet(); for (const k of Object.keys(seenGet())) o[k] = 1;
    localStorage.setItem(okey(), JSON.stringify(o)); localStorage.setItem(f, '1'); } catch (e) {}
}
let hashes = {}, fresh = new Map();   // id -> mark text ('new', 'changed', 'n new')
function item(id, head, body, open, content, mark) {
  const show = open || openSet.has(id);
  const h = hash(String(content ?? body).replace(/\.svg\?[^"']*/g, '.svg')), seen = seenGet(), op = openedGet();   // the diagram cache key (topic stamp) is not content
  hashes[id] = h;
  let chgOpen = false;   // PG25 (G60 A): an open entry whose text changed keeps its mark until you have looked at it
  if (show && op[id] && seen[id] && seen[id] !== h && mark === undefined) { chgOpen = true; fresh.set(id, 'changed'); head += '<span class="new chg">changed</span>'; }
  else if (show) markOpened(id, h);
  else if (mark !== undefined) { if (mark) { fresh.set(id, mark); head += `<span class="new">${esc(mark)}</span>`; } }   // generated blocks bring their own mark
  else if (!op[id]) { fresh.set(id, 'new'); head += '<span class="new">new</span>'; }
  else if (seen[id] !== h) { fresh.set(id, 'changed'); head += '<span class="new chg">changed</span>'; }
  return `<div class="accordion-item${chgOpen ? ' chg-open' : ''}" id="it-${id}"><h3 class="accordion-header m-0 secnote-h"><button class="accordion-button${show ? '' : ' collapsed'}" type="button" data-bs-toggle="collapse" data-bs-target="#c-${id}" aria-expanded="${show}">${head}</button><a href="#" class="secnote" data-secnote="${id}" title="A remark about this whole section">✎ note</a></h3>
<div id="c-${id}" class="accordion-collapse collapse${show ? ' show' : ''}" data-id="${id}"><div class="accordion-body"><button type="button" class="closer" data-close="${id}" title="Close" aria-label="Close this section"></button>${body}<div class="secnote-end"><a href="#" class="small2" data-secnote="${id}">✎ note on this section</a></div></div></div></div>`;
}

function pastAnswers(q, by = {}, used = new Set()) {
  return T[cur].answers.filter(a => a.answers && a.answers[q.id]).map(a => {
    const x = a.answers[q.id], o = (q.options || []).find(o => o.v === x.choice);
    const mine = x.note && by[a.round] ? (used.add(String(a.round)), by[a.round].join('')) : '';
    return `<div class="hist">Round ${a.round}: <b>${esc(x.choice === '?' ? 'still unclear' : (o ? o.v + ' · ' + o.label : x.choice || 'no choice, note only'))}</b>${x.choice && x.decided === false ? ' <span class="tag">not decided yet</span>' : ''}${x.note ? `<div style="white-space:pre-wrap">${esc(x.note)}</div>` : ''}${mine}</div>`;
  }).join('');
}
// PG6 (G11): Claude's answer boxes ("Answer to your note (round n)", appended to the question
// by `parley.sh reply`) are shown under your note of that round, like a chat. A box whose
// round has no note stays in the question text.
function thread(q, f) {
  const t = document.createElement('template'); t.innerHTML = f;
  const by = {};
  t.content.querySelectorAll('.reply').forEach(r => {
    const n = r.dataset.round || (r.querySelector('b')?.textContent.match(/round (\d+)/) || [])[1];
    if (!n) return;
    const b = r.querySelector('b'); if (b && /^Answer to your note/.test(b.textContent)) b.textContent = 'Claude';
    (by[n] ||= []).push(r.outerHTML); r.remove();
  });
  const used = new Set(), hist = pastAnswers(q, by, used);
  const left = Object.entries(by).filter(([n]) => !used.has(n)).flatMap(([, v]) => v).join('');
  return {text: t.innerHTML + left, hist};
}

// round 44: an option can be unchecked (click it again, or "clear"); a question is
// resolved only when "Decided" is ticked (P1 = A); a choice alone is a leaning.
function decidedBox(q, disabled) {
  const c = chosen(q.id), dec = !!(c && draft[q.id]?.decided);
  return `<div class="dec-row"><label class="decided${c ? '' : ' off'}"><input type="checkbox" data-decided="${q.id}"${dec ? ' checked' : ''}${disabled || !c ? ' disabled' : ''}> <b>Decided</b> <span class="small2">Claude may close this question. Leave it unticked while you still have questions or want to think.</span></label>${c && !disabled ? ` <a href="#" class="clear-choice" data-clear="${q.id}">clear choice</a>` : ''}</div>`;
}
// PG2 (K1): an open question starts with the choice you last sent for it, if you sent it
// not decided (taken from the sent answers, so it works in any browser); "clear choice"
// stores an explicit null, which wins.
function carried(id) {
  const a = [...(T[cur].answers || [])].reverse().find(a => a.answers?.[id]);
  const x = a?.answers[id];
  return x && x.choice && x.decided === false ? {choice: x.choice, round: a.round} : null;
}
const explicit = id => !!draft[id] && 'choice' in draft[id];
const chosen = id => explicit(id) ? draft[id].choice : carried(id)?.choice || null;
const qState = id => !chosen(id) ? 'open' : draft[id]?.decided ? 'decided' : 'not decided';
function opts(q, disabled) {
  const c = chosen(q.id), cr = !explicit(q.id) && !disabled && carried(q.id);
  return (cr ? `<div class="small2 carried">Pre-selected: your choice of round ${cr.round} (not decided). Change it, tick Decided, or send it as it is (Claude sees "unchanged").</div>` : '') + (q.options || []).map(o => `<label class="opt${o.follows ? ' follows' : ''}"><input type="radio" name="r-${q.id}" value="${esc(o.v)}"${c === o.v ? ' checked' : ''}${disabled ? ' disabled' : ''}><b>${o.follows ? '↳ ' : o.v.length < 3 ? esc(o.v) + ' · ' : ''}${esc(o.label)} ${o.rec ? '<span class="tag ok">recommended</span>' : ''}${o.follows ? '<span class="tag">built in</span>' : ''}</b>${o.follows ? `<span class="small2">Claude derives the answer once ${esc(o.follows.toUpperCase())} is decided and records it as "follows ${esc(o.follows.toUpperCase())}: …". Until then this question stays open.</span>` : o.desc ? `<span class="small2">${esc(o.desc)}</span>` : ''}</label>`).join('');
}

// questions grouped by discussion; a heading only when the topic has several
async function grouped(qs, one) {
  const ds = discs(D()), multi = ds.length > 1;
  const parts = await Promise.all(ds.map(async x => {
    const mine = qs.filter(q => !multi || (q.disc || '') === x.id);
    if (!mine.length) return '';
    const items = await Promise.all(mine.map(one));
    return (multi ? `<h3 class="disc-h">${esc(x.title)}</h3>` : '') + `<div class="accordion">${items.join('')}</div>`;
  }));
  return parts.join('');
}

let lastTabs = '';
function tabs() {
  const html = order.map(id => {
    const t = T[id]; if (!t?.D) return '';
    const n = openQs(t.D).length;
 const busy = (doingMap[id] || sentWait[id] && listen[id] === 'wait') && id !== 'general' ? ' <span class="spin-ic" title="Claude is working on this">⟳</span>' : '';
    const nj = (jobsMap[id] || []).length;
    const bg = nj ? ` <span class="bgjob" title="${nj} background job${nj > 1 ? 's' : ''} running">◷ ${nj}</span>` : '';
    const nw = t.D.kind === 'work' ? (t.D.phases || []).filter(waits).length : 0;   // PG15 (G32 A)
    const wb = nw ? ` <span class="phwait" title="${nw} phase${nw > 1 ? 's' : ''} waiting for you">⏸ ${nw}</span>` : '';
    return `<button type="button" class="tab${id === cur && !view ? ' on' : ''}" data-tab="${id}" aria-pressed="${id === cur && !view}">${esc(t.D.title)}${busy}${bg}${wb}${turn(t) ? ` <span class="dot">${n}</span>` : (n && !busy ? ' <span class="tw">waiting</span>' : '')}</button>`;
  }).join('') + `<button type="button" class="tab gear${view === 'settings' ? ' on' : ''}" data-settings aria-pressed="${view === 'settings'}" title="Settings (all projects)">⚙</button>`;
  if (html !== lastTabs) { $('tabs').innerHTML = html; lastTabs = html; }
  const mine = order.filter(id => T[id]?.D && turn(T[id]));
  document.title = (mine.length ? `● Your turn (${mine.length}) · ` : 'Waiting · ') + 'Discussions';
}

// Renders run one after another: an older render can never overwrite a newer one
// (that overlap broke tab switches and disabled the note box).
let renderQ = Promise.resolve();
function render() { renderQ = renderQ.then(renderNow, renderNow); return renderQ; }

// ---- PG22b (G55 A): every redraw keeps the place on the screen ----
// A redraw rebuilds the page from scratch. Before it, the page notes an anchor: a chain of elements with a
// stable key (id, data-chat, data-rscope, data-dk), innermost first, each with its screen top. An action
// (Send now, With next Send, Delete, Change the text, a new remark …) names the box it was done in
// (holdNext); otherwise the focused text field, else what is in the middle of the screen. After the redraw
// the first element of the chain that is still shown gets its old top back (instant scroll). Diagrams that
// load later correct it again for a few seconds, unless you scrolled meanwhile.
let holdNext = null, placeKeep = null;
const selOf = el => el.id ? '#' + CSS.escape(el.id) : el.dataset.chat ? `[data-chat="${CSS.escape(el.dataset.chat)}"]`
  : el.dataset.rscope ? `.reply[data-rscope="${CSS.escape(el.dataset.rscope)}"]` : el.dataset.dk ? `details[data-dk="${CSS.escape(el.dataset.dk)}"]` : null;
const shown = el => { const r = el.getBoundingClientRect(); return r.width > 0 || r.height > 0; };
const outside = el => !!el.closest('#side, #tabs, #dock, #fab, .rmk-btn, .fold-tip');
function chainOf(el, first = []) {
  const out = [...first], seen = new Set(out.map(x => x.sel));
  const add = e => { if (!e || e.nodeType !== 1 || out.length >= 10) return; const s = selOf(e); if (!s || seen.has(s) || !shown(e)) return;
    seen.add(s); out.push({sel: s, top: e.getBoundingClientRect().top}); };
  for (let p = el; p && p !== document.body; p = p.parentElement) {
    add(p);
    let s = p.previousElementSibling; for (let i = 0; s && i < 3; i++, s = s.previousElementSibling) add(s);   // e.g. the text a remark box hangs under
  }
  return out;
}
const boxOf = k => document.querySelector(`[data-chat="${CSS.escape(k)}"]`);
const hold = (el, first) => { holdNext = el || first ? chainOf(el, first) : []; };   // [] = keep nothing (tab switch)
function autoHold() {
  const ae = document.activeElement;
  if (ae && /^(TEXTAREA|INPUT)$/.test(ae.tagName) && !outside(ae) && shown(ae)) {
    const r = ae.getBoundingClientRect(), box = ae.closest('[data-chat]');   // in a chat: the chat box stays, the field stays on the screen
    if (r.bottom > 0 && r.top < innerHeight) return Object.assign(chainOf(ae, box ? chainOf(box) : []), {field: ae.id});
  }
  if (window.scrollY < 1) return [];   // at the top (also the first drawing): stay at the top
  const sec = $('open-sec'), rc = (sec && !sec.hidden ? sec : document.querySelector('.wrap'))?.getBoundingClientRect();
  if (!rc) return [];
  for (const fy of [0.4, 0.55, 0.3, 0.7]) for (const fx of [0.5, 0.3]) {
    const e = document.elementFromPoint(rc.left + rc.width * fx, innerHeight * fy);
    if (e && !outside(e) && e !== document.body && e !== document.documentElement) { const c = chainOf(e); if (c.length) return c; }
  }
  return [];
}
function restorePlace(chain) {
  for (const x of chain || []) {
    const el = document.querySelector(x.sel); if (!el || !shown(el)) continue;
    const d = el.getBoundingClientRect().top - x.top;
    if (Math.abs(d) >= 1) window.scrollBy({top: d, behavior: 'instant'});
    placeKeep = {sel: x.sel, top: x.top, y: window.scrollY, until: Date.now() + 5000};
    return el;
  }
  placeKeep = null; return null;
}
// a diagram (or any image) that gets its height later: put the anchor back, unless you scrolled
document.addEventListener('load', e => {
  if (e.target.tagName !== 'IMG') return;
  e.target.style.minHeight = '';
  const k = placeKeep; if (!k || Date.now() > k.until || Math.abs(window.scrollY - k.y) > 2) return;
  const el = document.querySelector(k.sel); if (!el || !shown(el)) return;
  const d = el.getBoundingClientRect().top - k.top;
  if (Math.abs(d) >= 1) window.scrollBy({top: d, behavior: 'instant'});
  k.y = window.scrollY;
}, true);
// a redrawn diagram has a new address (topic stamp): until it is loaded it keeps the height it had
const imgKey = i => (i.getAttribute('src') || '').split('?')[0];
const imgHeights = () => { const m = new Map(); for (const i of document.images) if (i.complete && i.height) m.set(imgKey(i), i.height); return m; };
function keepImgHeights(m) { for (const i of document.images) if (!i.complete && m.has(imgKey(i))) { i.style.minHeight = m.get(imgKey(i)) + 'px'; i.addEventListener('error', () => { i.style.minHeight = ''; }, {once: true}); } }
// open/closed <details> with a data-dk key keep what you chose (per tab, for this page)
const detState = {};
document.addEventListener('toggle', e => {
  const k = e.target.dataset?.dk; if (!k || !cur) return;
  if (e.target.open !== (e.target.dataset.on === '1')) { (detState[cur] ||= {})[k] = e.target.open; e.target.dataset.on = e.target.open ? '1' : '0'; }
}, true);
function applyDet() {
  const s = detState[cur] || {};
  document.querySelectorAll('details[data-dk]').forEach(d => { const k = d.dataset.dk; d.dataset.on = (k in s ? s[k] : d.open) ? '1' : '0'; if (k in s && d.open !== s[k]) d.open = s[k]; });
}
// after an action: the field to type in next gets the focus, and is scrolled into view only if it is off the screen
function focusField(id, area) {   // area: the element that has to be seen with it (the reply field and its buttons)
  const t = $(id); if (!t || t.disabled) return;
  t.focus({preventScroll: true});
  const r = ($(area) || t).getBoundingClientRect(), top = ($('tabs')?.getBoundingClientRect().bottom || 0) + 8;
  const dk = $('dock'), bottom = (dk && shown(dk) ? dk.getBoundingClientRect().top : innerHeight) - 8;
  const d = r.bottom > bottom ? Math.min(r.bottom - bottom, r.top - top) : r.top < top ? r.top - top : 0;
  if (d) { window.scrollBy({top: d, behavior: 'instant'}); if (placeKeep) { placeKeep.y = window.scrollY; placeKeep.top -= d; } }   // later diagram loads keep this new place
}

async function renderNow() {
  if (view === 'settings') return renderSettings();
  if (!cur || !T[cur]?.D) return;
  const chain = holdNext || autoHold(), imgs = imgHeights(); holdNext = null;
  const ae = document.activeElement, fk = ae && ae.id && /^(TEXTAREA|INPUT)$/.test(ae.tagName) ? {id: ae.id, s: ae.selectionStart, e: ae.selectionEnd} : null;
  await renderBody();
  applyDet(); keepImgHeights(imgs); restorePlace(chain);
  if (fk && document.activeElement?.id !== fk.id) { const el = $(fk.id); if (el && !el.disabled) { el.focus({preventScroll: true}); try { el.setSelectionRange(fk.s, fk.e); } catch (e) {} } }   // e.g. a field in a <details> opened again by applyDet
  if (chain.field && document.activeElement?.id === chain.field) focusField(chain.field, chain.field.replace(/^thr-/, 'tr-'));
}
async function renderBody() {
  const ae = document.activeElement, keep = ae && ae.id && (ae.tagName === 'TEXTAREA' || ae.tagName === 'INPUT') ? {id: ae.id, s: ae.selectionStart, e: ae.selectionEnd} : null;
  loadDraft(); fresh = new Map(); hashes = {}; migrateMarks();
  const d = D(), sent = sentRound(T[cur]);
  const open = openQs(d), res = d.questions.filter(q => q.state === 'resolved');
  tabs();
  $('title').textContent = d.title;
  $('rtag').textContent = `Discussion · round ${d.round}`;
  $('intro').innerHTML = (d.intro || '') + jobsBox() + (d.kind === 'general' ? '' : roundNotes() + topicNotes());
  $('open-h').textContent = d.kind === 'work' ? 'Phases' : 'This round';
  $('expand-open').textContent = d.kind === 'work' ? 'Open phases' : 'Open questions';   // PG16
  if (d.kind === 'general') { $('rtag').textContent = 'Notes at any time'; return renderGeneral(keep); }
  if (d.kind === 'work') { $('rtag').textContent = `Implementation · start ${d.round}`; return renderWork(sent, keep); }

  const ovs = (!d.overview ? [] : typeof d.overview === 'string' ? [{id: d.overview, title: 'Overview: decisions and the resulting design'}] : [...d.overview]);
  if (res.length) ovs.push({id: 'decisions', title: `Decisions so far (${res.length})`, gen: true});
  const newDecs = decsNew(res);
  $('ov').innerHTML = (await Promise.all(ovs.map(async (b, i) => {
    const show = openSet.has('b-' + b.id) || (!tabState[cur] && !openSet.size && i === 0);
    if (show) openSet.add('b-' + b.id);   // PG22b: shown by default = open until you close it (a redraw closed it)
    if (!b.gen) return item('b-' + b.id, esc(b.title), await fragment('blocks', b.id), show);
    if (show) decsSeen(res, newDecs);   // open while new rows arrive: they count as seen, and stay highlighted
    return item('b-' + b.id, esc(b.title), decisions(res, new Set([...newDecs, ...(decHi[cur] || [])])), show, '',
      newDecs.length ? `${newDecs.length} new decision${newDecs.length > 1 ? 's' : ''}` : '');
  }))).join('');
  $('ov-sec').hidden = !ovs.length;

  const ds = discs(d), multi = ds.length > 1;
  $('bg').innerHTML = (await Promise.all(ds.map(async x => !(x.background || []).length ? '' :
    (multi ? `<h3 class="disc-h">${esc(x.title)}</h3>` : '') + `<div class="accordion">` +
    (await Promise.all(x.background.map(async b => item('b-' + b.id, esc(b.title), await fragment('blocks', b.id), false)))).join('') + `</div>`))).join('');
  $('bg-sec').hidden = !allBg(d).length;

  $('open').innerHTML = await grouped(open, async q => { const f = await withBlocks(await fragment('questions', q.id)); return item(q.id,
    `<span class="qn">${isDep(q) ? '↳ ' : ''}${esc(q.id.toUpperCase())}</span>${esc(q.title)}${q.follows ? `<span class="tag dep-link" data-dep="${esc(q.follows)}">depends on ${esc(q.follows.toUpperCase())}</span>` : ''}${q._reopen || q.reopened ? '<span class="tag reo">reopened</span>' : ''}<span class="st tag${qState(q.id) === 'decided' ? ' ok' : ''}" id="st-${q.id}">${qState(q.id)}</span>`,
    (th => th.text + reopenInfo(q, sent) + (th.hist ? `<h3>Earlier rounds</h3>${th.hist}` : ''))(thread(q, f)) +
    `<div class="answer"><b>Your answer</b><div class="opts">${opts(q, sent)}</div>${decidedBox(q, sent)}
     <label class="form-label small2" for="n-${q.id}">Note or question to Claude</label>
     <textarea class="form-control" id="n-${q.id}" data-q="${q.id}" placeholder="Optional">${esc(draft[q.id]?.note || '')}</textarea></div>`,
    open[0] === q, f).replace('<div class="accordion-item"', `<div class="accordion-item${isDep(q) ? ' dep' : ''}"`); });
  $('open-sub').textContent = open.length ? `${open.length} open question${open.length > 1 ? 's' : ''}` : 'Nothing open.';

  $('res').innerHTML = await grouped(res, async q => { const f = await withBlocks(await fragment('questions', q.id)); return item(q.id,
    `<span class="qn">${esc(q.id.toUpperCase())}</span>${esc(q.title)}<span class="res-line">✓ ${esc(q.decision || 'resolved')}</span>`,
    (th => th.text + reopenInfo(q, sent) + `<h3>Your answers</h3>${th.hist || '<p class="small2">Decided before this tool.</p>'}`)(thread(q, f)) + reopenBtn(q, sent), false, f); });
  $('res-sec').hidden = !res.length;

  side(open, res, sent, ovs);
  spyAll();
  $('n-gen').value = draft.gen || '';
  $('form').disabled = sent; $('send-area').hidden = false;
  $('send').textContent = open.length ? 'Send answers to Claude' : 'Send note to Claude';
  $('state').className = 'state ' + (sent || !open.length ? 'wait' : 'turn');
  $('state').textContent = sent ? 'Sent.' : open.length ? 'Your turn' : 'Nothing open. You can still send Claude a note.';
  listenLine();
  $('sendmsg').textContent = ''; $('send').dataset.confirm = '';
  progress();
  applyRemarks(sent);
  if (keep) { const el = $(keep.id); if (el && !el.disabled) { el.focus({preventScroll: true}); try { el.setSelectionRange(keep.s, keep.e); } catch (e) {} } }
}

// ---- PG9 (G15, G17): remarks on selected sentences ----
// A remark = {n, scope, quote, text}; scope is the data-id of the section it sits in (a question
// id, or b-<block id>). Drafts live in draft.rmk; sent ones in the round's answers (remarks), and
// Claude's answers in remarkAnswers [{covers:[n,…], html}]: shown under the first remark covered.
const squash = t => String(t).replace(/\s+/g, '');
const rmkDrafts = () => Array.isArray(draft.rmk) ? draft.rmk : [];
// PG22 (G50 C): besides sections, a remark's scope can be n-<round> (Claude's answer to that round's note),
// gn-<note id> (Claude's answer to a General note) or c-<chat key> (Claude's replies in that micro chat).
// These "pseudo-sections" keep their boxes after a text change (the chat goes on) and nest up to depth 3.
const pseudo = sc => /^(n|gn|c)-/.test(sc || '');
function rmkAll(sent) {
  const out = [];
  const fo = T[cur].folds || {pending: [], done: []}, isDone = k => fo.done.some(x => x.key === k), dis = T[cur].threads?._dismissed || [];
  for (const a of T[cur].answers || []) for (const r of a.remarks || []) {
    const k = `${a.round}-${r.n}`; if ((isDone(k) && !pseudo(r.scope)) || dis.includes(k)) continue;   // PG10: folded in, no mark any more
    const ra = (a.remarkAnswers || []).find(x => (x.covers || []).includes(r.n));
    out.push({...r, key: `r${k}`, raw: k, round: a.round, ans: ra, first: ra && ra.covers[0] === r.n, lead: ra && ra.covers[0], fold: fo.pending.find(x => x.key === k), done: fo.done.find(x => x.key === k)});
  }
  for (const x of fo.pending) if (x.remark && !isDone(x.key)) out.push({...x.remark, n: '⚡', key: x.key, raw: x.key, nowFold: x});
  for (const x of fo.done) if (x.mode === 'note' && x.round == null) out.push({...x, n: '✓', key: x.key, raw: x.key, notedNow: true});   // PG14: sent "now", noted
    else if (x.round == null && pseudo(x.scope) && !dis.includes(x.key)) out.push({...x, n: '⚡', key: x.key, raw: x.key, nowDone: x});   // PG22: answered or text changed, the chat stays
  if (!sent || D().kind === 'general') for (const r of rmkDrafts()) out.push({...r, key: `d${r.n}`, raw: `d${r.n}`, draft: true});
  return out;
}
// PG22: numbers as the page shows them: per pseudo-section in send order (1, 2), inside a chat <parent>.<i>;
// the same rule as parley.py _label (drafts count last). Level: 1 = section / note answer, +1 per chat.
let rmkLab = () => '?', rmkLv = () => 1;
function rmkLabels() {
  const L = [], seen = new Set(), fo = T[cur].folds || {pending: [], done: []};
  const add = x => { if (!seen.has(x.key)) { seen.add(x.key); L.push(x); } };
  for (const a of T[cur].answers || []) { const t0 = Date.parse(String(a.sent || '').replace(' ', 'T')) || 0;
    for (const r of a.remarks || []) add({key: `${a.round}-${r.n}`, scope: r.scope || '', n: r.n, t: t0 + r.n / 1000}); }
  for (const x of fo.pending) if (x.remark) add({key: x.key, scope: x.remark.scope || '', t: +x.key.slice(3)});
  for (const x of fo.done) if (x.key.startsWith('now')) add({key: x.key, scope: x.scope || '', t: +x.key.slice(3)});
  for (const r of rmkDrafts()) add({key: 'd' + r.n, scope: r.scope || '', n: r.n, t: 1e15 + r.n});
  const by = Object.fromEntries(L.map(x => [x.key, x]));
  const lab = (k, dep = 0) => { const r = by[k]; if (!r || dep > 5) return '?'; const sc = r.scope;
    if (!pseudo(sc)) return k.startsWith('now') ? '⚡' : String(r.n);
    const i = L.filter(x => x.scope === sc).sort((a, b) => a.t - b.t).findIndex(x => x.key === k) + 1;
    if (!sc.startsWith('c-')) return String(i);
    const pk = sc.slice(2); return (/^g?note-/.test(pk) ? '↩' : lab(pk, dep + 1)) + '.' + i; };
  const lv = (sc, dep = 0) => { if (!String(sc).startsWith('c-') || dep > 5) return 1; const pk = sc.slice(2);
    return /^g?note-/.test(pk) ? 2 : (by[pk] ? lv(by[pk].scope, dep + 1) : 1) + 1; };
  rmkLab = lab; rmkLv = lv;
}
// the element a scope stands for
function secOf(sc) {
  sc = sc || '';
  if (sc.startsWith('c-')) return document.querySelector(`[data-chat="${CSS.escape(sc.slice(2))}"]`);
  if (/^g?n-/.test(sc)) return document.querySelector(`.reply[data-rscope="${CSS.escape(sc)}"]`);
  return document.querySelector(`.accordion-collapse[data-id="${CSS.escape(sc)}"] .accordion-body`);
}
// in a chat only Claude's own texts count (.cl-t), not those of chats nested inside it
const inChat = box => n => !!n.parentElement.closest('.cl-t') && n.parentElement.closest('[data-chat]') === box && !n.parentElement.closest('textarea, sup');
const scopeWhere = sc => sc.startsWith('c-') ? (/^g?note-/.test(sc.slice(2)) ? 'reply in the chat under the answer' : `reply in chat ${rmkLab(sc.slice(2))}`) : 'the answer';
// wrap the text of `quote` inside `box` in <mark>s (several when it crosses elements); returns the marks
function markQuote(box, quote, key, ok) {
  const want = squash(quote); if (!want) return [];
  const map = [], w = document.createTreeWalker(box, NodeFilter.SHOW_TEXT, {acceptNode: n =>
    (ok ? !ok(n) : n.parentElement.closest('.rmk-box, textarea, .answer, script, style, svg, .closer, .nchat')) ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT});
  let str = '';
  for (let n; (n = w.nextNode());) for (let i = 0; i < n.data.length; i++) if (!/\s/.test(n.data[i])) { map.push([n, i]); str += n.data[i]; }
  const at = str.indexOf(want); if (at < 0) return [];
  const first = map[at], last = map[at + want.length - 1], marks = [];
  const nodes = [...new Set(map.slice(at, at + want.length).map(m => m[0]))];
  for (const n of nodes) {
    const from = n === first[0] ? first[1] : 0, to = n === last[0] ? last[1] + 1 : n.data.length;
    const r = document.createRange(); r.setStart(n, from); r.setEnd(n, to);
    const m = document.createElement('mark'); m.className = 'rmk'; m.dataset.r = key;
    try { r.surroundContents(m); marks.push(m); } catch (e) {}
  }
  return marks;
}
function rmkBox(r, sent) {
  const d = document.createElement('div'); d.className = 'rmk-box' + (r.draft ? ' draft' : ''); d.id = 'rb-' + r.key;
  if (r.draft) d.innerHTML = `<b>Your remark ${r.n}</b>${r.quote ? '' : ' <span class="tag">whole section</span>'} <span class="small2">(draft, sent with the round)</span>
    <textarea class="form-control" id="rmk-${r.key}" data-rmk="${r.n}" rows="2" placeholder="Your remark">${esc(r.text || '')}</textarea>
    <div class="rmk-row"><label class="small2"><input type="radio" name="rmode-${r.n}" data-rmode="${r.n}" value="answer"${r.mode !== 'fold' && r.mode !== 'note' ? ' checked' : ''}> Answer me</label>
    <label class="small2"><input type="radio" name="rmode-${r.n}" data-rmode="${r.n}" value="fold"${r.mode === 'fold' ? ' checked' : ''}> Change the text</label>
    <label class="small2" title="Claude reads it and acts on it, but writes nothing back"><input type="radio" name="rmode-${r.n}" data-rmode="${r.n}" value="note"${r.mode === 'note' ? ' checked' : ''}> Just so you know</label>
    <span class="ms-auto"><button type="button" class="btn btn-out btn-sm" data-foldnow="${r.n}"${listen[cur] === 'wait' ? '' : ' title="No session listens on this tab right now: it waits for the next one"'}>⚡ ${r.mode === 'fold' ? 'Change the text now' : r.mode === 'note' ? 'Send now' : 'Answer now'}</button> <a href="#" class="small2" data-rmkdel="${r.n}">Delete</a></span></div>`;
  else if (r.notedNow) d.innerHTML = `<span class="small2">Remark · just so you know · ${esc((r.at || '').slice(11, 16))}</span><div style="white-space:pre-wrap">${esc(r.text || '')}</div><div class="small2">✓ noted by Claude</div>`;
  else if (r.nowFold && r.nowFold.remark?.mode === 'note') d.innerHTML = `<span class="small2">Remark · just so you know · sent at ${esc(r.nowFold.at.slice(11, 16))}</span><div style="white-space:pre-wrap">${esc(r.text || '')}</div><div class="small2">${r.nowFold.taken ? '<span class="spin-ic">⟳</span> Claude is reading it …' : 'Waiting for a session listening on this tab …'}</div>`;
  else if (r.nowFold) d.innerHTML = `<span class="small2">Remark · sent at ${esc(r.nowFold.at.slice(11, 16))} ${r.nowFold.remark?.mode === 'answer' ? 'to be answered now' : 'to change the text now'}</span><div style="white-space:pre-wrap">${esc(r.text || '')}</div><div class="small2">${r.nowFold.taken ? '<span class="spin-ic">⟳</span> ' + (r.nowFold.remark?.mode === 'answer' ? 'Claude is answering …' : 'Claude is changing the text …') : 'Waiting for a session listening on this tab …'}</div>`;
  else if (r.mode === 'note') d.innerHTML = `<span class="small2">Remark ${r.n} · round ${r.round} · just so you know</span><div style="white-space:pre-wrap">${esc(r.text || '')}</div><div class="small2">${r.ans?.noted ? '✓ noted by Claude' : 'Claude will take note (no answer)'}</div>`;   // PG14 (G28 A)
  else d.innerHTML = `<span class="small2">Remark ${r.n} · round ${r.round}</span><div style="white-space:pre-wrap">${esc(r.text || '')}</div>` +
    (r.first ? `<div class="reply"><b>Claude</b><div class="cl-t">${r.ans.html}</div></div>` : r.ans ? `<div class="small2">answered together with <a href="#" data-gormk="r${r.round}-${r.lead}">remark ${r.lead}</a> ↑</div>` : r.mode === 'fold' ? '' : '<div class="small2">not answered yet</div>') +
    (r.mode === 'fold' && !r.ans && !r.fold ? '<div class="small2 mt-1">The text will be changed from it.</div>' : threadHtml(`${r.round}-${r.n}`, sent) + foldCtl(r.round, r.n));
  if (r.round && r.mode !== 'note') { d.dataset.chat = r.raw; d.dataset.lv = 1; }   // PG22: its chat can take remarks
  return d;
}
// PG22 (G50 C): the remark box on a note answer or a chat reply, as in the mock-ups: head, your text,
// Claude's answer, state, then the micro chat (Reply, Send now / With next Send, Change the text, Delete chat)
const MODE = {answer: 'Answer', fold: 'Change the text', note: 'Just so you know'};
function nbox(r, sent, lab, lv) {
  const d = document.createElement('div'); d.className = `rmk-box nb lv${lv}` + (r.draft ? ' draft' : ''); d.id = 'rb-' + r.key;
  const gen = D().kind === 'general', q = r.quote.length > 60 ? r.quote.slice(0, 57) + '…' : r.quote;
  const up = `<a href="#" class="nb-up" data-gormk="${esc(r.key)}" title="Back to the marked text">↑</a>`;
  if (r.draft) {
    d.innerHTML = `<b>Your remark ${esc(lab)}</b> <span class="small2">on "${esc(q)}" · ${gen ? 'draft: sent only with ⚡ (General has no rounds)' : 'draft, goes with your next Send'}</span> ${up}
    <textarea class="form-control" id="rmk-${r.key}" data-rmk="${r.n}" rows="2" placeholder="Your remark">${esc(r.text || '')}</textarea>
    <div class="rmk-row"><label class="small2"><input type="radio" name="rmode-${r.n}" data-rmode="${r.n}" value="answer"${r.mode !== 'fold' && r.mode !== 'note' ? ' checked' : ''}> Answer me</label>
    <label class="small2"><input type="radio" name="rmode-${r.n}" data-rmode="${r.n}" value="fold"${r.mode === 'fold' ? ' checked' : ''}> Change the text</label>
    <label class="small2" title="Claude reads it and acts on it, but writes nothing back"><input type="radio" name="rmode-${r.n}" data-rmode="${r.n}" value="note"${r.mode === 'note' ? ' checked' : ''}> Just so you know</label>
    <span class="ms-auto"><button type="button" class="btn btn-acc btn-sm" data-foldnow="${r.n}"${listen[cur] === 'wait' ? '' : ' title="No session listens on this tab right now: it waits for the next one"'}>⚡ ${r.mode === 'fold' ? 'Change the text now' : r.mode === 'note' ? 'Send now' : 'Answer now'}</button> <a href="#" class="small2" data-rmkdel="${r.n}">Delete</a></span></div>`;
    return d;
  }
  const mode = r.nowFold ? r.nowFold.remark?.mode : r.nowDone ? (r.nowDone.asked || r.nowDone.mode) : r.notedNow ? 'note' : r.mode;
  const changed = `✎ Text changed: ${esc(scopeWhere(r.scope))}`;
  let ans = '', st = '', chat = '';
  if (r.nowFold) st = r.nowFold.taken ? `<span class="spin-ic">⟳</span> ${mode === 'answer' ? 'Claude is answering …' : mode === 'note' ? 'Claude is reading it …' : 'Claude is changing the text …'}` : '⟳ waiting for a session listening on this tab …';
  else if (r.notedNow) st = '✓ noted by Claude';
  else if (r.nowDone) { const x = r.nowDone; ans = x.mode === 'answer' ? x.what : x.answer || ''; if (x.mode !== 'answer') st = changed + (x.what ? ` <span class="small2">(${esc(x.what)})</span>` : ''); chat = threadHtml(r.raw, sent, true); }
  else if (r.mode === 'note') st = r.ans?.noted ? '✓ noted by Claude' : 'Claude will take note (no answer)';
  else {
    if (r.first) ans = r.ans.html;
    st = r.done ? changed : r.ans && !r.first ? `answered together with <a href="#" data-gormk="r${r.round}-${r.lead}">remark ${esc(rmkLab(r.round + '-' + r.lead))}</a> ↑` : r.ans ? '' : r.mode === 'fold' ? (r.fold ? '' : 'The text will be changed from it (with the round).') : 'not answered yet';
    chat = threadHtml(r.raw, sent, true);
  }
  d.innerHTML = `<div class="small2 nb-h">Remark ${esc(lab)} · "${esc(q)}" · ${MODE[mode] || 'Answer'}${r.round ? ` · round ${r.round}` : ''} ${up}</div><div class="nb-t">${esc(r.text || '')}</div>` +
    (ans ? `<div class="thr cl nb-ans"><b>Claude</b> · <div class="cl-t">${ans}</div></div>` : '') + (st ? `<div class="small2 nb-st">${st}</div>` : '') + chat;
  if (chat || ans) { d.dataset.chat = r.raw; d.dataset.lv = lv; }
  return d;
}
function placeN(r, sec, sent) {
  const lab = rmkLab(r.raw), chatSc = r.scope.startsWith('c-');
  let host = null;
  const folded = r.done || (r.nowDone && r.nowDone.mode !== 'answer');
  if (folded) { const sp = sec.querySelector(`span.folded[data-fold="${CSS.escape(r.raw)}"]`); if (sp) host = sp; }   // the text changed: the box sits at the new passage
  if (!host) {
    const marks = markQuote(sec, r.quote, r.key, chatSc ? inChat(sec) : null);
    if (!marks.length) return false;
    host = marks[marks.length - 1];
    const sup = document.createElement('sup'); sup.textContent = lab; host.append(sup);
    marks.forEach(m => { m.classList.add('rmk-j'); m.title = 'Remark ' + lab + ': click to go to its chat'; });
  }
  const row = chatSc ? (host.closest('.thr, .reply, .nb-ans') || host.parentElement) : sec;
  let kids = row.nextElementSibling;
  if (!kids || !kids.classList.contains('rmk-kids')) { kids = document.createElement('div'); kids.className = 'rmk-kids'; row.after(kids); }
  kids.append(nbox(r, sent, lab, rmkLv(r.scope)));
  return true;
}
let rmkLost = [];
function applyRemarks(sent) {
  rmkLost = []; rmkLabels();
  foldMarks();   // section boxes of remarks sent at once first: chats nested in them need them
  let todo = rmkAll(sent);
  for (let pass = 0; pass < 4 && todo.length; pass++) {   // PG22: parents before the remarks nested in their chats
  const left = [];
  for (const r of todo) {
    const sec = secOf(r.scope);
    if (pseudo(r.scope)) { if (!sec) left.push(r); else if (!placeN(r, sec, sent)) rmkLost.push(r); continue; }
    if (!r.quote) {   // PG14 (G26 A): about the whole section: the box sits at the section's end
      if (!sec) { rmkLost.push(r); continue; }
      const end = sec.querySelector(':scope > .secnote-end'); end ? end.before(rmkBox(r, sent)) : sec.append(rmkBox(r, sent)); continue;
    }
    const marks = sec ? markQuote(sec, r.quote, r.key) : [];
    if (!marks.length) { rmkLost.push(r); continue; }
    const lastM = marks[marks.length - 1], sup = document.createElement('sup'); sup.textContent = ' ' + r.n; lastM.append(sup);
    const host = lastM.closest('p, li, td, th, pre, h3, h4, blockquote, .hist, .reply') || lastM.parentElement;
    if (/^T[DH]$/.test(host.tagName)) host.append(rmkBox(r, sent)); else host.insertAdjacentElement('afterend', rmkBox(r, sent));
  }
  todo = left;
  }
  rmkLost.push(...todo);
  foldMarks();
  rmkPanel();
}
// PG10: passages Claude rewrote from a remark carry <span class="folded" data-fold="key">; a quiet ✎,
// hover shows the remark and the sentence before. PG12 (G22 D): a new fold makes the page jump to it
// and flash; it is retired by your next request in that tab (seen[key]: 'shown' → 'gone';
// numbers from the old round rule count as gone).
const fseenKey = () => `discuss:foldseen:${cur}`;
const fGone = v => v === 'gone' || typeof v === 'number';
function retireShown() {   // called on every request: Send, Send now, Fold in now, a new remark
  let seen = {}; try { seen = JSON.parse(localStorage.getItem(fseenKey()) || '{}'); } catch (e) {}
  for (const k in seen) if (seen[k] === 'shown') seen[k] = 'gone';
  try { localStorage.setItem(fseenKey(), JSON.stringify(seen)); } catch (e) {}
}
function foldJump(k, scope) {
  const go = () => { const el = document.querySelector(`span.folded[data-fold="${CSS.escape(k)}"]`) || document.getElementById('fb-' + k);
    if (!el) return; for (let p = el; p; p = p.parentElement) if (p.tagName === 'DETAILS') p.open = true;   // PG22: answers sit in closed rounds
    const rc = el.getBoundingClientRect(); if (rc.top < 110 || rc.bottom > innerHeight - 100) el.scrollIntoView({block: 'center', behavior: 'smooth'});   // PG22b: on the screen already: only the flash
    el.classList.remove('chg-flash'); void el.offsetWidth; el.classList.add('chg-flash'); };
  const col = document.querySelector(`.accordion-collapse[data-id="${CSS.escape(scope || '')}"]`);
  if (col && !col.classList.contains('show')) { document.querySelector(`[data-go="${CSS.escape(scope)}"]`)?.click(); setTimeout(go, 600); } else setTimeout(go, 50);
}
function foldMarks() {
  const fo = T[cur].folds || {done: []}, show = localStorage.getItem('discuss:showfolds') === '1';
  let seen = {}; try { seen = JSON.parse(localStorage.getItem(fseenKey()) || '{}'); } catch (e) {}
  let jump = null;
  // new folds are found in the fold list, not in the page (closed sections are not rendered); newest first
  // a key can be folded again (a chat folded in): one entry per key, the latest; seen per fold (key@time)
  const last = new Map(); for (const x of fo.done) if (x.mode !== 'note') last.set(x.key, x);   // a noted remark changed no text
  const fid = x => x.key + '@' + x.at, gone = x => fGone(seen[fid(x)] ?? seen[x.key]);
  for (const x of [...last.values()].reverse()) if (!(fid(x) in seen) && !(x.key in seen && last.get(x.key) === fo.done.find(y => y.key === x.key)) && !(T[cur].threads?._dismissed || []).includes(x.key)) { seen[fid(x)] = 'shown'; jump ||= [x.key, x.scope]; }
  document.querySelectorAll('span.folded[data-fold]').forEach(sp => {
    const k = sp.dataset.fold, x = last.get(k);
    if (!x) return;
    if (!sp.querySelector('sup.fold-ic')) sp.insertAdjacentHTML('beforeend', '<sup class="fold-ic">✎</sup>');
    sp.classList.toggle('retired', !show && gone(x));
  });
  // a fold that changed nothing has no marked passage: show it as a box at the sentence you remarked on
  for (const x of last.values()) {
    if (pseudo(x.scope) || document.querySelector(`span.folded[data-fold="${CSS.escape(x.key)}"]`) || document.getElementById('fb-' + x.key) || (T[cur].threads?._dismissed || []).includes(x.key)) continue;
    const sec = document.querySelector(`.accordion-collapse[data-id="${CSS.escape(x.scope || '')}"] .accordion-body`);
    const marks = sec ? markQuote(sec, x.quote, 'f' + x.key) : [];
    if (!marks.length) continue;
    const th = (T[cur].threads || {})[x.key] || [];
    // a chat keeps its box, unless it was folded in after its last entry (then it goes like any marker)
    const chatFolded = th.length && String(x.at) >= String(th[th.length - 1].at);
    const hide = !show && (chatFolded || (gone(x) && !th.length));   // a folded-in chat goes at once; a chat in progress stays
    marks.forEach(m => m.classList.add('rmk-f'));
    if (hide) { marks.forEach(m => m.replaceWith(...m.childNodes)); continue; }
    const host = marks[marks.length - 1].closest('p, li, td, th, pre, h3, h4, blockquote, .hist, .reply') || marks[marks.length - 1].parentElement;
    const b = document.createElement('div'); b.className = 'rmk-box'; b.id = 'fb-' + x.key; b.dataset.chat = x.key; b.dataset.lv = 1;
    b.innerHTML = `<span class="small2">Your remark · ${esc(String(x.at).slice(0, 16))}</span><div style="white-space:pre-wrap">${esc(x.text)}</div><div class="reply"><b>Claude</b>${x.mode === 'answer' ? `<div class="cl-t">${x.what || ''}</div>` : '✎ ' + esc(x.what || 'text changed')}</div>` + threadHtml(x.key, sentRound(T[cur]));
    if (/^T[DH]$/.test(host.tagName)) host.append(b); else host.insertAdjacentElement('afterend', b);
  }
  try { localStorage.setItem(fseenKey(), JSON.stringify(seen)); } catch (e) {}
  if (jump) foldJump(...jump);
  const sw = $('show-folds'); if (sw) sw.checked = show;
}
const foldTip = Object.assign(document.createElement('div'), {className: 'fold-tip', hidden: true});
document.body.append(foldTip);
document.addEventListener('mouseover', e => {
  const sp = e.target.closest('span.folded[data-fold]:not(.retired)');
  if (!sp) { if (!e.target.closest('.fold-tip')) foldTip.hidden = true; return; }
  const x = (T[cur].folds?.done || []).find(y => y.key === sp.dataset.fold); if (!x) return;
  foldTip.innerHTML = `<b>✎ Changed from your remark${x.n ? ' ' + x.n : ''}</b> <span class="small2">(${x.round ? 'round ' + x.round : 'sent at once'}, ${esc(x.at.slice(0, 16))})</span><br><i>"${esc(x.text)}"</i>` +
    `<div class="small2 fold-before">Before: "${esc(x.quote)}"</div>` + (x.what ? `<div class="small2">${esc(x.what)}</div>` : '');
  const rc = sp.getBoundingClientRect();
  Object.assign(foldTip.style, {top: (rc.bottom + window.scrollY + 6) + 'px', left: Math.max(8, Math.min(rc.left + window.scrollX, window.innerWidth - 460)) + 'px'});
  foldTip.hidden = false;
});
document.addEventListener('shown.bs.collapse', () => foldMarks());
document.addEventListener('change', e => { if (e.target.id === 'show-folds') { localStorage.setItem('discuss:showfolds', e.target.checked ? '1' : '0'); foldMarks(); } });
async function foldAsk(ds, el) {
  retireShown();
  // PG22b: the box it was done in keeps its place (a draft sent now becomes the box rb-<new key>, at the same top)
  const k0 = ds.foldlater || ds.foldlaternow || ds.foldundo, box = ds.foldnow ? $('rb-d' + ds.foldnow) : k0 && boxOf(k0);
  const chain = chainOf(el, box ? chainOf(box) : []), btop = box && box.getBoundingClientRect().top;
  // PG11: text typed in a chat's reply field goes with the fold (part of the chat Claude folds in)
  const fk = ds.foldlater || ds.foldlaternow, w = fk ? ((readDraft(cur).thrw || {})[fk] || '').trim() : '';
  if (w) {
    const r0 = await fetch(base() + 'reply', {method: 'POST', headers: {'Content-Type': 'application/json'}, body: JSON.stringify({key: fk, text: w, now: !!ds.foldlaternow, fold: true})});
    if (!r0.ok) { alert('Could not send (' + r0.status + ').'); return; }
    const tw = readDraft(cur).thrw || {}; delete tw[fk]; setDraft('thrw', null, tw);
    T[cur].threads = await fetchJ(base() + 'threads', true).catch(() => T[cur].threads);
  }
  let body;
  if (ds.foldnow) {
    const r = rmkDrafts().find(x => x.n === +ds.foldnow); if (!r) return;
    if (!(r.text || '').trim()) { alert('Write your remark first.'); return; }
    body = {now: true, remark: {scope: r.scope, quote: r.quote, text: r.text, mode: r.mode === 'fold' || r.mode === 'note' ? r.mode : 'answer'}};
  } else {
    body = {key: ds.foldlater || ds.foldlaternow || ds.foldundo, now: !!ds.foldlaternow, undo: !!ds.foldundo};
  }
  const r = await fetch(base() + 'fold', {method: 'POST', headers: {'Content-Type': 'application/json'}, body: JSON.stringify(body)});
  if (!r.ok) { alert(r.status === 409 ? 'Claude is already working on it.' : 'Could not send (' + r.status + ').'); return; }
  const key = (await r.json().catch(() => ({}))).key;
  if (ds.foldnow || ds.foldlaternow) markSent();
  if (ds.foldnow) setDraft('rmk', null, rmkDrafts().filter(x => x.n !== +ds.foldnow));
  T[cur].folds = await fetchJ(base() + 'folds', true);
  holdNext = ds.foldnow && key && box ? [{sel: '#rb-' + CSS.escape(key), top: btop}, ...chain] : chain; render();
}
// PG11 (G20): a remark thread (micro chat). Entries in T[cur].threads[key]; replies kept for the next
// PG24 (G57 A): a chat reply that is only typed (draft.thrw) goes with the main Send, as if "With next Send" had been pressed
function promoteTyped() {
  const d = readDraft(cur), thr = d.thr || {}, thrw = d.thrw || {}; let n = 0;
  for (const [k, v] of Object.entries(thrw)) { const t = (v || '').trim(); if (t) { (thr[k] ||= []).push(t); delete thrw[k]; n++; } }
  if (n) { setDraft('thr', null, thr); setDraft('thrw', null, thrw); }
  return n;
}
// Send in draft.thr[key] (list), the reply being typed in draft.thrw[key].
function threadHtml(k, sent, foldAll) {   // foldAll (PG22): "Change the text" also for remarks sent with a round
  const th = (T[cur].threads || {})[k] || [], last = th[th.length - 1];
  const t = s => esc(String(s || '').slice(11, 16));
  let h = th.map((e, i) => e.who === 'claude' ? `<div class="thr cl" id="te-${k}-${i}"><b>Claude</b> <span class="small2">${t(e.at)}</span><div class="cl-t">${e.html}</div></div>`
    : `<div class="thr me" id="te-${k}-${i}"><b>You</b> <span class="small2">${t(e.at)}${e.now ? '' : ' · with a Send'}</span>${aboutQ(e.quote)}<div style="white-space:pre-wrap">${esc(e.text)}</div></div>`).join('');
  const gen = T[cur]?.D?.kind === 'general';   // PG20: General has no rounds; every reply sent there wakes its listener
  if (last && last.who === 'you') h += `<div class="thr cl"><b>Claude</b> <div class="small2">${last.taken ? '<span class="spin-ic">⟳</span> is writing …' : last.now || gen ? 'waiting for a session listening on this tab …' : 'answers after you send the round'}</div></div>`;
  const kept = ((draft.thr || {})[k] || []).map(kx);
  h += kept.map((x, i) => `<div class="thr me draft" id="tk-${k}-${i}"><b>You</b> <span class="small2">draft · goes with your next Send · <a href="#" data-thrdel="${k}|${i}">Delete</a></span>${aboutQ(x.quote)}<div style="white-space:pre-wrap">${esc(x.text)}</div></div>`).join('');
  if (!sent) {
    const fp = (T[cur].folds?.pending || []).find(x => x.key === k);
    const fold = !(foldAll ? !/^g?note-/.test(k) : k.startsWith('now')) ? '' : fp ? `<span class="small2">${fp.taken ? '<span class="spin-ic">⟳</span> Claude is changing the text …' : fp.now ? 'Change the text now: waiting for a listening session …' : `Text change requested (next Send) · <a href="#" data-foldundo="${k}">Undo</a>`}</span>`
      : `<span class="small2">Change the text from this chat:</span> <button type="button" class="btn btn-out btn-sm" data-foldlaternow="${k}" title="Sends it at once; the session listening on this tab rewrites the text within minutes">Now</button> ${gen ? '' : `<button type="button" class="btn btn-out btn-sm" data-foldlater="${k}" title="Waits until you send the round">With next Send</button>`}`;
    h += `<div class="thr-reply" id="tr-${k}"><textarea class="form-control" rows="2" id="thr-${k}" data-thr="${k}" placeholder="Reply">${esc((draft.thrw || {})[k] || '')}</textarea>
    <div class="rmk-row mt-1"><button type="button" class="btn btn-acc btn-sm" data-thrnow="${k}">➤ Send now</button><button type="button" class="btn btn-out btn-sm" data-thrlater="${k}">With next Send</button>
    <span class="ms-auto">${fold} <a href="#" class="small2" data-thrkill="${k}">Delete chat</a></span></div></div>`;
  } else if (k.startsWith('note-') && !th.length) return '';   // PG20: a note chat with no entries yet needs no box while the round is out
  return `<div class="thread">${h}</div>`;
}
// PG20 (G47 A): the same micro chat under an answered note: note-<round> (a tab's round note),
// gnote-<note id> (General note; its thread lives in the general topic folder)
// PG21 (G49 A): a note chat without entries, kept drafts, typed text or a quote shows only "↩ Reply";
// a click opens the box (noteOpen, for this page). A deleted chat goes back to the link.
const noteOpen = new Set();
function noteChat(k, sent) {
  const busy = ((T[cur].threads || {})[k] || []).length || ((draft.thr || {})[k] || []).length || ((draft.thrw || {})[k] || '').trim();
  if (!busy && !noteOpen.has(k)) return sent && k.startsWith('note-') ? '' : `<div class="thr-link"><a href="#" class="small2" data-thropen="${k}">↩ Reply</a></div>`;
  return `<div class="nchat" data-chat="${k}" data-lv="1">${threadHtml(k, sent)}</div>`;   // PG22: its replies can take remarks
}
const kx = x => typeof x === 'string' ? {text: x} : x;   // a kept reply: text, or {text, quote} (old PG21 drafts)
const aboutQ = (q, box) => q ? `${box ? '' : ' <span class="small2">· about:</span>'}<div class="thr-quote">"${esc(q)}"</div>` : '';
async function threadAct(ds, el) {
  const d = readDraft(cur), thr = d.thr || {}, thrw = d.thrw || {};
  const hk = ds.thrnow || ds.thrlater || (ds.thrdel || '').split('|')[0], chain = chainOf(el, boxOf(hk) ? chainOf(boxOf(hk)) : []);   // PG22b: the chat box keeps its place
  if (ds.thrdel) { const [k, i] = ds.thrdel.split('|'); (thr[k] || []).splice(+i, 1); if (thr[k] && !thr[k].length) delete thr[k]; setDraft('thr', null, thr); holdNext = chain; return render(); }
  const k = ds.thrnow || ds.thrlater, text = (thrw[k] || '').trim();
  if (ds.thrnow && text) retireShown();
  if (!text) { alert('Write your reply first.'); return; }
  if (ds.thrlater) { (thr[k] ||= []).push(text); delete thrw[k]; setDraft('thr', null, thr); setDraft('thrw', null, thrw); holdNext = chain; await render(); focusField('thr-' + k, 'tr-' + k); return; }
  const r = await fetch(base() + 'reply', {method: 'POST', headers: {'Content-Type': 'application/json'}, body: JSON.stringify({key: k, text, now: true})});
  if (!r.ok) { alert('Could not send (' + r.status + ').'); return; }
  delete thrw[k]; setDraft('thrw', null, thrw); markSent();
  T[cur].threads = await fetchJ(base() + 'threads', true); holdNext = chain; await render(); focusField('thr-' + k, 'tr-' + k);   // chat on: the reply field keeps the focus
}
function foldCtl(round, n) {   // PG10: fold a sent remark in later (also from the notes list)
  const p = (T[cur].folds?.pending || []).find(x => x.key === `${round}-${n}`), sent = sentRound(T[cur]);
  if (p) return `<div class="small2 mt-1">${p.taken ? '<span class="spin-ic">⟳</span> Claude is changing the text …' : p.now ? 'Change the text now: waiting for a session listening on this tab …' : `Text change requested (goes with your next Send) · <a href="#" data-foldundo="${round}-${n}">Undo</a>`}</div>`;
  return `<div class="mt-1"><button type="button" class="btn btn-out btn-sm" data-foldlater="${round}-${n}"${sent ? ' disabled' : ''}>Change the text</button> <span class="small2">goes with your next Send · <a href="#" data-foldlaternow="${round}-${n}">or change it now</a></span></div>`;
}
function rmkPanel() {   // the list in the ✎ Note panel
  const el = $('fab-rmk'); if (!el) return;
  const ds = rmkDrafts(), lost = new Set(rmkLost.map(r => r.key));
  el.innerHTML = ds.length ? `<b class="small2">Your remarks (${ds.length})</b>` + ds.map(r => `<a href="#" class="rmk-li" data-gormk="d${r.n}"><b>${esc(rmkLab('d' + r.n))}</b> ${r.quote ? `"${esc(r.quote.length > 60 ? r.quote.slice(0, 57) + '…' : r.quote)}"` : '<i>whole section</i>'}${lost.has('d' + r.n) ? ' <span class="tag">sentence changed</span>' : ''}<span class="small2"> ${esc((r.text || '').slice(0, 60)) || '(no text yet)'}</span></a>`).join('') : '<span class="small2">Select a sentence anywhere to add a remark.</span>';
  $('fab-note').classList.toggle('has', !!(draft.gen || '').trim() || ds.length > 0);
}
// selecting text shows "💬 Remark" above the selection
const rmkBtn = Object.assign(document.createElement('button'), {type: 'button', className: 'rmk-btn', textContent: '💬 Remark', hidden: true});
document.body.append(rmkBtn);
let rmkSel = null, rmkSelEl = null;   // PG22b: rmkSelEl = where you selected (its box keeps its place)
document.addEventListener('mouseup', () => setTimeout(() => {
  const sel = window.getSelection(), txt = sel && !sel.isCollapsed ? sel.toString().trim() : '';
  const an = sel && sel.rangeCount ? sel.getRangeAt(0).commonAncestorContainer : null, el = an && (an.nodeType === 1 ? an : an.parentElement);
  // PG22 (G50 C): Claude's text in a chat (depth < 3) or Claude's answer to a note is a scope of its own
  const cl = el && el.closest('.cl-t'), box = cl && cl.closest('[data-chat]'), rs = !box && el && el.closest('.reply[data-rscope]');
  if ((box || rs) && el.closest('textarea, input')) { rmkBtn.hidden = true; rmkSel = null; return; }
  if (box || rs) {
    if (!txt || txt.length < 3 || view === 'settings' || (box && +box.dataset.lv >= 3) || (sentRound(T[cur]) && D().kind !== 'general')) { rmkBtn.hidden = true; rmkSel = null; return; }
    const rc = sel.getRangeAt(0).getBoundingClientRect();
    rmkSel = {scope: box ? 'c-' + box.dataset.chat : rs.dataset.rscope, quote: txt.replace(/\s+/g, ' ').slice(0, 400)}; rmkSelEl = el;
    Object.assign(rmkBtn.style, {top: (rc.top + window.scrollY - 40) + 'px', left: (rc.left + window.scrollX + Math.min(rc.width / 2, 200) - 50) + 'px'});
    rmkBtn.hidden = false; return;
  }
  const sec = el && el.closest('.accordion-collapse[data-id] .accordion-body');
  if (!txt || txt.length < 3 || !sec || el.closest('.answer, textarea, input, .rmk-box') || sentRound(T[cur]) || view === 'settings') { rmkBtn.hidden = true; rmkSel = null; return; }
  const rc = sel.getRangeAt(0).getBoundingClientRect();
  rmkSel = {scope: sec.closest('.accordion-collapse').dataset.id, quote: txt.replace(/\s+/g, ' ').slice(0, 400)}; rmkSelEl = el;
  Object.assign(rmkBtn.style, {top: (rc.top + window.scrollY - 40) + 'px', left: (rc.left + window.scrollX + Math.min(rc.width / 2, 200) - 50) + 'px'});
  rmkBtn.hidden = false;
}, 10));
rmkBtn.addEventListener('mousedown', e => e.preventDefault());   // keep the selection
rmkBtn.addEventListener('click', async () => {
  if (!rmkSel) return;
  const ds = rmkDrafts(), n = ds.reduce((m, r) => Math.max(m, r.n), 0) + 1;
  retireShown();
  setDraft('rmk', null, [...ds, {n, ...rmkSel, text: ''}]);
  rmkBtn.hidden = true; rmkSel = null; window.getSelection().removeAllRanges();
  hold(rmkSelEl); await render();
  focusField('rmk-d' + n, 'rb-d' + n);   // PG22b: no jump to the new box; scrolled only if it is off the screen
});

// PG14 (G26 A): "✎ note" in a section's title bar and at its end = a remark about the whole section
document.addEventListener('click', async e => {
  const a = e.target.closest('[data-secnote]'); if (!a) return;
  e.preventDefault(); e.stopPropagation();
  if (sentRound(T[cur]) || view === 'settings') return;
  const scope = a.dataset.secnote, ds = rmkDrafts(), n = ds.reduce((m, r) => Math.max(m, r.n), 0) + 1;
  openSet.add(scope);
  retireShown();
  setDraft('rmk', null, [...ds, {n, scope, quote: '', text: ''}]);
  hold(a); await render();
  focusField('rmk-d' + n, 'rb-d' + n);
}, true);

// ---- General tab: notes at any time (about a topic, a new topic, or by the way) ----
function renderGeneral(keep) {
  ['ov-sec', 'bg-sec', 'res-sec'].forEach(id => $(id).hidden = true);
  $('open-h').textContent = 'Your notes';
  const all = T[cur].notes || [], N = settings?.notes_shown || 30;
  const rsc = rmkScopes();   // PG22: an answer that carries remarks is always shown
  const notes = showAllNotes ? all : all.filter((n, i) => i < N || rsc.has('gn-' + n.id));   // PG3 (G1): newest n (Settings), "show all" for the rest
  const name = id => T[id]?.D?.title || ({'new': 'New topic', btw: 'By the way'})[id] || id;
  if (!Array.isArray(draft.about)) setDraft('about', null, prevTab && T[prevTab] ? [prevTab] : []);   // K4: pre-tick the tab you came from
  const about = new Set(draft.about);
  const abouts = n => (Array.isArray(n.about) ? n.about : [n.about]).map(name).join(', ');
  const choices = [...order.filter(id => id !== cur).map(id => [id, T[id]?.D?.title || id]), ['new', 'New topic'], ['btw', 'By the way']];
  $('open').innerHTML = `<div class="answer"><fieldset id="g-about" class="g-about"><legend class="form-label"><b>About</b> <span class="small2">(one or more)</span></legend>
    ${choices.map(([v, l]) => `<label class="g-chip"><input type="checkbox" data-about="${esc(v)}"${about.has(v) ? ' checked' : ''}> ${esc(l)}</label>`).join('')}</fieldset>
    <label class="form-label mt-2" for="g-text"><b>Your note</b></label>
    <textarea class="form-control" id="g-text" rows="4" placeholder="A note for a topic (also while Claude works on it), a new topic, or a by-the-way question">${esc(draft.gtext || '')}</textarea>
    <div class="mt-2 small2">Quick: ${['Rubber-duck review, please', 'Where do we stand?', 'What are you doing right now?'].map(t => `<button type="button" class="btn btn-out btn-sm me-1 mb-1" data-preset="${esc(t)}">${esc(t)}</button>`).join('')}</div>
    <button class="btn btn-acc mt-2" id="g-send" type="button">Send</button> <span class="small2" id="g-msg"></span></div>
    <h3 class="disc-h">Earlier notes</h3>` +
    (all.length > N ? `<p class="small2">${showAllNotes ? `All ${all.length} notes.` : `The newest ${N} of ${all.length} notes.`} <a href="#" data-allnotes>${showAllNotes ? `Show only the newest ${N}` : `Show all ${all.length}`}</a></p>` : '') +
    (notes.length ? notes.map(n => `<div class="hist" id="note-${esc(n.id)}"><span class="small2">${esc(n.sent)}</span> · <b>${esc(abouts(n))}</b><div style="white-space:pre-wrap">${esc(n.text)}</div>${n.reply ? `<div class="reply" data-rscope="gn-${esc(n.id)}"><b>Claude</b>${n.reply}</div>` + noteChat(`gnote-${n.id}`, false) : `<div class="small2">${n.taken ? '⟳ Claude has it and is working on it.' : 'Not picked up yet.'}</div>`}</div>`).join('') : '<p class="small2">None yet.</p>');
  $('open-sub').textContent = `${all.filter(n => !n.reply).length} without answer`;
  $('side-list').innerHTML = `<h4><a href="#open-sec">Notes</a></h4>` + notes.map(n => `<a href="#note-${esc(n.id)}"><span class="k">${n.reply ? '✓' : '•'}</span><span>${esc(n.text.slice(0, 60))}</span></a>`).join('');
  $('form').disabled = false; $('send-area').hidden = true;
  $('state').className = 'state turn'; $('state').textContent = 'Always open: send a note at any time.';
  listenLine();
  $('progbar').parentElement.hidden = $('progtxt').hidden = true;
  fab();
  applyRemarks(false);   // PG22 (G50 C): remarks on the answers (sent "now" only)
  if (keep) { const el = $(keep.id); if (el) { el.focus({preventScroll: true}); try { el.setSelectionRange(keep.s, keep.e); } catch (e) {} } }
}
document.addEventListener('input', e => { if (e.target.id === 'g-text') { setDraft('gtext', null, e.target.value); fab(); } });
document.addEventListener('change', e => {
  if (!e.target.dataset.about) return;   // About: several entries; "By the way" alone excludes the others
  const v = e.target.dataset.about, on = e.target.checked;
  let s = new Set(Array.isArray(draft.about) ? draft.about : []);
  on ? s.add(v) : s.delete(v);
  if (on && v === 'btw') s = new Set(['btw']); else if (on) s.delete('btw');
  setDraft('about', null, [...s]); $('g-msg').textContent = ''; render();
});
document.addEventListener('click', async e => {
  const pr = e.target.closest('[data-preset]');
  if (pr) { const v = ((draft.gtext || '').trim() ? draft.gtext.trim() + '\n' : '') + pr.dataset.preset; setDraft('gtext', null, v); $('g-text').value = v;
    const cur_ab = Array.isArray(draft.about) ? draft.about : [];
    if (/rubber-duck/i.test(pr.dataset.preset) && !cur_ab.some(a => a !== 'btw' && a !== 'new')) $('g-msg').textContent = 'Now tick the topic(s) under "About".'; else $('g-text').focus();
    return; }
  if (e.target.id !== 'g-send') return;
  const text = (draft.gtext || '').trim();
  // PG20: chat replies kept "With next Send" go with this Send (also without a new note)
  promoteTyped();
  const kept = Object.entries(draft.thr || {}).flatMap(([k, xs]) => xs.map(t => ({key: k, ...kx(t)})));
  if (!text && kept.length) {
    try {
      for (const x of kept) { const r = await fetch(base() + 'reply', {method: 'POST', headers: {'Content-Type': 'application/json'}, body: JSON.stringify({...x, now: false})}); if (!r.ok) throw new Error(r.status); }
      clearSent(['thr']); markSent(); T[cur].threads = await fetchJ(base() + 'threads', true); await render();
    } catch (err) { $('g-msg').textContent = 'Sending failed (' + err.message + ').'; }
    return;
  }
  if (!text) { $('g-msg').textContent = 'Write a note first.'; return; }
  const ab = Array.isArray(draft.about) ? draft.about : [];
  if (!ab.length) { $('g-msg').textContent = 'Tick at least one entry under "About".'; $('g-about').classList.add('is-invalid'); return; }
  if (/rubber-duck/i.test(text) && !ab.some(a => a !== 'btw' && a !== 'new')) {   // a review needs a topic
    $('g-msg').textContent = 'A rubber-duck review needs a topic: tick it under "About" first.';
    $('g-about').classList.add('is-invalid'); return;
  }
  try {
    const r = await fetch(base() + 'notes', {method: 'POST', headers: {'Content-Type': 'application/json'}, body: JSON.stringify({about: ab, text})});
    if (!r.ok) throw new Error(r.status);
    for (const x of kept) await fetch(base() + 'reply', {method: 'POST', headers: {'Content-Type': 'application/json'}, body: JSON.stringify({...x, now: false})});
    clearSent(['gtext', 'about', 'thr']); markSent();
    if (kept.length) T[cur].threads = await fetchJ(base() + 'threads', true).catch(() => T[cur].threads);
    T[cur].notes = await fetchJ(base() + 'notes', true); await render();
  } catch (err) { $('g-msg').textContent = 'Sending failed (' + err.message + ').'; }
});

// ---- Work tab: all phases of all topics in one list (topics/work, "kind": "work") ----
const PH = {planned: 'plan not approved yet', approved: 'approved', queued: 'queued', running: 'running', done: 'done', failed: 'failed', needs: 'needs you', waiting: 'waiting for you'};
const phases = () => D().phases || [];
const selected = () => new Set(draft.sel || []);
const waits = p => p.state === 'waiting' || p.state === 'needs';   // PG15 (G32 A)
// PG15 (G34 A): plan hours from the size text: "L (5.5–6 h)", "M (3 h)", "S (30 min)", "S (½ h)" -> [lo, hi]; null without hours
function planH(size) {
  const m = /\(([^)]*)\)/.exec(size || ''); if (!m) return null;
  const t = m[1].replace(/(\d)\s*½/g, '$1.5').replace(/½/g, '0.5'), n = (t.match(/\d*\.?\d+/g) || []).map(Number);
  if (!n.length) return null;
  const f = /min/.test(t) && !/\bh\b/.test(t) ? 1 / 60 : 1;
  return [n[0] * f, (n[1] ?? n[0]) * f];
}
const fmtH = h => h < 1 ? Math.max(1, Math.round(h * 60)) + ' min' : (Math.round(h * 10) / 10).toString().replace(/\.0$/, '') + ' h';
const fmtR = r => r[0] === r[1] ? fmtH(r[0]) : r[1] < 1 ? `${Math.round(r[0] * 60)}–${Math.round(r[1] * 60)} min` : `${fmtH(r[0]).replace(' h', '')}–${fmtH(r[1])}`;
const fmtDur = s => { const m = Math.round(s / 60); return m < 60 ? m + ' min' : Math.floor(m / 60) + ' h' + (m % 60 ? ' ' + m % 60 + ' min' : ''); };
// real time: recorded by the CLI while the state is running (run_since, real_s); null when never measured
const realS = p => p.real_s == null && !p.run_since ? null : (p.real_s || 0) + (p.state === 'running' && p.run_since ? Date.now() / 1000 - p.run_since : 0);
const topicName = id => (T[id]?.D?.title || id).split(':')[0];
// ---- PG23 (G54 A): claude time = human estimate (the size, midpoint of a range) × factor; factor = median of
// real ÷ human estimate over the last 12 done phases with a real time; recomputed on every redraw ----
const midH = h => (h[0] + h[1]) / 2, FEW_MIN = 5 / 60;
function claudeF() {
  const ps = (T.work?.D?.phases || []).filter(p => p.state === 'done' && p.real_s != null && !p.real_partial && planH(p.size))
    .sort((a, b) => (b.done_at || 0) - (a.done_at || 0)).slice(0, 12);
  const rs = ps.map(p => p.real_s / 3600 / midH(planH(p.size))).sort((a, b) => a - b), n = rs.length;
  const f = !n ? 1 : n % 2 ? rs[(n - 1) / 2] : (rs[n / 2 - 1] + rs[n / 2]) / 2;
  const pc = x => Math.round(x * 100);
  const tip = (n ? `claude time = human estimate × ${f.toFixed(2)}\nfactor = median of real ÷ human estimate over the last ${n} finished phase${n > 1 ? 's' : ''} (ratios ${pc(rs[0])}–${pc(rs[n - 1])} %)`
    : 'claude time = human estimate × 1 (no finished phase with a measured time yet)') +
    '\nleft = claude estimate − time running, never below 5 min\nrecomputed after each finished phase';
  return {f, n, tip};
}
const fmtC = h => { const m = Math.max(5, Math.round(h * 60 / 5) * 5); return m < 60 ? m + ' min' : Math.floor(m / 60) + ' h' + (m % 60 ? ' ' + m % 60 + ' min' : ''); };   // rounded to 5 min
const clockAt = h => { const d = new Date(Date.now() + h * 3600e3), t = d.toTimeString().slice(0, 5);   // weekday only from 18 h on
  return h < 18 ? t : d.toLocaleDateString('en-GB', {weekday: 'short'}) + ' ' + t; };
const doneAt = s => { const d = new Date(s * 1000), t = d.toTimeString().slice(0, 5);
  return d.toDateString() === new Date().toDateString() ? t : d.toLocaleDateString('en-GB', {weekday: 'short', day: 'numeric', month: 'short'}) + ' ' + t; };
// claude hours of one phase: the whole estimate, or for a running one what is left; null without hours
const claudeH = (p, F = claudeF()) => { const h = planH(p.size); return h && midH(h) * F.f; };
const claudeLeft = (p, F = claudeF()) => { const e = claudeH(p, F); if (e == null) return null;
  return p.state === 'running' ? Math.max(e - (realS(p) || 0) / 3600, FEW_MIN) : e; };
const CK = w => `<i class="fa fa-clock-o" aria-hidden="true"></i><sub>${w}</sub>`;
// one line: claude time bold/green first, (human …) small/grey in brackets; nowrap, hover = where the number comes from
const tline = (c, hum, F, cls = '') => `<span class="tl${cls}" title="${esc(F.tip)}"><span class="tc">${CK('claude')} ${c}</span>${hum ? ` <span class="th">(${CK('human')} ${hum})</span>` : ''}</span>`;
// PG15 (G35 A): commit rule: self = commits itself (approved plan; default for cw51a), tick = on your tick
const commitRule = p => p.commit_rule || (p.topic === 'cw51a' ? 'self' : 'tick');
function commitInfo(p) {
  const rule = commitRule(p) === 'self' ? 'commits itself' : 'commits on your tick';
  if (p.state !== 'done') return `<span class="small2">${rule}</span>`;
  const cs = (p.commits || []).map(c => `<code>${esc(c.repo)} ${esc(String(c.hash).slice(0, 8))}</code>`).join(' ');
  // PG17 (G39 A): not committed · committed, not pushed (+ hashes) · pushed; legacy done phases (no done_at) just "committed"
  const st = p.pushed ? '<span class="small2">pushed</span>' : p.committed ? (p.done_at ? '<span class="small2 ph-nc">committed, not pushed</span>' : '<span class="small2">committed</span>') : p.done_at ? '<span class="small2 ph-nc">not committed</span>' : '';
  return `<span class="small2">${rule}</span>` + (st ? '<span class="small2"> · </span>' + st : '') + (cs ? ' ' + cs : '');
}
// PG17 (G39 A + G40 A): done phases: Completed = pushed, or done before PG15 (no done_at); else Ready for commit / push
const completed = p => p.state === 'done' && (!!p.pushed || !p.done_at);
// PG15 (G33 A): small markdown -> HTML (headings, lists, bold, italic, code, links, tables); escapes first
function md(src) {
  const inl = t => esc(t).replace(/`([^`]+)`/g, '<code>$1</code>').replace(/\*\*([^*]+)\*\*/g, '<b>$1</b>').replace(/(^|[^\w*])\*([^*\s][^*]*)\*/g, '$1<i>$2</i>')
    .replace(/\[([^\]]+)\]\((https?:[^)\s]+|#[^)\s]*)\)/g, '<a href="$2" target="_blank" rel="noopener">$1</a>');
  const out = [], L = String(src || '').replace(/\r/g, '').split('\n');
  let para = [], list = null;   // list = {tag, items: [[lines]]}
  const flushP = () => { if (para.length) out.push(`<p>${inl(para.join(' '))}</p>`); para = []; };
  const flushL = () => { if (list) out.push(`<${list.tag}>${list.items.map(x => `<li>${inl(x.join(' '))}</li>`).join('')}</${list.tag}>`); list = null; };
  for (let i = 0; i < L.length; i++) {
    const l = L[i];
    if (/^\s*```/.test(l)) { flushP(); flushL(); const c = []; while (++i < L.length && !/^\s*```/.test(L[i])) c.push(L[i]); out.push(`<pre class="md-pre">${esc(c.join('\n'))}</pre>`); continue; }
    let m;
    if ((m = /^(#{1,6})\s+(.*)$/.exec(l))) { flushP(); flushL(); const h = Math.min(6, m[1].length + 2); out.push(`<h${h}>${inl(m[2])}</h${h}>`); continue; }
    if (/^\s*\|.*\|\s*$/.test(l)) { flushP(); flushL(); const rows = []; for (; i < L.length && /^\s*\|.*\|\s*$/.test(L[i]); i++) rows.push(L[i]); i--;
      const cells = r => r.trim().replace(/^\||\|$/g, '').split('|').map(c => c.trim());
      const body = rows.filter(r => !/^\s*\|[\s:|-]+\|\s*$/.test(r)), head = rows.length > 1 && /^\s*\|[\s:|-]+\|\s*$/.test(rows[1]) ? body.shift() : null;
      out.push(`<table class="gloss stack">${head ? `<thead><tr>${cells(head).map(c => `<th>${inl(c)}</th>`).join('')}</tr></thead>` : ''}<tbody>${body.map(r => `<tr>${cells(r).map(c => `<td>${inl(c)}</td>`).join('')}</tr>`).join('')}</tbody></table>`); continue; }
    if ((m = /^\s*([-*+]|\d+[.)])\s+(.*)$/.exec(l))) { flushP(); const tag = /\d/.test(m[1]) ? 'ol' : 'ul'; if (list && list.tag !== tag) flushL(); (list ||= {tag, items: []}).items.push([m[2]]); continue; }
    if (!l.trim()) { flushP(); flushL(); continue; }
    if (list && /^\s+\S/.test(l)) { list.items.at(-1).push(l.trim()); continue; }   // wrapped line of a list item
    flushL(); para.push(l.trim());
  }
  flushP(); flushL();
  return out.join('');
}
function waitLine(p) {   // reason + link to the topic / question
  const w = p.wait || {reason: p.current || ''};
  const link = w.topic ? (w.q ? `<a href="#${esc(w.topic)}:c-${esc(w.q)}">answer ${esc(String(w.q).toUpperCase())} in ${esc(topicName(w.topic))} ›</a>` : `<a href="#${esc(w.topic)}:" data-gotab="${esc(w.topic)}">open ${esc(topicName(w.topic))} ›</a>`) : '';
  return `<div class="ph-why">⏸ ${esc(w.reason)}${link ? ' · ' + link : ''}</div>`;
}
function timeInfo(p, F = claudeF()) {   // PG23 (G54 A): open "≈ 10 min (human 1.5 h)", running "≈ … left", done "took … (claude est. … · human …)"
  const pl = planH(p.size), r = realS(p), e = claudeH(p, F);
  if (p.state === 'done') {
    if (r == null) return pl ? `<span class="th">(${CK('human')} ${fmtR(pl)})</span>` : `<span class="th">${esc(p.size || '')}</span>`;
    const took = `<b class="tk">took ${p.real_partial ? '≥ ' : ''}${fmtDur(r)}</b>`;
    if (e == null) return `<span class="tl">${took}${p.size ? ` <span class="th">(${esc(p.size)})</span>` : ''}</span>`;
    const slow = Math.round(r / 60) > Math.max(5, Math.round(e * 12) * 5) && !p.real_partial ?   // against the shown (rounded) estimate
      ' <span class="tag tslow">slower than claude</span>' : '';
    return `<span class="tl" title="${esc(F.tip)}">${took}${slow} <span class="th">(${CK('claude')} est. ${fmtC(e)} · ${CK('human')} ${fmtR(pl)})</span></span>`;
  }
  if (e == null) return `<span class="th">${esc(p.size || '')}</span>`;
  return tline(`≈ ${fmtC(claudeLeft(p, F))}${p.state === 'running' ? ' left' : ''}`, fmtR(pl), F);
}
// PG16 (G38 A): what opens below a phase row: now, steps, done when, checks, report, findings, plan/real/commits
function phaseBody(p) {
  const st = (p.steps || []).map((s, i) => `<div>${s.done ? '✓' : (p.state === 'running' && i === (p.steps.findIndex(x => !x.done)) ? '▶' : '○')} ${esc(s.t)}</div>`).join('');
  const ck = Object.entries(p.checks || {}).map(([k, v]) => `<tr><td>${esc(k)}</td><td>${esc(v)}</td></tr>`).join('');
  const any = st || ck || p.report || p.findings || p.donewhen || p.current;
  return (p.current ? `<p><b>Now:</b> ${esc(p.current)}</p>` : '') + (st ? `<h3>Steps</h3>${st}` : '') + (p.donewhen ? `<p class="mt-2"><b>Done when:</b> ${esc(p.donewhen)}</p>` : '') +
    (ck ? `<h3>Checks</h3><table class="gloss stack"><tbody>${ck}</tbody></table>` : '') + (p.report ? `<h3>Report</h3>${p.report}` : '') +
    (p.findings ? `<h3>Findings <span class="small2">${esc(p.findings_file || '')}</span></h3><div class="md">${md(p.findings)}</div>` : '') +
    (any ? '' : '<p class="small2">No steps, checks or report yet.</p>') +
    `<p class="small2 mt-2">Plan ${esc(p.size || '–')}${realS(p) != null ? ` · real ${p.real_partial ? '≥ ' : ''}${fmtDur(realS(p))}` : ''} · ${commitInfo(p)}</p>`;
}
// PG16 (G38 A): open/closed per phase, kept in the browser ({id: 1|0}, "_done" = the Completed part, "_ready" = Ready for commit / push, PG17); a running phase is open unless you closed it
const PHO = 'discuss:phopen';
const phoGet = () => { try { return JSON.parse(localStorage.getItem(PHO) || '{}'); } catch (e) { return {}; } };
const phoSet = (id, v) => { const o = phoGet(); o[id] = v ? 1 : 0; try { localStorage.setItem(PHO, JSON.stringify(o)); } catch (e) {} };
const phOpen = (p, o = phoGet()) => p.id in o ? !!o[p.id] : p.state === 'running';
function phShow(el, on) {   // el = .ph row wrapper
  const id = el.dataset.ph, b = el.querySelector(':scope > .ph-body'), t = el.querySelector('.ph-tog');
  el.classList.toggle('open', on); b.hidden = !on; t.textContent = on ? '▾' : '▸'; t.setAttribute('aria-expanded', on);
  phoSet(id, on);
  if (on) { markOpened('ph-d-' + id, hashes['ph-d-' + id]); el.querySelector('.ph-r .new')?.remove(); }
}
document.addEventListener('click', e => {
  const t = e.target.closest('[data-phtog]'); if (!t) return;
  const el = t.closest('.ph'); phShow(el, !el.classList.contains('open'));
});
document.addEventListener('toggle', e => { if (e.target.id === 'ph-completed') phoSet('_done', e.target.open); if (e.target.id === 'ph-ready') phoSet('_ready', e.target.open);
  const g = e.target.dataset?.tg; if (g && e.target.open !== (e.target.dataset.on === '1')) { phoSet(g, e.target.open); e.target.dataset.on = e.target.open ? '1' : '0'; } }, true);   // PG18: topic groups; the toggle fired by rendering an open group is not stored, so a default stays a default
// PG15 (G34 A) → PG23 (G54 A): per topic (Open part): claude time left + clock time (working non-stop), human hours left in brackets
function topicTimes(t, ps, F = claudeF()) {
  const open = ps.filter(p => p.topic === t && p.state !== 'done');
  let lo = 0, hi = 0, c = 0, unk = 0, kn = 0;
  for (const p of open) { const h = planH(p.size); if (!h) { unk++; continue; }
    const k = (p.steps || []).length ? p.steps.filter(s => s.done).length / p.steps.length : 0;   // a running phase counts with what is left
    lo += h[0] * (1 - k); hi += h[1] * (1 - k); c += claudeLeft(p, F); kn++; }
  if (!kn) return '';   // a running phase with all steps ticked still has its few minutes left
  const G = unk ? {...F, tip: F.tip + `\n${unk} open phase${unk > 1 ? 's' : ''} without hours not counted`} : F;
  return tline(`≈ ${fmtC(c)} left · done ≈ ${clockAt(c)}`, hi ? fmtR([lo, hi]) : '', G);
}
// PG18 (G41 A): inside each part the phases are grouped by parley topic, in the part's order (a topic comes where its first phase comes)
function byTopic(list) {
  const m = new Map();
  for (const p of list) { if (!m.has(p.topic)) m.set(p.topic, []); m.get(p.topic).push(p); }
  return [...m.entries()];
}
const topicTitle = id => T[id]?.D?.title || id;   // full title as the tabs show it
// open state of a topic group: "_g:<part>:<topic>" in discuss:phopen; default open when the topic has a running phase (or one waiting for you)
const tgKey = (part, t) => `_g:${part}:${t}`;
const tgOpen = (part, t, all, po) => tgKey(part, t) in po ? !!po[tgKey(part, t)] : part === 'ready' || all.some(p => p.topic === t && (p.state === 'running' || waits(p)));   // G44 A: Ready groups open by default
const STO = {running: 0, waiting: 1, needs: 1, failed: 2};
// ---- impl-speed S1: check plan. A phase may carry check_level (L1..L4); check points ("checkpoints" in work/discussion.json,
// not in "phases") are one gate run after a group of phases, at the group's highest level. Not tickable: they run inside the run.
const CPL = {L1: 'L1: below the fast gate', L2: 'L2: fast gate', L3: 'L3: full gate', L4: 'L4: release gate'};
const lvBadge = l => l ? `<span class="tag ph-lv ph-lv-${esc(l)}" title="${esc(CPL[l] || 'check level ' + l)}">${esc(l)}</span>` : '';
const CPS = {planned: ['○', 'planned'], running: ['<span class="spin-ic">⟳</span>', 'running'], green: ['✓', 'green'], red: ['✗', 'red']};
function cpRow(c) {
  const [ic, st] = CPS[c.state] || ['○', c.state || 'planned'];
  return `<div class="ph-cp ph-cp-${esc(c.state || 'planned')}" id="cp-${esc(c.id)}" data-cp="${esc(c.id)}"><span class="cp-ic" aria-hidden="true">${ic}</span>` +
    `<div class="cp-t"><b>Check point ${esc(c.id)}</b> ${lvBadge(c.level)}${c.title ? ` <span>${esc(c.title)}</span>` : ''} <span class="small2">· after ${esc((c.after || []).join(' + '))}</span>` +
    `${c.why ? `<div class="cp-why">why: ${esc(c.why)}</div>` : ''}${c.result ? `<div class="cp-res">${esc(c.result)}</div>` : ''}</div><span class="cp-st">${esc(st)}</span></div>`;
}
// where a check point shows: right after its after-phase that comes last in run order (the phases list), wherever that phase is listed
function cpAnchors(all) {
  const idx = new Map(all.map((p, i) => [p.id, i])), at = new Map(), loose = [];
  for (const c of D().checkpoints || []) {
    const a = (c.after || []).filter(x => idx.has(x)).sort((x, y) => idx.get(y) - idx.get(x))[0];
    if (a == null) { loose.push(c); continue; }
    if (!at.has(a)) at.set(a, []); at.get(a).push(c);
  }
  return {at, loose};
}
async function renderWork(sent, keep) {
  const all = phases(), sel = selected(), idx = new Map(all.map((p, i) => [p.id, i]));
  ['ov-sec', 'bg-sec', 'res-sec'].forEach(id => $(id).hidden = true);
  // PG15 (G30 A): open phases first (running, waiting for you, the rest in run order); done ones folded below, newest first
  const open = all.filter(p => p.state !== 'done').sort((a, b) => (STO[a.state] ?? 3) - (STO[b.state] ?? 3) || idx.get(a.id) - idx.get(b.id));
  const doneL = all.filter(p => p.state === 'done').sort((a, b) => (b.done_at || 0) - (a.done_at || 0) || idx.get(b.id) - idx.get(a.id));
  const done = doneL.length;
  // PG17 (G39 A + G40 A): three parts: Open · Ready for commit / push · Completed
  const readyL = doneL.filter(p => !completed(p)), compL = doneL.filter(completed);
  const cm = new Set(draft.commit || []), pu = new Set(draft.push || []), po = phoGet(), seen = seenGet(), op = openedGet();
  // PG16 (G38 A): one list, every phase once; ▸ opens its steps, checks, findings, report and commits below the row
  const F = claudeF();   // PG23: one factor for the whole redraw
  const cpa = cpAnchors(all), cpsAt = id => (cpa.at.get(id) || []).map(cpRow).join('');
  const row = p => {
    const n = (p.steps || []).length, k = (p.steps || []).filter(s => s.done).length;
    const can = !sent && (p.state === 'approved' || p.state === 'failed');
    const box = p.state === 'done' ? (completed(p) ? '✓' : p.committed ? `✓<label class="cbtn"><input type="checkbox" data-push="${esc(p.id)}"${pu.has(p.id) ? ' checked' : ''}${sent ? ' disabled' : ''}> push</label>` : `✓<label class="cbtn"><input type="checkbox" data-commit="${esc(p.id)}"${cm.has(p.id) ? ' checked' : ''}${sent ? ' disabled' : ''}> commit</label>`) : p.state === 'running' ? '▶' : waits(p) ? '⏸' : `<input type="checkbox" data-ph="${esc(p.id)}"${sel.has(p.id) ? ' checked' : ''}${can ? '' : ' disabled'} aria-label="Select ${esc(p.id)}">`;
    const bar = p.state === 'running' && n ? `<div class="pbar"><div style="width:${k / n * 100}%"></div></div>` : '';
    const by = p.by_claude && p.state !== 'done' ? '<div class="small2">▶ started by Claude on your word</div>' : '';
    const tk = (draft.selby || []).includes(p.id) && sel.has(p.id) && (p.state === 'approved' || p.state === 'failed') ? ' <span class="tag ph-tk" title="Ticked by Claude (parley.sh phase-select); press Start">ticked by Claude</span>' : '';
    const dep = (p.deps || []).length ? `<div class="small2">waits for ${esc(p.deps.join(', '))}</div>` : '';
    const body = phaseBody(p), hid = 'ph-d-' + p.id, h = hash(body.replace(/real [^·<]*/g, '')), on = phOpen(p, po);
    hashes[hid] = h;
    if (on) markOpened(hid, h);
    const chg = !on && op[hid] && seen[hid] !== h ? '<span class="new chg">changed</span>' : '';
    return `<div class="ph ph-${p.state}${on ? ' open' : ''}" id="ph-${esc(p.id)}" data-ph="${esc(p.id)}"><div class="ph-r">` +
      `<button type="button" class="ph-tog" data-phtog="${esc(p.id)}" aria-expanded="${on}" aria-controls="phb-${esc(p.id)}" title="Steps, checks, findings and report">${on ? '▾' : '▸'}</button>` +
      `<div class="ph-box">${box}</div><b class="ph-id">${esc(p.id)}</b>` +
      `<div class="ph-t1" title="${esc(p.title)}">${lvBadge(p.check_level)}${p.check_level ? ' ' : ''}${esc(p.title)}${tk}${chg}</div>` +   // PG23: one line (title shortened with "…", state and times whole); the topic is the group heading
      `<div class="ph-st">${p.state === 'done' ? `<span class="pst">done${p.done_at ? ' ' + doneAt(p.done_at) : ''}</span>` : `<span class="pst">${esc(PH[p.state] || p.state)}</span>${n ? ` <span class="small2">· ${p.state === 'running' ? 'step ' : ''}${k}/${n}</span>` : ''}${p.state === 'running' && realS(p) != null ? ` <span class="small2">· ${fmtDur(realS(p))}</span>` : ''}`}</div><div class="ph-sz">${timeInfo(p, F)}</div>` +
      `<div class="ph-main">${p.current && p.state === 'running' ? `<div class="small2">${esc(p.current)}</div>` : ''}${bar}${by}${waits(p) ? waitLine(p) : ''}<div>${commitInfo(p)}</div>${dep}</div></div>` +
      `<div class="ph-body" id="phb-${esc(p.id)}"${on ? '' : ' hidden'}>${body}</div></div>`;
  };
  const finOpen = !!po._done, rdyOpen = po._ready !== 0;   // Ready is open by default, Completed folded
  // PG18 (G41 A): a foldable heading per topic inside each part; Open carries the topic's totals line, Ready / Completed a count
  const groups = (part, list) => byTopic(list).map(([t, ps]) => {
    const on = tgOpen(part, t, all, po), run = ps.some(p => p.state === 'running'), wt = ps.some(waits);
    // PG23 (G54 A): one line: title + state + "n of m done" (shortened with "…"), then the times (never shortened)
    const mine = all.filter(p => p.topic === t), dn = mine.filter(p => p.state === 'done').length;
    return `<details class="ph-tg${run ? ' ph-tg-run' : wt ? ' ph-tg-wait' : ''}" id="ph-g-${part}-${esc(t)}" data-tg="${esc(tgKey(part, t))}" data-on="${on ? 1 : 0}"${on ? ' open' : ''}><summary><span class="ph-tgl" title="${esc(topicTitle(t))}"><span class="ph-tt">${esc(topicTitle(t))}</span>` +
      `${part === 'open' ? '' : ` <span class="small2">(${ps.length})</span>`}${run ? ' <span class="ph-tgs ph-tgs-run">▶ running</span>' : ''}${wt ? ' <span class="ph-tgs ph-tgs-wait">⏸ waiting for you</span>' : ''}` +
      `${part === 'open' ? ` <span class="ph-tgn">· ${dn} of ${mine.length} done</span>` : ''}</span>${part === 'open' ? topicTimes(t, all, F) : ''}</summary><div class="phl">${ps.map(p => row(p) + cpsAt(p.id)).join('')}</div></details>`;
  }).join('');
  $('open').innerHTML = `<h3 class="ph-h" id="ph-open">Open (${open.length})</h3><div id="ph-openpart">${groups('open', open) || '<p class="small2">No open phases.</p>'}${cpa.loose.map(cpRow).join('')}</div>` +
    (readyL.length ? `<details class="ph-fin" id="ph-ready"${rdyOpen ? ' open' : ''}><summary><h3 class="ph-h">Ready for commit / push (${readyL.length})</h3></summary>${groups('ready', readyL)}</details>` : '') +
    (compL.length ? `<details class="ph-fin" id="ph-completed"${finOpen ? ' open' : ''}><summary><h3 class="ph-h">Completed (${compL.length}) <span class="small2">· newest first</span></h3></summary>${groups('done', compL)}</details>` : '');
  $('open-sub').textContent = `${done} of ${all.length} phases done · ${sel.size} selected`;
  if (sent && all.some(p => ['running', 'queued'].includes(p.state)))   // K3
    $('open').insertAdjacentHTML('afterbegin', `<div class="mb-3"><button class="btn btn-out" id="stop-run" type="button"${draft.stopreq === D().round ? ' disabled' : ''}>${draft.stopreq === D().round ? 'Stop requested: Claude stops after the current phase' : 'Stop after this phase'}</button></div>`);
  // PG18: the sidebar mirrors it: part -> topic -> phases
  const sideG = (part, list, mark) => byTopic(list).map(([t, ps]) => `<div class="sd-tg"><a href="#ph-g-${part}-${esc(t)}" class="sd-tt">${esc(topicTitle(t))} <span class="d">${ps.length}</span></a>` +
    ps.map(p => `<a href="#ph-${esc(p.id)}"><span class="k">${esc(p.id)}</span><span>${esc(p.title)}</span><span class="d">${mark(p)}</span></a>` +
      (cpa.at.get(p.id) || []).map(c => `<a href="#cp-${esc(c.id)}" class="sd-cp"><span class="k">${esc(c.id)}</span><span>check point · ${esc(c.level || '')}</span><span class="d">${(CPS[c.state] || ['○'])[0]}</span></a>`).join('')).join('') + '</div>').join('');
  $('side-list').innerHTML = `<h4><a href="#ph-open">Open (${open.length})</a></h4>` + sideG('open', open, p => p.state === 'running' ? '▶' : waits(p) ? '⏸' : sel.has(p.id) ? '☑' : '') +
    (readyL.length ? `<h4><a href="#ph-ready">Ready for commit / push (${readyL.length})</a></h4>` + sideG('ready', readyL, p => cm.has(p.id) || pu.has(p.id) ? '☑' : '✓') : '') +
    (compL.length ? `<h4><a href="#ph-completed">Completed (${compL.length})</a></h4>` + sideG('done', compL, () => '✓') : '');
  spyAll();
  $('n-gen').value = draft.gen || '';
  $('form').disabled = sent; $('send-area').hidden = false;
  const nc = (draft.commit || []).length, np = (draft.push || []).length;
  $('send').textContent = `Start selected (${sel.size})` + (nc ? ` · commit (${nc})` : '') + (np ? ` · push (${np})` : '');
  $('state').className = 'state ' + (sent ? 'wait' : 'turn');
  $('state').textContent = sent ? 'Started.' : (draft.selby || []).some(x => sel.has(x)) ? `Claude ticked ${(draft.selby || []).filter(x => sel.has(x)).join(', ')} for you: press Start.` : 'Tick the phases that may run now, then Start.';
  listenLine();
  $('progbar').parentElement.hidden = false; $('progtxt').hidden = false;
  $('progbar').style.width = (all.length ? done / all.length * 100 : 0) + '%';
  $('progtxt').textContent = `${done} of ${all.length} phases done`;
  fab();
  if (keep) { const el = $(keep.id); if (el && !el.disabled) el.focus({preventScroll: true}); }
}
// PG15 (G31 A): `parley.sh phase-select` writes {select: {n, ids}} into work/discussion.json; each new n is merged once into the tick draft
function mergeSelect(t) {
  const s = t.D.select; if (!s || !Array.isArray(s.ids)) return;
  let d = {}; try { d = JSON.parse(localStorage.getItem(dkey('work')) || '{}'); } catch (e) {}
  if (d.seln === s.n) return;
  const ok = new Set(t.D.phases.filter(p => p.state === 'approved' || p.state === 'failed').map(p => p.id));
  const ids = s.ids.filter(x => ok.has(x)), sel = new Set([...(d.sel || []), ...ids]);
  d.sel = t.D.phases.map(p => p.id).filter(x => sel.has(x)); d.selby = ids; d.seln = s.n;
  try { localStorage.setItem(dkey('work'), JSON.stringify(d)); } catch (e) {}
  if (cur === 'work') draft = d;
}
// PG15 (G36 A): status strip in every tab, above the jobs line: green while a phase runs, orange while one waits for you
function strip() {
  const w = T.work?.D, el = $('phasestrip'); if (!el) return;
  const ps = w?.phases || [], run = ps.filter(p => p.state === 'running'), wt = ps.filter(waits);
  const starts = (T.work?.answers || []).filter(a => Array.isArray(a.start)).sort((a, b) => b.round - a.round);
  const next = p => { for (const a of starts) { const i = a.start.indexOf(p.id); if (i >= 0) return a.start.slice(i + 1).find(x => ps.find(q => q.id === x && q.state !== 'done' && q.state !== 'running')) || ''; } return ''; };
  const F = claudeF();
  const html = run.map(p => {
    const n = (p.steps || []).length, k = (p.steps || []).filter(s => s.done).length, r = realS(p), pl = planH(p.size), nx = next(p), c = claudeLeft(p, F);
    // PG23 (G54 A): one line; the text before the times is shortened with "…", the times never
    const st = [n ? `step ${Math.min(k + 1, n)} of ${n}` : '', r != null ? 'running ' + (p.real_partial ? '≥ ' : '') + fmtDur(r) : '', esc(p.current || ''), p.by_claude ? 'started by Claude on your word' : '', nx ? 'next: ' + esc(nx) : ''].filter(Boolean).join(' · ');
    return `<div class="ps ps-run"><i class="fa fa-cog ps-ic" aria-hidden="true"></i><a class="ps-l" href="#work:ph-${esc(p.id)}" title="Implementing ${esc(topicName(p.topic))} · ${esc(p.id)} ${esc(p.title)}: open in the Work tab"><b class="ps-t">${esc(topicName(p.topic))} · ${esc(p.id)}</b> <span class="ps-ti">${esc(p.title)}</span>${st ? ` <span class="ps-st">· ${st}</span>` : ''}</a>` +
      (n ? `<span class="ps-bar" role="progressbar" aria-valuenow="${k}" aria-valuemax="${n}"><span style="width:${k / n * 100}%"></span></span>` : '') +
      (c != null ? tline(`≈ ${fmtC(c)} left · done ≈ ${clockAt(c)}`, fmtR(pl), F) : p.size ? `<span class="th">(${esc(p.size)})</span>` : '') + `</div>`;
  }).join('') + wt.map(p => {
    const x = p.wait || {reason: p.current || 'needs your answer'};
    const go = x.topic ? (x.q ? `<a class="ps-go" href="#${esc(x.topic)}:c-${esc(x.q)}">answer ›</a>` : `<a class="ps-go" href="#${esc(x.topic)}:" data-gotab="${esc(x.topic)}">answer ›</a>`) : `<a class="ps-go" href="#work:ph-${esc(p.id)}">open in Work ›</a>`;
    return `<div class="ps ps-wait"><i class="fa fa-pause ps-ic" aria-hidden="true"></i><b class="ps-t">${esc(topicName(p.topic))} · ${esc(p.id)} waits for you</b><span class="ps-st">${esc(x.reason)}${x.q ? ` · question ${esc(String(x.q).toUpperCase())} in ${esc(topicName(x.topic))}` : ''}</span>${go}</div>`;
  }).join('');
  if (el.innerHTML !== html) el.innerHTML = html;
  el.hidden = !html;
  document.body.style.setProperty('--dock-h', $('dock').offsetHeight + 'px');
}
document.addEventListener('click', async e => {
  if (e.target.id !== 'stop-run') return;
  const r = await fetch('/t/work/stop', {method: 'POST', headers: {'Content-Type': 'application/json'}, body: '{}'});
  if (r.ok) { setDraft('stopreq', null, D().round); render(); }
});
// ticking a phase ticks its unfinished prerequisites; unticking unticks what depends on it
function togglePhase(id, on) {
  const ps = phases(), by = Object.fromEntries(ps.map(p => [p.id, p])), sel = selected(), added = [], blocked = [];
  if (on) {
    const add = x => { for (const dep of by[x]?.deps || []) { const p = by[dep]; if (!p || p.state === 'done' || sel.has(dep)) continue;
      if (p.state !== 'approved' && p.state !== 'failed') { blocked.push(dep); continue; } sel.add(dep); added.push(dep); add(dep); } };
    add(id);
    if (blocked.length) { $('sendmsg').textContent = `${id} needs ${blocked.join(', ')} first, whose plan is not approved yet.`; for (const a of added) sel.delete(a); setDraft('sel', null, [...sel]); render(); return; }
    sel.add(id);
    $('sendmsg').textContent = added.length ? `Also selected (needed first): ${added.join(', ')}.` : '';
  } else {
    const rm = x => { sel.delete(x); for (const p of ps) if ((p.deps || []).includes(x) && sel.has(p.id)) { added.push(p.id); rm(p.id); } };
    rm(id);
    $('sendmsg').textContent = added.length ? `Also unselected (they need ${id}): ${added.join(', ')}.` : '';
  }
  setDraft('sel', null, ps.map(p => p.id).filter(x => sel.has(x)));
  const msg = $('sendmsg').textContent; render().then(() => { $('sendmsg').textContent = msg; });
}

// PG2 (G5): Reopen on a resolved question (two clicks); Undo while Claude has not taken it
let reoSure = {id: null, until: 0};   // the "click again" state survives a redraw
const reoAsk = id => reoSure.id === id && Date.now() < reoSure.until;
function reopenBtn(q, sent) {
  return `<div class="reo-row mt-3"><button type="button" class="btn btn-out btn-sm" data-reopen="${esc(q.id)}"${sent ? ' disabled' : ''}>${reoAsk(q.id) && !sent ? 'Click again to reopen' : 'Reopen'} ${esc(q.id.toUpperCase())}</button> <span class="small2">${sent ? 'This round is sent: reopen after Claude starts the next round.' : 'Moves it back to This round at once; your next Send tells Claude.'}</span></div>`;
}
function reopenInfo(q, sent) {
  const was = (q.reopened || []).map(r => `<div class="hist">Reopened in round ${esc(r.round)}; it was decided: <b>${esc(r.decision || '?')}</b></div>`).join('');
  const undo = q._reopen ? `<div class="reo-row">You reopened this; it goes to Claude with your next Send. ${sent ? '' : `<button type="button" class="btn btn-out btn-sm ms-2" data-unreopen="${esc(q.id)}">Undo reopen</button>`}</div>` : '';
  return undo + was;
}
document.addEventListener('click', async e => {
  const b = e.target.closest('[data-reopen],[data-unreopen]'); if (!b) return;
  const id = b.dataset.reopen || b.dataset.unreopen, undo = !!b.dataset.unreopen;
  if (!undo && !reoAsk(id)) {   // a misclick must not cost a round
    reoSure = {id, until: Date.now() + 5000}; b.textContent = `Click again to reopen ${id.toUpperCase()}`;
    setTimeout(() => { const x = document.querySelector(`[data-reopen="${id}"]`); if (x && !reoAsk(id)) x.textContent = `Reopen ${id.toUpperCase()}`; }, 5100);
    return;
  }
  reoSure = {id: null, until: 0};
  const r = await fetch(base() + 'reopen', {method: 'POST', headers: {'Content-Type': 'application/json'}, body: JSON.stringify({id, undo})});
  if (!r.ok) { b.insertAdjacentHTML('afterend', ` <span class="small2">Failed (${r.status}${r.status === 409 ? ': round already sent' : ''}).</span>`); return; }
  const t = cur; await load(t); await render();
  if (!undo) { const el = $('c-' + id); if (el) reveal(el); }
});

// PG3 (G8): rows of "Decisions so far" added since you last opened it are highlighted;
// discuss:decs:<topic> keeps the resolved ids of that moment (seeded once with today's rows)
const dckey = () => `discuss:decs:${cur}`;
let decHi = {};   // topic -> ids highlighted while the block stays open
function decsNew(res) {
  let base = null; try { base = JSON.parse(localStorage.getItem(dckey()) || 'null'); } catch (e) {}
  if (!Array.isArray(base)) { try { localStorage.setItem(dckey(), JSON.stringify(res.map(q => q.id))); } catch (e) {} return []; }
  const b = new Set(base); return res.filter(q => !b.has(q.id)).map(q => q.id);
}
function decsSeen(res, newIds) {
  decHi[cur] = new Set([...(decHi[cur] || []), ...newIds]);
  try { localStorage.setItem(dckey(), JSON.stringify(res.map(q => q.id))); } catch (e) {}
}

// "Decisions so far", built from the resolved questions (Claude does not write it)
function decisions(res, hi = new Set()) {
  const ds = discs(D()), multi = ds.length > 1;
  return ds.map(x => {
    const mine = res.filter(q => !multi || (q.disc || '') === x.id);
    if (!mine.length) return '';
    return (multi ? `<h3>${esc(x.title)}</h3>` : '') + `<table class="gloss stack"><tbody>` + mine.map(q =>
      `<tr${hi.has(q.id) ? ' class="dec-new"' : ''}><td><a href="#c-${q.id}" data-go="${q.id}">${esc(q.id.toUpperCase())}</a></td><td>${esc(q.title)}</td><td><b>${esc(q.decision || 'resolved')}</b>${q.spec ? `<div class="small2">→ ${esc(q.spec)}</div>` : ''}</td></tr>`).join('') + `</tbody></table>`;
  }).join('');
}

// whether a Claude session is waiting for this topic (discuss.sh wait writes topics/<t>/.listener)
let listen = {}, doingMap = {}, jobsMap = {}, services = [];
// G63 A: right after a Send (round, remarks, chat replies, General note) the page shows "sent, waiting for
// Claude" at once (wait and the page each poll every 2 s) until Claude's own text arrives: the doing text
// changes, the wait that listened returns, or the topic changes after the first poll past the Send
let sentWait = {};
function markSent() { sentWait[cur] = {doing: doingMap[cur] || '', wait: listen[cur] === 'wait', at: Date.now(), stamp: null}; tabs(); listenLine(); }
function sentCheck(topics, t0) {
  for (const [id, w] of Object.entries(sentWait)) {
    if (!(id in topics) || (doingMap[id] || '') !== w.doing || (w.wait && listen[id] !== 'wait') || (w.stamp !== null && topics[id] !== w.stamp)) delete sentWait[id];
    else if (w.stamp === null && t0 > w.at) w.stamp = topics[id];   // the topic with your Send in it
  }
}
// round 34: like the Claude console ("2 background agents running"): one bar at the bottom, apart from ⟳
function jobsBar() {
  // PG19 (G45 A): the TOTAL, grouped like the Claude console counts it: implementation phases (jobs of
  // topic `work`; details only in the green strip, G43) · other jobs · app servers (`parley.sh service`) ·
  // listeners (one entry: "Claude listens on n tabs", the tabs in the tooltip)
  const el = $('jobsbar'), pl = (n, w) => `${n} ${w}${n === 1 ? '' : 's'}`, tt = id => T[id]?.D?.title || id;
  const phases = (jobsMap.work || []).length;
  const others = order.filter(id => id !== 'work').flatMap(id => (jobsMap[id] || []).map(j => ({id, ...j})));
  const lis = order.filter(id => listen[id] === 'wait');
  const parts = [];
  if (phases) parts.push(`<a href="#work:" data-gotab="work" title="Details in the green strip and the Work tab">${pl(phases, 'implementation phase')}</a>`);
  parts.push(...others.map(j => `<a href="#${esc(j.id)}:" data-gotab="${esc(j.id)}">${esc(tt(j.id))}</a>: ${esc(j.title)} <span class="small2">(${ago(j.started)})</span>`));
  if (services.length) parts.push(`app server${services.length > 1 ? 's' : ''}: ` + services.map(x => `<span title="${esc(x.name)} · running for ${ago(x.started)}">${esc(x.text || x.name)}</span>`).join(', '));
  if (lis.length) parts.push(`<span title="${esc(lis.map(tt).join(' · '))}">Claude listens on ${pl(lis.length, 'tab')}</span>`);
  const n = phases + others.length + services.length + (lis.length ? 1 : 0);   // the listeners count once
  el.hidden = false;   // round 132: the line is always shown
  // PG23 (G54 A): first the clock time when everything running or queued (all topics) is done, then the jobs (shortened with "…")
  const F = claudeF(), q = (T.work?.D?.phases || []).filter(p => p.state === 'running' || p.state === 'queued');
  const qh = q.map(p => claudeLeft(p, F)), nh = qh.filter(h => h == null).length, sum = qh.reduce((a, h) => a + (h || 0), 0);
  const G = {...F, tip: `${q.length} phase${q.length === 1 ? '' : 's'} running or queued` + (nh ? ` (${nh} without hours not counted)` : '') + '\n' + F.tip};
  const ck = sum ? tline(`all done ≈ ${clockAt(sum)}`, '', G) + '<span class="jb-sep">·</span>' : '';
  el.innerHTML = `<div class="jb">${ck}<span class="jb-l">${!n ? '<span class="small2"><i class="fa fa-tasks" aria-hidden="true"></i> no background jobs</span>' : `<i class="fa fa-tasks" aria-hidden="true"></i> <b>${pl(n, 'background job')}:</b> ` + parts.join(' · ')}</span></div>`;
}
// notes sent in the General tab about a topic: shown in that topic's tab with their state
const notesAbout = id => (T.general?.notes || []).filter(n => (Array.isArray(n.about) ? n.about : [n.about]).includes(id));
const pendingNotes = id => notesAbout(id).filter(n => !n.reply);
// background jobs of a topic (rubber-duck reviews …): topics/<t>/jobs.json, set by `parley.sh job`
const ago = s => { const m = Math.round((Date.now() / 1000 - s) / 60); return m < 1 ? 'just now' : m < 60 ? m + ' min' : Math.round(m / 6) / 10 + ' h'; };
function jobsBox() {
  const js = (T[cur]?.jobs || []).filter(j => j.state === 'running' || Date.now() / 1000 - (j.ended || 0) < 86400);  // finished: a day
  if (!js.length) return '';
  return `<div class="jobs"><b>Background jobs</b>` + js.map(j => `<div class="job job-${esc(j.state)}"><div class="jh">${j.state === 'running' ? '<span class="spin-ic">⟳</span>' : j.state === 'done' ? '✓' : '✗'} <b>${esc(j.title)}</b> <span class="small2">${j.state === 'running' ? 'running for ' + ago(j.started) : (j.state === 'done' ? 'done ' : 'failed ') + ago(j.ended) + ' ago'}</span></div>${j.state === 'running' ? '<div class="pbar ind"><div></div></div>' : ''}${j.result ? `<div class="small2">${j.result}</div>` : ''}</div>`).join('') + `</div>`;
}
// round 35: the free notes you sent with a round, with Claude's answer, newest first
function roundNotes() {
  const rsc = rmkScopes();   // PG22: a round whose answer carries remarks is always listed
  const rs = (T[cur]?.answers || []).filter(a => (a.general || '').trim() || (a.remarks || []).length).sort((a, b) => b.round - a.round).filter((a, i) => i < 6 || rsc.has('n-' + a.round));
  // PG10: remarks sent with "Fold in now" belong to no round: listed on their own, newest first
  const fo = T[cur]?.folds || {pending: [], done: []};
  const nows = [...fo.pending.filter(x => x.remark).map(x => ({...x.remark, at: x.at, wait: x.taken ? '⟳ Claude is changing the text …' : 'Waiting for a session listening on this tab …'})),
                ...fo.done.filter(x => x.key.startsWith('now'))].sort((a, b) => String(b.at).localeCompare(String(a.at)));
  const nowHtml = nows.length ? `<details class="hist" data-dk="rnow"${!rs.length ? ' open' : ''}><summary><span class="small2">Remarks sent at once</span> <span class="sx">${nows.length} remark${nows.length > 1 ? 's' : ''}</span></summary><div class="rmk-list">` +
    nows.map(x => `<div class="rmk-box"><span class="small2">${esc(String(x.at).slice(0, 16))} · ${x.quote ? `"${esc(x.quote.length > 70 ? x.quote.slice(0, 67) + '…' : x.quote)}"` : 'whole section'}</span><div style="white-space:pre-wrap">${esc(x.text)}</div><div class="small2">${x.wait ? x.wait : x.mode === 'note' ? '✓ noted by Claude' : '✎ ' + esc(x.what || 'text changed')}</div></div>`).join('') + '</div></details>' : '';
  if (!rs.length && !nowHtml) return '';
  const rl = a => (a.remarks || []).length ? `<div class="rmk-list">` + a.remarks.map(r => { const ra = (a.remarkAnswers || []).find(x => (x.covers || []).includes(r.n));
    const fd = (T[cur].folds?.done || []).find(x => x.key === `${a.round}-${r.n}`);
    return `<div class="rmk-box"><a href="#" class="small2" data-gormk="r${a.round}-${r.n}">Remark ${r.n} · ${r.quote ? `"${esc(r.quote.length > 70 ? r.quote.slice(0, 67) + '…' : r.quote)}"` : 'whole section'}</a><div style="white-space:pre-wrap">${esc(r.text)}</div>${fd ? `<div class="small2">✎ Text changed${fd.what ? ': ' + esc(fd.what) : ''}</div>` : ra ? (ra.covers[0] === r.n ? `<div class="reply"><b>Claude</b>${ra.html}</div>` : `<div class="small2">answered together with remark ${ra.covers[0]}</div>`) : '<div class="small2">not answered yet</div>'}${fd ? '' : foldCtl(a.round, r.n)}</div>`; }).join('') + '</div>' : '';
  return `<div class="tnotes" id="tnotes-round"><b>Your notes in this tab</b>` + rs.map((a, i) => `<details class="hist" data-dk="rn-${a.round}"${i === 0 ? ' open' : ''}><summary><span class="small2">Round ${a.round} · ${esc(a.sent || '')}</span> <span class="tag${a.reply ? ' ok' : ''}">${a.reply ? 'answered' : 'not answered yet'}</span> <span class="sx">${esc((a.general || '').trim().split('\n').pop().slice(0, 70) || (a.remarks || []).length + ' remark' + ((a.remarks || []).length > 1 ? 's' : ''))}</span></summary><div style="white-space:pre-wrap">${esc((a.general || '').trim())}</div>${a.reply ? `<div class="reply" data-rscope="n-${a.round}"><b>Claude</b>${a.reply}</div>` + noteChat(`note-${a.round}`, sentRound(T[cur])) : ''}${rl(a)}</details>`).join('') + nowHtml + `</div>`;
}
function rmkScopes() {   // scopes that carry remarks (sent, sent at once, drafts)
  const s = new Set(), fo = T[cur]?.folds || {pending: [], done: []};
  for (const a of T[cur]?.answers || []) for (const r of a.remarks || []) s.add(r.scope);
  for (const x of fo.pending) if (x.remark) s.add(x.remark.scope);
  for (const x of fo.done) s.add(x.scope);
  for (const r of rmkDrafts()) s.add(r.scope);
  return s;
}
function topicNotes() {
  const ns = notesAbout(cur).slice(0, 8);
  if (!ns.length) return '';
  return `<div class="tnotes" id="tnotes-general"><b>Your notes from <a href="#general:g-text">General</a></b>` + ns.map(n => `<div class="hist"><span class="small2">${esc(n.sent)}</span> <span class="tag${n.reply ? ' ok' : ''}">${n.reply ? 'answered' : n.taken ? '⟳ Claude is working on it' : 'not picked up yet'}</span><div style="white-space:pre-wrap">${esc(n.text)}</div>${n.reply ? `<div class="reply"><b>Claude</b>${n.reply}</div>` : ''}${(c => c ? `<div class="small2"><a href="#general:note-${esc(n.id)}">Chat in General (${c} entr${c > 1 ? 'ies' : 'y'}) · reply there</a></div>` : '')(((T.general?.threads || {})['gnote-' + n.id] || []).length)}</div>`).join('') + `</div>`;
}
function listenLine() {
  const el = $('listen'); if (!el || !cur || !T[cur]?.D) return;
  const on = listen[cur], sent = sentRound(T[cur]);
  // K1: one state at a time; "working" only from what Claude sets (discuss.sh doing)
  if (sentWait[cur]) { const on = listen[cur] === 'wait' || doingMap[cur];   // G63 A
    el.className = 'listen ' + (on ? 'working' : 'off');
    el.textContent = on ? '⟳ Sent, waiting for Claude' + (doingMap[cur] ? ' (now: ' + doingMap[cur] + ')' : '') + ' …'
      : `○ Sent, but no Claude session is listening. Your input is saved; tell a Claude session "continue parley ${cur}".`; return; }
  if (doingMap[cur]) { el.className = 'listen working'; el.textContent = '⟳ Claude is working on this: ' + doingMap[cur] + '.'; return; }
  el.className = 'listen ' + (on === 'busy' ? 'working' : on ? 'on' : 'off');
  el.textContent = on === 'busy' ? '⟳ Claude has your answers and is working on them' + (doingMap[cur] ? ': ' + doingMap[cur] : '.') : on ? '● Claude is listening.' 
    : `○ No Claude session is listening. Your input is saved; tell a Claude session "continue parley ${cur}".`;
}

function side(open, res, sent, ovs) {
  const ds = discs(D()), multi = ds.length > 1;
  const a = (id, k, t, d) => `<a href="#c-${id}" data-go="${id}"><span class="k">${esc(k)}</span><span>${esc(t)}${fresh.has(id) ? ` <span class="nw${fresh.get(id) === 'changed' ? ' chg' : ''}">${esc(fresh.get(id))}</span>` : ''}</span>${d ? `<span class="d">${d}</span>` : ''}</a>`;
  const byDisc = (qs, mark) => ds.map(x => {
    const mine = qs.filter(q => !multi || (q.disc || '') === x.id);
    return mine.length ? (multi ? `<div class="side-disc">${esc(x.title)}</div>` : '') + mine.map(q => a(q.id, (isDep(q) && q.state !== 'resolved' ? '↳ ' : '') + q.id.toUpperCase(), q.title, mark(q))).join('') : '';
  }).join('');
  $('side-list').innerHTML =
    (ovs.length ? `<h4><a href="#ov-sec">Where we stand</a></h4>` + ovs.map(b => a('b-' + b.id, '★', b.title)).join('') : '') +
    `<h4><a href="#open-sec">This round</a></h4>` + (open.length ? byDisc(open, q => sent ? '' : ({decided: '✓', 'not decided': '◐', open: '•'})[qState(q.id)]) : `<span class="side-empty">No questions open</span>`) +
    `<a href="#n-gen" class="side-note"><span class="k">✎</span><span>${sent ? 'Sent; waiting for Claude' : 'Your note to Claude'}</span></a>` +
    sideNotes() +
    (allBg(D()).length ? `<h4><a href="#bg-sec">Background</a></h4>` + allBg(D()).map(b => a('b-' + b.id, '▸', b.title)).join('') : '') +
    (res.length ? `<h4><a href="#res-sec">Resolved</a></h4>` + byDisc(res, () => '✓') : '');
}

// round 44 (P2): the notes boxes get entries in the sidebar
function sideNotes() {
  const rs = (T[cur]?.answers || []).filter(a => (a.general || '').trim());
  const ns = (T.general?.notes || []).filter(n => (Array.isArray(n.about) ? n.about : [n.about]).includes(cur));
  if (!rs.length && !ns.length) return '';
  const e = (id, t, all, un) => `<a href="#${id}" class="side-note"><span class="k">✉</span><span>${t}</span><span class="d">${un ? un + ' open' : all}</span></a>`;
  return `<h4><a href="#${rs.length ? 'tnotes-round' : 'tnotes-general'}">Notes</a></h4>` + (rs.length ? e('tnotes-round', 'Your notes in this tab', rs.length, rs.filter(a => !a.reply).length) : '') +
    (ns.length ? e('tnotes-general', 'Your notes from General', ns.length, ns.filter(n => !n.reply).length) : '');
}

// PG1 (G9, G10): floating Send and Note, stacked in the right margin; the note opens as a
// panel where you are (key N); it edits the same draft as the General note box below.
function fab() {
  const d = D(), gen = d.kind === 'general', sent = !gen && sentRound(T[cur]);
  $('fab').hidden = !!sent;   // G62 A: also shown in General
  if ($('fab').hidden) { closeNote(); return; }
  if (gen) {   // General: Send = the note box's Send, the panel edits the General note (draft.gtext)
    $('fab-send').firstChild.textContent = '➤ Send'; $('fab-send').title = 'Send your General note';
    $('fab-badge').hidden = true;
    const ab = (draft.about || []).map(id => T[id]?.D?.title || ({'new': 'New topic', btw: 'By the way'})[id] || id);
    $('fab-rmk').innerHTML = `<span class="small2">About: ${ab.length ? esc(ab.join(', ')) : '<i>nothing ticked yet</i>'} (<a href="#general:g-about">change at the top</a>)</span>`;
    $('fab-note').classList.toggle('has', !!(draft.gtext || '').trim());
    if (document.activeElement !== $('fab-n')) $('fab-n').value = draft.gtext || '';
    return; }
  $('fab-msg').textContent = $('sendmsg').textContent; $('fab-msg').hidden = !$('sendmsg').textContent;   // drop a General message when back in a topic
  const work = d.kind === 'work', open = openQs(d);
  const n = work ? (draft.sel || []).length : open.filter(q => chosen(q.id)).length;
  const conf = $('send').dataset.confirm === '1';
  $('fab-send').firstChild.textContent = work ? '▶ Start' : conf ? '➤ Send anyway' : '➤ Send';
  $('fab-send').title = $('send').textContent;
  $('fab-badge').textContent = work ? n : `${n}/${open.length}`;
  $('fab-badge').hidden = !work && !open.length;
  rmkPanel();
  if (document.activeElement !== $('fab-n')) $('fab-n').value = draft.gen || '';
}
const closeNote = () => { $('fab-panel').hidden = true; };
function toggleNote(show = $('fab-panel').hidden) {
  if ($('fab').hidden) return;
  $('fab-panel').hidden = !show;
  if (show) fab();
  if (show) { $('fab-n').value = (D()?.kind === 'general' ? draft.gtext : draft.gen) || ''; $('fab-n').focus(); }
}
const fabSend = () => {   // G62: in General the note box's Send; its message (e.g. "tick About") shows at the buttons too
  const gen = D()?.kind === 'general'; (gen ? $('g-send') : $('send'))?.click();
  if (gen) { const m = $('g-msg')?.textContent || ''; $('fab-msg').textContent = m; $('fab-msg').hidden = !m; } };
$('fab-send').addEventListener('click', fabSend);
$('fab-psend').addEventListener('click', fabSend);
$('fab-note').addEventListener('click', () => toggleNote());
$('fab-close').addEventListener('click', closeNote);
new MutationObserver(() => { $('fab-msg').textContent = $('sendmsg').textContent; $('fab-msg').hidden = !$('sendmsg').textContent; fab(); })
  .observe($('sendmsg'), {childList: true, characterData: true, subtree: true});
document.addEventListener('keydown', e => {
  const t = e.target, typing = t.closest?.('input,textarea,select,[contenteditable]');
  if (e.key === 'Escape' && !$('fab-panel').hidden) { closeNote(); return; }
  if (typing || e.ctrlKey || e.metaKey || e.altKey || (e.key !== 'n' && e.key !== 'N')) return;
  e.preventDefault(); toggleNote(true);
});

function progress() {
  fab();
  const open = openQs(D());
  const n = open.filter(q => chosen(q.id)).length, nd = open.filter(q => qState(q.id) === 'decided').length;
  $('progbar').style.width = (open.length ? n / open.length * 100 : 100) + '%';
  $('progtxt').textContent = `${n} of ${open.length} answered, ${nd} decided`;
  $('progbar').parentElement.hidden = $('progtxt').hidden = !open.length;
}

function reveal(el) {
  if (el.classList?.contains('ph') && !el.classList.contains('open')) phShow(el, true);   // PG16: a link to a phase opens its row
  const own = el.classList?.contains('accordion-item') ? el.querySelector(':scope > .accordion-collapse') : el.classList?.contains('accordion-collapse') ? el : null;   // PG15: a link to c-<id> opens that section too
  if (own && !own.classList.contains('show')) bootstrap.Collapse.getOrCreateInstance(own, {toggle: false}).show();
  if (el.classList?.contains('accordion-collapse')) el = el.closest('.accordion-item');
  for (let p = el; p; p = p.parentElement) {
    if (p.classList?.contains('accordion-collapse') && !p.classList.contains('show')) bootstrap.Collapse.getOrCreateInstance(p, {toggle: false}).show();
    if (p.tagName === 'DETAILS') p.open = true;
  }
  setTimeout(() => { el.scrollIntoView({block: 'start'}); el.classList.add('flash'); setTimeout(() => el.classList.remove('flash'), 1600); }, 380);
}

// ---- Settings page (PG4: S1, R2, G1) ----
const POL = [['off', 'Off', 'No messages at all.', '– – –'], ['need', 'Only when I need you', 'A question waits for you, or I am blocked.', '🔔 – –'],
  ['done', 'Needed + finished work', 'Also when a piece of work you asked for is finished (a phase, a review, an answer). Suggested.', '🔔 🔔 –'],
  ['all', 'Everything', 'Also progress messages on the way.', '🔔 🔔 🔔']];
async function renderSettings() {
  tabs();
  if (!settings) settings = await fetchJ('/api/settings', true).catch(() => null);
  ['ov-sec', 'bg-sec', 'res-sec'].forEach(id => $(id).hidden = true);
  $('rtag').textContent = 'Settings · all projects'; $('title').textContent = 'Settings';
  $('intro').innerHTML = '<p>Settings of the parley app, for every project. A change is saved at once; no Send needed.</p>';
  $('state').textContent = ''; $('state').className = 'state'; $('listen').textContent = '';
  $('progbar').parentElement.hidden = $('progtxt').hidden = true;
  $('open-h').textContent = 'Notifications'; $('open-sub').textContent = '';
  $('send-area').hidden = true; $('form').disabled = false; $('fab').hidden = true; closeNote();
  if (!settings) { $('open').innerHTML = '<p>Settings could not be loaded; is the server running?</p>'; return; }
  const ae = document.activeElement?.id;
  $('open').innerHTML = `<div class="set-row" id="set-herald"><div><b>Herald messages to your phone</b> <span class="small2 saved" id="sv-herald"></span>
    <div class="small2">At the end of every turn I label it: <i>need</i> (you are needed), <i>done</i> (work finished), <i>info</i> (progress) or <i>quiet</i>. This policy decides which labels ring; <i>quiet</i> never rings. "herald on/off" in the chat switches between Off and your last other choice.</div>
    <div class="opts">${POL.map(([v, l, d, b]) => `<label class="opt"><input type="radio" name="set-pol" value="${v}"${settings.herald_policy === v ? ' checked' : ''}><b>${esc(l)} <span class="bells" title="need · done · info">${b}</span></b><span class="small2">${esc(d)}</span></label>`).join('')}</div></div></div>
    <h2 class="mt-4" id="set-general">General tab</h2>
    <div class="set-row"><input type="number" class="form-control" id="set-notes" min="5" max="500" value="${settings.notes_shown}" style="width:7em">
    <div><b>Notes shown</b> <span class="small2 saved" id="sv-notes"></span><div class="small2">How many of the newest notes the General tab shows in its list and sidebar; older ones behind "show all".</div></div></div>`;
  $('side-list').innerHTML = `<h4>Settings</h4><a href="#set-herald"><span class="k">🔔</span><span>Notifications</span></a><a href="#set-general"><span class="k">✉</span><span>General tab</span></a>`;
  if (ae === 'set-notes') $('set-notes').focus();
  for (const [id, [t, c]] of Object.entries(savedMarks)) if ($(id)) { $(id).textContent = t; $(id).className = c; }
}
const savedMarks = {};   // "✓ saved" stays through the redraw that the change itself causes
async function saveSetting(change, mark) {
  try {
    const r = await fetch('/api/settings', {method: 'POST', headers: {'Content-Type': 'application/json'}, body: JSON.stringify(change)});
    if (!r.ok) throw new Error(await r.text());
    settings = await r.json(); savedMarks[mark] = ['✓ saved', 'small2 saved ok'];
  } catch (e) { savedMarks[mark] = ['not saved: ' + e.message, 'small2 saved bad']; }
  $(mark).textContent = savedMarks[mark][0]; $(mark).className = savedMarks[mark][1];
}
document.addEventListener('change', e => {
  if (e.target.name === 'set-pol') saveSetting({herald_policy: e.target.value}, 'sv-herald');
  if (e.target.id === 'set-notes') {
    const n = parseInt(e.target.value, 10);
    if (n >= 5 && n <= 500) saveSetting({notes_shown: n}, 'sv-notes'); else { $('sv-notes').textContent = 'between 5 and 500'; $('sv-notes').className = 'small2 saved bad'; }
  }
});
async function openSettings() {
  if (view === 'settings') return;
  if (cur) tabState[cur] = {open: openSet, y: window.scrollY};
  view = 'settings'; history.replaceState(null, '', '/settings');
  hold(); await render(); window.scrollTo({top: 0, behavior: 'instant'});
}

let showAllNotes = false;
document.addEventListener('click', e => { if (e.target.closest('[data-allnotes]')) { e.preventDefault(); showAllNotes = !showAllNotes; render(); } });

let prevTab = null;
const imagesLoaded = () => Promise.race([new Promise(r => setTimeout(r, 1500)),
  Promise.all([...document.images].filter(i => !i.complete).map(i => new Promise(r => { i.onload = i.onerror = r; })))]);
async function switchTo(id, anchor) {
  if (!T[id]) return;
  if (id === 'general' && cur !== 'general') prevTab = cur;
  if (cur && cur !== id && !view) tabState[cur] = {open: openSet, y: window.scrollY};
  const back = tabState[id]; view = null;
  cur = id; openSet = back ? back.open : new Set();
  closeNote();
  try { localStorage.setItem('discuss:tab', id); } catch (e) {}
  history.replaceState(null, '', `/t/${id}/`);
  hold(); await render();   // PG22b: another tab: nothing to keep
  if (anchor) { const t = document.getElementById(anchor); if (t) reveal(t); return; }
  if (!back) { window.scrollTo({top: 0, behavior: 'instant'}); return; }
  window.scrollTo({top: back.y, behavior: 'instant'});
  await imagesLoaded(); window.scrollTo({top: back.y, behavior: 'instant'});   // diagrams may need a moment for their height
}

document.addEventListener('change', e => {
  const i = e.target;
  if (i.dataset.ph) { togglePhase(i.dataset.ph, i.checked); return; }
  if (i.dataset.commit) { const c = new Set(draft.commit || []); i.checked ? c.add(i.dataset.commit) : c.delete(i.dataset.commit); setDraft('commit', null, [...c]); render(); return; }
  if (i.dataset.push) { const c = new Set(draft.push || []); i.checked ? c.add(i.dataset.push) : c.delete(i.dataset.push); setDraft('push', null, [...c]); render(); return; }   // PG17 (G39 A)
  if (i.type === 'radio' && i.name.startsWith('r-')) {
    const id = i.name.slice(2); setDraft(id, 'choice', i.value);
    refreshQ(id);
  }
  if (i.dataset.decided) { setDraft(i.dataset.decided, 'decided', i.checked); refreshQ(i.dataset.decided); }
});
// state tag, Decided box and sidebar mark of one question, without a full render (keeps focus)
function refreshQ(id) {
  const s = $('st-' + id); if (s) { s.textContent = qState(id); s.className = 'st tag' + (qState(id) === 'decided' ? ' ok' : ''); }
  const box = document.querySelector(`#c-${id} .dec-row`), q = D().questions.find(x => x.id === id);
  if (box && q) box.outerHTML = decidedBox(q, sentRound(T[cur]));
  const m = document.querySelector(`#side-list a[data-go="${id}"] .d`); if (m) m.textContent = ({decided: '✓', 'not decided': '◐', open: '•'})[qState(id)];
  progress();
}
// round 44 (P2): clicking the chosen option again unchecks it
let wasChecked = null;
document.addEventListener('pointerdown', e => { const i = e.target.closest('.opt')?.querySelector('input[type=radio][name^="r-"]'); wasChecked = i && i.checked ? i : null; }, true);
document.addEventListener('click', e => {
  const i = e.target.closest('.opt')?.querySelector('input[type=radio][name^="r-"]');
  if (i && i === wasChecked && !i.disabled) { e.preventDefault(); wasChecked = null; const id = i.name.slice(2); setTimeout(() => clearChoice(id)); }   // after the browser restores the cancelled click
}, true);
function clearChoice(id) {
  setDraft(id, 'choice', null); setDraft(id, 'decided', false);
  document.querySelectorAll(`input[name="r-${id}"]`).forEach(r => r.checked = false);
  refreshQ(id);
}
document.addEventListener('input', e => {
  const t = e.target;
  if (t.dataset.thr) { const w = readDraft(cur).thrw || {}; w[t.dataset.thr] = t.value; setDraft('thrw', null, w); return; }
  if (t.dataset.rmode) { setDraft('rmk', null, rmkDrafts().map(r => r.n === +t.dataset.rmode ? {...r, mode: t.value} : r));
    const b = document.querySelector(`[data-foldnow="${t.dataset.rmode}"]`); if (b) b.textContent = t.value === 'fold' ? '⚡ Change the text now' : t.value === 'note' ? '⚡ Send now' : '⚡ Answer now'; return; }
  if (t.dataset.rmk) { setDraft('rmk', null, rmkDrafts().map(r => r.n === +t.dataset.rmk ? {...r, text: t.value} : r)); rmkPanel(); return; }
  if (t.dataset.q) setDraft(t.dataset.q, 'note', t.value);
  if (t.id === 'fab-n' && D()?.kind === 'general') { setDraft('gtext', null, t.value); const g = $('g-text'); if (g) g.value = t.value; fab(); return; }   // G62
  if (t.id === 'n-gen' || t.id === 'fab-n') { setDraft('gen', null, t.value); const o = $(t.id === 'n-gen' ? 'fab-n' : 'n-gen'); if (o) o.value = t.value; fab(); }
});
window.addEventListener('storage', e => { if (e.key === dkey()) loadDraft(); });  // another open page typed
document.addEventListener('shown.bs.collapse', e => {
  const id = e.target.dataset.id; openSet.add(id);
  if (id === 'b-decisions') { const res = D().questions.filter(q => q.state === 'resolved'); decsSeen(res, decsNew(res)); }
  else if (id in hashes) markOpened(id, hashes[id]);
  if (fresh.has(id)) { fresh.delete(id);
    e.target.closest('.accordion-item').querySelector('.new')?.remove();
    document.querySelector(`#side-list a[data-go="${id}"] .nw`)?.remove(); }
});
document.addEventListener('hidden.bs.collapse', e => { const id = e.target.dataset.id; openSet.delete(id);
  if (id === 'b-decisions' && decHi[cur]) { decHi[cur].clear(); e.target.querySelectorAll('.dec-new').forEach(r => r.classList.remove('dec-new')); } });
// PG8: "depends on K6" sits inside a question's header button. Bootstrap's toggle listens on the
// document in the capture phase, so this listens on the window (earlier) and stops the event there.
window.addEventListener('click', e => {
  const dl = e.target.closest('[data-dep]'); if (!dl) return;
  e.preventDefault(); e.stopPropagation();
  const el = $('c-' + dl.dataset.dep); if (el) reveal(el.closest('.accordion-item'));
}, true);
document.addEventListener('click', async e => {
  const gt = e.target.closest('[data-gotab]'); if (gt) { e.preventDefault(); switchTo(gt.dataset.gotab); return; }
  if (e.target.closest('[data-settings]')) { openSettings(); return; }
  const tb = e.target.closest('[data-tab]');
  if (tb) { switchTo(tb.dataset.tab); return; }
  const c = e.target.closest('[data-close]');
  if (c) { const el = $('c-' + c.dataset.close); bootstrap.Collapse.getOrCreateInstance(el, {toggle: false}).hide(); el.closest('.accordion-item').scrollIntoView({block: 'nearest'}); return; }
  const cc = e.target.closest('[data-clear]'); if (cc) { e.preventDefault(); clearChoice(cc.dataset.clear); return; }
  const rd = e.target.closest('[data-rmkdel]'); if (rd) { e.preventDefault(); hold(rd); setDraft('rmk', null, rmkDrafts().filter(r => r.n !== +rd.dataset.rmkdel)); render(); return; }
  const tk = e.target.closest('[data-thrkill]');
  if (tk) { e.preventDefault(); const kc = chainOf(tk, boxOf(tk.dataset.thrkill) ? chainOf(boxOf(tk.dataset.thrkill)) : []); if (!confirm(/^g?note-/.test(tk.dataset.thrkill) ? 'Delete this chat? The note and Claude\'s answer stay.' : 'Delete this chat? The remark box disappears; the remark stays in Your notes.')) return;
    fetch(base() + 'reply', {method: 'POST', headers: {'Content-Type': 'application/json'}, body: JSON.stringify({key: tk.dataset.thrkill, text: '-', delete: true})})
      .then(async () => { const k = tk.dataset.thrkill; noteOpen.delete(k); const o = readDraft(cur).thrw || {}; delete o[k]; setDraft('thrw', null, o);
        T[cur].threads = await fetchJ(base() + 'threads', true); holdNext = kc; render(); }); return; }
  const to = e.target.closest('[data-thropen]');   // PG21 (G49 A)
  if (to) { e.preventDefault(); hold(to); noteOpen.add(to.dataset.thropen); await render(); focusField('thr-' + to.dataset.thropen, 'tr-' + to.dataset.thropen); return; }
  const mj = e.target.closest('mark.rmk-j[data-r]');   // PG22: from a mark to its remark box (chat), which flashes
  if (mj && window.getSelection().isCollapsed) { const b = $('rb-' + mj.dataset.r); if (b) { for (let p = b; p; p = p.parentElement) if (p.tagName === 'DETAILS') p.open = true;
    b.scrollIntoView({block: 'center', behavior: 'smooth'}); b.classList.remove('flash'); void b.offsetWidth; b.classList.add('flash'); setTimeout(() => b.classList.remove('flash'), 1800); } return; }
  const tb2 = e.target.closest('[data-thrnow], [data-thrlater], [data-thrdel]'); if (tb2) { e.preventDefault(); threadAct(tb2.dataset, tb2); return; }
  const fb = e.target.closest('[data-foldnow], [data-foldlater], [data-foldlaternow], [data-foldundo]');
  if (fb) { e.preventDefault(); foldAsk(fb.dataset, fb); return; }
  const gr = e.target.closest('[data-gormk]'); if (gr) { e.preventDefault(); const m = document.querySelector(`mark.rmk[data-r="${gr.dataset.gormk}"]`); if (m) { reveal(m.closest('.accordion-item') || m); setTimeout(() => m.scrollIntoView({block: 'center'}), 420); } return; }
  const g = e.target.closest('[data-go]');
  if (g) { e.preventDefault(); const el = $('c-' + g.dataset.go); if (el) reveal(el.closest('.accordion-item')); return; }
  const l = e.target.closest('a[href^="#"]');
  if (!l) return;
  const h = l.getAttribute('href').slice(1);
  if (h.includes(':')) { e.preventDefault(); const [tid, anc] = h.split(':'); switchTo(tid, anc); return; }  // #topic:anchor
  const t = document.getElementById(h);
  if (t) { e.preventDefault(); reveal(t); }
});
const spy = new IntersectionObserver(es => {
  for (const en of es) if (en.isIntersecting) {
    const id = en.target.querySelector('.accordion-collapse')?.dataset.id;
    document.querySelectorAll('#side-list a').forEach(a => a.classList.toggle('active', a.dataset.go === id));
  }
}, {rootMargin: '-20% 0px -70% 0px'});
// PG25 (G60 A): a changed open entry counts as seen after about 3 s in view (or a click in it);
// then its mark goes, the sidebar entry too, and the highlight fades.
const chgTimers = new Map();
function chgSeen(it) {
  if (!it.classList.contains('chg-open')) return;
  const id = it.querySelector('.accordion-collapse')?.dataset.id; if (!id) return;
  markOpened(id, hashes[id]); fresh.delete(id);
  it.classList.remove('chg-open'); it.classList.add('chg-done');
  it.querySelectorAll(':scope > .accordion-header .new.chg').forEach(x => x.remove());
  document.querySelectorAll(`#side-list a[data-go="${CSS.escape(id)}"] .nw.chg`).forEach(x => x.remove());
}
// Only your own action counts (a scroll, key, click or touch after the change), not a redraw
// that happens to leave the entry on screen while you are away.
const chgVis = new Set(); let chgActed = false, chgKnown = new Set();
const chgArm = it => { if (chgActed && chgVis.has(it) && !chgTimers.has(it)) chgTimers.set(it, setTimeout(() => { chgTimers.delete(it); chgSeen(it); }, 3000)); };
const chgSpy = new IntersectionObserver(es => {
  for (const en of es) {
    const it = en.target;
    if (en.isIntersecting) { chgVis.add(it); chgArm(it); }
    else { chgVis.delete(it); if (chgTimers.has(it)) { clearTimeout(chgTimers.get(it)); chgTimers.delete(it); } }
  }
}, {rootMargin: "-15% 0px -15% 0px"});   // any part of it in the middle of the window
for (const t of ['wheel', 'keydown', 'mousedown', 'touchmove']) addEventListener(t, () => { if (!chgVis.size) { chgActed = true; return; } chgActed = true; chgVis.forEach(chgArm); }, {passive: true, capture: true});
document.addEventListener('click', e => { const it = e.target.closest?.('.accordion-item.chg-open'); if (it) chgSeen(it); });
const spyAll = () => { spy.disconnect(); chgSpy.disconnect(); chgTimers.forEach(clearTimeout); chgTimers.clear(); chgVis.clear();
  const ids = [...document.querySelectorAll('.accordion-item.chg-open')].map(i => i.id + ':' + (hashes[i.id.slice(3)] || ''));
  if (ids.some(x => !chgKnown.has(x))) chgActed = false;   // a new change: wait for your next action
  chgKnown = new Set(ids);
  document.querySelectorAll('.accordion-item').forEach(i => spy.observe(i));
  document.querySelectorAll('.accordion-item.chg-open').forEach(i => chgSpy.observe(i)); };
$('mark-read').addEventListener('click', () => {
  try { const s = seenGet(); Object.assign(s, hashes); localStorage.setItem(skey(), JSON.stringify(s));
    const o = openedGet(); for (const k of Object.keys(hashes)) o[k] = 1; localStorage.setItem(okey(), JSON.stringify(o));
    if (D()?.questions) localStorage.setItem(dckey(), JSON.stringify(D().questions.filter(q => q.state === 'resolved').map(q => q.id))); } catch (e) {}
  fresh.clear(); document.querySelectorAll('.new,.nw').forEach(x => x.remove());
  document.querySelectorAll('.chg-open').forEach(x => x.classList.remove('chg-open'));   // PG25
});
$('collapse-all').addEventListener('click', () => { document.querySelectorAll('.accordion-collapse.show').forEach(el => bootstrap.Collapse.getOrCreateInstance(el, {toggle: false}).hide());
  document.querySelectorAll('#open .ph.open').forEach(el => phShow(el, false)); });   // PG16: phase rows too
$('expand-open').addEventListener('click', () => { document.querySelectorAll('#open .accordion-collapse').forEach(el => bootstrap.Collapse.getOrCreateInstance(el, {toggle: false}).show());
  document.querySelectorAll('#ph-openpart > .ph-tg').forEach(el => el.open = true);   // PG18: their topic groups
  document.querySelectorAll('#ph-openpart .ph:not(.open)').forEach(el => phShow(el, true)); });   // PG16: the open phases

$('send').addEventListener('click', async () => {
  if (D().kind === 'work') {
    const sel = draft.sel || [], commit = draft.commit || [], push = draft.push || [];
    if (!sel.length && !commit.length && !push.length && !(draft.gen || '').trim()) { $('sendmsg').textContent = 'Tick at least one phase.'; return; }
    try {
      const r = await fetch(base() + 'answers', {method: 'POST', headers: {'Content-Type': 'application/json'}, body: JSON.stringify({round: D().round, answers: {}, start: sel, commit, push, general: draft.gen || ''})});
      if (r.status === 409) { $('sendmsg').textContent = 'Already started from another page.'; return; }
      if (!r.ok) throw new Error(r.status);
      clearSent(['sel', 'commit', 'push', 'gen', 'selby']); markSent();
      T[cur].answers = await fetchJ(base() + 'answers', true); await render();
    } catch (e) { $('sendmsg').textContent = 'Sending failed (' + e.message + ').'; }
    return;
  }
  const open = openQs(D());
  const missing = open.filter(q => !chosen(q.id) && !draft[q.id]?.note).map(q => q.id.toUpperCase());
  const b = $('send');
  if (missing.length && b.dataset.confirm !== '1') {
    b.dataset.confirm = '1'; b.textContent = 'Send anyway';
    $('sendmsg').textContent = `Not answered: ${missing.join(', ')}. Click again to send anyway.`;
    return;
  }
  b.dataset.confirm = '';
  const rmks = rmkDrafts().filter(r => (r.text || '').trim());
  promoteTyped();
  const kept = Object.entries(draft.thr || {}).flatMap(([k, xs]) => xs.map(t => ({key: k, ...kx(t)})));
  if (!open.length && !(draft.gen || '').trim() && !rmks.length && !kept.length) { $('sendmsg').textContent = 'Write a note first.'; return; }
  const body = {round: D().round, answers: {}, general: draft.gen || ''};
  if (rmks.length) body.remarks = rmks.map(({n, scope, quote, text, mode}) => ({n, scope, quote, text, mode: mode === 'fold' || mode === 'note' ? mode : 'answer'}));
  for (const q of open) {
    const c = chosen(q.id), dec = !!(c && draft[q.id]?.decided), note = draft[q.id]?.note || '', cr = carried(q.id);
    const x = body.answers[q.id] = {title: q.title, choice: c, decided: dec, note};
    if (cr && !explicit(q.id) && !dec && !note) x.unchanged = cr.round;   // R4
    if (q._reopen) x.reopened = true;                                     // G5
  }
  try {
    retireShown();
    for (const x of kept) await fetch(base() + 'reply', {method: 'POST', headers: {'Content-Type': 'application/json'}, body: JSON.stringify({...x, now: false})});
    if (kept.length) body.replies = kept.length;
    const r = await fetch(base() + 'answers', {method: 'POST', headers: {'Content-Type': 'application/json'}, body: JSON.stringify(body)});
    if (r.status === 409) { $('sendmsg').textContent = 'This round was already sent (from another page?). Your input is kept; reload to see the current state.'; return; }
    if (!r.ok) throw new Error(r.status);
    clearSent([...open.map(q => q.id), 'gen', 'rmk', 'thr']); markSent();
    T[cur].threads = await fetchJ(base() + 'threads', true).catch(() => T[cur].threads);
    T[cur].answers = await fetchJ(base() + 'answers', true); await render();
  } catch (e) { $('sendmsg').textContent = 'Sending failed (' + e.message + '). Is the discussion server running?'; }
});

async function load(id) {
  const t = T[id];
  t.D = await fetchJ(`/t/${id}/discussion.json`, true);
  t.answers = await fetchJ(`/t/${id}/answers`, true);
  t.jobs = await fetchJ(`/t/${id}/jobs.json`, true).catch(() => []);
  t.folds = await fetchJ(`/t/${id}/folds`, true).catch(() => ({pending: [], done: []}));
  t.threads = await fetchJ(`/t/${id}/threads`, true).catch(() => ({}));
  // PG2 (G5, R3): a question you reopened is open at once; Claude's next CLI call folds it in
  for (const rid of await fetchJ(`/t/${id}/reopens`, true).catch(() => [])) {
    const q = t.D.questions.find(x => x.id === rid);
    if (q && q.state === 'resolved') { q.state = 'open'; q._reopen = true; }
  }
  if (t.D.kind === 'general') t.notes = await fetchJ(`/t/${id}/notes`, true);
  if (t.D.kind === 'work') mergeSelect(t);
  t.frag = {};
}

async function poll() {
  try {
    const t0 = Date.now(), {topics, tool, listening, doing, jobs, services: svs, settings: sst} = await fetchJ('/api/stamps', true);
    const setChanged = lastSettings !== null && sst !== lastSettings; lastSettings = sst;
    if (setChanged || !settings) settings = await fetchJ('/api/settings', true).catch(() => settings);   // changed on another page or by the CLI
    listen = listening || {}; doingMap = doing || {}; jobsMap = jobs || {}; services = svs || [];
    sentCheck(topics, t0);
    if (lastTool !== null && tool !== lastTool) { location.reload(); return; }
    lastTool = tool;
    order = Object.keys(topics).sort((a, b) => (b === 'general') - (a === 'general'));  // General first
    let curChanged = false;
    for (const id of order) {
      T[id] ||= {stamp: null, answers: [], frag: {}};
      if (topics[id] !== T[id].stamp) {
        try { await load(id); T[id].stamp = topics[id]; if (id === cur) curChanged = true; }   // stamp only after a good load: retried next poll
        catch (e) { /* half-written or new topic folder: try again next poll */ }
      }
    }
    for (const id of Object.keys(T)) if (!(id in topics)) delete T[id];   // closed topics
    if (!cur || !(cur in topics) || !T[cur]?.D) {
      let saved = null; try { saved = localStorage.getItem('discuss:tab'); } catch (e) {}
      cur = [pathTopic, saved].find(x => x && T[x]?.D) || order.find(id => T[id]?.D && turn(T[id])) || order.find(id => T[id]?.D);
      if (cur && !view && location.pathname !== '/t/' + cur + '/') history.replaceState(null, '', '/t/' + cur + '/');
      curChanged = true;
    }
    if (view === 'settings') { if (setChanged || !renderedSettings) { renderedSettings = true; await render(); } else tabs(); }
    else if (setChanged && cur === 'general') await render();
    else if (curChanged || (cur !== 'general' && T.general && topics.general !== lastGeneral)) await render(); else { tabs(); listenLine(); }
    jobsBar(); strip();
    lastGeneral = topics.general;
  } catch (e) { $('state').textContent = 'Server not reachable; retrying…'; $('state').className = 'state wait'; }
  setTimeout(poll, 2000);
}
poll();
}
