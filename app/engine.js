// app/engine.js — Cap B1 application engine (Task A7).
//
// Everything that is not a leaf module lives here: the hash router, the
// dashboard, the daily-session player, the module page (lesson browser +
// production task + exam gate), the exam runner (module + checkpoint), the
// remediation runner, the mistake journal and the settings page.
//
// Contracts consumed (all read-only from here — none of these files is
// modified by this task):
//   i18n.js     t/setLang/getLang/onChange
//   store.js    init/mutate/db/startSession/endSession/recordAnswer/
//               recordMistake/moduleState/linkFile/fileStatus/export/import
//   session.js  composeSession(db, content, nowIso)
//                 -> {warmup, review, newChunk, mix, suggestReviewOnly, reentry}
//   items.js    renderItem(item, mount, opts) -> Promise<{response, elapsedMs}>
//   feedback.js showFeedback(item, {...grade(), given}, mount) -> Promise<void>
//               toast(fr, en, variant)
//   audio.js    audioPlayer({src, slowSrc, maxReplays, examMode}) -> Element
//   fsrs.js     isDue(card, nowIso)
//   grader.js   grade(item, response)
//
// Three integration points are documented at their implementation sites
// and repeated in task-A7-report.md:
//   (1) MODE_FOR_NEW — recordAnswer mode per the 2026-08-24 controller
//       ruling (new / review / practice / exam); see storeModeFor().
//   (2) SESSION_RETENTION — store.endSession() deletes the per-session
//       delayed/same-day counters, so the dashboard cannot aggregate them.
//   (3) COMPACT_FEEDBACK — feedback.js exposes no compact card variant.

import {
  t, getLang, setLang, onChange,
} from './i18n.js';
import { store } from './store.js';
import { composeSession } from './session.js';
import { renderItem } from './items.js';
import { showFeedback, toast } from './feedback.js';
import { audioPlayer } from './audio.js';
import { isDue } from './fsrs.js';
import { grade } from './grader.js';
import { bootGate, isAnchorFragment, GATE_FATAL } from './bootgate.js';

// ----------------------------------------------------------------------
// Constants
// ----------------------------------------------------------------------

const DAY_MS = 24 * 3600 * 1000;
const RETENTION_MIN_ANSWERS = 20; // below this the primary metric shows an em-dash
const RETENTION_SESSIONS = 10; // aggregation window for the primary metric
const REGULARITY_DAYS = 14;
const REMEDIATION_MAX_ITEMS = 14;
const REMEDIATION_FAIL_THRESHOLD = 0.60; // a point below this in an exam is "failed"
const GRACE_SECONDS = 60; // checkpoint soft-submit grace after time is up
const EM_DASH = '—';

const STATUS_KEY = {
  locked: 'module.statusLocked',
  active: 'module.statusActive',
  examReady: 'module.statusExamReady',
  passed: 'module.statusPassed',
};

const PHASE_KEY = {
  warmup: 'session.phaseWarmup',
  review: 'session.phaseReview',
  new: 'session.phaseNew',
  mix: 'session.phaseMix',
  rem: 'rem.title',
};

const ROUTES = ['home', 'map', 'session', 'module', 'exam', 'rem', 'journal', 'settings'];

// ----------------------------------------------------------------------
// Time — one now() helper, per the brief's data/flow rules. Nothing else
// in this file calls Date.now() or new Date() for "the current instant".
// ----------------------------------------------------------------------

function now() {
  return new Date().toISOString();
}

