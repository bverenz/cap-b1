// app/items.js — Cap B1 exercise renderers (Task A5).
//
// Single entry point: renderItem(item, mount, opts) → Promise<{response, elapsedMs}>
// It resolves EXACTLY once, with the response shape app/grader.js expects:
//   cloze | clozeLemma | transform | translate | dictation → string
//   mcq | vfn                                              → {optionId}
//   match                                                  → {pairs:{leftId:rightId}}
//   reorder                                                → {order:[tokenId, …]}
//   errorCorrect                                           → {span:index, fix:string}
//   ctest                                                  → {gaps:{gapId:string}}
//
// Styling comes from app/ui.css (tokens + the "items & feedback (A5)" section
// appended at its end). No dependency beyond ./i18n.js and the DOM.
//
// i18n: app/i18n.js is owned by a parallel task, so keys this module needs but
// that i18n.STRINGS does not have yet live in NEEDED_I18N below; label() reads
// NEEDED_I18N first, then the shared table. Task A7 merges them into i18n.js.

import { t, getLang, onChange, STRINGS } from './i18n.js';

// ----------------------------------------------------------------------
// i18n keys this module needs that app/i18n.js does not define yet
// ----------------------------------------------------------------------

export const NEEDED_I18N = {
  'item.answerLabel': { fr: 'Ta réponse', en: 'Your answer' },
  'item.dictationLabel': { fr: 'Écris ce que tu entends', en: 'Write what you hear' },
  'item.keyword': { fr: 'Mot imposé', en: 'Required word' },
  'item.accentHelper': { fr: 'Caractères accentués', en: 'Accented characters' },
  'item.matchHint': {
    fr: 'Clique à gauche, puis à droite pour associer. Reclique une étiquette pour défaire.',
    en: 'Click on the left, then on the right to pair. Click a chip again to undo.',
  },
  'item.matchLeft': { fr: 'Colonne A', en: 'Column A' },
  'item.matchRight': { fr: 'Colonne B', en: 'Column B' },
  'item.pairN': { fr: 'paire', en: 'pair' },
  'item.reorderHint': {
    fr: 'Clique deux étiquettes pour les échanger.',
    en: 'Click two chips to swap them.',
  },
  'item.errorHint': {
    fr: 'Clique sur le mot fautif, puis écris la forme correcte.',
    en: 'Click the faulty word, then type the correct form.',
  },
  'item.fixLabel': { fr: 'Forme correcte', en: 'Correct form' },
  'item.gapLabel': { fr: 'Lacune', en: 'Gap' },
  'item.play': { fr: 'Écouter', en: 'Play' },
  'item.pause': { fr: 'Pause', en: 'Pause' },
  'item.replays': { fr: 'écoutes', en: 'plays' },
  'item.speed': { fr: 'Vitesse', en: 'Speed' },
  'item.speedNormal': { fr: 'normal', en: 'normal' },
  'item.speedSlow': { fr: 'lent', en: 'slow' },
  'item.audioMissing': { fr: 'audio indisponible', en: 'audio unavailable' },
};

/**
 * Look a UI label up: this module's pending keys first, then the shared table.
 * @param {string} key
 * @param {'fr'|'en'} [lang] - defaults to the global toggle state
 */
export function label(key, lang) {
  const l = lang || getLang();
  const local = NEEDED_I18N[key];
  if (local) return local[l] || local.fr || key;
  const shared = STRINGS[key];
  if (shared) return shared[l] || shared.fr || key;
  return t(key);
}

// ----------------------------------------------------------------------
// Small DOM helpers
// ----------------------------------------------------------------------

// The first control of a freshly rendered item is focused so the learner can
// type straight away — without yanking the viewport.
const NO_SCROLL = { preventScroll: true };

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text != null) node.textContent = text;
  return node;
}

function button(className, text) {
  const b = el('button', className, text);
  b.type = 'button';
  return b;
}

