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
const openQs = d => d.questions.filter(q => q.state !== 'resolved');
const sentRound = t => t.answers.some(a => a.round === t.D.round);
const turn = t => t.D && openQs(t.D).length && !sentRound(t);

// <div data-tree="a" data-vs="b" data-l1="Today" data-l2="New"></div>: configuration trees
// from blocks/<id>.tree; with data-vs two columns, added lines green, removed lines struck.
async function trees(html) {
  // <div data-uml="id"></div>: PlantUML diagram blocks/<id>.svg (rendered by `discuss.sh uml`), source below
  for (const m of [...html.matchAll(/<div data-uml="([a-z0-9-]+)"><\/div>/g)]) {
    const src = await fetchJ(base() + `blocks/${m[1]}.puml`).catch(() => '');
    html = html.replace(m[0], `<figure class="uml"><img src="${base()}blocks/${m[1]}.svg?${encodeURIComponent(T[cur].stamp || '')}" alt="Diagram ${esc(m[1])}"><details><summary class="small2">PlantUML source</summary><div class="pre">${esc(src)}</div></details></figure>`);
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
      `<details class="blk"><summary>Show: ${esc(b ? b.title : id)}</summary>${await fragment('blocks', id)}</details>`);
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
  if (show) markOpened(id, h);
  else if (mark !== undefined) { if (mark) { fresh.set(id, mark); head += `<span class="new">${esc(mark)}</span>`; } }   // generated blocks bring their own mark
  else if (!op[id]) { fresh.set(id, 'new'); head += '<span class="new">new</span>'; }
  else if (seen[id] !== h) { fresh.set(id, 'changed'); head += '<span class="new chg">changed</span>'; }
  return `<div class="accordion-item"><h3 class="accordion-header m-0"><button class="accordion-button${show ? '' : ' collapsed'}" type="button" data-bs-toggle="collapse" data-bs-target="#c-${id}" aria-expanded="${show}">${head}</button></h3>
<div id="c-${id}" class="accordion-collapse collapse${show ? ' show' : ''}" data-id="${id}"><div class="accordion-body"><button type="button" class="closer" data-close="${id}" title="Close" aria-label="Close this section"></button>${body}</div></div></div>`;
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
  return (cr ? `<div class="small2 carried">Pre-selected: your choice of round ${cr.round} (not decided). Change it, tick Decided, or send it as it is (Claude sees "unchanged").</div>` : '') + (q.options || []).map(o => `<label class="opt"><input type="radio" name="r-${q.id}" value="${esc(o.v)}"${c === o.v ? ' checked' : ''}${disabled ? ' disabled' : ''}><b>${o.v.length < 3 ? esc(o.v) + ' · ' : ''}${esc(o.label)} ${o.rec ? '<span class="tag ok">recommended</span>' : ''}</b>${o.desc ? `<span class="small2">${esc(o.desc)}</span>` : ''}</label>`).join('');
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
 const busy = doingMap[id] && id !== 'general' ? ' <span class="spin-ic" title="Claude is working on this">⟳</span>' : '';
    const nj = (jobsMap[id] || []).length;
    const bg = nj ? ` <span class="bgjob" title="${nj} background job${nj > 1 ? 's' : ''} running">◷ ${nj}</span>` : '';
    return `<button type="button" class="tab${id === cur && !view ? ' on' : ''}" data-tab="${id}" aria-pressed="${id === cur && !view}">${esc(t.D.title)}${busy}${bg}${turn(t) ? ` <span class="dot">${n}</span>` : (n && !busy ? ' <span class="tw">waiting</span>' : '')}</button>`;
  }).join('') + `<button type="button" class="tab gear${view === 'settings' ? ' on' : ''}" data-settings aria-pressed="${view === 'settings'}" title="Settings (all projects)">⚙</button>`;
  if (html !== lastTabs) { $('tabs').innerHTML = html; lastTabs = html; }
  const mine = order.filter(id => T[id]?.D && turn(T[id]));
  document.title = (mine.length ? `● Your turn (${mine.length}) · ` : 'Waiting · ') + 'Discussions';
}