function dayKey(iso) {
  const d = new Date(iso);
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${d.getFullYear()}-${m}-${day}`;
}

function daysBetween(aIso, bIso) {
  return Math.round((new Date(bIso) - new Date(aIso)) / DAY_MS);
}

function formatDate(iso) {
  try {
    return new Date(iso).toLocaleDateString(getLang() === 'en' ? 'en-GB' : 'fr-FR', {
      day: '2-digit', month: 'short',
    });
  } catch (err) {
    return String(iso).slice(0, 10);
  }
}

function formatClock(totalSeconds) {
  const s = Math.max(0, Math.round(totalSeconds));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}

// ----------------------------------------------------------------------
// i18n with placeholders — t() has no interpolation, so tf() adds it.
// ----------------------------------------------------------------------

function tf(key, vars) {
  const raw = t(key);
  if (!vars) return raw;
  return raw.replace(/\{(\w+)\}/g, (m, name) => (vars[name] === undefined ? m : String(vars[name])));
}

/**
 * Should an English gloss be rendered right now? The EN toggle turns them
 * on; db.settings.frOnlyFeedback turns them back off for explanatory
 * content (rule bodies, examples, can-do statements) while leaving the UI
 * chrome — buttons, labels, navigation — following the toggle.
 */
function showEn() {
  if (getLang() !== 'en') return false;
  const settings = (state.db && state.db.settings) || {};
  return !settings.frOnlyFeedback;
}

// ----------------------------------------------------------------------
// DOM helpers
// ----------------------------------------------------------------------

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text != null) node.textContent = text;
  return node;
}

function btn(className, text) {
  const b = el('button', className, text);
  b.type = 'button';
  return b;
}

function clear(node) {
  while (node.firstChild) node.removeChild(node.firstChild);
}

/**
 * An English gloss span. Always carries lang="en" so a screen reader
 * switches voice, and is hidden through an explicit class — carry-forward
 * A5 #3: never rely on the [hidden] attribute where our own `display:`
 * rules apply.
 */
function enSpan(tag, className, text) {
  const node = el(tag, `${className} en-gloss`, text || '');
  node.lang = 'en';
  if (text) node.dataset.enText = text;
  if (!text || !showEn()) node.classList.add('is-hidden');
  return node;
}

/**
 * A chrome label that re-translates itself. Views that are re-rendered on a
 * language change do not need this; the session/exam players, whose DOM
 * must survive the toggle, do — applyLiveI18n() below walks for it.
 */
function elk(tag, className, key, vars) {
  const node = el(tag, className, vars ? tf(key, vars) : t(key));
  node.dataset.i18n = key;
  if (vars) node.dataset.i18nVars = JSON.stringify(vars);
  return node;
}

function btnk(className, key) {
  const b = elk('button', className, key);
  b.type = 'button';
  return b;
}

/** Re-translate every marked label and re-decide every gloss under `root`. */
function applyLiveI18n(root) {
  root.querySelectorAll('[data-i18n]').forEach((node) => {
    const key = node.dataset.i18n;
    let vars = null;
    if (node.dataset.i18nVars) {
      try {
        vars = JSON.parse(node.dataset.i18nVars);
      } catch (err) {
        vars = null;
      }
    }
    node.textContent = vars ? tf(key, vars) : t(key);
  });
  const on = showEn();
  root.querySelectorAll('.en-gloss').forEach((node) => {
    const text = node.dataset.enText;
    node.classList.toggle('is-hidden', !(on && text));
  });
}

function pctText(x) {
  return `${Math.round(x * 100)} %`;
}

function section(titleKey, className) {
  const s = el('section', `panel ${className || ''}`.trim());
  const h = el('h2', 'panel-title', t(titleKey));
  s.appendChild(h);
  return s;
}

// ----------------------------------------------------------------------
// Application state
// ----------------------------------------------------------------------

const mount = document.getElementById('app');

const state = {
  db: null,
  // Set when boot() gives up: {type:'content', file} | {type:'recovery', detail}.
  // Read by bootGate() so a nav click after a failed boot re-shows the error
  // card instead of routing into a view whose data never arrived.
  fatal: null,
  content: null, // {curriculum, modulesById, missing:[{id,url}], dev:bool}
  index: null, // {byId:Map, moduleOf:Map}
  gates: {},
  view: null, // {live, applyLang}
  abort: null, // teardown hook for the currently running player
  drafts: {}, // moduleId -> production draft text (survives re-render)
  journalFilter: { errorClass: null, point: null },
  mapSelection: null, // pointId whose detail panel is open
};

// ----------------------------------------------------------------------
// Content loading — every content read goes through here, and a missing
// file degrades to a card instead of a blank page.
// ----------------------------------------------------------------------

async function loadJson(url) {
  const res = await fetch(url, { cache: 'no-store' });
  if (!res.ok) throw new Error(`${url} → HTTP ${res.status}`);
  return res.json();
}

// ?dev=1    → the built-in in-memory overlay below (no file, no 404)
// ?dev=file → additionally load content/fixtures/dev-curriculum.json, which
//             then wins outright. Kept opt-in so that plain ?dev=1 never
//             probes for a file that normally does not exist — an
//             unconditional probe logs a 404 in the console that no
//             try/catch can suppress.
const DEV_PARAM = (() => {
  try {
    return new URLSearchParams(location.search).get('dev');
  } catch (err) {
    return null;
  }
})();
const DEV = DEV_PARAM !== null && DEV_PARAM !== '0';
const DEV_FILE = DEV_PARAM === 'file';

/**
 * The ?dev=1 overlay. curriculum.json is NEVER edited: this builds an
 * in-memory COPY whose b11 tier points at the validator fixture
 * (content/fixtures/b11-m99.json), registers the fixture's two grammar
 * points so the mastery map can label them, and lowers the volume floors
 * to what a 2-practice-item fixture can actually reach. An optional
 * content/fixtures/dev-curriculum.json, when present, wins over all of it.
 */
async function devCurriculum(base) {
  if (DEV_FILE) {
    try {
      return await loadJson('content/fixtures/dev-curriculum.json');
    } catch (err) {
      /* no override file — build the overlay below */
    }
  }
  const copy = JSON.parse(JSON.stringify(base));
  if (copy.tiers && copy.tiers.length) copy.tiers[0].modules = ['b11-m99'];
  copy.points = copy.points || {};
  copy.points['fx-where'] = {
    labelFr: '« Où » — le lieu', labelEn: '“Où” — place', tier: 'b11', confusableGroup: 'g-fixture',
  };
  copy.points['fx-passe-recent'] = {
    labelFr: 'Passé récent (venir de)', labelEn: 'Recent past (venir de)', tier: 'b11', confusableGroup: 'g-fixture',
  };
  copy.gates = { ...(copy.gates || {}), volumeFloorItems: 2, volumeFloorTypes: 2 };
  copy.moduleFiles = { 'b11-m99': 'content/fixtures/b11-m99.json' };
  return copy;
}

function moduleOrder(curriculum) {
  const out = [];
  ((curriculum && curriculum.tiers) || []).forEach((tier) => {
    ((tier && tier.modules) || []).forEach((id) => out.push(id));
  });
  return out;
}

function modulePath(curriculum, id) {
  const overrides = curriculum.moduleFiles || {};
  return overrides[id] || `content/modules/${id}.json`;
}

async function buildContent() {
  const base = await loadJson('content/curriculum.json');
  const curriculum = DEV ? await devCurriculum(base) : base;

  const modulesById = {};
  const missing = [];
  // Sequential on purpose: a first-run learner has one or two modules, and
  // a serial loop keeps the failure list in curriculum order.
  const ids = moduleOrder(curriculum);
  for (let i = 0; i < ids.length; i += 1) {
    const url = modulePath(curriculum, ids[i]);
    try {
      // eslint-disable-next-line no-await-in-loop
      modulesById[ids[i]] = await loadJson(url);
    } catch (err) {
      missing.push({ id: ids[i], url });
    }
  }
  return { curriculum, modulesById, missing, dev: DEV };
}

function buildIndex(content) {
  const byId = new Map();
  const moduleOf = new Map();
  Object.keys(content.modulesById).forEach((moduleId) => {
    const mod = content.modulesById[moduleId];
    ((mod && mod.items) || []).forEach((item) => {
      byId.set(item.id, item);
      moduleOf.set(item.id, moduleId);
    });
  });
  return { byId, moduleOf };
}

function itemById(id) {
  return state.index.byId.get(id) || null;
}

function moduleIdOfItem(id) {
  return state.index.moduleOf.get(id) || null;
}

function moduleTitle(id) {
  const mod = state.content.modulesById[id];
  if (!mod) return id;
  return (showEn() && mod.titleEn) ? `${mod.titleFr} · ${mod.titleEn}` : (mod.titleFr || id);
}

function pointLabel(pointId) {
  const reg = (state.content.curriculum.points || {})[pointId];
  if (!reg) return pointId;
  return (showEn() && reg.labelEn) ? `${reg.labelFr} · ${reg.labelEn}` : (reg.labelFr || pointId);
}

// ----------------------------------------------------------------------
// Answer description — one readable line for any response/expected value,
// used by the mistake log, the exam review and the "saved answer" note.
// ----------------------------------------------------------------------

function optionText(item, id) {
  const found = ((item && item.options) || []).find((o) => o && (o.id === id || o === id));
  if (found) return typeof found === 'string' ? found : (found.textFr || found.id);
  if (item && item.type === 'vfn') {
    if (id === 'vrai') return 'Vrai';
    if (id === 'faux') return 'Faux';
  }
  return id == null ? '' : String(id);
}

function describeAnswer(item, value) {
  if (value == null) return '';
  if (typeof value === 'string') return value.trim();
  if (Array.isArray(value)) return value.map((id) => optionText(item, id)).join(' ');
  if (typeof value !== 'object') return String(value);
  if (item && item.type === 'ctest') {
    // Two shapes reach here: the learner's response ({gaps:{gapId:suffix}})
    // and grade()'s `expected` (the flat {gapId:suffix} map itself, no
    // `.gaps` wrapper) — both hold just the missing ENDING per gap, so
    // reconstructing "stub + ending" against item.spans renders either one
    // as the whole word, in passage order.
    const spans = Array.isArray(item.spans) ? item.spans : [];
    const gapMap = (value.gaps && typeof value.gaps === 'object') ? value.gaps : value;
    return spans.map((sp) => `${sp.stub || ''}${gapMap[sp.id] != null ? gapMap[sp.id] : '···'}`).join(' ');
  }
  if (value.optionId !== undefined) return value.optionId ? optionText(item, value.optionId) : '';
  if (Array.isArray(value.order)) return value.order.map((id) => optionText(item, id)).join(' ');
  if (value.pairs) {
    return Object.keys(value.pairs)
      .map((left) => `${optionText(item, left)} → ${optionText(item, value.pairs[left])}`)
      .join(' · ');
  }
  if (value.fix !== undefined) {
    const word = Array.isArray(item.spans) && value.span != null ? item.spans[value.span] : null;
    return word ? `${word} → ${value.fix}` : String(value.fix || '');
  }
  // A plain {leftId: rightId} map (grade()'s `expected` for a match item).
  const keys = Object.keys(value);
  if (keys.length) return keys.map((k) => `${optionText(item, k)} → ${optionText(item, value[k])}`).join(' · ');
  return '';
}

function expectedText(item, result) {
  // Option types must be resolved BEFORE describeAnswer: grade() returns the
  // bare option id ("a") as `expected`, and describeAnswer's string branch
  // would pass it straight through — the mistake log then reads "Ou → a".
  if (item.type === 'mcq' || item.type === 'vfn') {
    const id = result && result.expected != null ? result.expected : item.correctOption;
    return optionText(item, id);
  }
  const described = describeAnswer(item, result && result.expected);
  if (described) return described;
  return String(item.answer || '');
}

// ----------------------------------------------------------------------
// db reads
// ----------------------------------------------------------------------

function moduleState(id) {
  return store.moduleState(id);
}

function mutateModule(id, fn) {
  store.moduleState(id); // make sure the default shape exists first
  store.mutate((db) => { fn(db.modules[id], db); });
}

function dueCount() {
  const iso = now();
  const cards = state.db.fsrs || {};
  return Object.keys(cards).filter((id) => isDue(cards[id], iso)).length;
}

function completedSessions() {
  return (state.db.sessions || []).filter((s) => !s._open);
}

/**
 * SESSION_RETENTION (integration decision 2).
 * store.endSession() deletes the transient sameDayOk/sameDayN/delayedOk/
 * delayedN counters and keeps only the two ratios — so the dashboard's
 * primary metric ("aggregate delayedOk/delayedN over the last 10 sessions,
 * em-dash below 20 delayed answers") cannot be computed from what store
 * persists. The engine therefore keeps its OWN tally under
 * session.retention, written through store.mutate and using key names
 * endSession() does not strip. Delayed-ness is decided exactly as
 * store._core.applyAnswer decides it: the item's PREVIOUS card.last is at
 * least 24 h old. Reported as NEEDS_CONTEXT: store.endSession should
 * preserve the counts, after which this mirror can be deleted.
 */
function retentionOf(sessionRecord) {
  return sessionRecord && sessionRecord.retention ? sessionRecord.retention : null;
}

function aggregateRetention() {
  const recent = completedSessions().slice(-RETENTION_SESSIONS);
  const agg = {
    delayedOk: 0, delayedN: 0, sameDayOk: 0, sameDayN: 0, items: 0,
  };
  recent.forEach((s) => {
    const r = retentionOf(s);
    if (!r) return;
    agg.delayedOk += r.delayedOk || 0;
    agg.delayedN += r.delayedN || 0;
    agg.sameDayOk += r.sameDayOk || 0;
    agg.sameDayN += r.sameDayN || 0;
    agg.items += r.itemsDone || 0;
  });
  return agg;
}

function remediationsFor(moduleId) {
  return (state.db.remediation || []).filter((r) => r.forModule === moduleId);
}

function examVariants(moduleId) {
  const mod = state.content.modulesById[moduleId];
  const variants = (mod && mod.exam && mod.exam.variants) || [];
  return variants;
}

function variantLetter(index) {
  return String.fromCharCode(97 + index); // 0 -> 'a'
}

/**
 * Variant 0 is always open. Every completed remediation for the module
 * opens exactly one more variant — that is the "fail → remediate → the
 * OTHER variant unlocks" rule, expressed without adding a field to the
 * module record.
 */
function unlockedVariantCount(moduleId) {
  const done = remediationsFor(moduleId).filter((r) => r.done).length;
  return Math.min(examVariants(moduleId).length, 1 + done);
}

function gateReport(moduleId) {
  const st = moduleState(moduleId);
  const needItems = state.gates.volumeFloorItems || 0;
  const needTypes = state.gates.volumeFloorTypes || 0;
  const items = st.itemsDone || 0;
  const types = (st.typesUsed || []).length;
  return {
    items: { done: items, need: needItems, ok: items >= needItems },
    types: { done: types, need: needTypes, ok: types >= needTypes },
    production: { ok: !!st.productionDone },
    get ok() { return this.items.ok && this.types.ok && this.production.ok; },
  };
}

// ----------------------------------------------------------------------
// Recording an answer — the single write path for every graded response.
// ----------------------------------------------------------------------

/**
 * MODE_FOR_NEW — settled by controller ruling (2026-08-24, mid-A7), with
 * the matching A4 amendment landing in store.js:
 *   lesson-chunk answers  → 'new'      tallies as new AND creates fsrs cards
 *   review-phase answers  → 'review'
 *   warmup / mix answers  → 'practice'
 *   exam & checkpoint     → 'exam'     mastery only, never fsrs
 * Remediation practice items are not covered by the ruling's four cases:
 * they are re-practice of already-introduced points (not new material, not
 * the scheduled review queue, not a test), so they take 'practice' — the
 * same mode as warmup/mix. The remediation *exam* — i.e. the other variant
 * taken afterwards — is an ordinary module exam and is already 'exam'.
 */
function storeModeFor(phase) {
  switch (phase) {
    case 'new': return 'new';
    case 'review': return 'review';
    case 'exam': return 'exam';
    case 'warmup':
    case 'mix':
    case 'rem':
    default: return 'practice';
  }
}

function bumpSessionTally(phase, delayed, ok) {
  store.mutate((db) => {
    const sessions = db.sessions || [];
    const current = sessions.length ? sessions[sessions.length - 1] : null;
    if (!current || !current._open) return;
    if (!current.retention) {
      current.retention = {
        sameDayOk: 0, sameDayN: 0, delayedOk: 0, delayedN: 0, newCount: 0, itemsDone: 0,
      };
    }
    const r = current.retention;
    r.itemsDone += 1;
    if (phase === 'new') r.newCount += 1;
    if (delayed) {
      r.delayedN += 1;
      if (ok) r.delayedOk += 1;
    } else {
      r.sameDayN += 1;
      if (ok) r.sameDayOk += 1;
    }
  });
}

/**
 * Nothing in store.js ever raises `resolvedCount`, yet session.js's warmup
 * builder only picks mistakes whose resolvedCount is 0 — without this, a
 * mistake would be re-served as warmup forever. Answering the same item
 * correctly is what resolves it.
 */
function resolveMistakesFor(itemId) {
  store.mutate((db) => {
    (db.mistakes || []).forEach((m) => {
      if (m.itemId === itemId) m.resolvedCount = (m.resolvedCount || 0) + 1;
    });
  });
}

function bumpModuleVolume(item, phase) {
  if (phase === 'exam') return; // the exam is the test, not the practice volume
  const moduleId = moduleIdOfItem(item.id);
  if (!moduleId) return;
  mutateModule(moduleId, (m) => {
    m.itemsDone = (m.itemsDone || 0) + 1;
    if (!Array.isArray(m.typesUsed)) m.typesUsed = [];
    if (item.type && !m.typesUsed.includes(item.type)) m.typesUsed.push(item.type);
  });
}

function recordGraded(item, response, result, elapsedMs, phase) {
  const iso = now();
  const card = (state.db.fsrs || {})[item.id];
  const delayed = !!(card && card.last) && (new Date(iso) - new Date(card.last)) >= DAY_MS;
  const ok = result.verdict !== 'incorrect';

  store.recordAnswer({
    itemId: item.id,
    point: item.point,
    kind: item.kind || 'grammar',
    result,
    elapsedMs,
    mode: storeModeFor(phase),
    nowIso: iso,
  });

  bumpSessionTally(phase, delayed, ok);
  bumpModuleVolume(item, phase);

  if (ok) {
    resolveMistakesFor(item.id);
  } else {
    store.recordMistake({
      itemId: item.id,
      given: describeAnswer(item, response),
      expected: expectedText(item, result),
      errorClass: (item.feedback && item.feedback.errorClass) || 'autre',
      point: item.point,
      matchLabel: result.label,
      nowIso: iso,
    });
  }
  return { delayed, ok };
}

// ----------------------------------------------------------------------
// Shared exercise-rendering plumbing
// ----------------------------------------------------------------------

/**
 * Give every audio-bearing item the durable A8 player. Dictation items get
 * items.js's own mini player replaced (one player, one behaviour); listening
 * items — which items.js renders without any player at all — get one
 * inserted above the answer body. examMode disables seeking.
 */
function attachAudio(host, item, examMode) {
  if (!item || !item.audio) return;
  const player = audioPlayer({
    src: item.audio,
    slowSrc: item.audioSlow,
    maxReplays: item.maxReplays == null ? null : Number(item.maxReplays),
    examMode: !!examMode,
  });
  const mini = host.querySelector('.audio-mini');
  if (mini) {
    mini.replaceWith(player);
    return;
  }
  const body = host.querySelector('.exo-body');
  if (body && body.parentNode) body.parentNode.insertBefore(player, body);
  else host.appendChild(player);
}

function awaitContinue(host, labelKey) {
  return new Promise((resolve) => {
    const row = el('div', 'runner-actions');
    const go = btnk('btn', labelKey || 'session.continue');
    go.addEventListener('click', () => {
      go.disabled = true;
      resolve();
    });
    row.appendChild(go);
    host.appendChild(row);
    go.focus({ preventScroll: true });
  });
}

/** Bold every occurrence of `highlight` inside `text`. */
function highlighted(text, highlight) {
  const p = el('p', 'lesson-ex-fr');
  const src = String(text || '');
  if (!highlight) {
    p.textContent = src;
    return p;
  }
  const parts = src.split(highlight);
  parts.forEach((part, i) => {
    if (i > 0) p.appendChild(el('b', 'lesson-ex-hl', highlight));
    if (part) p.appendChild(document.createTextNode(part));
  });
  return p;
}

/**
 * Local aspect timeline. feedback.js builds one but does not export it, so
 * this mirrors its markup exactly — same class names, therefore the same
 * ui.css rules and the same visual language in a rule card as in a mistake
 * card. Reported as NEEDS_CONTEXT (a `timelineVisual` export would remove
 * this duplicate).
 */
function timelineVisual() {
  const wrap = el('div', 'fb-timeline');
  const labImp = el('div', 'tl-lab', t('feedback.timelineImp'));
  const barImp = el('div', 'tl-bar tl-imp');
  const labPc = el('div', 'tl-lab', t('feedback.timelinePc'));
  const barPc = el('div', 'tl-bar tl-pc');
  barImp.setAttribute('aria-hidden', 'true');
  barPc.setAttribute('aria-hidden', 'true');
  wrap.append(labImp, barImp, labPc, barPc);
  return wrap;
}

/** A lesson rule card: FR body always, EN body under the toggle. */
function ruleCard(entry) {
  const card = el('article', 'lesson-card card');
  const kicker = elk('span', 'chip lesson-kicker', 'lesson.rule');
  card.appendChild(kicker);

  const h = el('h3', 'lesson-title', entry.titleFr || '');
  card.appendChild(h);
  if (entry.titleEn) card.appendChild(enSpan('p', 'lesson-title-en', entry.titleEn));

  if (entry.bodyFr) card.appendChild(el('p', 'lesson-body-fr', entry.bodyFr));
  if (entry.bodyEn) card.appendChild(enSpan('p', 'lesson-body-en', entry.bodyEn));

  const examples = Array.isArray(entry.examples) ? entry.examples : [];
  if (examples.length) {
    card.appendChild(elk('h4', 'lesson-sub', 'lesson.examples'));
    const list = el('ul', 'lesson-examples');
    examples.forEach((ex) => {
      const li = el('li');
      li.appendChild(highlighted(ex.fr, ex.highlight));
      if (ex.en) li.appendChild(enSpan('span', 'lesson-ex-en', ex.en));
      list.appendChild(li);
    });
    card.appendChild(list);
  }

  if (entry.visual === 'timeline') card.appendChild(timelineVisual());
  return card;
}

/**
 * COMPACT_FEEDBACK (integration decision 3).
 * The focused-feedback rule wants a compact card for wrong answers OUTSIDE
 * the current module's grammar points. feedback.js exports exactly one card
 * shape and no compact option, so — as the brief allows — every wrong answer
 * gets the full four-layer card, including its layer-2 gate. Secondary
 * (non-focused) cards are marked `data-focus="secondary"` and de-emphasised
 * by ui.css (smaller type, muted frame, layers 3/4 stay collapsed) so the
 * learner's attention still lands on the module's own point. No content is
 * removed. Reported as NEEDS_CONTEXT: a `{compact:true}` option on
 * showFeedback would let this become a real compact variant.
 */
function feedbackHost(focused) {
  const host = el('div', 'fb-host');
  host.dataset.focus = focused ? 'primary' : 'secondary';
  return host;
}

function isFocusedItem(item, focusPoints, phase) {
  if (phase === 'warmup') return true;
  if (!focusPoints || !focusPoints.size) return true;
  return focusPoints.has(item.point);
}

// ----------------------------------------------------------------------
// The queue player — shared by the daily session and the remediation runner
// ----------------------------------------------------------------------

function phaseStrip(view, queue) {
  const present = [];
  queue.forEach((step) => {
    if (step.phase && !present.includes(step.phase)) present.push(step.phase);
  });
  const bar = el('div', 'runner-progress');
  const track = el('div', 'progressbar runner-bar');
  const fill = el('div', 'progressbar-fill');
  fill.style.width = '0%';
  track.appendChild(fill);

  const pills = el('div', 'phase-pills');
  const pillOf = {};
  present.forEach((phase) => {
    const pill = el('span', 'phase-pill', t(PHASE_KEY[phase] || 'session.phaseNew'));
    pillOf[phase] = pill;
    pills.appendChild(pill);
  });

  const counter = el('p', 'runner-counter mono', '');
  bar.append(pills, track, counter);

  const api = {
    node: bar,
    update(index) {
      const done = Math.min(index, queue.length);
      fill.style.width = queue.length ? `${Math.round((done / queue.length) * 100)}%` : '0%';
      const step = queue[Math.min(index, queue.length - 1)];
      present.forEach((phase) => {
        pillOf[phase].classList.toggle('phase-pill-on', !!step && step.phase === phase);
      });
      counter.textContent = tf('session.step', { n: Math.min(index + 1, queue.length), total: queue.length });
    },
  };
  view.on(() => {
    present.forEach((phase) => {
      pillOf[phase].textContent = t(PHASE_KEY[phase] || 'session.phaseNew');
    });
  });
  return api;
}

/**
 * Run a queue of steps ({kind:'rule'|'item', phase, item?, entry?}).
 * Resolves with a summary once the queue is exhausted, or never (the
 * caller has navigated away) once `ctl.aborted` is set.
 */
async function playQueue(stage, queue, opts, view, ctl) {
  const focusPoints = opts.focusPoints || new Set();
  const summary = { answered: 0, wrong: [] };
  const progress = phaseStrip(view, queue);
  stage.appendChild(progress.node);
  const board = el('div', 'runner-board');
  stage.appendChild(board);

  for (let i = 0; i < queue.length; i += 1) {
    if (ctl.aborted) return summary;
    if (ctl.truncateToPhases && !ctl.truncateToPhases.includes(queue[i].phase)) {
      // The learner accepted "review only" mid-session: skip everything
      // that is not part of the review flow, but keep the queue indices so
      // the progress bar stays honest.
      // eslint-disable-next-line no-continue
      continue;
    }
    progress.update(i);
    clear(board);
    const step = queue[i];

    if (step.kind === 'rule') {
      board.appendChild(ruleCard(step.entry));
      // eslint-disable-next-line no-await-in-loop
      await awaitContinue(board, 'lesson.gotIt');
      // eslint-disable-next-line no-continue
      continue;
    }

    const item = step.item;
    if (step.pretest) {
      board.appendChild(elk('p', 'banner banner-soft', 'session.pretestBanner'));
    }
    const card = el('div', 'exo-card card');
    board.appendChild(card);

    const pending = renderItem(item, card, { mode: 'practice' });
    attachAudio(card, item, false);
    // An abandoned session parks this loop on a promise that will never
    // settle, so the teardown hook needs a handle to drop the subscription.
    ctl.disposeCurrent = () => { if (pending.dispose) pending.dispose(); };
    // eslint-disable-next-line no-await-in-loop
    const answer = await pending;
    ctl.disposeCurrent = null;
    if (ctl.aborted) return summary;

    const result = grade(item, answer.response);
    recordGraded(item, answer.response, result, answer.elapsedMs, step.phase);
    summary.answered += 1;
    if (result.verdict === 'incorrect') {
      summary.wrong.push({ item, given: describeAnswer(item, answer.response), result });
    }

    const host = feedbackHost(isFocusedItem(item, focusPoints, step.phase));
    card.appendChild(host);
    const shown = showFeedback(item, { ...result, given: answer.response }, host);
    ctl.disposeCurrent = () => { if (shown && shown.dispose) shown.dispose(); };
    if (result.verdict === 'incorrect') {
      // The mistake card owns its own gated Continuer button.
      // eslint-disable-next-line no-await-in-loop
      await shown;
    } else {
      // Correct answers get the flash/toast and an explicit Continuer that
      // is focused, so Enter advances without any hidden auto-timer.
      // eslint-disable-next-line no-await-in-loop
      await awaitContinue(host);
    }
    ctl.disposeCurrent = null;
    if (ctl.aborted) return summary;
  }
  progress.update(queue.length);
  return summary;
}

/** Teardown helper shared by every player: abort + drop the live render. */
function abortController(ctl, closeSession) {
  return () => {
    ctl.aborted = true;
    if (ctl.disposeCurrent) {
      ctl.disposeCurrent();
      ctl.disposeCurrent = null;
    }
    if (closeSession) store.endSession(now());
  };
}

// ----------------------------------------------------------------------
// Router
// ----------------------------------------------------------------------

function parseHash() {
  const raw = String(location.hash || '').replace(/^#/, '');
  const [path, queryPart] = raw.split('?');
  const segs = path.replace(/^\/+/, '').split('/').filter(Boolean);
  let query;
  try {
    query = new URLSearchParams(queryPart || '');
  } catch (err) {
    query = new URLSearchParams('');
  }
  // A fragment that does not begin with '/' is an in-page ANCHOR, not a route:
  // index.html ships `<a class="skip-link" href="#app">`, the first focusable
  // element on every page. Treating it as an unknown route made render() bounce
  // to #/home, and the second render that bounce triggered ran teardown() —
  // which aborts a running session and calls store.endSession(). A skip link
  // whose whole job is "move focus into the content" must not end the lesson.
  return { name: segs[0] || 'home', segs, query, anchor: isAnchorFragment(raw) };
}

function navigate(hash) {
  if (location.hash === hash) render();
  else location.hash = hash;
}

function setView(view) {
  state.view = view;
}

/** A view whose DOM must survive a language change (players in progress). */
function liveView() {
  const appliers = [];
  const view = {
    live: true,
    on(fn) {
      appliers.push(fn);
      fn();
    },
    applyLang() {
      appliers.forEach((fn) => {
        try {
          fn();
        } catch (err) {
          /* one broken label must not stop the rest */
        }
      });
      applyLiveI18n(mount);
    },
  };
  setView(view);
  return view;
}

function teardown() {
  if (state.abort) {
    const fn = state.abort;
    state.abort = null;
    try {
      fn();
    } catch (err) {
      /* teardown is best-effort */
    }
  }
  setView({ live: false });
}

function render() {
  // The hashchange listener is wired at the TOP of boot() (see the comment
  // there), so render() can be reached before the data is in — or after boot
  // has given up. Gate first, and note this runs BEFORE clear(mount): bailing
  // out later would already have wiped the error card off the screen.
  const gate = bootGate(state);
  if (!gate.allow) {
    if (gate.show === GATE_FATAL) renderFatal(gate.fatal);
    // GATE_LOADING: boot is still running and owns the screen. Leave the
    // "Chargement…" placeholder alone; boot's own render() call will follow.
    return;
  }

  const route = parseHash();
  if (route.anchor) return; // "#app" skip link and friends: focus moves, route does not
  if (!ROUTES.includes(route.name)) {
    location.hash = '#/home';
    return;
  }
  teardown();
  clear(mount);
  mount.scrollTop = 0;

  switch (route.name) {
    case 'home': viewHome(); break;
    case 'map': viewMap(); break;
    case 'session': viewSession(route.query); break;
    case 'module': viewModule(route.segs[1]); break;
    case 'exam': viewExam(route.segs[1], route.query.get('variant')); break;
    case 'rem': viewRemediation(route.segs[1]); break;
    case 'journal': viewJournal(); break;
    case 'settings': viewSettings(); break;
    default: viewHome();
  }
}

function onLangChange() {
  if (state.view && state.view.live && state.view.applyLang) state.view.applyLang();
  else render();
}

// ----------------------------------------------------------------------
// Shared cards
// ----------------------------------------------------------------------

function errorCard(fileOrMessage, isFile) {
  const card = el('section', 'card error-card');
  card.appendChild(el('h2', 'error-title', t('error.contentTitle')));
  card.appendChild(el('p', 'error-body', isFile
    ? tf('error.contentBody', { file: fileOrMessage })
    : String(fileOrMessage)));
  const again = btn('btn btn-secondary', t('common.retry'));
  again.addEventListener('click', () => location.reload());
  card.appendChild(again);
  return card;
}

// ----------------------------------------------------------------------
// Boot recovery — Final fix wave (2026-08-24), Critical finding C-1.
//
// store.isValidState() only checks `version === 1`, so any object carrying
// that field loads "successfully" and then explodes on first use — the
// review's repro was a test fixture with no `modules` key blowing up in
// store.moduleState() and leaving the app on a permanent "Chargement…"
// with nothing on screen and nothing in the console. The same hole is open
// to a hand-edited data/progress.json and to a malformed append by the
// french-examiner skill.
//
// So: validate the loaded shape against data/progress.json's default
// containers BEFORE anything reads it, and give a bad save a real exit —
// export the blob for rescue, or reset after an explicit confirmation.
// ----------------------------------------------------------------------

const PROGRESS_OBJECT_KEYS = ['settings', 'fsrs', 'mastery', 'modules'];
const PROGRESS_ARRAY_KEYS = ['mistakes', 'sessions', 'writing', 'remediation'];

function isPlainObject(v) {
  return !!v && typeof v === 'object' && !Array.isArray(v);
}

/**
 * null when `db` is usable; otherwise a short technical reason string
 * (shown verbatim in the recovery card's detail line and nowhere else).
 */
function progressShapeProblem(db) {
  if (!isPlainObject(db)) return 'progress is not an object';
  if (db.version !== 1) return `unsupported version: ${JSON.stringify(db.version)}`;
  const missingObj = PROGRESS_OBJECT_KEYS.find((k) => !isPlainObject(db[k]));
  if (missingObj) return `missing or invalid object field: ${missingObj}`;
  const missingArr = PROGRESS_ARRAY_KEYS.find((k) => !Array.isArray(db[k]));
  if (missingArr) return `missing or invalid array field: ${missingArr}`;
  return null;
}

function downloadRawProgress() {
  const raw = store.rawPersisted() ?? (store.db ? JSON.stringify(store.db, null, 2) : null);
  if (!raw) {
    toast(t('recovery.exportEmpty'), null, 'error');
    return;
  }
  const d = new Date();
  const stamp = `${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, '0')}${String(d.getDate()).padStart(2, '0')}`;
  const blob = new Blob([raw], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = el('a');
  a.href = url;
  a.download = `capb1-progress-recovery-${stamp}.json`;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
  toast(t('recovery.exportDone'), null, 'success');
}

function recoveryCard(detail) {
  const card = el('section', 'card error-card recovery-card');
  card.appendChild(elk('h2', 'error-title', 'recovery.title'));
  card.appendChild(elk('p', 'error-body', 'recovery.body'));
  if (detail) card.appendChild(elk('p', 'recovery-detail', 'recovery.detail', { detail }));

  const actions = el('div', 'recovery-actions');

  const exportWrap = el('div', 'recovery-action');
  const exportBtn = btnk('btn btn-primary', 'recovery.export');
  exportBtn.addEventListener('click', downloadRawProgress);
  exportWrap.append(exportBtn, elk('p', 'recovery-hint', 'recovery.exportHint'));

  const resetWrap = el('div', 'recovery-action');
  const resetBtn = btnk('btn btn-secondary recovery-reset', 'recovery.reset');
  resetBtn.addEventListener('click', async () => {
    // eslint-disable-next-line no-alert -- a destructive, unrecoverable action needs a blocking confirm
    if (!window.confirm(t('recovery.resetConfirm'))) return;
    resetBtn.disabled = true;
    try {
      await store.resetToDefault();
      location.reload();
    } catch (err) {
      resetBtn.disabled = false;
      toast(t('recovery.resetFailed'), null, 'error');
    }
  });
  resetWrap.append(resetBtn, elk('p', 'recovery-hint', 'recovery.resetHint'));

  actions.append(exportWrap, resetWrap);
  card.appendChild(actions);
  return card;
}

/** Render the recovery card and keep it translating with the EN toggle. */
/**
 * Draw whichever card boot() gave up with. Idempotent: a nav click re-runs it,
 * so it must not accumulate listeners. (Its predecessor, renderRecovery(),
 * registered a fresh anonymous onChange subscriber on every call — harmless
 * when it could only ever run once, a leak now that a tab click can re-enter
 * it. i18n's Set dedupes by reference, so anonymous arrows never collapse.)
 * Language changes reach it via onLangChange -> render() instead.
 */
function renderFatal(fatal) {
  teardown(); // also clears state.view, so onLangChange routes back through render()
  clear(mount);
  mount.appendChild(fatal && fatal.type === 'content'
    ? errorCard(fatal.file, true)
    : recoveryCard(fatal ? fatal.detail : ''));
  applyLiveI18n(mount);
}

/** Give up on boot, remember why, and put the reason on screen. */
function fail(fatal) {
  state.fatal = fatal;
  render();
}

/**
 * render() behind a net. boot().catch() cannot cover renders that arrive from
 * the hashchange listener — those run as their own task, after boot()'s promise
 * has already settled — so an unhandled throw there would leave a half-cleared
 * mount and no explanation. Every entry point that is not boot()'s own final
 * call goes through here.
 */
function safeRender() {
  try {
    render();
  } catch (err) {
    // eslint-disable-next-line no-console
    console.error('Cap B1: render failed', err);
    state.fatal = { type: 'recovery', detail: err && err.message ? err.message : String(err) };
    try {
      renderFatal(state.fatal);
    } catch (err2) {
      // eslint-disable-next-line no-console
      console.error('Cap B1: recovery card failed too', err2);
    }
  }
}

function devBanner() {
  if (!state.content.dev) return null;
  return el('p', 'banner banner-dev', t('dev.banner'));
}

function backLink(hash, labelKey) {
  const a = el('a', 'back-link', t(labelKey));
  a.href = hash;
  return a;
}

// ----------------------------------------------------------------------
// #/home — the dashboard
// ----------------------------------------------------------------------

function needsOnboarding() {
  const settings = state.db.settings || {};
  return settings.onboardingDone !== true;
}

function finishOnboarding() {
  store.mutate((db) => {
    if (!db.settings) db.settings = {};
    db.settings.onboardingDone = true;
  });
}

function onboardingModal() {
  const screens = [
    {
      titleKey: 'onboarding.title1',
      build(body) {
        body.appendChild(el('p', 'ob-body', t('onboarding.body1')));
        const hard = el('p', 'ob-harder', t('onboarding.harder'));
        body.appendChild(hard);
      },
    },
    {
      titleKey: 'onboarding.title2',
      build(body) {
        if (store.fileStatus() === 'unsupported') {
          // File System Access is unavailable on this platform (mobile
          // browsers, mainly) — the link button would just sit there dead.
          // Skip the pitch entirely and reassure instead.
          body.appendChild(el('p', 'ob-body', t('settings.fileUnsupportedNote')));
          return;
        }
        body.appendChild(el('p', 'ob-body', t('onboarding.body2')));
        const status = el('p', 'ob-status mono', fileStatusText());
        const link = btn('btn btn-secondary', t('settings.linkFile'));
        link.addEventListener('click', async () => {
          const ok = await store.linkFile();
          status.textContent = fileStatusText();
          toast(ok ? t('settings.linkDone') : t('settings.linkFailed'), null, ok ? 'success' : 'warning');
        });
        body.append(link, status, el('p', 'ob-note', t('onboarding.fileFallback')));
      },
    },
    {
      titleKey: 'onboarding.title3',
      build(body) {
        body.appendChild(el('p', 'ob-body', t('onboarding.body3')));
      },
    },
  ];

  let index = 0;
  const backdrop = el('div', 'modal-backdrop');
  const modal = el('div', 'modal ob-modal');
  modal.setAttribute('role', 'dialog');
  modal.setAttribute('aria-modal', 'true');
  modal.setAttribute('aria-labelledby', 'ob-title');

  const step = el('p', 'ob-step mono');
  const title = el('h2', 'ob-title');
  title.id = 'ob-title';
  const body = el('div', 'ob-content');
  const actions = el('div', 'ob-actions');
  const skip = btn('btn btn-secondary', t('onboarding.later'));
  const next = btn('btn', t('common.next'));
  actions.append(skip, next);
  modal.append(step, title, body, actions);
  backdrop.appendChild(modal);

  function close() {
    finishOnboarding();
    backdrop.remove();
    render();
  }

  function draw() {
    step.textContent = tf('onboarding.step', { n: index + 1, total: screens.length });
    title.textContent = t(screens[index].titleKey);
    clear(body);
    screens[index].build(body);
    next.textContent = index === screens.length - 1 ? t('onboarding.finish') : t('common.next');
    next.focus({ preventScroll: true });
  }

  next.addEventListener('click', () => {
    if (index < screens.length - 1) {
      index += 1;
      draw();
    } else {
      close();
    }
  });
  skip.addEventListener('click', close);
  backdrop.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') close();
  });

  draw();
  return backdrop;
}

function fileStatusText() {
  const status = store.fileStatus();
  if (status === 'linked') return t('settings.fileLinked');
  if (status === 'unsupported') return t('settings.fileUnsupported');
  return t('settings.fileUnlinked');
}

function regularityDots() {
  const wrap = el('div', 'reg-dots');
  wrap.setAttribute('role', 'img');
  const done = new Set(completedSessions().map((s) => dayKey(s.date)));
  const today = new Date(now());
  let doneCount = 0;
  for (let i = REGULARITY_DAYS - 1; i >= 0; i -= 1) {
    const d = new Date(today.getTime() - i * DAY_MS);
    const key = dayKey(d.toISOString());
    const filled = done.has(key);
    if (filled) doneCount += 1;
    const dot = el('span', `reg-dot${filled ? ' reg-dot-on' : ''}`);
    dot.title = `${formatDate(d.toISOString())} — ${filled ? t('home.dayDone') : t('home.dayEmpty')}`;
    wrap.appendChild(dot);
  }
  wrap.setAttribute('aria-label', `${t('home.regularity')} — ${doneCount}/${REGULARITY_DAYS}`);
  return wrap;
}

function startTarget() {
  if (state.db.placement !== null) return '#/session';
  const order = moduleOrder(state.content.curriculum).filter((id) => state.content.modulesById[id]);
  // A placement module that has not been taken always wins: it is the one
  // thing that has to happen before the ladder means anything.
  const placement = order.find((id) => isPlacementModule(id) && moduleState(id).status !== 'passed');
  if (placement) return `#/module/${placement}`;
  // No placement module authored: only a brand-new profile is steered to
  // the first module; anything else is an ordinary daily session.
  if (completedSessions().length === 0 && order.length) return `#/module/${order[0]}`;
  return '#/session';
}