function normOption(o) {
  return typeof o === 'string' ? { id: o, textFr: o } : o;
}

// Deterministic PRNG so a scramble is stable across re-renders of the same item.
function seededRandom(seed) {
  let h = 2166136261;
  const s = String(seed);
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return function next() {
    h += 0x6d2b79f5;
    let x = Math.imul(h ^ (h >>> 15), 1 | h);
    x ^= x + Math.imul(x ^ (x >>> 7), 61 | x);
    return ((x ^ (x >>> 14)) >>> 0) / 4294967296;
  };
}

// ----------------------------------------------------------------------
// Accent helper bar
// ----------------------------------------------------------------------

export const ACCENT_KEYS = ['à', 'â', 'é', 'è', 'ê', 'ë', 'î', 'ï', 'ô', 'ù', 'û', 'ç', 'œ'];

function insertAtCaret(input, ch) {
  const start = typeof input.selectionStart === 'number' ? input.selectionStart : input.value.length;
  const end = typeof input.selectionEnd === 'number' ? input.selectionEnd : input.value.length;
  input.value = input.value.slice(0, start) + ch + input.value.slice(end);
  const caret = start + ch.length;
  input.focus();
  try {
    input.setSelectionRange(caret, caret);
  } catch (err) {
    // Some input types refuse setSelectionRange — the character is inserted anyway.
  }
  input.dispatchEvent(new Event('input', { bubbles: true }));
}

/**
 * Supplementary keyboard for accented French characters. The input itself stays
 * a normal text field — this bar only inserts at the caret.
 * The returned element carries `applyLang()` so a host can re-label it.
 * @param {HTMLInputElement} input
 * @param {() => ('fr'|'en')} [langOf]
 * @returns {HTMLElement}
 */
export function accentBar(input, langOf) {
  const lang = langOf || getLang;
  const bar = el('div', 'accent-bar');
  bar.setAttribute('role', 'group');
  ACCENT_KEYS.forEach((ch) => {
    const key = button('accent-key', ch);
    key.setAttribute('aria-label', ch);
    // Keep the caret: never let the button steal focus from the input.
    key.addEventListener('mousedown', (e) => e.preventDefault());
    key.addEventListener('click', () => insertAtCaret(input, ch));
    bar.appendChild(key);
  });
  bar.applyLang = () => {
    bar.setAttribute('aria-label', label('item.accentHelper', lang()));
  };
  bar.applyLang();
  return bar;
}

// ----------------------------------------------------------------------
// Minimal audio player (dictation / listening)
// ----------------------------------------------------------------------

/**
 * Self-contained mini player: play/pause, replay counter, normal/slow toggle.
 * Task A8 ships the durable app/audio.js; this exists so items.js can stand
 * alone. Replay accounting: a replay is consumed when playback STARTS from the
 * beginning, never when a pause is resumed.
 * @param {object} item - uses item.audio, item.audioSlow, item.maxReplays
 * @returns {HTMLElement} element with an extra `applyLang()` method
 */