// Renders run one after another: an older render can never overwrite a newer one
// (that overlap broke tab switches and disabled the note box).
let renderQ = Promise.resolve();
function render() { renderQ = renderQ.then(renderNow, renderNow); return renderQ; }
async function renderNow() {
  if (view === 'settings') return renderSettings();
  if (!cur || !T[cur]?.D) return;
  const ae = document.activeElement, keep = ae && ae.id && (ae.tagName === 'TEXTAREA' || ae.tagName === 'INPUT') ? {id: ae.id, s: ae.selectionStart, e: ae.selectionEnd, y: window.scrollY} : null;
  loadDraft(); fresh = new Map(); hashes = {}; migrateMarks();
  const d = D(), sent = sentRound(T[cur]);
  const open = openQs(d), res = d.questions.filter(q => q.state === 'resolved');
  tabs();
  $('title').textContent = d.title;
  $('rtag').textContent = `Discussion · round ${d.round}`;
  $('intro').innerHTML = (d.intro || '') + jobsBox() + (d.kind === 'general' ? '' : roundNotes() + topicNotes());
  $('open-h').textContent = d.kind === 'work' ? 'Phases' : 'This round';
  if (d.kind === 'general') { $('rtag').textContent = 'Notes at any time'; return renderGeneral(keep); }
  if (d.kind === 'work') { $('rtag').textContent = `Implementation · start ${d.round}`; return renderWork(sent, keep); }

  const ovs = (!d.overview ? [] : typeof d.overview === 'string' ? [{id: d.overview, title: 'Overview: decisions and the resulting design'}] : [...d.overview]);
  if (res.length) ovs.push({id: 'decisions', title: `Decisions so far (${res.length})`, gen: true});
  const newDecs = decsNew(res);
  $('ov').innerHTML = (await Promise.all(ovs.map(async (b, i) => {
    const show = openSet.has('b-' + b.id) || (!tabState[cur] && !openSet.size && i === 0);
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
    `<span class="qn">${esc(q.id.toUpperCase())}</span>${esc(q.title)}${q._reopen || q.reopened ? '<span class="tag reo">reopened</span>' : ''}<span class="st tag${qState(q.id) === 'decided' ? ' ok' : ''}" id="st-${q.id}">${qState(q.id)}</span>`,
    (th => th.text + reopenInfo(q, sent) + (th.hist ? `<h3>Earlier rounds</h3>${th.hist}` : ''))(thread(q, f)) +
    `<div class="answer"><b>Your answer</b><div class="opts">${opts(q, sent)}</div>${decidedBox(q, sent)}
     <label class="form-label small2" for="n-${q.id}">Note or question to Claude</label>
     <textarea class="form-control" id="n-${q.id}" data-q="${q.id}" placeholder="Optional">${esc(draft[q.id]?.note || '')}</textarea></div>`,
    open[0] === q, f); });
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
  if (keep) { const el = $(keep.id); if (el && !el.disabled) { el.focus({preventScroll: true}); try { el.setSelectionRange(keep.s, keep.e); } catch (e) {} window.scrollTo({top: keep.y}); } }
}

// ---- General tab: notes at any time (about a topic, a new topic, or by the way) ----
function renderGeneral(keep) {
  ['ov-sec', 'bg-sec', 'res-sec'].forEach(id => $(id).hidden = true);
  $('open-h').textContent = 'Your notes';
  const all = T[cur].notes || [], N = settings?.notes_shown || 30;
  const notes = showAllNotes ? all : all.slice(0, N);   // PG3 (G1): newest n (Settings), "show all" for the rest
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
    (notes.length ? notes.map(n => `<div class="hist" id="note-${esc(n.id)}"><span class="small2">${esc(n.sent)}</span> · <b>${esc(abouts(n))}</b><div style="white-space:pre-wrap">${esc(n.text)}</div>${n.reply ? `<div class="reply"><b>Claude</b>${n.reply}</div>` : `<div class="small2">${n.taken ? '⟳ Claude has it and is working on it.' : 'Not picked up yet.'}</div>`}</div>`).join('') : '<p class="small2">None yet.</p>');
  $('open-sub').textContent = `${all.filter(n => !n.reply).length} without answer`;
  $('side-list').innerHTML = `<h4><a href="#open-sec">Notes</a></h4>` + notes.map(n => `<a href="#note-${esc(n.id)}"><span class="k">${n.reply ? '✓' : '•'}</span><span>${esc(n.text.slice(0, 60))}</span></a>`).join('');
  $('form').disabled = false; $('send-area').hidden = true;
  $('state').className = 'state turn'; $('state').textContent = 'Always open: send a note at any time.';
  listenLine();
  $('progbar').parentElement.hidden = $('progtxt').hidden = true;
  fab();
  if (keep) { const el = $(keep.id); if (el) { el.focus({preventScroll: true}); try { el.setSelectionRange(keep.s, keep.e); } catch (e) {} window.scrollTo({top: keep.y}); } }
}
document.addEventListener('input', e => { if (e.target.id === 'g-text') setDraft('gtext', null, e.target.value); });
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
    clearSent(['gtext', 'about']);
    T[cur].notes = await fetchJ(base() + 'notes', true); await render();
  } catch (err) { $('g-msg').textContent = 'Sending failed (' + err.message + ').'; }
});