function homeHeader() {
  const head = el('section', 'home-head');

  const dueBox = el('div', 'home-due');
  dueBox.appendChild(el('span', 'home-due-n mono', String(dueCount())));
  dueBox.appendChild(el('span', 'home-due-label', t('home.due')));

  const startWrap = el('div', 'home-start');
  const target = startTarget();
  const start = el('a', 'btn home-start-btn', t('home.startSession'));
  start.href = target;
  startWrap.appendChild(start);
  if (target !== '#/session') startWrap.appendChild(el('p', 'home-start-note', t('home.placementCta')));

  const reg = el('div', 'home-reg');
  reg.appendChild(el('span', 'home-reg-label', t('home.regularity')));
  reg.appendChild(regularityDots());
  reg.appendChild(el('span', 'home-reg-window', t('home.regularityWindow')));

  head.append(dueBox, startWrap, reg);
  return head;
}

function metricCards() {
  const agg = aggregateRetention();
  const row = el('section', 'metric-row');

  const primary = el('div', 'card metric-primary');
  primary.appendChild(el('span', 'metric-kicker', t('home.retention')));
  const enough = agg.delayedN >= RETENTION_MIN_ANSWERS;
  const value = el('p', 'metric-value mono', enough ? pctText(agg.delayedOk / agg.delayedN) : EM_DASH);
  primary.appendChild(value);
  if (!enough) {
    primary.appendChild(el('p', 'metric-empty', t('home.noData')));
    primary.appendChild(el('p', 'metric-help', `${t('home.noDataHelp')} (${agg.delayedN}/${RETENTION_MIN_ANSWERS})`));
  } else {
    primary.appendChild(el('p', 'metric-help', t('home.retentionHelp')));
  }

  const secondary = el('div', 'card metric-secondary');
  secondary.appendChild(el('span', 'metric-kicker', `${t('home.sameDay')} · ${t('home.secondary')}`));
  secondary.appendChild(el('p', 'metric-value-sm mono',
    agg.sameDayN ? pctText(agg.sameDayOk / agg.sameDayN) : EM_DASH));

  row.append(primary, secondary);
  return row;
}

// ----------------------------------------------------------------------
// Mastery map (shared by #/home and #/map)
// ----------------------------------------------------------------------

function orderedPointIds() {
  const reg = state.content.curriculum.points || {};
  const tiers = ((state.content.curriculum.tiers) || []).map((tier) => tier.id);
  const ids = Object.keys(reg);
  Object.keys(state.db.mastery || {}).forEach((p) => {
    if (!ids.includes(p)) ids.push(p);
  });
  const rank = (id) => {
    const tier = (reg[id] || {}).tier;
    const i = tiers.indexOf(tier);
    return i === -1 ? tiers.length : i;
  };
  return ids
    .map((id, i) => ({ id, i }))
    .sort((a, b) => (rank(a.id) - rank(b.id)) || (a.i - b.i))
    .map((entry) => entry.id);
}

function masteryTone(m) {
  const min = state.gates.pointEvidenceMin || 8;
  if (!m || (m.evidence || 0) < min) return 'grey';
  const score = m.score || 0;
  if (score < 0.60) return 'red';
  if (score < 0.85) return 'amber';
  return m.gapEvidence ? 'green' : 'amber-gap';
}

function causeLabel(cause) {
  const key = `map.cause.${cause}`;
  const label = t(key);
  return label === key ? cause : label;
}

function masteryDetail(pointId) {
  const panel = el('div', 'card mastery-detail');
  panel.setAttribute('role', 'region');
  panel.appendChild(el('h3', 'mastery-detail-title', pointLabel(pointId)));

  const m = (state.db.mastery || {})[pointId];
  const min = state.gates.pointEvidenceMin || 8;

  if (!m || !(m.history || []).length) {
    panel.appendChild(el('p', 'mastery-empty', t('map.noHistory')));
  } else {
    const tone = masteryTone(m);
    const line = el('p', 'mastery-detail-line');
    line.appendChild(el('span', `mastery-swatch mastery-${tone}`));
    line.appendChild(document.createTextNode(tone === 'grey'
      ? tf('map.fewData', { n: m.evidence || 0, min })
      : `${pctText(m.score || 0)} · ${tf('map.evidence', { n: m.evidence || 0 })}`));
    panel.appendChild(line);
    if (tone === 'amber-gap') panel.appendChild(el('p', 'mastery-note', t('map.awaitingGap')));

    const history = m.history.slice();
    const last = history[history.length - 1];
    const prev = history.length > 1 ? history[history.length - 2] : null;
    if (prev && last.score < prev.score) {
      const gap = daysBetween(prev.date, last.date);
      if (gap >= 1) {
        panel.appendChild(el('p', 'mastery-decay', tf('map.decay', {
          p: Math.round((prev.score - last.score) * 100),
          d: gap,
        })));
      }
    }

    panel.appendChild(el('h4', 'mastery-sub', t('map.history')));
    const list = el('ul', 'mastery-history');
    history.slice(-12).reverse().forEach((h) => {
      const li = el('li');
      li.appendChild(el('span', 'mh-date mono', formatDate(h.date)));
      li.appendChild(el('span', 'chip mh-cause', causeLabel(h.cause)));
      li.appendChild(el('span', 'mh-score mono', pctText(h.score || 0)));
      list.appendChild(li);
    });
    panel.appendChild(list);
  }

  const review = btn('btn mastery-review', t('map.reviewPoint'));
  review.addEventListener('click', () => navigate(`#/session?point=${encodeURIComponent(pointId)}`));
  const known = pointItemIds(pointId).length;
  review.disabled = known === 0;
  panel.appendChild(review);
  return panel;
}

function masterySection() {
  const wrap = section('map.title', 'mastery-panel');
  wrap.appendChild(el('p', 'panel-intro', t('map.intro')));

  const grid = el('div', 'mastery-grid');
  const min = state.gates.pointEvidenceMin || 8;
  const ids = orderedPointIds();
  if (!ids.length) {
    wrap.appendChild(el('p', 'panel-empty', t('error.noContent')));
    return wrap;
  }

  ids.forEach((pointId) => {
    const m = (state.db.mastery || {})[pointId];
    const tone = masteryTone(m);
    const cell = btn(`mastery-cell mastery-${tone}`);
    cell.setAttribute('aria-pressed', String(state.mapSelection === pointId));
    cell.appendChild(el('span', 'mastery-label', pointLabel(pointId)));
    if (tone === 'grey') {
      cell.title = tf('map.fewData', { n: (m && m.evidence) || 0, min });
      cell.appendChild(el('span', 'mastery-pct mono', EM_DASH));
    } else {
      cell.title = `${pctText(m.score)} · ${tf('map.evidence', { n: m.evidence })}`;
      cell.appendChild(el('span', 'mastery-pct mono', pctText(m.score)));
    }
    cell.addEventListener('click', () => {
      state.mapSelection = state.mapSelection === pointId ? null : pointId;
      render();
    });
    grid.appendChild(cell);
  });
  wrap.appendChild(grid);
  if (state.mapSelection) wrap.appendChild(masteryDetail(state.mapSelection));
  return wrap;
}