export function audioMini(item) {
  const normalSrc = item.audio || '';
  const slowSrc = item.audioSlow || '';
  const max = item.maxReplays == null ? null : Number(item.maxReplays);

  const wrap = el('div', 'audio-mini');
  const audio = document.createElement('audio');
  audio.preload = 'metadata';
  audio.src = normalSrc;

  const playBtn = button('btn btn-secondary audio-btn');
  const playIcon = el('span', 'audio-icon', '▶');
  playIcon.setAttribute('aria-hidden', 'true');
  const playText = el('span', 'audio-btn-text');
  playBtn.append(playIcon, playText);

  const count = el('span', 'audio-count');
  const speed = el('div', 'audio-speed');
  speed.setAttribute('role', 'group');
  const normalBtn = button('audio-speed-btn audio-speed-on');
  const slowBtn = button('audio-speed-btn');
  speed.append(normalBtn, slowBtn);
  const note = el('span', 'audio-note');

  wrap.append(playBtn, count, speed, note, audio);

  let used = 0;
  let counted = false; // current playthrough already charged to the counter
  let slow = false;
  let broken = !normalSrc;

  const isResume = () => counted && !audio.ended && audio.currentTime > 0;
  const canStart = () => max == null || used < max;

  function render() {
    const lang = getLang();
    playText.textContent = audio.paused ? label('item.play', lang) : label('item.pause', lang);
    playIcon.textContent = audio.paused ? '▶' : '⏸';
    if (max == null) {
      count.hidden = true;
    } else {
      count.hidden = false;
      // French puts a space before the colon; English does not.
      count.textContent = `${label('item.replays', lang)}${lang === 'en' ? ': ' : ' : '}${used}/${max}`;
    }
    normalBtn.textContent = label('item.speedNormal', lang);
    slowBtn.textContent = label('item.speedSlow', lang);
    speed.hidden = !slowSrc;
    speed.setAttribute('aria-label', label('item.speed', lang));
    note.textContent = broken ? label('item.audioMissing', lang) : '';
    note.hidden = !broken;
    playBtn.disabled = broken || !(isResume() || canStart());
  }

  playBtn.addEventListener('click', () => {
    if (audio.paused) {
      const p = audio.play();
      if (p && typeof p.catch === 'function') p.catch(() => { broken = true; render(); });
    } else {
      audio.pause();
    }
  });

  audio.addEventListener('play', () => {
    if (!counted) {
      counted = true;
      used += 1;
    }
    render();
  });
  audio.addEventListener('pause', render);
  audio.addEventListener('ended', () => {
    counted = false;
    render();
  });
  audio.addEventListener('error', () => { broken = true; render(); });

  function setSpeed(next) {
    if (next === slow) return;
    slow = next;
    const wasPlaying = !audio.paused;
    audio.pause();
    audio.src = slow ? slowSrc : normalSrc;
    audio.currentTime = 0;
    counted = false; // a fresh listen at the new speed will be charged normally
    normalBtn.classList.toggle('audio-speed-on', !slow);
    slowBtn.classList.toggle('audio-speed-on', slow);
    normalBtn.setAttribute('aria-pressed', String(!slow));
    slowBtn.setAttribute('aria-pressed', String(slow));
    if (wasPlaying && canStart()) audio.play().catch(() => {});
    render();
  }
  normalBtn.addEventListener('click', () => setSpeed(false));
  slowBtn.addEventListener('click', () => setSpeed(true));
  normalBtn.setAttribute('aria-pressed', 'true');
  slowBtn.setAttribute('aria-pressed', 'false');

  wrap.applyLang = render;
  wrap.stop = () => audio.pause();
  render();
  return wrap;
}

// ----------------------------------------------------------------------
// Shared blocks
// ----------------------------------------------------------------------

function instructionBlock(item, ctx) {
  const head = el('div', 'exo-head');
  const fr = el('p', 'exo-consigne', item.instructionFr || '');
  const en = el('p', 'exo-consigne-en', item.instructionEn || '');
  head.append(fr, en);
  ctx.onLang(() => {
    en.hidden = !(item.instructionEn && ctx.lang() === 'en');
  });
  return head;
}

// Renders promptFr, turning runs of 3+ underscores into a drawn blank.
function promptBlock(item) {
  const p = el('p', 'exo-prompt');
  const text = item.promptFr || '';
  text.split(/(_{3,})/).forEach((part) => {
    if (/^_{3,}$/.test(part)) {
      const blank = el('span', 'exo-blank', '    ');
      blank.setAttribute('aria-label', '…');
      p.appendChild(blank);
    } else if (part) {
      p.appendChild(document.createTextNode(part));
    }
  });
  return p;
}