// ---- Work tab: all phases of all topics in one list (topics/work, "kind": "work") ----
const PH = {planned: 'plan not approved yet', approved: 'approved', queued: 'queued', running: 'running', done: 'done', failed: 'failed', needs: 'needs you'};
const phases = () => D().phases || [];
const selected = () => new Set(draft.sel || []);
function phaseBody(p) {
  const st = (p.steps || []).map((s, i) => `<div>${s.done ? '✓' : (p.state === 'running' && i === (p.steps.findIndex(x => !x.done)) ? '▶' : '○')} ${esc(s.t)}</div>`).join('');
  const ck = Object.entries(p.checks || {}).map(([k, v]) => `<tr><td>${esc(k)}</td><td>${esc(v)}</td></tr>`).join('');
  return (p.current ? `<p><b>Now:</b> ${esc(p.current)}</p>` : '') + (st ? `<h3>Steps</h3>${st}` : '') + (p.donewhen ? `<p class="mt-2"><b>Done when:</b> ${esc(p.donewhen)}</p>` : '') +
    (ck ? `<h3>Checks</h3><table class="gloss stack"><tbody>${ck}</tbody></table>` : '') + (p.report ? `<h3>Report</h3>${p.report}` : '');
}
async function renderWork(sent, keep) {
  const ps = phases(), sel = selected();
  ['ov-sec', 'bg-sec', 'res-sec'].forEach(id => $(id).hidden = true);
  const done = ps.filter(p => p.state === 'done').length;
  const row = p => {
    const n = (p.steps || []).length, k = (p.steps || []).filter(s => s.done).length;
    const can = !sent && (p.state === 'approved' || p.state === 'failed');
    const cm = new Set(draft.commit || []);
    const box = p.state === 'done' ? (p.committed ? '✓' : `✓<label class="cbtn"><input type="checkbox" data-commit="${esc(p.id)}"${cm.has(p.id) ? ' checked' : ''}${sent ? ' disabled' : ''}> commit</label>`) : p.state === 'running' ? '▶' : `<input type="checkbox" data-ph="${esc(p.id)}"${sel.has(p.id) ? ' checked' : ''}${can ? '' : ' disabled'} aria-label="Select ${esc(p.id)}">`;
    const bar = p.state === 'running' && n ? `<div class="pbar"><div style="width:${k / n * 100}%"></div></div>` : '';
    return `<tr class="ph-${p.state}" id="ph-${esc(p.id)}"><td>${box}</td><td><b>${esc(p.id)}</b></td><td><span class="tag">${esc(p.topic)}</span> ${esc(p.title)}${p.current && p.state === 'running' ? `<div class="small2">${esc(p.current)}</div>` : ''}${bar}</td><td class="small2">${esc((p.deps || []).join(', ') || '–')}</td><td><span class="pst">${esc(PH[p.state] || p.state)}</span>${n ? ` <span class="small2">${k}/${n}</span>` : ''}</td><td>${esc(p.size || '')}</td></tr>`;
  };
  const detail = ps.filter(p => p.steps?.length || p.report || Object.keys(p.checks || {}).length);
  $('open').innerHTML = `<table class="gloss stack work"><thead><tr><th></th><th>Id</th><th>Phase</th><th>Waits for</th><th>State</th><th>Size</th></tr></thead><tbody>${ps.map(row).join('')}</tbody></table>` +
    (detail.length ? `<h3 class="disc-h">Steps, progress and reports</h3><div class="accordion">${detail.map(p => item('ph-d-' + p.id, `<span class="qn">${esc(p.id)}</span>${esc(p.title)}<span class="st tag">${esc(PH[p.state] || p.state)}</span>`, phaseBody(p), p.state === 'running', p.report || '')).join('')}</div>` : '');
  $('open-sub').textContent = `${done} of ${ps.length} phases done · ${sel.size} selected`;
  if (sent && ps.some(p => ['running', 'queued'].includes(p.state)))   // K3
    $('open').insertAdjacentHTML('afterbegin', `<div class="mb-3"><button class="btn btn-out" id="stop-run" type="button"${draft.stopreq === D().round ? ' disabled' : ''}>${draft.stopreq === D().round ? 'Stop requested: Claude stops after the current phase' : 'Stop after this phase'}</button></div>`);
  $('side-list').innerHTML = `<h4><a href="#open-sec">Phases</a></h4>` + ps.map(p => `<a href="#ph-${esc(p.id)}"><span class="k">${esc(p.id)}</span><span>${esc(p.title)}</span><span class="d">${p.state === 'done' ? '✓' : p.state === 'running' ? '▶' : sel.has(p.id) ? '☑' : ''}</span></a>`).join('');
  spyAll();
  $('n-gen').value = draft.gen || '';
  $('form').disabled = sent; $('send-area').hidden = false;
  const nc = (draft.commit || []).length;
  $('send').textContent = nc ? `Start selected (${sel.size}) · commit (${nc})` : `Start selected (${sel.size})`;
  $('state').className = 'state ' + (sent ? 'wait' : 'turn');
  $('state').textContent = sent ? 'Started.' : 'Tick the phases that may run now, then Start.';
  listenLine();
  $('progbar').parentElement.hidden = false; $('progtxt').hidden = false;
  $('progbar').style.width = (ps.length ? done / ps.length * 100 : 0) + '%';
  $('progtxt').textContent = `${done} of ${ps.length} phases done`;
  fab();
  if (keep) { const el = $(keep.id); if (el && !el.disabled) { el.focus({preventScroll: true}); window.scrollTo({top: keep.y}); } }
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
let listen = {}, doingMap = {}, jobsMap = {};
// round 34: like the Claude console ("2 background agents running"): one bar at the bottom, apart from ⟳
function jobsBar() {
  const all = order.flatMap(id => (jobsMap[id] || []).map(j => ({id, ...j})));
  const el = $('jobsbar');
  if (!all.length) { el.hidden = true; el.innerHTML = ''; return; }
  el.hidden = false;
  el.innerHTML = `<b>◷ ${all.length} background job${all.length > 1 ? 's' : ''} running</b>` + all.map(j => ` · <a href="#${esc(j.id)}:" data-gotab="${esc(j.id)}">${esc(T[j.id]?.D?.title || j.id)}</a>: ${esc(j.title)} <span class="small2">(${ago(j.started)})</span>`).join('');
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
  const rs = (T[cur]?.answers || []).filter(a => (a.general || '').trim()).sort((a, b) => b.round - a.round).slice(0, 6);
  if (!rs.length) return '';
  return `<div class="tnotes" id="tnotes-round"><b>Your notes in this tab</b>` + rs.map((a, i) => `<details class="hist"${i === 0 ? ' open' : ''}><summary><span class="small2">Round ${a.round} · ${esc(a.sent || '')}</span> <span class="tag${a.reply ? ' ok' : ''}">${a.reply ? 'answered' : 'not answered yet'}</span> <span class="sx">${esc(a.general.trim().split('\n').pop().slice(0, 70))}</span></summary><div style="white-space:pre-wrap">${esc(a.general.trim())}</div>${a.reply ? `<div class="reply"><b>Claude</b>${a.reply}</div>` : ''}</details>`).join('') + `</div>`;
}
function topicNotes() {
  const ns = notesAbout(cur).slice(0, 8);
  if (!ns.length) return '';
  return `<div class="tnotes" id="tnotes-general"><b>Your notes from <a href="#general:g-text">General</a></b>` + ns.map(n => `<div class="hist"><span class="small2">${esc(n.sent)}</span> <span class="tag${n.reply ? ' ok' : ''}">${n.reply ? 'answered' : n.taken ? '⟳ Claude is working on it' : 'not picked up yet'}</span><div style="white-space:pre-wrap">${esc(n.text)}</div>${n.reply ? `<div class="reply"><b>Claude</b>${n.reply}</div>` : ''}</div>`).join('') + `</div>`;
}
function listenLine() {
  const el = $('listen'); if (!el || !cur || !T[cur]?.D) return;
  const on = listen[cur], sent = sentRound(T[cur]);
  // K1: one state at a time; "working" only from what Claude sets (discuss.sh doing)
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
    return mine.length ? (multi ? `<div class="side-disc">${esc(x.title)}</div>` : '') + mine.map(q => a(q.id, q.id.toUpperCase(), q.title, mark(q))).join('') : '';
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
  const d = D(), sent = sentRound(T[cur]), gen = d.kind === 'general';
  $('fab').hidden = !!(gen || sent);
  if ($('fab').hidden) { closeNote(); return; }
  const work = d.kind === 'work', open = openQs(d);
  const n = work ? (draft.sel || []).length : open.filter(q => chosen(q.id)).length;
  const conf = $('send').dataset.confirm === '1';
  $('fab-send').firstChild.textContent = work ? '▶ Start' : conf ? '➤ Send anyway' : '➤ Send';
  $('fab-send').title = $('send').textContent;
  $('fab-badge').textContent = work ? n : `${n}/${open.length}`;
  $('fab-badge').hidden = !work && !open.length;
  $('fab-note').classList.toggle('has', !!(draft.gen || '').trim());
  if (document.activeElement !== $('fab-n')) $('fab-n').value = draft.gen || '';
}
const closeNote = () => { $('fab-panel').hidden = true; };
function toggleNote(show = $('fab-panel').hidden) {
  if (D()?.kind === 'general') { const t = $('g-text'); if (t) { reveal(t); t.focus({preventScroll: true}); } return; }
  if ($('fab').hidden) return;
  $('fab-panel').hidden = !show;
  if (show) { $('fab-n').value = draft.gen || ''; $('fab-n').focus(); }
}
$('fab-send').addEventListener('click', () => $('send').click());
$('fab-psend').addEventListener('click', () => $('send').click());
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
  const own = el.classList?.contains('accordion-item') ? el.querySelector(':scope > .accordion-collapse') : null;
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
  await render(); window.scrollTo({top: 0});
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
  await render();
  if (anchor) { const t = document.getElementById(anchor); if (t) reveal(t); return; }
  if (!back) { window.scrollTo({top: 0}); return; }
  window.scrollTo({top: back.y});
  await imagesLoaded(); window.scrollTo({top: back.y});   // diagrams may need a moment for their height
}