// ----------------------------------------------------------------------
// Module ladder
// ----------------------------------------------------------------------

function bestScore(attempts) {
  if (!attempts || !attempts.length) return null;
  return attempts.reduce((acc, a) => Math.max(acc, a.score || 0), 0);
}

function ladderRow(moduleId) {
  const row = el('article', 'ladder-row card');
  const mod = state.content.modulesById[moduleId];
  const st = moduleState(moduleId);

  const head = el('div', 'ladder-head');
  const title = el('h3', 'ladder-title', mod ? moduleTitle(moduleId) : moduleId);
  const chip = el('span', `chip ladder-status ladder-${st.status}`, t(STATUS_KEY[st.status] || 'module.statusLocked'));
  head.append(title, chip);
  row.appendChild(head);

  if (!mod) {
    row.appendChild(el('p', 'ladder-missing', tf('error.contentBody', { file: modulePath(state.content.curriculum, moduleId) })));
    return row;
  }

  const facts = el('ul', 'ladder-facts');

  // Fact 1 — lesson progress. Deliberately its own fact: "terminé" is not
  // the same claim as "prêt pour l'examen" (carry-forward from the design).
  const lessonTotal = (mod.lesson || []).length;
  const lessonDone = Math.min(st.lessonIndex || 0, lessonTotal);
  const lessonLi = el('li', 'ladder-fact');
  lessonLi.appendChild(el('span', 'fact-label', tf('module.lessonProgress', { done: lessonDone, total: lessonTotal })));
  lessonLi.appendChild(el('span', 'fact-value', lessonTotal && lessonDone >= lessonTotal
    ? t('module.lessonDone') : t('module.lessonOngoing')));
  facts.appendChild(lessonLi);

  // Fact 2 — exam attempts (separate from readiness).
  const attempts = st.examAttempts || [];
  const best = bestScore(attempts);
  const examLi = el('li', 'ladder-fact');
  examLi.appendChild(el('span', 'fact-label', t('module.attempts')));
  examLi.appendChild(el('span', 'fact-value', attempts.length
    ? `${attempts.length} · ${tf('module.bestScore', { p: Math.round((best || 0) * 100) })}`
    : t('module.noAttempt')));
  facts.appendChild(examLi);

  // Fact 3 — production, ✓ / ✗.
  const prodLi = el('li', 'ladder-fact');
  prodLi.appendChild(el('span', 'fact-label', st.productionDone ? '✓' : '✗'));
  prodLi.appendChild(el('span', 'fact-value', st.productionDone
    ? t('module.productionYes') : t('module.productionNo')));
  facts.appendChild(prodLi);

  // Fact 4 — exam readiness, stated as its own separate fact.
  const gate = gateReport(moduleId);
  const readyLi = el('li', 'ladder-fact');
  readyLi.appendChild(el('span', 'fact-label', t('module.exam')));
  readyLi.appendChild(el('span', `fact-value ${gate.ok ? 'fact-ok' : 'fact-todo'}`,
    gate.ok ? t('gate.takeExam') : t('exam.gateLocked')));
  facts.appendChild(readyLi);

  row.appendChild(facts);

  const pending = remediationsFor(moduleId).filter((r) => !r.done);
  if (pending.length) {
    const rem = el('p', 'ladder-rem');
    const link = el('a', 'chip chip-action', t('rem.pending'));
    link.href = `#/rem/${pending[0].id}`;
    rem.appendChild(link);
    row.appendChild(rem);
  }

  const open = el('a', 'btn btn-secondary ladder-open', t('common.open'));
  open.href = `#/module/${moduleId}`;
  row.appendChild(open);
  return row;
}

/**
 * The tier-gate row that closes a tier. Rendered at the checkpoint's
 * position in the ladder (after the tier's modules) so the learner can see
 * the goal from day one; the "passer le bilan" CTA only appears once every
 * module in the tier is passed. Fix round 1 (A7 review, Important #1): the
 * checkpoint previously had no entry point in the UI at all.
 */
function checkpointRow(checkpointId) {
  const row = el('article', 'ladder-row ladder-checkpoint card');
  const st = moduleState(checkpointId);
  const gate = checkpointGate(checkpointId);

  const head = el('div', 'ladder-head');
  head.appendChild(el('h3', 'ladder-title', t('exam.checkpointLadder')));
  const status = gate.ok ? (st.status === 'passed' ? 'passed' : 'examReady') : 'locked';
  head.appendChild(el('span', `chip ladder-status ladder-${status}`, t(STATUS_KEY[status])));
  row.appendChild(head);

  row.appendChild(el('p', 'ladder-checkpoint-intro', t('exam.checkpointIntro')));

  const facts = el('ul', 'ladder-facts');
  const gateLi = el('li', 'ladder-fact');
  gateLi.appendChild(el('span', 'fact-label', tf('exam.checkpointGate', { done: gate.done, total: gate.total })));
  gateLi.appendChild(el('span', `fact-value ${gate.ok ? 'fact-ok' : 'fact-todo'}`,
    gate.ok ? t('gate.takeExam') : t('exam.checkpointLocked')));
  facts.appendChild(gateLi);

  const attempts = st.examAttempts || [];
  const attLi = el('li', 'ladder-fact');
  attLi.appendChild(el('span', 'fact-label', t('module.attempts')));
  attLi.appendChild(el('span', 'fact-value', attempts.length
    ? `${attempts.length} · ${tf('module.bestScore', { p: Math.round((bestScore(attempts) || 0) * 100) })}`
    : t('module.noAttempt')));
  facts.appendChild(attLi);
  row.appendChild(facts);

  if (gate.ok) {
    const go = el('a', 'btn ladder-open', t('exam.checkpointStart'));
    go.href = `#/exam/${checkpointId}?variant=a`;
    row.appendChild(go);
  }
  return row;
}

function moduleLadder() {
  const wrap = section('home.modules', 'ladder-panel');
  const ids = moduleOrder(state.content.curriculum);
  if (!ids.length) {
    wrap.appendChild(el('p', 'panel-empty', t('error.noContent')));
    return wrap;
  }
  // Walk tier by tier so each tier's checkpoint lands in its gate position.
  ((state.content.curriculum.tiers) || []).forEach((tier) => {
    ((tier && tier.modules) || []).forEach((id) => wrap.appendChild(ladderRow(id)));
    if (tier && tier.checkpoint && ((tier.modules) || []).length) {
      wrap.appendChild(checkpointRow(tier.checkpoint));
    }
  });
  return wrap;
}

function viewHome() {
  setView({ live: false });
  const wrap = el('div', 'view view-home');
  const banner = devBanner();
  if (banner) wrap.appendChild(banner);
  wrap.appendChild(homeHeader());
  wrap.appendChild(metricCards());
  wrap.appendChild(masterySection());
  wrap.appendChild(moduleLadder());
  mount.appendChild(wrap);
  if (needsOnboarding()) mount.appendChild(onboardingModal());
}

function viewMap() {
  setView({ live: false });
  const wrap = el('div', 'view view-map');
  const banner = devBanner();
  if (banner) wrap.appendChild(banner);
  wrap.appendChild(masterySection());
  mount.appendChild(wrap);
}

// ----------------------------------------------------------------------
// #/session — the daily flow
// ----------------------------------------------------------------------

function pointItemIds(pointId) {
  const out = [];
  state.index.byId.forEach((item, id) => {
    if (item.point === pointId && (state.db.fsrs || {})[id]) out.push(id);
  });
  const iso = now();
  return out.sort((a, b) => {
    const da = isDue(state.db.fsrs[a], iso) ? 0 : 1;
    const db2 = isDue(state.db.fsrs[b], iso) ? 0 : 1;
    return da - db2 || a.localeCompare(b);
  });
}

function pushItemStep(queue, id, phase, extra) {
  const item = itemById(id);
  if (!item) return; // content not loaded / not authored yet — skip silently
  queue.push({ kind: 'item', phase, item, ...(extra || {}) });
}

function buildSessionQueue(s) {
  const queue = [];
  (s.warmup || []).forEach((id) => pushItemStep(queue, id, 'warmup'));
  (s.review || []).forEach((id) => pushItemStep(queue, id, 'review'));
  if (s.newChunk) {
    const mod = state.content.modulesById[s.newChunk.moduleId];
    const lesson = (mod && mod.lesson) || [];
    for (let i = s.newChunk.from; i < s.newChunk.to && i < lesson.length; i += 1) {
      const entry = lesson[i];
      if (!entry) continue; // eslint-disable-line no-continue
      if (entry.kind === 'rule') {
        queue.push({
          kind: 'rule', phase: 'new', entry, entryIndex: i,
        });
      } else {
        (entry.itemIds || []).forEach((id) => pushItemStep(queue, id, 'new', {
          pretest: entry.kind === 'pretest',
        }));
      }
    }
  }
  (s.mix || []).forEach((id) => pushItemStep(queue, id, 'mix'));
  return queue;
}

function sessionRecap(summary, sessionRecord, view) {
  const wrap = el('section', 'card recap');
  const title = el('h2', 'recap-title', t('session.recapTitle'));
  wrap.appendChild(title);

  const stats = el('ul', 'recap-stats');
  const r = retentionOf(sessionRecord) || {};
  const rows = [
    [t('session.recapItems'), String(summary.answered)],
    // store's own `new` tally is authoritative (mode 'new' feeds it); the
    // engine's mirror is only a fallback while the A4 amendment lands.
    [t('session.recapNew'), String((sessionRecord && sessionRecord.new) || r.newCount || 0)],
    [t('home.sameDay'), sessionRecord && sessionRecord.sameDayAcc != null
      ? pctText(sessionRecord.sameDayAcc) : EM_DASH],
    [t('home.retention'), sessionRecord && sessionRecord.delayedAcc != null
      ? pctText(sessionRecord.delayedAcc) : EM_DASH],
  ];
  rows.forEach(([label, value]) => {
    const li = el('li', 'recap-stat');
    li.appendChild(el('span', 'recap-stat-label', label));
    li.appendChild(el('span', 'recap-stat-value mono', value));
    stats.appendChild(li);
  });
  wrap.appendChild(stats);

  wrap.appendChild(el('h3', 'recap-sub', t('session.recapMistakes')));
  if (!summary.wrong.length) {
    wrap.appendChild(el('p', 'recap-clean', t('session.recapClean')));
  } else {
    const list = el('ul', 'recap-mistakes');
    summary.wrong.forEach((w) => {
      const li = el('li', 'recap-mistake');
      li.appendChild(el('span', 'rm-given', w.given || t('feedback.noAnswer')));
      li.appendChild(el('span', 'rm-arrow', '→'));
      li.appendChild(el('span', 'rm-expected', expectedText(w.item, w.result)));
      list.appendChild(li);
    });
    wrap.appendChild(list);
  }

  wrap.appendChild(el('p', 'recap-tomorrow', t('session.tomorrow')));
  const home = el('a', 'btn recap-home', t('session.backHome'));
  home.href = '#/home';
  wrap.appendChild(home);

  view.on(() => {
    title.textContent = t('session.recapTitle');
  });
  return wrap;
}

/**
 * Advance the module's lessonIndex after a new chunk has been played, and
 * flip the module to 'examReady' once its lesson array is exhausted.
 */
function advanceLesson(newChunk) {
  if (!newChunk) return;
  const mod = state.content.modulesById[newChunk.moduleId];
  const total = ((mod && mod.lesson) || []).length;
  mutateModule(newChunk.moduleId, (m) => {
    m.lessonIndex = Math.max(m.lessonIndex || 0, newChunk.to);
    if (m.status === 'locked') m.status = 'active';
    if (total && m.lessonIndex >= total && m.status === 'active') m.status = 'examReady';
  });
}

// ----------------------------------------------------------------------
// Placement diagnostic (b11-m00)
//
// The placement module carries an EMPTY `lesson` and drives everything from
// `placement.sections` instead, so it can never be reached through the
// ordinary session flow (composeSession would build a zero-length chunk and
// the learner would land on "rien à réviser" forever). It therefore gets
// its own runner, below, reached from the module page.
//
// Its own `placement.note` defines the contract implemented here:
//   * sections run in `order`;
//   * a section scoring below `earlyStopBelow` stops the run, and every
//     later section is left unattempted — those points keep the cold prior;
//   * seeds[pointId] is a 0..1 WEIGHT applied to the measured score of the
//     section(s) that tested that point (NOT an absolute mastery value),
//     scaled by how much evidence the diagnostic gathers on that point.
// ----------------------------------------------------------------------

// Types no renderer/grader in this app supports (yet). `ctest` (multi-gap
// C-test passages, `spans:[{stub, answer, …}]`) used to live here — it had
// no items.js body and no grader.js branch, so it rendered as a single text
// box and always graded incorrect — but Task A10 gave it a proper renderer
// (items.js ctestBody) and grader branch (grader.js gradeCtest), so it is no
// longer skipped. The set stays in place, empty, as the escape hatch for
// whatever the next under-specified type turns out to be.
const UNSUPPORTED_TYPES = new Set([]);
let unsupportedWarned = false;

function isRenderableItem(item) {
  if (!item) return false;
  if (!UNSUPPORTED_TYPES.has(item.type)) return true;
  if (!unsupportedWarned) {
    unsupportedWarned = true;
    // eslint-disable-next-line no-console
    console.warn(
      `[engine] item type "${item.type}" has no renderer in items.js and no branch in `
      + 'grader.js; such items are skipped (see NEEDS_CONTEXT in task-A7-report.md).',
    );
  }
  return false;
}

function placementDef(mod) {
  const def = mod && mod.placement;
  return def && Array.isArray(def.sections) && def.sections.length ? def : null;
}

function isPlacementModule(moduleId) {
  const mod = state.content.modulesById[moduleId];
  return !!placementDef(mod) && !((mod.lesson || []).length);
}

/** seeds[point] × mean(score of the attempted sections testing that point). */
function seedMasteryFrom(def, results) {
  const byId = {};
  def.sections.forEach((sec) => { byId[sec.id] = sec; });
  const attempted = results.filter((r) => r.attempted && r.total > 0);
  const seeds = def.seeds || {};
  const out = {};
  Object.keys(seeds).forEach((point) => {
    const weight = Number(seeds[point]);
    if (!Number.isFinite(weight)) return;
    const relevant = attempted.filter((r) => (((byId[r.id] || {}).points) || []).includes(point));
    if (!relevant.length) return; // never measured → keep the cold prior
    const measured = relevant.reduce((acc, r) => acc + r.score, 0) / relevant.length;
    out[point] = +(weight * measured).toFixed(4);
  });
  return out;
}

function writePlacement(moduleId, def, results) {
  const iso = now();
  const seeded = seedMasteryFrom(def, results);
  store.mutate((db) => {
    Object.keys(seeded).forEach((point) => {
      const m = db.mastery[point] || (db.mastery[point] = {
        score: 0, evidence: 0, gapEvidence: false, history: [],
      });
      m.score = seeded[point];
      m.history.push({ date: iso, score: seeded[point], cause: 'placement' });
    });
    db.placement = { date: iso, sections: results, seededMastery: seeded };
  });
  mutateModule(moduleId, (m) => { m.status = 'passed'; });
  const order = moduleOrder(state.content.curriculum);
  const next = order[order.indexOf(moduleId) + 1];
  if (next) {
    mutateModule(next, (m) => { if (m.status === 'locked') m.status = 'active'; });
  }
}