// buildResponse lets a host type (errorCorrect) submit something richer than
// the raw string when Enter is pressed inside the field.
function textField(item, ctx, labelKey, buildResponse) {
  const wrap = el('div', 'exo-field');
  const input = el('input', 'input exo-input');
  input.type = 'text';
  input.id = `exo-input-${item.id || Math.random().toString(36).slice(2)}`;
  input.autocomplete = 'off';
  input.spellcheck = false;
  input.setAttribute('autocapitalize', 'off');
  input.setAttribute('autocorrect', 'off');
  input.lang = 'fr';

  const lab = el('label', 'exo-label');
  lab.htmlFor = input.id;

  const bar = accentBar(input, ctx.lang);
  wrap.append(lab, input, bar);

  input.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      ctx.submit(buildResponse ? buildResponse() : input.value);
    }
  });

  ctx.onLang(() => {
    lab.textContent = label(labelKey, ctx.lang());
    bar.applyLang();
  });

  return { node: wrap, input };
}

// ----------------------------------------------------------------------
// Per-type bodies. Each returns {node, collect, focus?}
// ----------------------------------------------------------------------

function textBody(item, ctx) {
  const body = el('div', 'exo-body');
  let player = null;

  if (item.type === 'dictation') {
    player = audioMini(item);
    ctx.onLang(() => player.applyLang());
    ctx.onSubmit(() => player.stop());
    body.appendChild(player);
  }

  if (item.type === 'transform' && item.keyword) {
    const row = el('p', 'exo-keyword');
    const tag = el('span', 'chip');
    const word = el('b', 'exo-keyword-word', item.keyword);
    row.append(tag, ' ', word);
    ctx.onLang(() => { tag.textContent = label('item.keyword', ctx.lang()); });
    body.appendChild(row);
  }

  const field = textField(item, ctx, item.type === 'dictation' ? 'item.dictationLabel' : 'item.answerLabel');
  body.appendChild(field.node);

  return {
    node: body,
    collect: () => field.input.value,
    focus: () => field.input.focus(NO_SCROLL),
  };
}

const VFN_DEFAULT = [
  { id: 'vrai', textFr: 'Vrai' },
  { id: 'faux', textFr: 'Faux' },
];

function optionBody(item, ctx) {
  const body = el('div', 'exo-body');
  const list = el('div', 'opt-list');
  list.setAttribute('role', 'group');
  const options = (Array.isArray(item.options) && item.options.length)
    ? item.options.map(normOption)
    : (item.type === 'vfn' ? VFN_DEFAULT : []);

  let chosen = null;
  const buttons = new Map();

  options.forEach((opt) => {
    const b = button('opt', opt.textFr || opt.id);
    b.setAttribute('aria-pressed', 'false');
    b.addEventListener('click', () => {
      chosen = chosen === opt.id ? null : opt.id;
      buttons.forEach((node, id) => {
        const on = id === chosen;
        node.classList.toggle('opt-on', on);
        node.setAttribute('aria-pressed', String(on));
      });
    });
    buttons.set(opt.id, b);
    list.appendChild(b);
  });

  body.appendChild(list);
  return {
    node: body,
    collect: () => ({ optionId: chosen }),
    focus: () => { const first = list.querySelector('button'); if (first) first.focus(NO_SCROLL); },
  };
}

// Left/right columns: explicit item.left/item.right when authored, otherwise
// derived from item.pairs (+ item.options for the labels).
function matchColumns(item) {
  const byId = new Map();
  (item.options || []).map(normOption).forEach((o) => byId.set(o.id, o));
  let left = item.left;
  let right = item.right;
  if (!Array.isArray(left) || !Array.isArray(right)) {
    const pairs = item.pairs || {};
    left = Object.keys(pairs).map((id) => byId.get(id) || { id, textFr: id });
    right = Object.values(pairs).map((id) => byId.get(id) || { id, textFr: id });
  }
  return { left: left.map(normOption), right: right.map(normOption) };
}