document.addEventListener('change', e => {
  const i = e.target;
  if (i.dataset.ph) { togglePhase(i.dataset.ph, i.checked); return; }
  if (i.dataset.commit) { const c = new Set(draft.commit || []); i.checked ? c.add(i.dataset.commit) : c.delete(i.dataset.commit); setDraft('commit', null, [...c]); render(); return; }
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
  if (t.dataset.q) setDraft(t.dataset.q, 'note', t.value);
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
document.addEventListener('click', e => {
  const gt = e.target.closest('[data-gotab]'); if (gt) { e.preventDefault(); switchTo(gt.dataset.gotab); return; }
  if (e.target.closest('[data-settings]')) { openSettings(); return; }
  const tb = e.target.closest('[data-tab]');
  if (tb) { switchTo(tb.dataset.tab); return; }
  const c = e.target.closest('[data-close]');
  if (c) { const el = $('c-' + c.dataset.close); bootstrap.Collapse.getOrCreateInstance(el, {toggle: false}).hide(); el.closest('.accordion-item').scrollIntoView({block: 'nearest'}); return; }
  const cc = e.target.closest('[data-clear]'); if (cc) { e.preventDefault(); clearChoice(cc.dataset.clear); return; }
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
const spyAll = () => { spy.disconnect(); document.querySelectorAll('.accordion-item').forEach(i => spy.observe(i)); };
$('mark-read').addEventListener('click', () => {
  try { const s = seenGet(); Object.assign(s, hashes); localStorage.setItem(skey(), JSON.stringify(s));
    const o = openedGet(); for (const k of Object.keys(hashes)) o[k] = 1; localStorage.setItem(okey(), JSON.stringify(o));
    if (D()?.questions) localStorage.setItem(dckey(), JSON.stringify(D().questions.filter(q => q.state === 'resolved').map(q => q.id))); } catch (e) {}
  fresh.clear(); document.querySelectorAll('.new,.nw').forEach(x => x.remove());
});
$('collapse-all').addEventListener('click', () => document.querySelectorAll('.accordion-collapse.show').forEach(el => bootstrap.Collapse.getOrCreateInstance(el, {toggle: false}).hide()));
$('expand-open').addEventListener('click', () => document.querySelectorAll('#open .accordion-collapse').forEach(el => bootstrap.Collapse.getOrCreateInstance(el, {toggle: false}).show()));

$('send').addEventListener('click', async () => {
  if (D().kind === 'work') {
    const sel = draft.sel || [], commit = draft.commit || [];
    if (!sel.length && !commit.length && !(draft.gen || '').trim()) { $('sendmsg').textContent = 'Tick at least one phase.'; return; }
    try {
      const r = await fetch(base() + 'answers', {method: 'POST', headers: {'Content-Type': 'application/json'}, body: JSON.stringify({round: D().round, answers: {}, start: sel, commit, general: draft.gen || ''})});
      if (r.status === 409) { $('sendmsg').textContent = 'Already started from another page.'; return; }
      if (!r.ok) throw new Error(r.status);
      clearSent(['sel', 'commit', 'gen']);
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
  if (!open.length && !(draft.gen || '').trim()) { $('sendmsg').textContent = 'Write a note first.'; return; }
  const body = {round: D().round, answers: {}, general: draft.gen || ''};
  for (const q of open) {
    const c = chosen(q.id), dec = !!(c && draft[q.id]?.decided), note = draft[q.id]?.note || '', cr = carried(q.id);
    const x = body.answers[q.id] = {title: q.title, choice: c, decided: dec, note};
    if (cr && !explicit(q.id) && !dec && !note) x.unchanged = cr.round;   // R4
    if (q._reopen) x.reopened = true;                                     // G5
  }
  try {
    const r = await fetch(base() + 'answers', {method: 'POST', headers: {'Content-Type': 'application/json'}, body: JSON.stringify(body)});
    if (r.status === 409) { $('sendmsg').textContent = 'This round was already sent (from another page?). Your input is kept; reload to see the current state.'; return; }
    if (!r.ok) throw new Error(r.status);
    clearSent([...open.map(q => q.id), 'gen']);
    T[cur].answers = await fetchJ(base() + 'answers', true); await render();
  } catch (e) { $('sendmsg').textContent = 'Sending failed (' + e.message + '). Is the discussion server running?'; }
});

async function load(id) {
  const t = T[id];
  t.D = await fetchJ(`/t/${id}/discussion.json`, true);
  t.answers = await fetchJ(`/t/${id}/answers`, true);
  t.jobs = await fetchJ(`/t/${id}/jobs.json`, true).catch(() => []);
  // PG2 (G5, R3): a question you reopened is open at once; Claude's next CLI call folds it in
  for (const rid of await fetchJ(`/t/${id}/reopens`, true).catch(() => [])) {
    const q = t.D.questions.find(x => x.id === rid);
    if (q && q.state === 'resolved') { q.state = 'open'; q._reopen = true; }
  }
  if (t.D.kind === 'general') t.notes = await fetchJ(`/t/${id}/notes`, true);
  t.frag = {};
}

async function poll() {
  try {
    const {topics, tool, listening, doing, jobs, settings: sst} = await fetchJ('/api/stamps', true);
    const setChanged = lastSettings !== null && sst !== lastSettings; lastSettings = sst;
    if (setChanged || !settings) settings = await fetchJ('/api/settings', true).catch(() => settings);   // changed on another page or by the CLI
    listen = listening || {}; doingMap = doing || {}; jobsMap = jobs || {};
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
    jobsBar();
    lastGeneral = topics.general;
  } catch (e) { $('state').textContent = 'Server not reachable; retrying…'; $('state').className = 'state wait'; }
  setTimeout(poll, 2000);
}
poll();
}