async function viewSession(query) {
  const view = liveView();
  const wrap = el('div', 'view view-session');
  mount.appendChild(wrap);

  const banner = devBanner();
  if (banner) wrap.appendChild(banner);

  const pointFilter = query ? query.get('point') : null;
  const iso = now();

  let queue;
  let focusPoints = new Set();
  let newChunk = null;
  const ctl = { aborted: false, truncateToPhases: null };

  function reviewOnlyBanner() {
    const box = el('div', 'banner banner-offer');
    box.appendChild(elk('p', 'banner-body', 'session.reviewOnlyOffer'));
    const row = el('div', 'banner-actions');
    const accept = btnk('btn', 'session.reviewOnlyAccept');
    const dismiss = btnk('btn btn-secondary', 'session.reviewOnlyDismiss');
    accept.addEventListener('click', () => {
      ctl.truncateToPhases = ['warmup', 'review'];
      box.remove();
    });
    dismiss.addEventListener('click', () => box.remove());
    row.append(accept, dismiss);
    box.appendChild(row);
    return box;
  }

  if (pointFilter) {
    const heading = el('h1', 'session-title', tf('session.miniTitle', { point: pointLabel(pointFilter) }));
    wrap.appendChild(heading);
    view.on(() => {
      heading.textContent = tf('session.miniTitle', { point: pointLabel(pointFilter) });
    });
    queue = [];
    pointItemIds(pointFilter).slice(0, 12).forEach((id) => pushItemStep(queue, id, 'review'));
    focusPoints = new Set([pointFilter]);
  } else {
    const s = composeSession(state.db, state.content, iso);
    newChunk = s.newChunk;
    if (s.newChunk) {
      const mod = state.content.modulesById[s.newChunk.moduleId];
      focusPoints = new Set((mod && mod.grammarPoints) || []);
    }
    queue = buildSessionQueue(s);

    if (s.reentry) {
      const back = el('div', 'banner banner-warm');
      back.appendChild(elk('strong', 'banner-title', 'session.welcomeBack'));
      back.appendChild(elk('p', 'banner-body', 'session.welcomeBackBody'));
      wrap.appendChild(back);
      // composeSession already returns a review-only shape on re-entry
      // (no newChunk, empty mix) — nothing further to truncate.
    }
    if (s.suggestReviewOnly) {
      wrap.appendChild(reviewOnlyBanner());
    }
  }

  // An empty queue must NOT open a session: a zero-exercise record would
  // light up a régularité dot for a day on which nothing was studied.
  if (!queue.length) {
    wrap.appendChild(elk('p', 'panel-empty', 'session.empty'));
    const home = elk('a', 'btn', 'session.backHome');
    home.href = '#/home';
    wrap.appendChild(home);
    return;
  }

  const opened = store.startSession(iso);
  state.abort = abortController(ctl, true);

  const quit = btnk('btn btn-secondary session-quit', 'session.quit');
  quit.addEventListener('click', () => navigate('#/home'));

  const stage = el('div', 'runner-stage');
  wrap.append(stage, quit);

  const summary = await playQueue(stage, queue, { focusPoints }, view, ctl);
  if (ctl.aborted) return;

  // The new chunk only counts as read once the queue reached its end.
  if (newChunk && !ctl.truncateToPhases) advanceLesson(newChunk);

  state.abort = null;
  const record = store.endSession(now());
  clear(stage);
  quit.remove();
  stage.appendChild(sessionRecap(summary, record || opened, view));
}

// ----------------------------------------------------------------------
// #/module/<id>
// ----------------------------------------------------------------------

function lessonBrowser(moduleId, mod) {
  const st = moduleState(moduleId);
  const wrap = section('module.lessonList', 'lesson-panel');
  const list = el('ol', 'lesson-list');
  (mod.lesson || []).forEach((entry, i) => {
    const li = el('li', 'lesson-entry');
    const done = i < (st.lessonIndex || 0);
    const kindKey = entry.kind === 'rule' ? 'lesson.rule'
      : (entry.kind === 'pretest' ? 'lesson.pretest' : 'lesson.practice');
    const head = el('div', 'lesson-entry-head');
    head.appendChild(el('span', 'chip lesson-entry-kind', t(kindKey)));
    head.appendChild(el('span', 'lesson-entry-title', entry.titleFr || t(kindKey)));
    head.appendChild(el('span', `lesson-entry-state ${done ? 'is-done' : 'is-todo'}`,
      done ? t('module.entryDone') : t('module.entryTodo')));
    li.appendChild(head);

    if (entry.kind === 'rule') {
      const details = el('details', 'lesson-entry-details');
      const summary = el('summary', 'lesson-entry-summary', t('module.reopenRule'));
      details.appendChild(summary);
      details.appendChild(ruleCard(entry));
      li.appendChild(details);
    } else {
      li.appendChild(el('p', 'lesson-entry-meta', tf('module.itemCount', { n: (entry.itemIds || []).length })));
    }
    list.appendChild(li);
  });
  wrap.appendChild(list);
  return wrap;
}

function productionPanel(moduleId, mod) {
  const prod = mod.production;
  const wrap = section('prod.title', 'prod-panel');
  if (!prod) {
    wrap.appendChild(el('p', 'panel-empty', t('error.noContent')));
    return wrap;
  }
  const minWords = Number(prod.minWords) || 80;

  wrap.appendChild(el('p', 'prod-prompt', prod.promptFr || ''));
  if (prod.promptEn) wrap.appendChild(enSpan('p', 'prod-prompt-en', prod.promptEn));

  const label = el('label', 'prod-label', t('prod.textLabel'));
  const area = el('textarea', 'input prod-text');
  area.id = `prod-text-${moduleId}`;
  area.rows = 10;
  area.lang = 'fr';
  area.spellcheck = false;
  label.htmlFor = area.id;
  area.value = state.drafts[moduleId] || '';

  const count = el('p', 'prod-count mono');
  const rubricBox = el('div', 'prod-rubric');
  const rubricTitle = el('h3', 'prod-rubric-title', t('prod.rubric'));
  const rubricLock = el('p', 'prod-rubric-lock', tf('prod.rubricLocked', { min: minWords }));
  rubricBox.append(rubricTitle, rubricLock);

  const criteria = Array.isArray(prod.rubric) ? prod.rubric : [];
  const sliders = [];
  criteria.forEach((c, i) => {
    const row = el('div', 'rubric-row');
    const range = el('input', 'rubric-range');
    range.type = 'range';
    range.min = '0';
    range.max = String(c.points || 5);
    range.step = '1';
    range.value = '0';
    range.id = `rubric-${moduleId}-${i}`;
    const name = el('label', 'rubric-name', showEn() && c.criterionEn
      ? `${c.criterionFr} · ${c.criterionEn}` : (c.criterionFr || `#${i + 1}`));
    name.htmlFor = range.id;
    const out = el('span', 'rubric-value mono', `0/${c.points || 5}`);
    range.addEventListener('input', () => { out.textContent = `${range.value}/${c.points || 5}`; });
    row.append(name, range, out);
    rubricBox.appendChild(row);
    sliders.push(range);
  });

  const save = btn('btn prod-save', t('common.save'));
  const note = el('p', 'prod-claude-note', t('prod.claudeNote'));

  function wordsOf(text) {
    return String(text || '').trim().split(/\s+/).filter(Boolean).length;
  }

  function refresh() {
    const n = wordsOf(area.value);
    const ready = n >= minWords;
    count.textContent = tf('prod.words', { n, min: minWords });
    count.classList.toggle('prod-count-ok', ready);
    sliders.forEach((s) => { s.disabled = !ready; });
    save.disabled = !ready;
    rubricLock.classList.toggle('is-hidden', ready);
  }

  area.addEventListener('input', () => {
    state.drafts[moduleId] = area.value;
    refresh();
  });

  save.addEventListener('click', () => {
    const iso = now();
    const text = area.value;
    const selfRubric = sliders.map((s) => Number(s.value));
    store.mutate((db) => {
      if (!Array.isArray(db.writing)) db.writing = [];
      db.writing.push({
        date: iso, moduleId, text, selfRubric, claudeGrade: null,
      });
    });
    mutateModule(moduleId, (m) => { m.productionDone = true; });
    toast(t('prod.saved'), null, 'success');
    render();
  });

  wrap.append(label, area, count, rubricBox, save, note);
  refresh();
  return wrap;
}

function gatePanel(moduleId) {
  const gate = gateReport(moduleId);
  const wrap = section('gate.title', 'gate-panel');
  const list = el('ul', 'gate-list');

  function gateLine(ok, text) {
    const li = el('li', `gate-item ${ok ? 'gate-ok' : 'gate-todo'}`);
    li.appendChild(el('span', 'gate-mark', ok ? '✓' : '✗'));
    li.appendChild(el('span', 'gate-text', text));
    return li;
  }

  list.appendChild(gateLine(gate.items.ok, tf('gate.items', { done: gate.items.done, need: gate.items.need })));
  list.appendChild(gateLine(gate.types.ok, tf('gate.types', { done: gate.types.done, need: gate.types.need })));
  list.appendChild(gateLine(gate.production.ok, t('gate.production')));
  wrap.appendChild(list);

  const variants = examVariants(moduleId);
  if (!variants.length) {
    wrap.appendChild(el('p', 'panel-empty', t('exam.noVariant')));
    return wrap;
  }

  if (gate.ok) {
    const unlocked = unlockedVariantCount(moduleId);
    const row = el('div', 'gate-actions');
    variants.forEach((v, i) => {
      const letter = variantLetter(i);
      if (i < unlocked) {
        const go = el('a', `btn ${i === 0 ? '' : 'btn-secondary'}`.trim(), `${t('gate.takeExam')} — ${tf('exam.variant', { v: letter.toUpperCase() })}`);
        go.href = `#/exam/${moduleId}?variant=${letter}`;
        row.appendChild(go);
      } else {
        const locked = el('span', 'gate-locked', `${tf('exam.variant', { v: letter.toUpperCase() })} — ${t('exam.variantLocked')}`);
        row.appendChild(locked);
      }
    });
    wrap.appendChild(row);
  } else {
    wrap.appendChild(el('p', 'gate-missing', t('gate.missing')));
  }
  return wrap;
}

/** Run the diagnostic. No feedback: it measures, it does not teach. */
async function runPlacement(wrap, moduleId, mod, view, ctl) {
  const def = placementDef(mod);
  const sections = def.sections.slice().sort((a, b) => (a.order || 0) - (b.order || 0));
  const stage = el('div', 'runner-stage');
  wrap.appendChild(stage);

  const results = [];
  const answered = [];
  let stopped = false;

  for (let s = 0; s < sections.length; s += 1) {
    const sec = sections[s];
    const items = (sec.itemIds || []).map((id) => itemById(id)).filter(isRenderableItem);
    if (stopped || !items.length) {
      results.push({
        id: sec.id, level: sec.level || null, attempted: false, ok: 0, total: 0, score: null,
      });
      // eslint-disable-next-line no-continue
      continue;
    }

    // Every standalone item is one evidence unit (0 or 1 correct); a ctest
    // item's evidence is its GAPS, so each gap counts as its own unit —
    // "per-gap results feed the section score exactly like other items". A
    // single 10-gap passage therefore contributes 10 units, matching how
    // placement.note describes the evidence this diagnostic collects
    // ("standalone items ... plus C-test gaps tagged with it"). This only
    // changes what `ok`/`total`/`score` count *within* a section;
    // seedMasteryFrom() below still just reads the resulting `score` (and
    // `total > 0`), so it stays drop-in compatible unchanged.
    let ok = 0;
    let total = 0;
    for (let i = 0; i < items.length; i += 1) {
      if (ctl.aborted) return;
      clear(stage);
      const head = el('div', 'placement-head');
      head.appendChild(el('span', 'chip', `${sec.level || ''} · ${s + 1}/${sections.length}`.trim()));
      head.appendChild(el('span', 'placement-step mono', tf('session.step', { n: i + 1, total: items.length })));
      stage.appendChild(head);
      if (sec.titleFr) stage.appendChild(el('h2', 'placement-section', sec.titleFr));

      const card = el('div', 'exo-card card');
      stage.appendChild(card);
      const pending = renderItem(items[i], card, { mode: 'exam' });
      attachAudio(card, items[i], true);
      ctl.disposeCurrent = () => { if (pending.dispose) pending.dispose(); };
      // eslint-disable-next-line no-await-in-loop
      const answer = await pending;
      ctl.disposeCurrent = null;
      if (ctl.aborted) return;
      const result = grade(items[i], answer.response);
      // mode 'exam': a diagnostic measures, it must not schedule reviews.
      recordGraded(items[i], answer.response, result, answer.elapsedMs, 'exam');
      // Kept for the end-of-test correction. Nothing is shown until the whole
      // run is over — an explanation mid-test would coach the next answer.
      answered.push({
        item: items[i],
        response: answer.response,
        correct: result.verdict !== 'incorrect',
        sectionId: sec.id,
      });
      if (items[i].type === 'ctest' && result.perGap) {
        const gapIds = Object.keys(result.perGap);
        total += gapIds.length;
        ok += gapIds.filter((gid) => result.perGap[gid].verdict !== 'incorrect').length;
      } else {
        total += 1;
        if (result.verdict !== 'incorrect') ok += 1;
      }
    }

    const score = total ? ok / total : 0;
    results.push({
      id: sec.id, level: sec.level || null, attempted: true, ok, total, score: +score.toFixed(4),
    });
    if (score < (def.earlyStopBelow || 0)) stopped = true;
  }

  if (ctl.aborted) return;
  writePlacement(moduleId, def, results);
  state.abort = null;
  clear(stage);
  stage.appendChild(placementResults(def, results, view));
  if (answered.length) stage.appendChild(placementReview(answered));
}

/**
 * The end-of-test correction: every question, what he chose, and why that is
 * right or wrong.
 *
 * Asked for directly by the remote learner (2026-08-30). The diagnostic is
 * deliberately silent WHILE it runs — placement.note is explicit that it
 * measures rather than teaches, and an explanation shown between questions
 * would coach the very next answer — but once the run is over there is nothing
 * left to contaminate, and a test that never explains itself teaches nothing at
 * all. Wrong answers open by default; correct ones stay collapsed so the list
 * is skimmable on a phone.
 */
function placementReview(answered) {
  const wrap = el('section', 'card placement-review');
  wrap.appendChild(elk('h2', 'recap-title', 'placement.reviewTitle'));
  wrap.appendChild(elk('p', 'placement-lead', 'placement.reviewIntro'));

  const okCount = answered.filter((a) => a.correct).length;
  wrap.appendChild(el('p', 'pr-score mono', tf('placement.reviewScore', {
    ok: okCount,
    total: answered.length,
    pct: pctText(answered.length ? okCount / answered.length : 0),
  })));

  const list = el('ol', 'pr-list');
  answered.forEach((a, i) => {
    const { item } = a;
    const fb = item.feedback || {};
    const li = el('li', `pr-row ${a.correct ? 'pr-right' : 'pr-wrong'}`);

    const head = el('div', 'pr-head');
    head.appendChild(el('span', 'pr-num mono', String(i + 1).padStart(2, '0')));
    head.appendChild(el('span', `chip pr-verdict ${a.correct ? 'pr-chip-ok' : 'pr-chip-no'}`,
      t(a.correct ? 'placement.reviewRight' : 'placement.reviewWrong')));
    if (item.point) head.appendChild(el('span', 'pr-point', pointLabel(item.point)));
    li.appendChild(head);

    if (item.promptFr) li.appendChild(el('p', 'pr-prompt', item.promptFr));

    const given = describeAnswer(item, a.response);
    const expected = item.correctOption
      ? optionText(item, item.correctOption)
      : describeAnswer(item, item.answer);

    const ans = el('p', 'pr-answers');
    ans.appendChild(el('span', 'pr-label', t('placement.reviewYour')));
    ans.appendChild(el('span', `pr-given ${a.correct ? 'pr-ok' : 'pr-no'}`,
      given || t('feedback.noAnswer')));
    if (!a.correct && expected) {
      ans.appendChild(el('span', 'pr-label', t('placement.reviewCorrect')));
      ans.appendChild(el('span', 'pr-expected', expected));
    }
    li.appendChild(ans);

    const box = el('details', 'pr-why');
    if (!a.correct) box.open = true; // the ones he missed are the ones to read
    box.appendChild(el('summary', 'pr-why-summary', t('placement.reviewWhy')));
    const body = el('div', 'pr-why-body');
    box.appendChild(body);

    if (fb.tagFr) body.appendChild(el('p', 'pr-tag', fb.tagFr));
    if (fb.tagEn) body.appendChild(el('p', 'pr-tag-en', fb.tagEn));
    if (fb.whyFr) {
      const q = el('p', 'pr-text');
      q.append(el('b', 'pr-lang', 'FR'), ` — ${fb.whyFr}`);
      body.appendChild(q);
    }
    if (fb.whyEn) {
      const q = el('p', 'pr-text');
      q.append(el('b', 'pr-lang', 'EN'), ` — ${fb.whyEn}`);
      body.appendChild(q);
    }

    // Why HIS option specifically fails — the most useful line on the page,
    // and the reason every distractor is required to carry an optionWhy.
    const chosen = a.response && typeof a.response === 'object' ? a.response.optionId : null;
    const why = !a.correct && chosen && fb.optionWhy ? fb.optionWhy[chosen] : null;
    if (why && (why.fr || why.en)) {
      body.appendChild(el('p', 'pr-yours-label', t('placement.reviewWhyYours')));
      if (why.fr) {
        const q = el('p', 'pr-yours');
        q.append(el('b', 'pr-lang', 'FR'), ` — ${why.fr}`);
        body.appendChild(q);
      }
      if (why.en) {
        const q = el('p', 'pr-yours');
        q.append(el('b', 'pr-lang', 'EN'), ` — ${why.en}`);
        body.appendChild(q);
      }
    }
    if (!body.children.length) body.appendChild(elk('p', 'pr-none', 'journal.noExplanation'));

    li.appendChild(box);
    list.appendChild(li);
  });
  wrap.appendChild(list);
  return wrap;
}

function placementResults(def, results, view) {
  const wrap = el('section', 'card placement-results');
  const title = elk('h2', 'recap-title', 'placement.doneTitle');
  wrap.appendChild(title);
  wrap.appendChild(elk('p', 'placement-lead', 'placement.doneBody'));

  const list = el('ul', 'placement-list');
  const byId = {};
  def.sections.forEach((sec) => { byId[sec.id] = sec; });
  results.forEach((r) => {
    const sec = byId[r.id] || {};
    const li = el('li', 'placement-row');
    li.appendChild(el('span', 'placement-row-title', sec.titleFr || r.id));
    li.appendChild(el('span', 'chip', r.level || ''));
    li.appendChild(el('span', 'placement-row-score mono', r.attempted
      ? `${r.ok}/${r.total} · ${pctText(r.score)}`
      : t('placement.notReached')));
    list.appendChild(li);
  });
  wrap.appendChild(list);

  const seeded = (state.db.placement && state.db.placement.seededMastery) || {};
  const points = Object.keys(seeded);
  if (points.length) {
    wrap.appendChild(elk('h3', 'recap-sub', 'placement.seeded'));
    const grid = el('ul', 'placement-seeds');
    points.forEach((p) => {
      const li = el('li');
      li.appendChild(el('span', 'placement-seed-label', pointLabel(p)));
      li.appendChild(el('span', 'placement-seed-value mono', pctText(seeded[p])));
      grid.appendChild(li);
    });
    wrap.appendChild(grid);
  }

  const go = elk('a', 'btn', 'placement.startLearning');
  go.href = '#/home';
  wrap.appendChild(go);
  void view;
  return wrap;
}