const PAIR_COLORS = ['var(--ink)', 'var(--rouge)', 'var(--vert)', 'var(--ambre)', 'var(--ink-soft)', 'var(--seyes-strong)'];

function matchBody(item, ctx) {
  const body = el('div', 'exo-body');
  const hint = el('p', 'exo-hint');
  const grid = el('div', 'match-grid');
  const colA = el('div', 'match-col');
  const colB = el('div', 'match-col');
  const titleA = el('h4', 'match-col-title');
  const titleB = el('h4', 'match-col-title');
  colA.appendChild(titleA);
  colB.appendChild(titleB);
  grid.append(colA, colB);
  body.append(hint, grid);

  const { left, right } = matchColumns(item);
  const pairs = new Map(); // leftId → rightId
  const slots = new Map(); // leftId → pair index (1-based)
  const nodes = new Map(); // id → {btn, badge, side}
  let pending = null; // {side, id}

  function freeSlot() {
    const taken = new Set(slots.values());
    let n = 1;
    while (taken.has(n)) n += 1;
    return n;
  }

  function partnerOf(side, id) {
    if (side === 'left') return pairs.get(id) || null;
    for (const [l, r] of pairs) if (r === id) return l;
    return null;
  }

  function paint() {
    nodes.forEach((entry, id) => {
      const partner = partnerOf(entry.side, id);
      const leftId = entry.side === 'left' ? id : partner;
      const idx = leftId ? slots.get(leftId) : null;
      const on = pending && pending.id === id;
      entry.btn.classList.toggle('match-on', !!on);
      entry.btn.setAttribute('aria-pressed', String(!!on));
      entry.btn.classList.toggle('match-paired', !!partner);
      if (partner && idx) {
        entry.btn.style.setProperty('--pair-color', PAIR_COLORS[(idx - 1) % PAIR_COLORS.length]);
        entry.badge.hidden = false;
        entry.badge.textContent = String(idx);
        entry.srBadge.textContent = ` ${label('item.pairN', ctx.lang())} ${idx}`;
      } else {
        entry.btn.style.removeProperty('--pair-color');
        entry.badge.hidden = true;
        entry.badge.textContent = '';
        entry.srBadge.textContent = '';
      }
    });
  }

  function unpair(side, id) {
    const partner = partnerOf(side, id);
    if (!partner) return false;
    const leftId = side === 'left' ? id : partner;
    pairs.delete(leftId);
    slots.delete(leftId);
    return true;
  }

  function pick(side, id) {
    if (unpair(side, id)) {
      pending = null;
      paint();
      return;
    }
    if (!pending) {
      pending = { side, id };
    } else if (pending.side === side) {
      pending = pending.id === id ? null : { side, id };
    } else {
      const leftId = side === 'left' ? id : pending.id;
      const rightId = side === 'left' ? pending.id : id;
      unpair('left', leftId);
      unpair('right', rightId);
      pairs.set(leftId, rightId);
      slots.set(leftId, freeSlot());
      pending = null;
    }
    paint();
  }

  function addColumn(col, list, side) {
    list.forEach((opt) => {
      const b = button('match-item');
      const text = el('span', 'match-text', opt.textFr || opt.id);
      const badge = el('span', 'pair-dot');
      badge.setAttribute('aria-hidden', 'true');
      badge.hidden = true;
      const srBadge = el('span', 'sr-only');
      b.append(badge, text, srBadge);
      b.setAttribute('aria-pressed', 'false');
      b.addEventListener('click', () => pick(side, opt.id));
      nodes.set(opt.id, { btn: b, badge, srBadge, side });
      col.appendChild(b);
    });
  }
  addColumn(colA, left, 'left');
  addColumn(colB, right, 'right');

  ctx.onLang(() => {
    hint.textContent = label('item.matchHint', ctx.lang());
    titleA.textContent = label('item.matchLeft', ctx.lang());
    titleB.textContent = label('item.matchRight', ctx.lang());
    paint();
  });

  return {
    node: body,
    collect: () => ({ pairs: Object.fromEntries(pairs) }),
    focus: () => { const first = colA.querySelector('button'); if (first) first.focus(NO_SCROLL); },
  };
}

