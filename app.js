(function () {
'use strict';
const $ = s => document.querySelector(s);
const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const clone = o => JSON.parse(JSON.stringify(o));
const app = $('#app');

const START = 10 * 60, SESSION_MINS = 90;          // Sundays run 10:00 to 11:30
const CATS = [['warmup', 'Warm-up'], ['drill', 'Drill'], ['game', 'Game'], ['break', 'Break'], ['closeout', 'Closeout']];
const catName = k => (CATS.find(c => c[0] === k) || [0, 'Other'])[1];
const ANS = { yes: 'Yes', maybe: 'Maybe', no: 'No' };
const ME_KEY = 'gu-me';

let store = null, D = null, seed = null;
let me = localStorage.getItem(ME_KEY);
let draft = null;      // the plan being edited: { date, rev, blocks, warn }
let showPast = false;

/* ---------- dates (all YYYY-MM-DD strings, worked in UTC so there's no clock drift) ---------- */
const parseD = s => new Date(s + 'T00:00:00Z');
const iso = d => d.toISOString().slice(0, 10);
const today = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/London' }).format(new Date());
const fmt = (s, o) => parseD(s).toLocaleDateString('en-GB', Object.assign({ timeZone: 'UTC' }, o));
const dayLong = s => fmt(s, { weekday: 'long', day: 'numeric', month: 'long' });
const dayShort = s => fmt(s, { weekday: 'short', day: 'numeric', month: 'short' });
// minutes since 10:00 right now, London time (negative before kick-off)
const nowMins = () => { const [h, m] = new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/London', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(new Date()).split(':').map(Number); return h * 60 + m - START; };
const clock = m => { const t = START + m; return Math.floor(t / 60) + ':' + String(t % 60).padStart(2, '0'); };
function sundays(start, end) {
  const out = [], d = parseD(start);
  d.setUTCDate(d.getUTCDate() + (7 - d.getUTCDay()) % 7);
  for (; iso(d) <= end; d.setUTCDate(d.getUTCDate() + 7)) out.push(iso(d));
  return out;
}

/* ---------- data helpers ---------- */
const season = () => D.season.data;
const allSundays = () => sundays(season().start, season().end);
const sessions = () => allSundays().filter(d => !season().removed.includes(d));
const isRemoved = d => season().removed.includes(d);
const isFestival = d => season().festivals.includes(d);
const people = () => D.coaches.data;
const coaches = () => people().filter(p => p.role !== 'admin' && !p.inactive);
const person = id => people().find(p => p.id === id);
const nameOf = id => esc((person(id) || { name: 'Someone' }).name);
const mods = () => D.modules.data;
const mod = id => mods().find(m => m.id === id) || { id, title: '(deleted module)', mins: 5, cat: '', desc: '' };
const answer = (date, id) => D.avail[date + '|' + id] || null;
const plan = date => (D.plans[date] || {}).data || null;
const planRev = date => (D.plans[date] || {}).rev || 0;
const hasPlan = date => { const p = plan(date); return !!(p && p.blocks.length); };
const total = blocks => blocks.reduce((a, b) => a + b.mins, 0);
const iCoach = () => me && person(me) && person(me).role !== 'admin' && !person(me).inactive;
function counts(date) {
  const c = { yes: [], maybe: [], no: [], none: [] };
  coaches().forEach(p => c[answer(date, p.id) || 'none'].push(p));
  return c;
}
const slug = (s, taken) => {
  const base = String(s).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 30) || 'x';
  let id = base, n = 2;
  while (taken.includes(id)) id = base + '-' + n++;
  return id;
};

/* ---------- little UI pieces ---------- */
function toast(msg) {
  const t = $('#toast'); t.textContent = msg; t.classList.add('on');
  clearTimeout(toast.h); toast.h = setTimeout(() => t.classList.remove('on'), 2600);
}
function ask(text, yesLabel = 'Confirm') {
  const d = $('#confirm'); $('#confirm-text').textContent = text; $('#confirm-yes').textContent = yesLabel;
  return new Promise(res => {
    d.onclose = () => res(d.returnValue === 'yes');
    d.returnValue = ''; d.showModal();
  });
}
const answerBtns = (date, id) => `<div class="ans" role="group" aria-label="Can you make it?">${['yes', 'maybe', 'no'].map(v =>
  `<button type="button" class="a-${v}" data-avail="${date}" data-coach="${esc(id)}" data-v="${v}" aria-pressed="${answer(date, id) === v}">${ANS[v]}</button>`).join('')}</div>`;
const pill = v => `<span class="pill p-${v || 'none'}">${v ? ANS[v] : 'No reply'}</span>`;
function tally(c) {
  const bits = [];
  if (c.yes.length) bits.push(`<span class="t-yes">${c.yes.length} in</span>`);
  if (c.maybe.length) bits.push(`<span class="t-maybe">${c.maybe.length} maybe</span>`);
  if (c.no.length) bits.push(`<span class="t-no">${c.no.length} out</span>`);
  if (c.none.length) bits.push(`<span class="t-none">${c.none.length} to reply</span>`);
  return bits.join('');
}
const initials = n => String(n).split(/\s+/).filter(Boolean).map(w => w[0]).join('').slice(0, 2).toUpperCase();
// one disc per coach, ringed and filled by their answer
const avatars = date => `<span class="avs">${coaches().map(p => { const v = answer(date, p.id);
  return `<span class="av av-${v || 'none'}" title="${esc(p.name)}: ${v ? ANS[v] : 'no reply'}">${esc(initials(p.name))}</span>`; }).join('')}</span>`;
const daysTo = d => Math.round((parseD(d) - parseD(today())) / 864e5);
const when = d => { const n = daysTo(d); return n === 0 ? 'Today' : n === 1 ? 'Tomorrow' : n > 0 ? `In ${n} days` : ''; };
const fitBar = mins => `<span class="fitbar${mins > SESSION_MINS ? ' over' : mins === SESSION_MINS ? ' full' : ''}" aria-hidden="true"><i style="width:${Math.min(100, Math.round(mins / SESSION_MINS * 100))}%"></i></span>`;
function fitNote(mins) {
  if (mins === SESSION_MINS) return '<span class="fit ok">Fills the session</span>';
  if (mins < SESSION_MINS) return `<span class="fit short">${SESSION_MINS - mins} min to fill</span>`;
  return `<span class="fit over">${mins - SESSION_MINS} min over</span>`;
}

/* ---------- saving ---------- */
async function reload() { D = await store.load(); }

// Change a shared list (season, people, modules): apply fn to the latest copy and save.
// If someone else saved in between, fetch theirs and apply the change again.
async function updateDoc(name, fn) {
  for (let i = 0; i < 3; i++) {
    const next = fn(clone(D[name].data));
    if (next === false) return false;
    try { D[name] = { rev: await store.saveDoc(name, D[name].rev, next), data: next }; return true; }
    catch (e) { if (!e.conflict) throw e; await reload(); }
  }
  throw new Error('Too many people saving at once. Try again.');
}
async function updatePlan(date, fn) {   // same, for one Sunday's plan (used for the lead coach)
  for (let i = 0; i < 3; i++) {
    const next = fn(plan(date) ? clone(plan(date)) : { lead: null, blocks: [] });
    next.editedBy = me || ''; next.editedAt = new Date().toISOString();
    try {
      const rev = await store.savePlan(date, planRev(date), next);
      D.plans[date] = { rev, data: next };
      if (draft && draft.date === date) draft.rev = rev;   // the open editor now builds on this version
      return;
    } catch (e) { if (!e.conflict) throw e; await reload(); }
  }
  throw new Error('Too many people saving at once. Try again.');
}
const fail = e => { toast(e.message || 'Something went wrong'); console.error(e); };

async function setAvail(date, id, v) {
  const k = date + '|' + id, before = D.avail[k];
  if (v) D.avail[k] = v; else delete D.avail[k];
  render();
  try { await store.setAvail(date, id, v); }
  catch (e) { if (before) D.avail[k] = before; else delete D.avail[k]; render(); fail(e); }
}

/* ---------- views ---------- */
function sundayCard(d, next) {
  const c = counts(d), p = plan(d), fest = isFestival(d), mins = p ? total(p.blocks) : 0, big = d === next;
  const lead = p && p.lead ? `<span class="lbl">Lead</span> <b>${nameOf(p.lead)}</b>` : '<span class="warn">No lead yet</span>';
  const pl = fest ? '<span class="lbl">Festival day</span>' : hasPlan(d)
    ? `<span class="lbl">Plan</span> <b>${mins}/${SESSION_MINS}</b>${fitBar(mins)}` : '<span class="warn">No plan yet</span>';
  return `<article class="card${fest ? ' fest' : ''}${big ? ' next' : ''}">
    <a class="card-link" href="#s-${d}">
      <div class="c-date"><span class="dow">${fmt(d, { weekday: 'short' })}</span><span class="dn">${fmt(d, { day: 'numeric' })}</span><span class="mo">${fmt(d, { month: 'short' })}</span></div>
      <div class="c-body">
        ${big ? `<p class="kicker">Next up · ${when(d)}</p>` : ''}
        <h3>${fest ? 'Festival' : 'Training'}${fest ? '' : '<span class="hrs">10:00–11:30</span>'}</h3>
        <p class="meta"><span>${lead}</span><span>${pl}</span></p>
        <div class="crowd">${avatars(d)}<span class="tally">${tally(c)}</span></div>
      </div>
      <span class="chev" aria-hidden="true">›</span>
    </a>
    ${iCoach() ? answerBtns(d, me) : ''}
  </article>`;
}

function renderSundays() {
  const t = today(), list = sessions(), up = list.filter(d => d >= t), past = list.filter(d => d < t).reverse();
  const todo = iCoach() ? up.filter(d => !answer(d, me)).length : 0;
  const hero = up[0] === t && !isFestival(t);
  const cards = hero ? up.slice(1) : up;
  app.innerHTML = `${hero ? todayHero(t) : ''}<section class="head">
      <p class="eyebrow">U7 coaching · Season ${season().start.slice(0, 4)}–${season().end.slice(2, 4)}</p>
      ${hero ? '<h2>Coming up</h2>' : '<h1>Sundays</h1>'}
      <p class="lede">${up.length ? up.length + ' to go this season' : 'No more Sundays this season'}</p>
      ${todo ? `<p class="nudge">You haven't answered ${todo} Sunday${todo === 1 ? '' : 's'} yet.</p>` : ''}
    </section>
    <div class="cards">${cards.map(d => sundayCard(d, cards[0])).join('') || '<p class="empty">Nothing coming up. Set the season dates in Setup.</p>'}</div>
    ${past.length ? `<div class="past"><button class="btn ghost" data-act="past" type="button">${showPast ? 'Hide' : 'Show'} past Sundays (${past.length})</button>
      ${showPast ? `<div class="cards">${past.map(d => sundayCard(d)).join('')}</div>` : ''}</div>` : ''}`;
}

function renderGrid() {
  const t = today(), list = sessions().filter(d => d >= t), cs = coaches();
  if (!cs.length) { app.innerHTML = '<section class="head"><h1>Who\'s in</h1><p class="lede">Add coaches in Setup first.</p></section>'; return; }
  const cell = (d, p) => {
    const v = answer(d, p.id), pl = plan(d), lead = pl && pl.lead === p.id;
    const inner = `<span class="g g-${v || 'none'}${lead ? ' lead' : ''}" title="${esc(p.name)}: ${v ? ANS[v] : 'no reply'}${lead ? ' (lead)' : ''}">${v === 'yes' ? '✓' : v === 'maybe' ? '?' : v === 'no' ? '✗' : '·'}</span>`;
    return p.id === me ? `<td><button type="button" class="gbtn" data-cycle="${d}" aria-label="${esc(dayShort(d))}: ${v ? ANS[v] : 'no reply'}. Tap to change">${inner}</button></td>` : `<td>${inner}</td>`;
  };
  app.innerHTML = `<section class="head"><h1>Who's in</h1>
    <p class="lede">Every Sunday left this season.${iCoach() ? ' Tap your column to change your answer.' : ''}</p>
    <p class="key"><span class="g g-yes">✓</span> yes <span class="g g-maybe">?</span> maybe <span class="g g-no">✗</span> no <span class="g g-none lead">·</span> lead <span class="fest-key"></span> festival</p></section>
    <div class="scroll"><table class="grid">
      <colgroup><col class="c-day">${cs.map(() => '<col>').join('')}<col class="c-in"></colgroup>
      <thead><tr><th>Sun</th>${cs.map(p => `<th class="${p.id === me ? 'mine' : ''}" title="${esc(p.name)}">${esc(p.name)}</th>`).join('')}<th>In</th></tr></thead>
      <tbody>${list.map(d => `<tr class="${isFestival(d) ? 'fest' : ''}"><th><a href="#s-${d}"><span class="gd">${fmt(d, { day: 'numeric' })}</span><span class="gm">${fmt(d, { month: 'short' })}</span></a></th>
        ${cs.map(p => cell(d, p)).join('')}<td class="num">${counts(d).yes.length}</td></tr>`).join('')}</tbody>
    </table></div>`;
}

// where the session is right now: { i: index of the block on now, or -1; text }
function liveState(blocks) {
  const n = nowMins(), tot = total(blocks);
  if (n < 0) return { i: -1, done: -1, text: n > -120 ? `Starts in ${-n} min` : 'Starts at 10:00' };
  if (n >= tot) return { i: -1, done: blocks.length, text: 'Session finished. Nice work.' };
  let t = 0;
  for (let i = 0; i < blocks.length; i++) {
    if (n < t + blocks[i].mins) {
      const nx = blocks[i + 1] ? ` · Next: ${esc(mod(blocks[i + 1].moduleId).title)} at ${clock(t + blocks[i].mins)}` : '';
      return { i, done: i, text: `<b>Now: ${esc(mod(blocks[i].moduleId).title)}</b> · ${t + blocks[i].mins - n} min left${nx}` };
    }
    t += blocks[i].mins;
  }
}

function planView(date) {
  const p = plan(date);
  if (!hasPlan(date)) return `<p class="empty">No plan yet.</p>
    <div class="row-btns"><button class="btn" type="button" data-act="edit">Build the plan</button></div>`;
  const live = date === today() ? liveState(p.blocks) : null;
  let t = 0;
  const lis = p.blocks.map((b, i) => { const m = mod(b.moduleId), at = clock(t); t += b.mins;
    const st = live ? (i === live.i ? ' now' : i < live.done ? ' done' : '') : '';
    return `<li class="cat-${esc(m.cat || 'other')}${st}"><span class="time">${at}</span><div class="blk"><p class="bt"><b>${esc(m.title)}</b><span class="mins">${b.mins}′</span></p><p class="ctag">${i === (live && live.i) ? 'On now · ' : ''}${esc(catName(m.cat))}</p>${m.desc ? `<p class="desc">${esc(m.desc)}</p>` : ''}</div></li>`; });
  // mid-session, the blocks already done fold away so "on now" sits at the top
  const fold = live && live.i > 0 ? live.i : 0;
  const rows = lis.slice(fold).join('');
  const earlier = fold ? `<details class="earlier"><summary>Earlier: ${fold} done</summary><ol class="plan">${lis.slice(0, fold).join('')}</ol></details>` : '';
  const who = p.editedBy ? `Last edited by ${nameOf(p.editedBy)}${p.editedAt ? ', ' + new Date(p.editedAt).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' }) : ''}` : '';
  return `${live ? `<p class="livebar">${live.text}</p>` : `<p class="fitline">${fitBar(t)}<span><b>${t}</b> of ${SESSION_MINS} min · ${fitNote(t)}</span></p>`}
    ${earlier}<ol class="plan">${rows}<li class="end"><span class="time">${clock(t)}</span><div class="blk"><b>Finish</b></div></li></ol>
    <p class="small">${who}</p>
    <div class="row-btns"><button class="btn${live ? ' ghost' : ''}" type="button" data-act="edit">Edit plan</button><button class="btn ghost" type="button" data-act="copy">Copy as text</button></div>`;
}

// On a training Sunday the plan is the first thing on the home screen
function todayHero(d) {
  const p = plan(d), c = counts(d);
  return `<section class="today">
    <p class="kicker">Today · Training 10:00–11:30</p>
    <h1>Today's plan</h1>
    <p class="meta"><span>${p && p.lead ? `<span class="lbl">Lead</span> <b>${nameOf(p.lead)}</b>` : '<span class="warn">No lead</span>'}</span></p>
    <div class="crowd">${avatars(d)}<span class="tally">${tally(c)}</span></div>
    <div class="today-plan" data-date="${d}">${hasPlan(d) ? planView(d).replace(/data-act="copy"/, `data-act="copy" data-date="${d}"`).replace(/<button class="btn[^"]*" type="button" data-act="edit">Edit plan<\/button>/, `<a class="btn ghost" href="#s-${d}">Open to edit</a>`)
      : `<p class="empty">No plan for today yet.</p><div class="row-btns"><a class="btn" href="#s-${d}">Open today</a></div>`}</div>
  </section>`;
}

function planEditor(date) {
  let t = 0;
  const mins = total(draft.blocks);
  const rows = draft.blocks.map((b, i) => { const m = mod(b.moduleId), at = clock(t); t += b.mins;
    return `<li class="cat-${esc(m.cat || 'other')}"><span class="time">${at}</span>
      <div class="eb"><b>${esc(m.title)}</b><span class="small">${esc(catName(m.cat))} · min ${m.mins}</span></div>
      <div class="step"><button type="button" data-ed="minus" data-i="${i}" ${b.mins - 5 < m.mins ? 'disabled' : ''} aria-label="5 minutes less">−</button><span class="num">${b.mins}′</span><button type="button" data-ed="plus" data-i="${i}" ${b.mins + 5 > SESSION_MINS ? 'disabled' : ''} aria-label="5 minutes more">+</button></div>
      <div class="move"><button type="button" data-ed="up" data-i="${i}" ${i ? '' : 'disabled'} aria-label="Move up">↑</button><button type="button" data-ed="down" data-i="${i}" ${i < draft.blocks.length - 1 ? '' : 'disabled'} aria-label="Move down">↓</button><button type="button" data-ed="del" data-i="${i}" aria-label="Remove">✕</button></div>
    </li>`; }).join('');
  const others = Object.keys(D.plans).filter(d => d !== date && hasPlan(d)).sort().reverse();
  return `<div class="editor">
    <p class="fitline sticky">${fitBar(mins)}<span><b>${mins}</b> of ${SESSION_MINS} min · ${fitNote(mins)}</span></p>
    ${draft.warn ? `<p class="conflict">${draft.warn}</p>` : ''}
    ${rows ? `<ol class="eblocks">${rows}</ol>` : '<p class="empty">Add modules, or start from a past plan.</p>'}
    <div class="row-btns">
      <button class="btn ghost" type="button" data-ed="add">+ Add module</button>
      ${others.length ? `<select data-copyfrom aria-label="Copy a past plan"><option value="">Copy a past plan…</option>${others.map(d => `<option value="${d}">${esc(dayShort(d))}, ${total(plan(d).blocks)} min</option>`).join('')}</select>` : ''}
    </div>
    <div class="row-btns save">
      <button class="btn ghost" type="button" data-ed="cancel">Cancel</button>
      <button class="btn" type="button" data-ed="save">Save plan</button>
    </div>
    ${hasPlan(date) ? '<p><button class="link danger" type="button" data-ed="clear">Delete this plan</button></p>' : ''}
  </div>`;
}

function renderSession(date) {
  if (!allSundays().includes(date)) {
    app.innerHTML = `<a class="back" href="#sundays">‹ Sundays</a><section class="head"><h1>Not found</h1><p class="lede">That isn't a Sunday in this season.</p></section>`;
    return;
  }
  const fest = isFestival(date), p = plan(date), c = counts(date);
  if (isRemoved(date)) {
    app.innerHTML = `<a class="back" href="#sundays">‹ Sundays</a><section class="head"><h1>${esc(dayLong(date))}</h1>
      <p class="lede">This session has been removed.</p>
      <div class="row-btns"><button class="btn" type="button" data-restore="${date}">Bring it back</button></div></section>`;
    return;
  }
  const order = [...c.yes, ...c.maybe, ...c.none, ...c.no];
  const leadOpts = `<option value="">No lead yet</option>` + coaches().map(x => {
    const v = answer(date, x.id);
    return `<option value="${esc(x.id)}" ${p && p.lead === x.id ? 'selected' : ''}>${esc(x.name)}${v ? ' (' + ANS[v].toLowerCase() + ')' : ''}</option>`;
  }).join('');
  app.innerHTML = `<a class="back" href="#sundays">‹ Sundays</a>
    <section class="head"><p class="eyebrow">${fest ? 'Festival' : 'Training · 10:00–11:30'}${when(date) ? ' · ' + when(date) : ''}</p>
      <h1>${esc(dayLong(date))}</h1>
      <div class="crowd">${avatars(date)}<span class="tally">${tally(c)}</span></div></section>
    <section class="panel">
      <h2>Lead coach</h2>
      <select id="lead" aria-label="Lead coach">${leadOpts}</select>
      ${fest ? '' : '<p class="small">The lead builds the plan. Anyone can edit it.</p>'}
    </section>
    <section class="panel">
      <h2>Who's in</h2>
      <ul class="who">${order.map(x => `<li><span>${esc(x.name)}${p && p.lead === x.id ? ' <span class="tag">Lead</span>' : ''}</span>${x.id === me ? answerBtns(date, me) : pill(answer(date, x.id))}</li>`).join('')}</ul>
    </section>
    ${fest ? '' : `<section class="panel"><h2>Plan</h2>${draft && draft.date === date ? planEditor(date) : planView(date)}</section>`}
    <section class="panel quiet">
      <h2>This Sunday</h2>
      <div class="row-btns">
        <button class="btn ghost" type="button" data-fest="${date}">${fest ? 'Not a festival' : 'Mark as festival'}</button>
        <button class="btn ghost danger" type="button" data-remove="${date}">Remove session</button>
      </div>
      <p class="small">Removed Sundays drop off every list. Bring them back from Setup.</p>
    </section>`;
}

function renderModules() {
  const live = mods().filter(m => !m.archived), arch = mods().filter(m => m.archived);
  const used = id => Object.keys(D.plans).filter(d => plan(d) && plan(d).blocks.some(b => b.moduleId === id)).length;
  const card = m => `<li class="mod cat-${esc(m.cat || 'other')}"><div><p class="bt"><b>${esc(m.title)}</b> <span class="mins">${m.mins} min</span></p>
      ${m.desc ? `<p class="desc">${esc(m.desc)}</p>` : ''}<p class="small">${used(m.id) ? 'In ' + used(m.id) + ' plan' + (used(m.id) === 1 ? '' : 's') : 'Not used yet'}</p></div>
      <button class="btn ghost sm" type="button" data-editmod="${esc(m.id)}">Edit</button></li>`;
  app.innerHTML = `<section class="head"><h1>Modules</h1>
      <p class="lede">The building blocks of a plan. Each time is the minimum; stretch it in steps of 5 when planning.</p>
      <div class="row-btns"><button class="btn" type="button" data-editmod="">+ New module</button></div></section>
    ${CATS.map(([k, n]) => { const ms = live.filter(m => m.cat === k); return ms.length ? `<section class="panel"><h2>${n}</h2><ul class="mods">${ms.map(card).join('')}</ul></section>` : ''; }).join('')}
    ${(() => { const ms = live.filter(m => !CATS.some(c => c[0] === m.cat)); return ms.length ? `<section class="panel"><h2>Other</h2><ul class="mods">${ms.map(card).join('')}</ul></section>` : ''; })()}
    ${arch.length ? `<section class="panel quiet"><h2>Archived</h2><p class="small">Hidden from the planner. Old plans that use them still show them.</p><ul class="mods">${arch.map(card).join('')}</ul></section>` : ''}`;
}

function renderSetup() {
  const s = season(), removed = s.removed.slice().sort(), fests = s.festivals.filter(d => !isRemoved(d)).sort();
  const ppl = people().filter(p => !p.inactive), gone = people().filter(p => p.inactive);
  app.innerHTML = `<section class="head"><h1>Setup</h1><p class="lede">Anyone can change these. They apply to everyone.</p></section>
    <section class="panel">
      <h2>On this phone</h2>
      <p>You're <b>${me && person(me) ? nameOf(me) : 'not picked yet'}</b>. <button class="link" type="button" data-act="who">Change</button></p>
    </section>
    <section class="panel">
      <h2>People</h2>
      <ul class="people">${ppl.map(p => `<li>
        <input value="${esc(p.name)}" data-rename="${esc(p.id)}" aria-label="Name" maxlength="60">
        <select data-role="${esc(p.id)}" aria-label="Role"><option value="coach" ${p.role !== 'admin' ? 'selected' : ''}>Coach</option><option value="admin" ${p.role === 'admin' ? 'selected' : ''}>Admin (not coaching)</option></select>
        <button class="link danger" type="button" data-retire="${esc(p.id)}">Remove</button></li>`).join('')}</ul>
      <form class="inline" id="add-person"><input name="name" placeholder="Name" required maxlength="60" aria-label="New person's name">
        <select name="role" aria-label="Role"><option value="coach">Coach</option><option value="admin">Admin (not coaching)</option></select>
        <button class="btn" type="submit">Add</button></form>
      ${gone.length ? `<p class="small">Removed: ${gone.map(p => `${esc(p.name)} <button class="link" type="button" data-unretire="${esc(p.id)}">bring back</button>`).join(', ')}</p>` : ''}
    </section>
    <section class="panel">
      <h2>Season</h2>
      <form class="inline" id="season-form">
        <label>First Sunday<input type="date" name="start" value="${s.start}" required></label>
        <label>Last Sunday<input type="date" name="end" value="${s.end}" required></label>
        <button class="btn" type="submit">Save dates</button>
      </form>
      <p class="small">Every Sunday between these is a session unless it's removed.</p>
    </section>
    <section class="panel">
      <h2>Removed Sundays</h2>
      ${removed.length ? `<ul class="plain">${removed.map(d => `<li>${esc(dayLong(d))} <button class="link" type="button" data-restore="${d}">Bring back</button></li>`).join('')}</ul>` : '<p class="small">None. Remove a Sunday from its own page.</p>'}
    </section>
    <section class="panel">
      <h2>Festivals</h2>
      ${fests.length ? `<ul class="plain">${fests.map(d => `<li><a href="#s-${d}">${esc(dayLong(d))}</a></li>`).join('')}</ul>` : '<p class="small">None marked. Mark a Sunday as a festival from its own page.</p>'}
    </section>
    <section class="panel quiet">
      <h2>Backup</h2>
      <button class="btn ghost" type="button" data-act="backup">Download everything (JSON)</button>
      <p class="small">Saved ${store.mode === 'local' ? 'only in this browser (no server found)' : 'online, shared with everyone'}.</p>
    </section>`;
}

/* ---------- dialogs ---------- */
function openWho() {
  const d = $('#whoami'), ppl = people().filter(p => !p.inactive);
  $('#whoami-body').innerHTML = `<h3>Who are you?</h3>
    <p class="small">So your answers go against your name. Remembered on this phone.</p>
    <div class="pick">${ppl.map(p => `<button type="button" class="btn ghost" data-iam="${esc(p.id)}">${esc(p.name)}</button>`).join('')}</div>
    <form id="add-me"><p class="small">Not on the list?</p>
      <div class="inline"><input name="name" placeholder="Your name" required maxlength="60" aria-label="Your name">
      <select name="role" aria-label="Role"><option value="coach">Coach</option><option value="admin">Admin (not coaching)</option></select>
      <button class="btn" type="submit">Add me</button></div></form>
    ${me && person(me) ? '<div class="row-btns"><button class="btn ghost" type="button" data-close>Cancel</button></div>' : ''}`;
  if (!d.open) d.showModal();
}
// with nobody picked, Escape mustn't close the "who are you" box
$('#whoami').addEventListener('cancel', e => { if (!me || !person(me)) e.preventDefault(); });
async function addPerson(name, role) {
  name = name.trim(); if (!name) return null;
  let id = null;
  await updateDoc('coaches', list => {
    const same = list.find(p => p.name.toLowerCase() === name.toLowerCase());
    if (same) { id = same.id; same.inactive = false; return list; }
    id = slug(name, list.map(p => p.id));
    list.push({ id, name, role });
    return list;
  });
  return id;
}
function setMe(id) {
  me = id; localStorage.setItem(ME_KEY, id);
  $('#whoami').close(); render();
}

function openPicker() {
  const d = $('#picker'), live = mods().filter(m => !m.archived);
  const n = draft.blocks.length;
  $('#picker-body').innerHTML = `<h3>Add a module</h3>
    <p class="small" id="pick-note">${total(draft.blocks)} of ${SESSION_MINS} min planned. Tap to add to the end; keep tapping to add more.</p>
    ${CATS.concat([['', 'Other']]).map(([k, nm]) => { const ms = live.filter(m => k ? m.cat === k : !CATS.some(c => c[0] === m.cat));
      return ms.length ? `<h4>${nm}</h4><div class="pick">${ms.map(m => `<button type="button" class="btn ghost" data-pick="${esc(m.id)}" data-cat="${esc(m.cat)}">${esc(m.title)} <span class="mins">${m.mins}′</span></button>`).join('')}</div>` : ''; }).join('')}
    <div class="row-btns"><button class="btn" type="button" data-close>Done</button></div>`;
  d.dataset.start = n;
  d.showModal();
}

function openModEditor(id) {
  const m = id ? mods().find(x => x.id === id) : { title: '', cat: 'drill', mins: 10, desc: '' };
  $('#picker-body').innerHTML = `<form id="mod-form" data-id="${esc(id || '')}">
    <h3>${id ? 'Edit module' : 'New module'}</h3>
    <label>Title<input name="title" value="${esc(m.title)}" required maxlength="120"></label>
    <div class="inline">
      <label>Type<select name="cat">${CATS.map(([k, n]) => `<option value="${k}" ${m.cat === k ? 'selected' : ''}>${n}</option>`).join('')}</select></label>
      <label>Minimum minutes<input name="mins" type="number" min="1" max="90" step="1" value="${m.mins}" required inputmode="numeric"></label>
    </div>
    <label>Short description<textarea name="desc" rows="4" maxlength="2000">${esc(m.desc || '')}</textarea></label>
    <div class="row-btns">
      ${id ? `<button class="btn ghost" type="button" data-archive="${esc(id)}">${m.archived ? 'Restore' : 'Archive'}</button>` : ''}
      <span class="grow"></span>
      <button class="btn ghost" type="button" data-close>Cancel</button>
      <button class="btn" type="submit">Save</button>
    </div></form>`;
  $('#picker').showModal();
}

/* ---------- plan text for the group chat ---------- */
function planText(date) {
  const p = plan(date), c = counts(date), lines = [`Guildfordians U7s · ${dayLong(date)} · 10:00–11:30`];
  if (p && p.lead) lines.push('Lead: ' + (person(p.lead) || { name: '?' }).name);
  if (c.yes.length) lines.push('Coaches: ' + c.yes.map(x => x.name).join(', '));
  lines.push('');
  let t = 0;
  p.blocks.forEach(b => { lines.push(`${clock(t)} ${mod(b.moduleId).title} (${b.mins} min)`); t += b.mins; });
  lines.push(`${clock(t)} Finish`);
  return lines.join('\n');
}
async function copyText(text) {
  try { await navigator.clipboard.writeText(text); toast('Copied. Paste it in the group chat.'); }
  catch (e) { if (navigator.share) navigator.share({ text }).catch(() => {}); else toast('Could not copy on this browser'); }
}

/* ---------- routing ---------- */
const route = () => (location.hash || '#sundays').slice(1);
function render() {
  if (!D) return;
  const r = route();
  const tab = r.startsWith('s-') ? 'sundays' : r;
  document.querySelectorAll('#nav a').forEach(a => a.setAttribute('aria-current', a.getAttribute('href') === '#' + tab ? 'page' : 'false'));
  const meBtn = $('#me-btn');
  meBtn.hidden = !(me && person(me)); meBtn.textContent = me && person(me) ? person(me).name : '';
  meBtn.dataset.i = me && person(me) ? initials(person(me).name) : '';
  if (r.startsWith('s-')) renderSession(r.slice(2));
  else if (r === 'grid') renderGrid();
  else if (r === 'modules') renderModules();
  else if (r === 'setup') renderSetup();
  else renderSundays();
}
window.addEventListener('hashchange', () => {
  if (draft && !route().startsWith('s-' + draft.date)) draft = null;   // leaving the page drops an unsaved edit
  ['#picker', '#confirm'].forEach(sel => { if ($(sel).open) $(sel).close(); });   // a dialog never follows you to another page
  render(); scrollTo(0, 0);
});

/* ---------- events ---------- */
document.addEventListener('click', async e => {
  const t = e.target.closest('button,[data-avail]');
  if (!t) return;
  const ds = t.dataset;
  try {
    if (ds.avail) { setAvail(ds.avail, ds.coach, answer(ds.avail, ds.coach) === ds.v ? null : ds.v); return; }
    if (ds.cycle) { const nx = { '': 'yes', yes: 'maybe', maybe: 'no', no: '' }[answer(ds.cycle, me) || '']; setAvail(ds.cycle, me, nx || null); return; }
    if (ds.close !== undefined) { t.closest('dialog').close(); return; }
    if (ds.iam) { setMe(ds.iam); return; }
    if (ds.act === 'past') { showPast = !showPast; render(); return; }
    if (ds.act === 'who') { openWho(); return; }
    if (ds.act === 'copy') { copyText(planText(ds.date || route().slice(2))); return; }
    if (ds.act === 'backup') {
      const blob = new Blob([JSON.stringify(D, null, 2)], { type: 'application/json' });
      const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = `u7-coaches-${today()}.json`; a.click();
      return;
    }
    if (ds.act === 'edit') {
      const date = route().slice(2), p = plan(date);
      draft = { date, rev: planRev(date), blocks: p ? clone(p.blocks) : [], warn: '' };
      render(); return;
    }
    if (ds.ed) { await editorAction(ds.ed, +ds.i); return; }
    if (ds.pick) {
      const m = mod(ds.pick); draft.blocks.push({ moduleId: m.id, mins: m.mins });
      const added = draft.blocks.length - +$('#picker').dataset.start;
      $('#pick-note').textContent = `Added ${m.title}. ${added} added · ${total(draft.blocks)} of ${SESSION_MINS} min planned.`;
      render(); return;
    }
    if (ds.fest) {
      const d = ds.fest;
      await updateDoc('season', s => { s.festivals = s.festivals.includes(d) ? s.festivals.filter(x => x !== d) : s.festivals.concat(d); return s; });
      if (isFestival(d) && draft && draft.date === d) draft = null;
      render(); return;
    }
    if (ds.remove) {
      if (!(await ask(`Remove ${dayLong(ds.remove)}? Answers and any plan are kept, so bringing it back restores them.`, 'Remove'))) return;
      await updateDoc('season', s => { if (!s.removed.includes(ds.remove)) s.removed.push(ds.remove); return s; });
      draft = null; toast('Session removed'); location.hash = '#sundays'; return;
    }
    if (ds.restore) {
      await updateDoc('season', s => { s.removed = s.removed.filter(x => x !== ds.restore); return s; });
      toast('Session is back'); render(); return;
    }
    if (ds.retire !== undefined || ds.unretire !== undefined) {
      const id = ds.retire || ds.unretire, off = ds.retire !== undefined;
      if (off && !(await ask(`Remove ${person(id).name}? Their past answers are kept.`, 'Remove'))) return;
      await updateDoc('coaches', l => { const p = l.find(x => x.id === id); if (p) p.inactive = off; return l; });
      render(); return;
    }
    if (ds.editmod !== undefined) { openModEditor(ds.editmod); return; }
    if (ds.archive) {
      await updateDoc('modules', l => { const m = l.find(x => x.id === ds.archive); if (m) m.archived = !m.archived; return l; });
      $('#picker').close(); render(); return;
    }
  } catch (err) { fail(err); }
});

async function editorAction(a, i) {
  const date = draft.date, b = draft.blocks;
  if (a === 'plus') b[i].mins = Math.min(SESSION_MINS, b[i].mins + 5);
  else if (a === 'minus') b[i].mins = Math.max(mod(b[i].moduleId).mins, b[i].mins - 5);
  else if (a === 'up' && i > 0) [b[i - 1], b[i]] = [b[i], b[i - 1]];
  else if (a === 'down' && i < b.length - 1) [b[i + 1], b[i]] = [b[i], b[i + 1]];
  else if (a === 'del') b.splice(i, 1);
  else if (a === 'add') { openPicker(); return; }
  else if (a === 'cancel') { draft = null; }
  else if (a === 'clear') {
    if (!(await ask('Delete this plan? The lead coach is kept.', 'Delete'))) return;
    draft.blocks = []; return editorAction('save');
  }
  else if (a === 'save') {
    const cur = plan(date);
    const next = { lead: cur ? cur.lead : null, blocks: draft.blocks, editedBy: me || '', editedAt: new Date().toISOString() };
    try {
      const rev = await store.savePlan(date, draft.rev, next);
      D.plans[date] = { rev, data: next }; draft = null; toast('Plan saved');
    } catch (e) {
      if (!e.conflict) throw e;
      await reload();
      const by = plan(date) && plan(date).editedBy;
      draft.rev = planRev(date);
      draft.warn = `${by ? nameOf(by) : 'Someone'} saved this plan while you were editing. Your version is still here: save again to replace theirs, or cancel to see theirs.`;
    }
  }
  render();
}

document.addEventListener('change', async e => {
  const t = e.target;
  try {
    if (t.id === 'lead') { const date = route().slice(2), v = t.value || null; await updatePlan(date, p => { p.lead = v; return p; }); toast(v ? nameOf(v) + ' is leading' : 'Lead cleared'); render(); }
    else if (t.matches('[data-copyfrom]') && t.value) {
      if (draft.blocks.length && !(await ask('Replace what you have with that plan?', 'Replace'))) { t.value = ''; return; }
      draft.blocks = clone(plan(t.value).blocks); render();
    }
    else if (t.dataset.rename) { const v = t.value.trim(); if (!v) { render(); return; } await updateDoc('coaches', l => { l.find(x => x.id === t.dataset.rename).name = v; return l; }); toast('Saved'); render(); }
    else if (t.dataset.role) { await updateDoc('coaches', l => { l.find(x => x.id === t.dataset.role).role = t.value; return l; }); render(); }
  } catch (err) { fail(err); render(); }
});

document.addEventListener('submit', async e => {
  const f = e.target;
  if (!['add-person', 'add-me', 'season-form', 'mod-form'].includes(f.id)) return;
  e.preventDefault();
  const v = Object.fromEntries(new FormData(f));
  try {
    if (f.id === 'add-person') { await addPerson(v.name, v.role); render(); }
    else if (f.id === 'add-me') { const id = await addPerson(v.name, v.role); if (id) setMe(id); }
    else if (f.id === 'season-form') {
      if (v.end < v.start) { toast('The last Sunday is before the first'); return; }
      await updateDoc('season', s => { s.start = v.start; s.end = v.end; return s; }); toast('Season saved'); render();
    }
    else if (f.id === 'mod-form') {
      const id = f.dataset.id, mins = Math.round(+v.mins);
      if (!(mins >= 1 && mins <= 90)) { toast('Minutes must be 1 to 90'); return; }
      const fields = { title: v.title.trim(), cat: v.cat, mins, desc: v.desc.trim() };
      if (!fields.title) { toast('Give it a title'); return; }
      await updateDoc('modules', l => {
        if (id) { const m = l.find(x => x.id === id); if (m) Object.assign(m, fields); }
        else l.push(Object.assign({ id: slug(fields.title, l.map(x => x.id)) }, fields));
        return l;
      });
      $('#picker').close(); toast('Module saved'); render();
    }
  } catch (err) { fail(err); }
});

$('#me-btn').addEventListener('click', openWho);

// pick up other people's changes when the app comes back to the front
document.addEventListener('visibilitychange', async () => {
  if (document.visibilityState !== 'visible' || !store) return;
  if (document.querySelector('dialog[open]') || (document.activeElement && /INPUT|TEXTAREA|SELECT/.test(document.activeElement.tagName))) return;
  try { await reload(); render(); } catch (e) {}
});

// training day: refresh the "now" marker every 30 s, unless someone's mid-edit
setInterval(() => {
  if (!D || draft || document.hidden || document.querySelector('dialog[open]')) return;
  if (document.activeElement && /INPUT|TEXTAREA|SELECT/.test(document.activeElement.tagName)) return;
  const r = route(), t = today();
  if ((r === 'sundays' || r === 's-' + t) && sessions().includes(t) && hasPlan(t)) { const y = scrollY; render(); scrollTo(0, y); }
}, 30000);

/* ---------- install ---------- */
let installEvt = null;
window.addEventListener('beforeinstallprompt', e => { e.preventDefault(); installEvt = e; $('#install-btn').hidden = false; });
$('#install-btn').addEventListener('click', async () => { if (!installEvt) return; installEvt.prompt(); await installEvt.userChoice; installEvt = null; $('#install-btn').hidden = true; });
const standalone = matchMedia('(display-mode: standalone)').matches || navigator.standalone;
if (/iphone|ipad|ipod/i.test(navigator.userAgent) && !standalone) $('#ios-hint').hidden = false;
if ('serviceWorker' in navigator && location.protocol === 'https:') navigator.serviceWorker.register('sw.js').catch(() => {});

/* ---------- start ---------- */
async function ensureSeed() {
  let changed = false;
  for (const name of ['season', 'coaches', 'modules']) {
    if (D[name].data != null) continue;
    seed = seed || await (await fetch('seed.json')).json();
    try { await store.saveDoc(name, D[name].rev, seed[name]); } catch (e) { if (!e.conflict) throw e; }
    changed = true;
  }
  if (changed) await reload();
  await syncSeedModules();
}
// New modules added to seed.json after launch reach the live library here: any seed module whose id
// isn't there yet is added (modules are archived, never deleted, so an id never comes back unwanted).
// seed.updates change a seeded module's field only while it still has the old seed value,
// so nobody's own edits get overwritten.
async function syncSeedModules() {
  if (D.offline || !D.modules.data) return;
  seed = seed || await (await fetch('seed.json')).json();
  const ups = seed.updates || [];
  const due = l => seed.modules.some(s => !l.some(m => m.id === s.id)) ||
    ups.some(u => { const m = l.find(x => x.id === u.id); return m && m[u.field] === u.from; });
  if (!due(D.modules.data)) return;
  await updateDoc('modules', l => {
    if (!due(l)) return false;
    seed.modules.forEach(s => { if (!l.some(m => m.id === s.id)) l.push(clone(s)); });
    ups.forEach(u => { const m = l.find(x => x.id === u.id); if (m && m[u.field] === u.from) m[u.field] = u.to; });
    return l;
  });
}
(async function boot() {
  try {
    store = await Store.pick();
    await reload();
    await ensureSeed();
    $('#foot-note').textContent = store.mode === 'local' ? 'Test mode: saved in this browser only.' : D.offline ? 'Offline: showing the last copy on this phone. Changes won\'t save.' : '';
    render();
    if (!me || !person(me)) openWho();
  } catch (e) {
    app.innerHTML = `<section class="head"><h1>Can't load</h1><p class="lede">${esc(e.message)}</p><button class="btn" type="button" onclick="location.reload()">Try again</button></section>`;
  }
})();
})();