function placementPanel(moduleId, mod, view) {
  const def = placementDef(mod);
  const wrap = section('placement.title', 'placement-panel');

  if (state.db.placement) {
    wrap.appendChild(placementResults(def, state.db.placement.sections || [], view));
    return wrap;
  }

  wrap.appendChild(el('p', 'panel-intro', t('placement.intro')));
  const list = el('ol', 'placement-preview');
  def.sections.slice().sort((a, b) => (a.order || 0) - (b.order || 0)).forEach((sec) => {
    const li = el('li', 'placement-preview-row');
    li.appendChild(el('span', 'chip', sec.level || ''));
    li.appendChild(el('span', 'placement-row-title', sec.titleFr || sec.id));
    list.appendChild(li);
  });
  wrap.appendChild(list);
  wrap.appendChild(el('p', 'panel-intro', t('placement.noFeedback')));

  const start = btnk('btn placement-start', 'placement.start');
  wrap.appendChild(start);
  start.addEventListener('click', () => {
    const host = mount.querySelector('.view-module');
    if (!host) return;
    clear(host);
    const ctl = { aborted: false };
    state.abort = abortController(ctl, false);
    host.appendChild(elk('h1', 'module-title', 'placement.title'));
    runPlacement(host, moduleId, mod, view, ctl);
  });
  return wrap;
}

function viewModule(moduleId) {
  // The placement module hosts a runner inside this view, so its DOM has to
  // survive a language toggle — hence a live view for that one case.
  const isPlacement = !!moduleId && !!state.content.modulesById[moduleId] && isPlacementModule(moduleId);
  const view = isPlacement ? liveView() : null;
  if (!isPlacement) setView({ live: false });

  const wrap = el('div', 'view view-module');
  mount.appendChild(wrap);
  const banner = devBanner();
  if (banner) wrap.appendChild(banner);
  wrap.appendChild(backLink('#/home', 'session.backHome'));

  if (!moduleId) {
    wrap.appendChild(errorCard(t('error.unknownModule'), false));
    return;
  }
  const mod = state.content.modulesById[moduleId];
  if (!mod) {
    wrap.appendChild(errorCard(modulePath(state.content.curriculum, moduleId), true));
    return;
  }

  if (isPlacement) {
    wrap.appendChild(el('h1', 'module-title', moduleTitle(moduleId)));
    wrap.appendChild(placementPanel(moduleId, mod, view));
    return;
  }

  wrap.appendChild(el('h1', 'module-title', moduleTitle(moduleId)));
  if (mod.canDoFr) {
    const can = el('p', 'module-cando');
    can.appendChild(el('span', 'module-cando-kicker', t('module.canDo')));
    can.appendChild(document.createTextNode(` ${mod.canDoFr}`));
    wrap.appendChild(can);
    if (mod.canDoEn) wrap.appendChild(enSpan('p', 'module-cando-en', mod.canDoEn));
  }

  wrap.appendChild(lessonBrowser(moduleId, mod));
  wrap.appendChild(productionPanel(moduleId, mod));
  wrap.appendChild(gatePanel(moduleId));

  const pending = remediationsFor(moduleId).filter((r) => !r.done);
  if (pending.length) {
    const go = el('a', 'btn rem-cta', t('rem.start'));
    go.href = `#/rem/${pending[0].id}`;
    wrap.appendChild(go);
  }
}

// ----------------------------------------------------------------------
// Exam runner (module exams + tier checkpoint)
// ----------------------------------------------------------------------

// items.js does not export its token/column derivation, so these two mirror
// `reorderTokens()` and `matchColumns()` exactly. Kept local on purpose:
// items.js is shared with A10's ctest work and this fix must not widen its
// surface. If items.js ever exports them, delete these two.
function normOpt(o) {
  return typeof o === 'string' ? { id: o, textFr: o } : o;
}

function reorderTokenList(item) {
  if (Array.isArray(item.options) && item.options.length) {
    return item.options.map(normOpt).map((o) => ({ id: o.id, text: o.textFr || o.id }));
  }
  return (item.order || []).map((id) => ({ id, text: id }));
}

function matchColumnsOf(item) {
  const byId = new Map();
  (item.options || []).map(normOpt).forEach((o) => byId.set(o.id, o));
  let left = item.left;
  let right = item.right;
  if (!Array.isArray(left) || !Array.isArray(right)) {
    const pairs = item.pairs || {};
    left = Object.keys(pairs).map((id) => byId.get(id) || { id, textFr: id });
    right = Object.values(pairs).map((id) => byId.get(id) || { id, textFr: id });
  }
  return { left: left.map(normOpt), right: right.map(normOpt) };
}

/**
 * Re-apply a saved reorder answer by driving items.js's own swap gesture.
 * The chips carry no id in the DOM, so the current order is recovered by
 * consuming the token list by text (duplicate texts are interchangeable on
 * screen). items.js rebuilds the whole row on every click, so the buttons
 * are re-queried after each swap.
 */
function restoreReorder(host, item, savedOrder) {
  const target = Array.isArray(savedOrder) ? savedOrder.slice() : [];
  const tokens = reorderTokenList(item);
  if (!target.length || target.length !== tokens.length) return false;

  const readCurrent = () => {
    const pool = tokens.slice();
    return Array.from(host.querySelectorAll('.chip-tok')).map((b) => {
      const k = pool.findIndex((tk) => tk.text === b.textContent);
      return k >= 0 ? pool.splice(k, 1)[0].id : null;
    });
  };

  const current = readCurrent();
  if (current.length !== target.length || current.some((x) => x === null)) return false;

  for (let i = 0; i < target.length; i += 1) {
    if (current[i] === target[i]) continue; // eslint-disable-line no-continue
    const j = current.indexOf(target[i], i + 1);
    if (j < 0) return false;
    const btns = host.querySelectorAll('.chip-tok');
    if (!btns[i] || !btns[j]) return false;
    btns[i].click(); // select
    btns[j].click(); // swap with the selection
    const tmp = current[i];
    current[i] = current[j];
    current[j] = tmp;
  }
  return true;
}

/** Re-apply saved pairs by clicking left-then-right, as the learner would. */
function restoreMatch(host, item, savedPairs) {
  const pairs = savedPairs || {};
  const keys = Object.keys(pairs);
  if (!keys.length) return false;
  const cols = host.querySelectorAll('.match-col');
  if (cols.length < 2) return false;
  const leftBtns = cols[0].querySelectorAll('.match-item');
  const rightBtns = cols[1].querySelectorAll('.match-item');
  const { left, right } = matchColumnsOf(item);

  let ok = true;
  keys.forEach((leftId) => {
    const li = left.findIndex((o) => o.id === leftId);
    const ri = right.findIndex((o) => o.id === pairs[leftId]);
    if (li < 0 || ri < 0 || !leftBtns[li] || !rightBtns[ri]) {
      ok = false;
      return;
    }
    leftBtns[li].click();
    rightBtns[ri].click();
  });
  return ok;
}

/**
 * Restore a saved exam answer into a freshly rendered item, so back/forward
 * navigation before submitting leaves answers editable. Every response shape
 * items.js can produce is covered: string, option, errorCorrect, reorder and
 * match. Returns true when the UI now reflects the saved answer.
 *
 * Fix round 1 (A7 review, Important #2): reorder previously fell through and
 * re-rendered SCRAMBLED, so a "let me confirm" re-submit overwrote a correct
 * answer with the scrambled default. The caller additionally refuses to
 * overwrite a saved answer that the learner never touched, which makes that
 * corruption impossible for any type, restorable or not.
 */
function restoreAnswer(host, item, response) {
  if (response === undefined) return false;
  if (typeof response === 'string') {
    const input = host.querySelector('.exo-input');
    if (!input) return false;
    input.value = response;
    input.dispatchEvent(new Event('input', { bubbles: true }));
    return true;
  }
  if (!response || typeof response !== 'object') return false;

  if (response.optionId !== undefined && response.optionId !== null) {
    const options = (item.options || []).map((o) => (typeof o === 'string' ? o : o.id));
    const i = options.indexOf(response.optionId);
    const buttons = host.querySelectorAll('.opt');
    if (i < 0 || !buttons[i]) return false;
    buttons[i].click();
    return true;
  }
  if (Array.isArray(response.order)) return restoreReorder(host, item, response.order);
  if (response.pairs) return restoreMatch(host, item, response.pairs);
  if (response.fix !== undefined) {
    const spans = host.querySelectorAll('.span-tok');
    if (response.span != null && spans[response.span]) spans[response.span].click();
    const input = host.querySelector('.exo-input');
    if (!input) return false;
    input.value = response.fix || '';
    return true;
  }
  return false;
}

function examScore(items, answers) {
  const perPoint = {};
  const results = items.map((item, i) => {
    const result = grade(item, answers[i] === undefined ? '' : answers[i]);
    const ok = result.verdict !== 'incorrect';
    const point = item.point || 'autre';
    if (!perPoint[point]) perPoint[point] = { ok: 0, total: 0 };
    perPoint[point].total += 1;
    if (ok) perPoint[point].ok += 1;
    return { item, result, ok, response: answers[i] };
  });
  const correct = results.filter((r) => r.ok).length;
  return { results, perPoint, score: items.length ? correct / items.length : 0 };
}

function ruleIndexesForPoints(mod, points) {
  const lesson = (mod && mod.lesson) || [];
  const wanted = new Set(points);
  const hits = new Set();
  let lastRule = -1;
  lesson.forEach((entry, i) => {
    if (entry.kind === 'rule') {
      lastRule = i;
      return;
    }
    // Rule cards carry no `point` of their own, so a rule "covers" the
    // points practised by the entries that follow it up to the next rule.
    const covers = (entry.itemIds || []).some((id) => {
      const item = itemById(id);
      return item && wanted.has(item.point);
    });
    if (covers && lastRule >= 0) hits.add(lastRule);
  });
  return Array.from(hits).sort((a, b) => a - b);
}

function buildRemediation(moduleId, perPoint) {
  const mod = state.content.modulesById[moduleId];
  let failed = Object.keys(perPoint).filter((p) => {
    const s = perPoint[p];
    return s.total > 0 && (s.ok / s.total) < REMEDIATION_FAIL_THRESHOLD;
  });
  // A module can fail overall while every individual point sits above the
  // per-point threshold; in that case revisit everything the exam touched.
  if (!failed.length) failed = Object.keys(perPoint);

  const examIds = new Set();
  examVariants(moduleId).forEach((v) => (v.itemIds || []).forEach((id) => examIds.add(id)));

  const pool = ((mod && mod.items) || []).filter((it) => failed.includes(it.point) && !examIds.has(it.id));
  const unseen = pool.filter((it) => !((state.db.fsrs || {})[it.id]));
  const seen = pool.filter((it) => (state.db.fsrs || {})[it.id]);
  const itemIds = unseen.concat(seen).slice(0, REMEDIATION_MAX_ITEMS).map((it) => it.id);

  const seq = String((state.db.remediation || []).length + 1).padStart(3, '0');
  return {
    id: `rem-${seq}`,
    forModule: moduleId,
    points: failed,
    itemIds,
    ruleRefs: ruleIndexesForPoints(mod, failed),
    generated: now(),
    done: false,
  };
}

function examResultsScreen(hostWrap, ctx, scored, view) {
  const {
    moduleId, letter, isCheckpoint, passMark,
  } = ctx;
  clear(hostWrap);

  const passed = scored.score >= passMark;
  const wrap = el('section', 'card exam-results');
  const head = el('div', 'exam-results-head');
  head.appendChild(el('span', 'metric-kicker', t('exam.scoreLabel')));
  head.appendChild(el('p', 'metric-value mono', pctText(scored.score)));
  head.appendChild(el('span', 'exam-passmark mono', tf('exam.passMark', { p: Math.round(passMark * 100) })));
  const verdict = el('p', `exam-verdict ${passed ? 'exam-pass' : 'exam-fail'}`,
    passed ? t('exam.passed') : t('exam.failed'));
  head.appendChild(verdict);
  wrap.appendChild(head);
  const lineKey = isCheckpoint
    ? (passed ? 'exam.checkpointPassLine' : 'exam.checkpointFailLine')
    : (passed ? 'exam.passLine' : 'exam.failLine');
  wrap.appendChild(el('p', 'exam-verdict-line', t(lineKey)));

  // Per-point breakdown.
  wrap.appendChild(el('h3', 'exam-sub', t('exam.breakdown')));
  const table = el('table', 'exam-table');
  const thead = el('thead');
  const hr = el('tr');
  hr.appendChild(el('th', null, t('exam.colPoint')));
  hr.appendChild(el('th', null, t('exam.colScore')));
  thead.appendChild(hr);
  const tbody = el('tbody');
  Object.keys(scored.perPoint).forEach((point) => {
    const s = scored.perPoint[point];
    const tr = el('tr');
    tr.appendChild(el('td', null, pointLabel(point)));
    tr.appendChild(el('td', 'mono', `${s.ok}/${s.total} · ${pctText(s.ok / s.total)}`));
    tbody.appendChild(tr);
  });
  table.append(thead, tbody);
  const scroller = el('div', 'table-scroll');
  scroller.appendChild(table);
  wrap.appendChild(scroller);

  // Every wrong item gets its full mistake card, expanded.
  const wrong = scored.results.filter((r) => !r.ok);
  if (wrong.length) {
    wrap.appendChild(el('h3', 'exam-sub', t('exam.mistakes')));
    const list = el('div', 'exam-mistakes');
    wrong.forEach((r) => {
      const block = el('div', 'exam-mistake');
      const stem = el('p', 'exam-mistake-stem', r.item.promptFr || r.item.instructionFr || r.item.id);
      block.appendChild(stem);
      const host = feedbackHost(true);
      block.appendChild(host);
      // Not awaited: each card gates its own Continuer independently.
      showFeedback(r.item, { ...r.result, given: r.response }, host);
      list.appendChild(block);
    });
    wrap.appendChild(list);
  }

  const actions = el('div', 'exam-result-actions');
  if (isCheckpoint) {
    // A failed checkpoint has no single module to remediate, so the learner
    // is pointed at their weakest points and the next variant opens.
    if (!passed) {
      const weak = el('a', 'btn', t('exam.reviewWeak'));
      weak.href = '#/map';
      actions.appendChild(weak);
      const nextIndex = unlockedCheckpointVariants(ctx.checkpointId, { variants: new Array(ctx.variantCount || 0) }) - 1;
      if (ctx.variantCount > 1 && nextIndex > 0) {
        const other = el('a', 'btn btn-secondary', t('exam.otherVariant'));
        other.href = `#/exam/${ctx.checkpointId}?variant=${variantLetter(nextIndex)}`;
        actions.appendChild(other);
      }
    }
    const home = el('a', `btn${passed ? '' : ' btn-secondary'}`, t('session.backHome'));
    home.href = '#/home';
    actions.appendChild(home);
  } else if (passed) {
    const back = el('a', 'btn', t('exam.backModule'));
    back.href = `#/module/${moduleId}`;
    actions.appendChild(back);
    const home = el('a', 'btn btn-secondary', t('session.backHome'));
    home.href = '#/home';
    actions.appendChild(home);
  } else {
    const rem = ctx.remediationId;
    const go = el('a', 'btn', t('rem.start'));
    go.href = rem ? `#/rem/${rem}` : `#/module/${moduleId}`;
    actions.appendChild(go);
    const back = el('a', 'btn btn-secondary', t('exam.backModule'));
    back.href = `#/module/${moduleId}`;
    actions.appendChild(back);
  }
  wrap.appendChild(actions);
  hostWrap.appendChild(wrap);

  view.on(() => { verdict.textContent = passed ? t('exam.passed') : t('exam.failed'); });
  void letter;
}

function submitExam(hostWrap, ctx, items, answers, view) {
  const scored = examScore(items, answers);
  const iso = now();

  scored.results.forEach((r) => {
    store.recordAnswer({
      itemId: r.item.id,
      point: r.item.point,
      kind: r.item.kind || 'grammar',
      result: r.result,
      elapsedMs: 0,
      mode: 'exam',
      nowIso: iso,
    });
    if (!r.ok) {
      store.recordMistake({
        itemId: r.item.id,
        given: describeAnswer(r.item, r.response),
        expected: expectedText(r.item, r.result),
        errorClass: (r.item.feedback && r.item.feedback.errorClass) || 'autre',
        point: r.item.point,
        matchLabel: r.result.label,
        nowIso: iso,
      });
    }
  });

  const passMark = ctx.passMark;
  const passed = scored.score >= passMark;

  if (!ctx.isCheckpoint) {
    mutateModule(ctx.moduleId, (m) => {
      if (!Array.isArray(m.examAttempts)) m.examAttempts = [];
      m.examAttempts.push({ variant: ctx.letter, score: +scored.score.toFixed(4), date: iso });
      if (passed) m.status = 'passed';
    });
    if (passed) {
      const order = moduleOrder(state.content.curriculum);
      const i = order.indexOf(ctx.moduleId);
      const nextId = i >= 0 ? order[i + 1] : null;
      if (nextId) {
        mutateModule(nextId, (m) => {
          if (m.status === 'locked') m.status = 'active';
        });
      }
    } else {
      const rem = buildRemediation(ctx.moduleId, scored.perPoint);
      store.mutate((db) => {
        if (!Array.isArray(db.remediation)) db.remediation = [];
        db.remediation.push(rem);
      });
      ctx.remediationId = rem.id;
    }
  } else if (ctx.checkpointId) {
    // The checkpoint keeps its attempt log in db.modules under its own id.
    // It is never listed in any tier's `modules`, so nothing that walks the
    // curriculum (session.js's composer included) can mistake it for one.
    mutateModule(ctx.checkpointId, (m) => {
      if (!Array.isArray(m.examAttempts)) m.examAttempts = [];
      m.examAttempts.push({
        variant: ctx.letter, score: +scored.score.toFixed(4), date: iso, passed,
      });
      if (passed) m.status = 'passed';
    });
  }

  examResultsScreen(hostWrap, ctx, scored, view);
}