function reorderTokens(item) {
  if (Array.isArray(item.options) && item.options.length) return item.options.map(normOption);
  return (item.order || []).map((id) => ({ id, textFr: id }));
}

function initialOrder(item, tokens) {
  const ids = tokens.map((tk) => tk.id);
  if (Array.isArray(item.scrambled) && item.scrambled.length === ids.length) return item.scrambled.slice();
  const correct = (Array.isArray(item.order) && item.order.length === ids.length) ? item.order.slice() : ids;
  const rnd = seededRandom(item.id || correct.join('|'));
  const out = correct.slice();
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(rnd() * (i + 1));
    const tmp = out[i];
    out[i] = out[j];
    out[j] = tmp;
  }
  if (out.length > 1 && out.every((v, i) => v === correct[i])) {
    const tmp = out[0];
    out[0] = out[1];
    out[1] = tmp;
  }
  return out;
}

function reorderBody(item, ctx) {
  const body = el('div', 'exo-body');
  const hint = el('p', 'exo-hint');
  const row = el('div', 'chips-row');
  row.setAttribute('role', 'group');
  body.append(hint, row);

  const tokens = reorderTokens(item);
  const textById = new Map(tokens.map((tk) => [tk.id, tk.textFr || tk.id]));
  let order = initialOrder(item, tokens);
  let picked = null; // index awaiting a swap partner

  function draw(focusIndex) {
    row.textContent = '';
    order.forEach((id, index) => {
      const b = button('chip-tok', textById.get(id) || id);
      b.setAttribute('aria-pressed', String(picked === index));
      if (picked === index) b.classList.add('chip-tok-on');
      b.addEventListener('click', () => {
        if (picked === null) {
          picked = index;
          draw(index);
        } else if (picked === index) {
          picked = null;
          draw(index);
        } else {
          const from = picked;
          const tmp = order[from];
          order[from] = order[index];
          order[index] = tmp;
          picked = null;
          draw(index);
        }
      });
      row.appendChild(b);
    });
    if (typeof focusIndex === 'number') {
      const target = row.children[focusIndex];
      if (target) target.focus();
    }
  }

  draw();
  ctx.onLang(() => { hint.textContent = label('item.reorderHint', ctx.lang()); });

  return {
    node: body,
    collect: () => ({ order: order.slice() }),
    focus: () => { const first = row.querySelector('button'); if (first) first.focus(NO_SCROLL); },
  };
}

function errorCorrectBody(item, ctx) {
  const body = el('div', 'exo-body');
  const hint = el('p', 'exo-hint');
  const row = el('p', 'span-row');
  const fixWrap = el('div', 'fix-row');
  fixWrap.hidden = true;
  body.append(hint, row, fixWrap);

  const spans = Array.isArray(item.spans) && item.spans.length
    ? item.spans
    : String(item.promptFr || '').split(/\s+/).filter(Boolean);

  let selected = null;
  const buttons = [];

  const field = textField(item, ctx, 'item.fixLabel', () => ({ span: selected, fix: field.input.value }));
  fixWrap.appendChild(field.node);

  spans.forEach((word, index) => {
    const b = button('span-tok', word);
    b.setAttribute('aria-pressed', 'false');
    b.addEventListener('click', () => {
      selected = selected === index ? null : index;
      buttons.forEach((node, i) => {
        const on = i === selected;
        node.classList.toggle('span-tok-on', on);
        node.setAttribute('aria-pressed', String(on));
      });
      fixWrap.hidden = selected === null;
      if (selected !== null) field.input.focus();
    });
    buttons.push(b);
    row.appendChild(b);
    if (index < spans.length - 1) row.appendChild(document.createTextNode(' '));
  });

  ctx.onLang(() => { hint.textContent = label('item.errorHint', ctx.lang()); });

  return {
    node: body,
    collect: () => ({ span: selected, fix: field.input.value }),
    focus: () => { if (buttons[0]) buttons[0].focus(NO_SCROLL); },
  };
}