function runExam(wrap, ctx, items, view) {
  const answers = new Array(items.length).fill(undefined);
  let current = 0;
  let submitted = false;
  let stopRelabel = null; // unsubscribes the current item's button relabel
  let livePending = null; // the render currently on screen, for disposal

  function disposeLive() {
    if (livePending && typeof livePending.dispose === 'function') livePending.dispose();
    livePending = null;
    // The relabel subscriber closes over the current card's button, so it has
    // to go whenever that render does — otherwise navigating away leaves it in
    // i18n's listener Set holding a detached node for the rest of the session.
    if (stopRelabel) {
      stopRelabel();
      stopRelabel = null;
    }
  }

  const head = el('div', 'exam-head');
  const counter = el('p', 'exam-counter mono');
  const dots = el('div', 'exam-dots');
  head.append(counter, dots);
  const clock = el('span', 'exam-clock mono');
  clock.classList.add('is-hidden');
  head.appendChild(clock);
  const timeBanner = el('p', 'banner banner-warn');
  timeBanner.classList.add('is-hidden');
  wrap.append(head, timeBanner);

  wrap.appendChild(el('p', 'exam-note', t('exam.noFeedbackNote')));

  const board = el('div', 'exam-board');
  const nav = el('div', 'exam-nav');
  const prev = btn('btn btn-secondary', t('exam.prev'));
  const next = btn('btn btn-secondary', t('exam.next'));
  const submit = btn('btn exam-submit', t('exam.submit'));
  const unanswered = el('span', 'exam-unanswered');
  nav.append(prev, next, submit, unanswered);
  wrap.append(board, nav);

  function refreshChrome() {
    counter.textContent = tf('exam.question', { n: current + 1, total: items.length });
    prev.disabled = current === 0;
    next.disabled = current >= items.length - 1;
    const missing = answers.filter((a) => a === undefined).length;
    unanswered.textContent = missing ? tf('exam.unanswered', { n: missing }) : '';
    clear(dots);
    items.forEach((_, i) => {
      const d = btn(`exam-dot${answers[i] !== undefined ? ' exam-dot-on' : ''}${i === current ? ' exam-dot-here' : ''}`, String(i + 1));
      d.setAttribute('aria-label', tf('exam.question', { n: i + 1, total: items.length }));
      d.addEventListener('click', () => { current = i; drawItem(); });
      dots.appendChild(d);
    });
  }

  function drawItem() {
    if (submitted) return;
    // The render we are about to replace will never settle — drop its i18n
    // subscription now instead of leaking it (A7 review, Important #3).
    disposeLive();
    clear(board);
    const item = items[current];
    const index = current; // pin: `current` may move before this render settles
    const card = el('div', 'exo-card card');
    board.appendChild(card);
    const pending = renderItem(item, card, { mode: 'exam' });
    livePending = pending;
    attachAudio(card, item, true);

    // items.js labels its submit button « Vérifier », which in an exam
    // would promise a correction that never comes. Relabel it, and keep it
    // relabelled across language changes (this subscription is registered
    // after items.js's own, so it wins).
    const check = card.querySelector('.exo-check');
    const relabel = () => { if (check) check.textContent = t('common.save'); };
    relabel();
    if (stopRelabel) stopRelabel();
    stopRelabel = onChange(relabel);

    const hadAnswer = answers[index] !== undefined;
    if (hadAnswer) {
      restoreAnswer(card, item, answers[index]);
      const saved = el('p', 'exam-saved mono',
        `${t('exam.savedAnswer')} : ${describeAnswer(item, answers[index]) || t('feedback.noAnswer')}`);
      card.insertBefore(saved, card.firstChild);
    }

    // Touch tracking is armed AFTER the restore, so the synthetic clicks and
    // input events restoreAnswer() dispatches do not count as the learner
    // touching the item.
    let touched = false;
    const markTouched = () => { touched = true; };
    card.addEventListener('input', markTouched);
    card.addEventListener('click', markTouched);

    pending.then((answer) => {
      if (livePending === pending) livePending = null;
      if (submitted) return;
      // A re-submit of an untouched restored item must never overwrite the
      // saved answer with whatever default the renderer happened to show
      // (a reorder re-renders scrambled by design). Silent corruption of a
      // correct answer was the reported defect.
      if (!(hadAnswer && !touched)) answers[index] = answer.response;
      if (index < items.length - 1) {
        current = index + 1;
        drawItem();
      } else {
        refreshChrome();
        submit.focus({ preventScroll: true });
      }
    });
    refreshChrome();
  }

  prev.addEventListener('click', () => { if (current > 0) { current -= 1; drawItem(); } });
  next.addEventListener('click', () => { if (current < items.length - 1) { current += 1; drawItem(); } });

  function doSubmit() {
    if (submitted) return;
    submitted = true;
    disposeLive();
    if (stopRelabel) {
      stopRelabel();
      stopRelabel = null;
    }
    if (ctx.stopTimer) ctx.stopTimer();
    submitExam(wrap, ctx, items, answers, view);
  }
  submit.addEventListener('click', doSubmit);
  ctx.forceSubmit = doSubmit;
  ctx.disposeLive = disposeLive; // called by the view's teardown hook

  view.on(() => {
    prev.textContent = t('exam.prev');
    next.textContent = t('exam.next');
    submit.textContent = t('exam.submit');
    if (!submitted) refreshChrome();
  });

  // Countdown (checkpoint only): soft-submit at 0 with a 60 s grace.
  if (ctx.durationMin) {
    clock.classList.remove('is-hidden');
    const endsAt = new Date(now()).getTime() + ctx.durationMin * 60000;
    let grace = null;
    const tick = () => {
      const left = (endsAt - new Date(now()).getTime()) / 1000;
      if (left > 0) {
        clock.textContent = `${t('exam.timeLeft')} ${formatClock(left)}`;
        return;
      }
      if (grace === null) grace = GRACE_SECONDS;
      else grace -= 1;
      clock.textContent = `${t('exam.timeLeft')} 0:00`;
      timeBanner.classList.remove('is-hidden');
      timeBanner.textContent = tf('exam.timeUp', { n: Math.max(0, grace) });
      if (grace <= 0) doSubmit();
    };
    const timer = setInterval(tick, 1000);
    tick();
    ctx.stopTimer = () => clearInterval(timer);
  }

  drawItem();
}

// ----------------------------------------------------------------------
// Tier checkpoint
//
// Fix round 1 (A7 review, Important #1). checkpoint-b11.json declares its 68
// items inline across three `sections` AND a `variants` array of two disjoint
// 34-item sittings, plus its own `passMark` and `durationMin`. The first
// implementation flattened every section into one 68-question exam and
// ignored both `variants` and `passMark`. It now runs exactly ONE variant per
// attempt, honours the file's own pass mark, and is reachable from the ladder.
// ----------------------------------------------------------------------

function tierOfCheckpoint(id) {
  const tiers = (state.content.curriculum.tiers) || [];
  return tiers.find((tier) => tier && tier.checkpoint === id) || null;
}

function checkpointDefFor(id) {
  return !!tierOfCheckpoint(id);
}

/** Modules of the tier this checkpoint closes, and how many are passed. */
function checkpointGate(id) {
  const tier = tierOfCheckpoint(id);
  const ids = ((tier && tier.modules) || []).filter((mid) => state.content.modulesById[mid]);
  const done = ids.filter((mid) => moduleState(mid).status === 'passed').length;
  return { ids, done, total: ids.length, ok: ids.length > 0 && done === ids.length };
}

/**
 * Variant n opens after n failed attempts — the module-exam rhythm without
 * the remediation module in between (a tier checkpoint has no single module
 * to remediate; the learner is pointed at their weakest points instead).
 */
function unlockedCheckpointVariants(id, def) {
  const variants = (def && def.variants) || [];
  const attempts = (moduleState(id).examAttempts) || [];
  const failed = attempts.filter((a) => !a.passed).length;
  return Math.min(variants.length || 1, 1 + failed);
}

async function runCheckpoint(wrap, id, variantParam, view) {
  const url = `content/exams/${id}.json`;
  let def;
  try {
    def = await loadJson(url);
  } catch (err) {
    if (wrap.isConnected) wrap.appendChild(errorCard(url, true));
    return;
  }
  // The learner may have navigated away while the file was loading; the
  // countdown below must never be started against a dead view.
  if (!wrap.isConnected) return;

  const title = el('h1', 'exam-title', def.titleFr || t('exam.checkpointTitle'));
  wrap.appendChild(title);
  if (def.titleEn) wrap.appendChild(enSpan('p', 'exam-title-en', def.titleEn));

  // Tier gate: every module the checkpoint covers must be passed first.
  const gate = checkpointGate(id);
  if (!gate.ok) {
    wrap.appendChild(el('p', 'banner banner-warn', t('exam.checkpointLocked')));
    wrap.appendChild(el('p', 'gate-missing', tf('exam.checkpointGate', { done: gate.done, total: gate.total })));
    return;
  }

  // Every item the file declares, by id — variants reference these.
  const pool = new Map();
  ((def.sections) || []).forEach((sec) => {
    ((sec && sec.items) || []).forEach((item) => {
      if (item && item.id) pool.set(item.id, item);
    });
  });
  const resolve = (iid) => pool.get(iid) || itemById(iid);

  const variants = (def.variants) || [];
  let items;
  let letter = null;
  let index = 0;

  if (variants.length) {
    const wanted = String(variantParam || 'a').toLowerCase();
    index = variants.findIndex((v) => String(v.id).toLowerCase() === wanted);
    if (index < 0) {
      const byLetter = wanted.charCodeAt(0) - 97;
      index = (byLetter >= 0 && byLetter < variants.length) ? byLetter : 0;
    }
    const unlocked = unlockedCheckpointVariants(id, def);
    if (index >= unlocked) {
      // Not `exam.variantLocked` — that one promises a « révision ciblée »,
      // and a tier checkpoint has no remediation module to run.
      wrap.appendChild(el('p', 'banner banner-warn', t('exam.checkpointVariantLocked')));
      return;
    }
    letter = String(variants[index].id || variantLetter(index)).toLowerCase();
    items = (variants[index].itemIds || []).map(resolve).filter(Boolean);
    const sub = el('p', 'exam-sub-title', tf('exam.variant', { v: letter.toUpperCase() }));
    wrap.appendChild(sub);
    view.on(() => { sub.textContent = tf('exam.variant', { v: letter.toUpperCase() }); });
  } else {
    // No variants declared: fall back to every inline item, in file order.
    items = Array.from(pool.values());
  }

  if (!items.length) {
    wrap.appendChild(el('p', 'panel-empty', t('exam.noVariant')));
    return;
  }

  const ctx = {
    isCheckpoint: true,
    checkpointId: id,
    moduleId: null,
    letter,
    variantCount: variants.length,
    // The file's own pass mark is authoritative; the module gate is only a
    // fallback for a checkpoint that does not declare one.
    passMark: Number(def.passMark) || state.gates.moduleExamPass || 0.8,
    durationMin: Number(def.durationMin) || null,
  };
  state.abort = () => {
    if (ctx.stopTimer) ctx.stopTimer();
    if (ctx.disposeLive) ctx.disposeLive();
  };
  runExam(wrap, ctx, items, view);
}

function viewExam(id, variantParam) {
  const view = liveView();
  const wrap = el('div', 'view view-exam');
  mount.appendChild(wrap);
  const banner = devBanner();
  if (banner) wrap.appendChild(banner);

  if (!id) {
    wrap.appendChild(errorCard(t('error.unknownModule'), false));
    return;
  }
  if (checkpointDefFor(id)) {
    wrap.appendChild(backLink('#/home', 'session.backHome'));
    runCheckpoint(wrap, id, variantParam, view);
    return;
  }

  wrap.appendChild(backLink(`#/module/${id}`, 'exam.backModule'));
  const mod = state.content.modulesById[id];
  if (!mod) {
    wrap.appendChild(errorCard(modulePath(state.content.curriculum, id), true));
    return;
  }
  const variants = examVariants(id);
  if (!variants.length) {
    wrap.appendChild(el('p', 'panel-empty', t('exam.noVariant')));
    return;
  }

  const letter = (variantParam || 'a').toLowerCase();
  let index = letter.charCodeAt(0) - 97;
  if (!(index >= 0 && index < variants.length)) {
    index = variants.findIndex((v) => v.id === variantParam);
  }
  if (index < 0) index = 0;

  const gate = gateReport(id);
  if (!gate.ok) {
    wrap.appendChild(el('h1', 'exam-title', tf('exam.moduleTitle', { module: moduleTitle(id) })));
    wrap.appendChild(el('p', 'banner banner-warn', t('exam.gateLocked')));
    wrap.appendChild(gatePanel(id));
    return;
  }
  if (index >= unlockedVariantCount(id)) {
    wrap.appendChild(el('h1', 'exam-title', tf('exam.moduleTitle', { module: moduleTitle(id) })));
    wrap.appendChild(el('p', 'banner banner-warn', t('exam.variantLocked')));
    return;
  }

  const items = (variants[index].itemIds || []).map((iid) => itemById(iid)).filter(Boolean);
  if (!items.length) {
    wrap.appendChild(el('p', 'panel-empty', t('exam.noVariant')));
    return;
  }

  const title = el('h1', 'exam-title', tf('exam.moduleTitle', { module: moduleTitle(id) }));
  const sub = el('p', 'exam-sub-title', tf('exam.variant', { v: variantLetter(index).toUpperCase() }));
  wrap.append(title, sub);
  view.on(() => {
    title.textContent = tf('exam.moduleTitle', { module: moduleTitle(id) });
    sub.textContent = tf('exam.variant', { v: variantLetter(index).toUpperCase() });
  });

  const ctx = {
    isCheckpoint: false,
    moduleId: id,
    letter: variantLetter(index),
    passMark: state.gates.moduleExamPass || 0.8,
    durationMin: null, // module exams are untimed
  };
  // Same teardown hook the checkpoint path installs at runCheckpoint(). Without
  // it, leaving a module exam mid-way disposed nothing at all.
  state.abort = () => {
    if (ctx.stopTimer) ctx.stopTimer();
    if (ctx.disposeLive) ctx.disposeLive();
  };
  runExam(wrap, ctx, items, view);
}

// ----------------------------------------------------------------------
// #/rem/<id> — remediation runner
// ----------------------------------------------------------------------

async function viewRemediation(remId) {
  const view = liveView();
  const wrap = el('div', 'view view-rem');
  mount.appendChild(wrap);

  const rem = (state.db.remediation || []).find((r) => r.id === remId);
  if (!rem) {
    wrap.appendChild(errorCard(t('error.unknownModule'), false));
    return;
  }
  const mod = state.content.modulesById[rem.forModule];
  wrap.appendChild(backLink(`#/module/${rem.forModule}`, 'exam.backModule'));
  wrap.appendChild(el('h1', 'rem-title', t('rem.title')));
  wrap.appendChild(el('p', 'banner banner-soft', t('exam.failLine')));
  wrap.appendChild(el('p', 'rem-intro', t('rem.intro')));

  const pts = el('p', 'rem-points');
  pts.appendChild(el('span', 'rem-points-label', `${t('rem.points')} : `));
  (rem.points || []).forEach((p, i) => {
    if (i) pts.appendChild(document.createTextNode(' · '));
    pts.appendChild(el('span', 'chip', pointLabel(p)));
  });
  wrap.appendChild(pts);

  if (rem.done) {
    wrap.appendChild(el('p', 'banner banner-ok', t('rem.done')));
    const next = unlockedVariantCount(rem.forModule) - 1;
    const go = el('a', 'btn', t('rem.openExam'));
    go.href = `#/exam/${rem.forModule}?variant=${variantLetter(Math.max(0, next))}`;
    wrap.appendChild(go);
    return;
  }

  const queue = [];
  // Rule refresher cards carry the same 'rem' phase as the items so the
  // phase strip shows one « Révision ciblée » pill, not two.
  (rem.ruleRefs || []).forEach((i) => {
    const entry = ((mod && mod.lesson) || [])[i];
    if (entry && entry.kind === 'rule') queue.push({ kind: 'rule', phase: 'rem', entry });
  });
  (rem.itemIds || []).forEach((id) => pushItemStep(queue, id, 'rem'));

  if (!queue.length) {
    wrap.appendChild(el('p', 'panel-empty', t('error.noContent')));
    return;
  }

  const start = btn('btn rem-start', t('rem.start'));
  wrap.appendChild(start);

  start.addEventListener('click', async () => {
    start.remove();
    const stage = el('div', 'runner-stage');
    wrap.appendChild(stage);

    const ctl = { aborted: false, truncateToPhases: null };
    store.startSession(now());
    state.abort = abortController(ctl, true);

    const summary = await playQueue(stage, queue, {
      focusPoints: new Set(rem.points || []),
    }, view, ctl);
    if (ctl.aborted) return;

    state.abort = null;
    store.endSession(now());
    store.mutate((db) => {
      const record = (db.remediation || []).find((r) => r.id === remId);
      if (record) {
        record.done = true;
        record.completed = now();
      }
    });

    clear(stage);
    stage.appendChild(el('p', 'banner banner-ok', t('rem.done')));
    const next = unlockedVariantCount(rem.forModule) - 1;
    const go = el('a', 'btn', t('rem.openExam'));
    go.href = `#/exam/${rem.forModule}?variant=${variantLetter(Math.max(0, next))}`;
    stage.appendChild(go);
    void summary;
  });
}