// C-test: promptFr embeds each gap as "<stub>___" — reuses the exact same
// run-of-3+-underscores marker promptBlock() looks for, so the blanks and
// item.spans line up 1:1 in passage order (verified against every authored
// b11-m00 ctest item: blank count === spans.length). The stub stays literal
// prose text either side of the input; the input holds only the missing
// ending the learner types, matching grader.js's gradeCtest() contract
// (response = {gaps:{<gapId>: <text>}}, one gap's suffix per entry).
function ctestBody(item, ctx) {
  const body = el('div', 'exo-body');
  const passage = el('p', 'exo-prompt exo-ctest-passage');
  body.appendChild(passage);

  const spans = Array.isArray(item.spans) ? item.spans : [];
  const inputs = [];
  let activeInput = null;

  function collect() {
    const gaps = {};
    spans.forEach((sp, i) => { gaps[sp.id] = inputs[i] ? inputs[i].value : ''; });
    return { gaps };
  }

  const parts = String(item.promptFr || '').split(/(_{3,})/);
  let gapIndex = 0;

  parts.forEach((part) => {
    if (!/^_{3,}$/.test(part)) {
      if (part) passage.appendChild(document.createTextNode(part));
      return;
    }
    const sp = spans[gapIndex];
    gapIndex += 1;
    const input = el('input', 'input gap-input');
    input.type = 'text';
    input.autocomplete = 'off';
    input.spellcheck = false;
    input.setAttribute('autocapitalize', 'off');
    input.setAttribute('autocorrect', 'off');
    input.lang = 'fr';
    input.size = 5;
    if (sp) {
      input.id = `exo-gap-${sp.id}`;
      input.dataset.gapId = sp.id;
    }
    input.addEventListener('focus', () => { activeInput = input; });
    input.addEventListener('keydown', (e) => {
      if (e.key !== 'Enter') return;
      e.preventDefault();
      const next = inputs[inputs.indexOf(input) + 1];
      if (next) next.focus(NO_SCROLL);
      else ctx.submit(collect());
    });
    inputs.push(input);
    passage.appendChild(input);
  });

  activeInput = inputs[0] || null;

  // A single shared accent bar that inserts into whichever gap last had
  // focus — accentBar() only ever touches the interface below, so a thin
  // live-delegating proxy stands in for "the input" without duplicating its
  // caret-insertion logic.
  const barTarget = {
    get selectionStart() { return activeInput ? activeInput.selectionStart : 0; },
    get selectionEnd() { return activeInput ? activeInput.selectionEnd : 0; },
    get value() { return activeInput ? activeInput.value : ''; },
    set value(v) { if (activeInput) activeInput.value = v; },
    focus(opts) { if (activeInput) activeInput.focus(opts); },
    setSelectionRange(...a) { if (activeInput) activeInput.setSelectionRange(...a); },
    dispatchEvent(evt) { return activeInput ? activeInput.dispatchEvent(evt) : true; },
  };
  const bar = accentBar(barTarget, ctx.lang);
  body.appendChild(bar);

  function applyGapLabels() {
    inputs.forEach((input, i) => {
      input.setAttribute('aria-label', `${label('item.gapLabel', ctx.lang())} ${i + 1}`);
    });
  }
  applyGapLabels();
  ctx.onLang(() => {
    applyGapLabels();
    bar.applyLang();
  });

  return {
    node: body,
    collect,
    focus: () => { if (inputs[0]) inputs[0].focus(NO_SCROLL); },
  };
}

const BODIES = {
  mcq: optionBody,
  vfn: optionBody,
  match: matchBody,
  reorder: reorderBody,
  errorCorrect: errorCorrectBody,
  ctest: ctestBody,
};

// ----------------------------------------------------------------------
// Public entry point
// ----------------------------------------------------------------------

/**
 * Render one exercise item into `mount` and resolve when the learner submits.
 * @param {object} item - curriculum item (see docs spec §4.3)
 * @param {HTMLElement} mount
 * @param {{mode?:'practice'|'exam', lang?:'fr'|'en'}} [opts]
 *   mode only tags the DOM (exam adds no extra chrome here); lang, when given,
 *   pins this item's UI language instead of following the global toggle.
 * @returns {Promise<{response:*, elapsedMs:number}>}
 */
export function renderItem(item, mount, opts) {
  const options = opts || {};
  const mode = options.mode || 'practice';
  const startedAt = Date.now();

  // Fix round 1 (A7 review, Important #3): the returned promise carries a
  // `dispose()` so a caller that SUPERSEDES this render without letting it
  // settle — the exam runner's back/forward redraw, an aborted session —
  // can drop its i18n subscription immediately instead of leaking it (and
  // the whole <article> it pins) until the page is unloaded. Purely
  // additive: `await renderItem(...)` is unaffected.
  let disposeFn = null;
  const promise = new Promise((resolve) => {
    const langAppliers = [];
    const submitHooks = [];
    let settled = false;
    let everMounted = false;
    let unsubscribe = null;

    const drop = () => {
      if (unsubscribe) unsubscribe();
      unsubscribe = null;
    };
    disposeFn = drop;

    const ctx = {
      lang: () => options.lang || getLang(),
      onLang: (fn) => { langAppliers.push(fn); },
      onSubmit: (fn) => { submitHooks.push(fn); },
      submit: (response) => finish(response),
    };

    const root = el('article', 'exo');
    root.dataset.type = item.type || 'cloze';
    root.dataset.mode = mode;
    if (item.id) root.dataset.itemId = item.id;

    root.appendChild(instructionBlock(item, ctx));
    if (item.promptFr && item.type !== 'errorCorrect' && item.type !== 'ctest') root.appendChild(promptBlock(item));

    const build = BODIES[item.type] || textBody;
    const body = build(item, ctx);
    root.appendChild(body.node);

    const actions = el('div', 'exo-actions');
    const check = button('btn exo-check');
    check.addEventListener('click', () => finish(body.collect()));
    actions.appendChild(check);
    root.appendChild(actions);

    function applyLang() {
      // Defensive: once this render has been detached (superseded, or its
      // whole view torn down) it must never write to the dead tree — and it
      // takes its own subscription down on the way out, so an orphan that
      // nobody disposed still collects itself on the next toggle.
      if (everMounted && !root.isConnected) {
        drop();
        return;
      }
      check.textContent = label('session.check', ctx.lang());
      langAppliers.forEach((fn) => fn());
    }

    function finish(response) {
      if (settled) return;
      settled = true;
      drop();
      submitHooks.forEach((fn) => {
        try { fn(); } catch (err) { /* a stalled audio element must not block the flow */ }
      });
      root.classList.add('exo-submitted');
      root.querySelectorAll('button, input').forEach((node) => { node.disabled = true; });
      resolve({ response, elapsedMs: Date.now() - startedAt });
    }

    // Mount BEFORE subscribing so the very first applyLang() sees a
    // connected root (otherwise the isConnected guard above would fire on
    // the initial call and skip the labelling entirely).
    mount.textContent = '';
    mount.appendChild(root);
    everMounted = root.isConnected;

    unsubscribe = onChange(applyLang);
    applyLang();
    if (body.focus) body.focus();
  });

  promise.dispose = () => { if (disposeFn) disposeFn(); };
  return promise;
}