// ----------------------------------------------------------------------
// #/journal
// ----------------------------------------------------------------------

function chipRow(labelKey, values, current, onPick, labelOf) {
  const row = el('div', 'filter-row');
  row.appendChild(el('span', 'filter-label', t(labelKey)));
  const all = btn(`chip chip-filter${current === null ? ' chip-filter-on' : ''}`, t('common.all'));
  all.setAttribute('aria-pressed', String(current === null));
  all.addEventListener('click', () => onPick(null));
  row.appendChild(all);
  values.forEach((v) => {
    const c = btn(`chip chip-filter${current === v ? ' chip-filter-on' : ''}`, labelOf ? labelOf(v) : v);
    c.setAttribute('aria-pressed', String(current === v));
    c.addEventListener('click', () => onPick(current === v ? null : v));
    row.appendChild(c);
  });
  return row;
}

/**
 * The option-specific "why your answer is wrong" note, if the content authored
 * one for the option the learner actually picked. mistakes[] stores the option
 * TEXT (what was on screen), while feedback.optionWhy is keyed by option id, so
 * map back through the item's own option list.
 */
function optionWhyFor(item, given) {
  const fb = (item && item.feedback) || {};
  if (!fb.optionWhy || !given) return null;
  const hit = (item.options || []).find((o) => o.textFr === given || o.id === given);
  return (hit && fb.optionWhy[hit.id]) || null;
}

/** The exercise sentence with its blank filled in: struck-out answer, then the correct one. */
function correctedSentence(prompt, given, expected) {
  const p = el('p', 'journal-sentence');
  const parts = String(prompt).split('___');
  p.appendChild(document.createTextNode(parts[0] || ''));
  p.appendChild(el('span', 'journal-was', given || t('feedback.noAnswer')));
  p.appendChild(el('span', 'journal-now', expected || ''));
  p.appendChild(document.createTextNode(parts.slice(1).join('___') || ''));
  return p;
}

/**
 * The full explanation for one logged mistake, as a collapsed <details>.
 *
 * Until 2026-08-25 the journal showed a mistake only as "given -> expected"
 * with an error-class chip. Every item already carried an authored
 * feedback.whyFr/whyEn (and often an optionWhy for the exact wrong answer), but
 * nothing in the app ever replayed it: the placement diagnostic deliberately
 * withholds feedback while it measures, so for a mistake made THERE the
 * explanation had no route to the learner at all. This is that route.
 *
 * Both languages are shown once opened, matching feedback.js layer3 — this is
 * opt-in detail, not chrome, so it does not follow the EN toggle.
 */
function journalWhy(m) {
  const item = itemById(m.itemId);
  const fb = (item && item.feedback) || {};
  const optionWhy = optionWhyFor(item, m.given);

  const box = el('details', 'journal-why');
  box.appendChild(el('summary', 'journal-why-summary', t('journal.why')));
  const body = el('div', 'journal-why-body');
  box.appendChild(body);

  if (item && item.promptFr) {
    if (item.instructionFr) body.appendChild(el('p', 'journal-why-instr', item.instructionFr));
    body.appendChild(correctedSentence(item.promptFr, m.given, m.expected));
  }
  if (fb.tagFr) body.appendChild(el('p', 'journal-why-tag', fb.tagFr));
  if (fb.tagEn) body.appendChild(el('p', 'journal-why-tag-en', fb.tagEn));

  if (fb.whyFr) {
    const p = el('p', 'journal-why-text');
    p.append(el('b', 'journal-why-lang', 'FR'), ` — ${fb.whyFr}`);
    body.appendChild(p);
  }
  if (fb.whyEn) {
    const p = el('p', 'journal-why-text');
    p.append(el('b', 'journal-why-lang', 'EN'), ` — ${fb.whyEn}`);
    body.appendChild(p);
  }

  if (optionWhy && (optionWhy.fr || optionWhy.en)) {
    body.appendChild(el('p', 'journal-why-yours-label', t('journal.whyYours')));
    if (optionWhy.fr) {
      const p = el('p', 'journal-why-yours');
      p.append(el('b', 'journal-why-lang', 'FR'), ` — ${optionWhy.fr}`);
      body.appendChild(p);
    }
    if (optionWhy.en) {
      const p = el('p', 'journal-why-yours');
      p.append(el('b', 'journal-why-lang', 'EN'), ` — ${optionWhy.en}`);
      body.appendChild(p);
    }
  }

  if (!body.children.length) {
    body.appendChild(el('p', 'journal-why-none', t('journal.noExplanation')));
  }
  return box;
}

function viewJournal() {
  setView({ live: false });
  const wrap = el('div', 'view view-journal');
  mount.appendChild(wrap);
  wrap.appendChild(el('h1', 'journal-title', t('journal.title')));
  wrap.appendChild(el('p', 'panel-intro', t('journal.intro')));

  const all = (state.db.mistakes || []).slice().reverse();
  if (!all.length) {
    wrap.appendChild(el('p', 'panel-empty', t('journal.empty')));
    return;
  }

  // Summary strip — top 3 error classes by count.
  const counts = {};
  all.forEach((m) => {
    const c = m.errorClass || 'autre';
    counts[c] = (counts[c] || 0) + 1;
  });
  const top = Object.keys(counts).sort((a, b) => counts[b] - counts[a] || a.localeCompare(b)).slice(0, 3);
  const strip = el('div', 'journal-strip');
  strip.appendChild(el('span', 'journal-strip-label', t('journal.topClasses')));
  top.forEach((c) => {
    const box = el('span', 'journal-top');
    box.appendChild(el('span', 'chip journal-class', c));
    box.appendChild(el('span', 'journal-top-n mono', String(counts[c])));
    strip.appendChild(box);
  });
  wrap.appendChild(strip);

  const classes = Object.keys(counts).sort();
  const points = Array.from(new Set(all.map((m) => m.point).filter(Boolean))).sort();
  wrap.appendChild(chipRow('journal.filterClass', classes, state.journalFilter.errorClass, (v) => {
    state.journalFilter.errorClass = v;
    render();
  }));
  wrap.appendChild(chipRow('journal.filterPoint', points, state.journalFilter.point, (v) => {
    state.journalFilter.point = v;
    render();
  }, pointLabel));

  const filtered = all.filter((m) => {
    if (state.journalFilter.errorClass && (m.errorClass || 'autre') !== state.journalFilter.errorClass) return false;
    if (state.journalFilter.point && m.point !== state.journalFilter.point) return false;
    return true;
  });

  wrap.appendChild(el('p', 'journal-count mono', tf('journal.countLabel', { n: filtered.length })));
  if (!filtered.length) {
    wrap.appendChild(el('p', 'panel-empty', t('journal.noMatch')));
    return;
  }

  const list = el('ul', 'journal-list');
  filtered.forEach((m) => {
    const li = el('li', 'journal-row card');
    const head = el('div', 'journal-row-head');
    head.appendChild(el('span', 'journal-date mono', formatDate(m.date)));
    const moduleId = moduleIdOfItem(m.itemId);
    head.appendChild(el('span', 'journal-module', moduleId ? moduleTitle(moduleId) : t('journal.unknownModule')));
    head.appendChild(el('span', 'chip journal-class', m.errorClass || 'autre'));
    li.appendChild(head);

    const line = el('p', 'journal-line');
    line.appendChild(el('span', 'rm-given', m.given || t('feedback.noAnswer')));
    line.appendChild(el('span', 'rm-arrow', '→'));
    line.appendChild(el('span', 'rm-expected', m.expected || ''));
    li.appendChild(line);

    const meta = el('p', 'journal-meta');
    if (m.point) meta.appendChild(el('span', 'journal-point', pointLabel(m.point)));
    meta.appendChild(el('span', 'journal-resolved', (m.resolvedCount || 0) > 0
      ? tf('journal.reworked', { n: m.resolvedCount })
      : t('journal.notReworked')));
    li.appendChild(meta);
    li.appendChild(journalWhy(m));
    list.appendChild(li);
  });
  wrap.appendChild(list);
}

// ----------------------------------------------------------------------
// #/settings
// ----------------------------------------------------------------------

function viewSettings() {
  setView({ live: false });
  const wrap = el('div', 'view view-settings');
  mount.appendChild(wrap);
  wrap.appendChild(el('h1', 'settings-title', t('settings.title')));

  // — language —
  const langBox = section('settings.language', 'set-panel');
  const group = el('div', 'radio-group');
  group.setAttribute('role', 'radiogroup');
  group.setAttribute('aria-label', t('settings.language'));
  [['fr', 'Français'], ['en', 'English']].forEach(([code, label]) => {
    const id = `lang-${code}`;
    const row = el('label', 'radio-row');
    row.htmlFor = id;
    const input = el('input', 'radio-input');
    input.type = 'radio';
    input.name = 'ui-lang';
    input.id = id;
    input.value = code;
    input.checked = getLang() === code;
    input.addEventListener('change', () => {
      if (!input.checked) return;
      setLang(code);
      store.mutate((db) => {
        if (!db.settings) db.settings = {};
        db.settings.uiLang = code;
      });
    });
    const text = el('span', 'radio-text', label);
    if (code === 'en') text.lang = 'en';
    row.append(input, text);
    group.appendChild(row);
  });
  langBox.appendChild(group);

  // — French-only explanations —
  const frRow = el('label', 'switch-row');
  const frInput = el('input', 'switch-input');
  frInput.type = 'checkbox';
  frInput.id = 'set-fr-only';
  frInput.checked = !!(state.db.settings || {}).frOnlyFeedback;
  frInput.addEventListener('change', () => {
    store.mutate((db) => {
      if (!db.settings) db.settings = {};
      db.settings.frOnlyFeedback = frInput.checked;
    });
    render();
  });
  frRow.htmlFor = frInput.id;
  frRow.append(frInput, el('span', 'switch-text', t('settings.frOnly')));
  langBox.append(frRow, el('p', 'set-help', t('settings.frOnlyHelp')));
  wrap.appendChild(langBox);

  // — daily target —
  const targetBox = section('settings.dailyTarget', 'set-panel');
  const targetRow = el('div', 'set-row');
  const target = el('input', 'input set-number');
  target.type = 'number';
  target.min = '5';
  target.max = '180';
  target.step = '5';
  target.id = 'set-daily-target';
  target.value = String((state.db.settings || {}).dailyTargetMin || 25);
  target.addEventListener('change', () => {
    const value = Math.max(5, Math.min(180, Number(target.value) || 25));
    target.value = String(value);
    store.mutate((db) => {
      if (!db.settings) db.settings = {};
      db.settings.dailyTargetMin = value;
    });
  });
  const targetLabel = el('label', 'set-label', t('settings.dailyTargetUnit'));
  targetLabel.htmlFor = target.id;
  targetRow.append(target, targetLabel);
  targetBox.appendChild(targetRow);
  wrap.appendChild(targetBox);

  // — progress file —
  const fileUnsupported = store.fileStatus() === 'unsupported';
  const fileBox = section('settings.fileSection', 'set-panel');
  const status = el('p', 'set-file-status mono', fileStatusText());
  fileBox.appendChild(status);
  if (fileUnsupported) {
    // No File System Access API on this platform — the link/re-link button
    // would be dead weight. Reassure instead, and keep Exporter/Importer
    // below since those work everywhere (plain download/upload).
    fileBox.appendChild(el('p', 'set-help', t('settings.fileUnsupportedNote')));
  }
  const fileRow = el('div', 'set-row');
  let link = null;
  if (!fileUnsupported) {
    link = btn('btn btn-secondary', store.fileStatus() === 'linked'
      ? t('settings.relink') : t('settings.linkFile'));
    link.addEventListener('click', async () => {
      const ok = await store.linkFile();
      status.textContent = fileStatusText();
      toast(ok ? t('settings.linkDone') : t('settings.linkFailed'), null, ok ? 'success' : 'warning');
    });
  }
  const exportBtn = btn('btn btn-secondary', t('settings.export'));
  exportBtn.addEventListener('click', () => store.exportJson());

  // A real, visible file input rather than a label styled as a button: the
  // fake-button pattern needs the input visually hidden, which then hides
  // its focus ring from keyboard users.
  const importWrap = el('div', 'set-import');
  const importLabel = el('label', 'set-label', t('settings.import'));
  const importInput = el('input', 'set-import-input');
  importInput.type = 'file';
  importInput.accept = 'application/json,.json';
  importInput.id = 'set-import';
  importLabel.htmlFor = importInput.id;
  importWrap.append(importLabel, importInput);
  importInput.addEventListener('change', async () => {
    const file = importInput.files && importInput.files[0];
    if (!file) return;
    try {
      // progressShapeProblem is the same C-1 gate boot() applies. Without it an
      // import of `{"version":1}` passed store's version-only check, OVERWROTE
      // the learner's saved progress, and then blew up in the first view that
      // read db.modules. Validating here means a bad file is refused before it
      // is persisted, so the existing save survives.
      await store.importJson(file, progressShapeProblem);
      state.db = store.db;
      toast(t('settings.importDone'), null, 'success');
      render();
    } catch (err) {
      toast(t('settings.importFailed'), err && err.message ? err.message : null, 'error');
    }
  });
  if (link) fileRow.appendChild(link);
  fileRow.append(exportBtn, importWrap);
  fileBox.appendChild(fileRow);
  wrap.appendChild(fileBox);

  // — about —
  const about = section('settings.about', 'set-panel');
  about.appendChild(el('p', 'set-about', t('settings.aboutLine1')));
  about.appendChild(el('p', 'set-about', t('settings.aboutLine2')));
  wrap.appendChild(about);
}

// ----------------------------------------------------------------------
// Boot
// ----------------------------------------------------------------------

function closeStaleSession() {
  const sessions = state.db.sessions || [];
  const last = sessions.length ? sessions[sessions.length - 1] : null;
  if (last && last._open) store.endSession(now());
}

function ensureModuleStates() {
  const ids = moduleOrder(state.content.curriculum).filter((id) => state.content.modulesById[id]);
  ids.forEach((id) => store.moduleState(id));
  const started = ids.some((id) => {
    const s = state.db.modules[id];
    return s && s.status !== 'locked';
  });
  if (!started && ids.length) {
    const placement = ids.find((id) => id === 'b11-m00') || ids[0];
    mutateModule(placement, (m) => { m.status = 'active'; });
  }
}

async function boot() {
  if (!mount) return;

  // Wire the nav BEFORE anything that can fail. These two lines used to sit at
  // the very bottom of boot(), behind every early return below — so a boot that
  // gave up (content 403, unparseable save) left the header tabs attached to
  // nothing at all. Clicking one changed the URL and produced no reaction, so
  // a plain data error read as "the whole app is frozen". bootGate() inside
  // render() is what makes it safe to be reachable this early.
  window.addEventListener('hashchange', safeRender);
  onChange(onLangChange);

  mount.appendChild(el('p', 'boot-loading', t('common.loading')));

  let seed = null;
  try {
    seed = await loadJson('data/progress.json');
  } catch (err) {
    // No seed file (or the static server refuses .json): localStorage alone
    // is a complete, supported source of truth — carry on.
    seed = null;
  }

  try {
    await store.init(seed);
  } catch (err) {
    // A stored blob that is not even parseable JSON, or an I/O failure.
    fail({ type: 'recovery', detail: err && err.message ? err.message : String(err) });
    return;
  }
  state.db = store.db;

  // C-1: never let a bad save through to code that assumes its shape.
  const shapeProblem = progressShapeProblem(state.db);
  if (shapeProblem) {
    fail({ type: 'recovery', detail: shapeProblem });
    return;
  }

  try {
    state.content = await buildContent();
  } catch (err) {
    fail({ type: 'content', file: 'content/curriculum.json' });
    return;
  }

  // Everything from here reads db and content together. A throw used to
  // die unhandled and leave the boot placeholder on screen forever; the
  // learner now gets the same export/reset exit instead of a dead page.
  try {
    state.index = buildIndex(state.content);
    state.gates = state.content.curriculum.gates || {};
    closeStaleSession();
    ensureModuleStates();
  } catch (err) {
    fail({ type: 'recovery', detail: err && err.message ? err.message : String(err) });
    return;
  }

  // Setting the fragment queues hashchange as a separate task, so that render
  // arrives via safeRender(); the else-branch is the only render boot() itself
  // still owns, and boot().catch() covers it.
  if (!location.hash) location.hash = '#/home';
  else render();
}

// Last belt: anything boot() still lets escape (an initial render() throw,
// say) surfaces as the recovery card rather than as a silent dead page.
boot().catch((err) => {
  // eslint-disable-next-line no-console
  console.error('Cap B1: boot failed', err);
  if (mount) fail({ type: 'recovery', detail: err && err.message ? err.message : String(err) });
});
