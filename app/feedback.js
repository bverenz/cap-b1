// app/feedback.js — Cap B1 mistake feedback (Task A5).
//
// The single most important UI in the app. Two exports:
//   showFeedback(item, result, mount) → Promise<void>  resolves when the
//       learner may continue (immediately for every non-error verdict).
//   toast(msgFr, msgEn, variant)      → small transient notice.
//
// Verdict routing (corrective-feedback research + the approved demo):
//   correct / exact | synonym  → brief positive flash, no card
//   correct / typo-tolerant    → flash + toast showing the exact spelling
//   correctWarn (accent)       → toast only, never a card
//   incorrect                  → the 4-layer card, Continuer gated by layer 2
//
// `result` is a grade() return value; the caller may extend it with:
//   given         the raw learner response (rendered struck-through in layer 1)
//   alsoNoticed   [{fr, en}] secondary slips, listed low-key (spec §9)
//
// Styling: app/ui.css tokens + the "items & feedback (A5)" section there.

import { t, getLang, onChange, STRINGS } from './i18n.js';
import { grade } from './grader.js';
import { accentBar } from './items.js';

// ----------------------------------------------------------------------
// i18n keys this module needs that app/i18n.js does not define yet
// ----------------------------------------------------------------------

export const NEEDED_I18N = {
  'feedback.yourAnswer': { fr: 'Ta réponse', en: 'Your answer' },
  'feedback.correctAnswer': { fr: 'Réponse correcte', en: 'Correct answer' },
  'feedback.noAnswer': { fr: '(pas de réponse)', en: '(no answer)' },
  'feedback.corrected': { fr: 'corrigé', en: 'corrected' },
  'feedback.notYet': { fr: 'pas encore…', en: 'not yet…' },
  'feedback.perfect': { fr: 'Parfait !', en: 'Perfect!' },
  'feedback.microCheck': { fr: 'Quelle règle s’applique ?', en: 'Which rule applies?' },
  'feedback.tryAgain': { fr: 'Pas celle-là — réessaie.', en: 'Not that one — try again.' },
  'feedback.timelineImp': {
    fr: 'imparfait — état ou décor qui dure',
    en: 'imparfait — ongoing state or background',
  },
  'feedback.timelinePc': {
    fr: 'passé composé — événement achevé, un point sur la ligne',
    en: 'passé composé — completed event, one point on the line',
  },
  'feedback.endings': { fr: 'Familles de terminaisons', en: 'Ending families' },
  'feedback.collocations': { fr: 'Constructions à retenir', en: 'Constructions to remember' },
  'feedback.whyOption': { fr: 'Ton choix', en: 'Your choice' },
};

function entry(key) {
  return NEEDED_I18N[key] || STRINGS[key] || null;
}

/** Current-language label; falls back to the shared i18n table. */
function label(key, lang) {
  const l = lang || getLang();
  const e = entry(key);
  if (e) return e[l] || e.fr || key;
  return t(key);
}

/** French puts a space before the colon; English does not. */
function colon(lang) {
  return (lang || getLang()) === 'en' ? ': ' : ' : ';
}

/** French always; « fr · en » once the EN toggle is on (the demo's pattern). */
function bilingual(key, lang) {
  const l = lang || getLang();
  const e = entry(key);
  if (!e) return t(key);
  return l === 'en' && e.en && e.en !== e.fr ? `${e.fr} · ${e.en}` : e.fr;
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

function button(className, text) {
  const b = el('button', className, text);
  b.type = 'button';
  return b;
}

function srOnly(text) {
  return el('span', 'sr-only', text);
}

// ----------------------------------------------------------------------
// Reading the item / result
// ----------------------------------------------------------------------

function optionText(item, id) {
  const found = (item.options || []).find((o) => o && o.id === id);
  if (found) return found.textFr || found.id;
  if (item.type === 'vfn') {
    if (id === 'vrai') return 'Vrai';
    if (id === 'faux') return 'Faux';
  }
  return id == null ? '' : String(id);
}

function tokenText(item, id) {
  const found = (item.options || []).find((o) => o && o.id === id);
  return found ? (found.textFr || found.id) : String(id);
}

function pairsText(item, pairs) {
  const map = pairs || {};
  return Object.keys(map)
    .map((leftId) => `${tokenText(item, leftId)} → ${tokenText(item, map[leftId])}`)
    .join(' · ');
}

/** What the learner produced, rendered as one readable line. */
function givenText(item, result) {
  const given = result && (result.given !== undefined ? result.given : result.response);
  if (given == null) return '';
  if (typeof given === 'string') return given.trim();
  if (typeof given !== 'object') return String(given);
  if (given.optionId !== undefined) return given.optionId ? optionText(item, given.optionId) : '';
  if (Array.isArray(given.order)) return given.order.map((id) => tokenText(item, id)).join(' ');
  if (given.pairs) return pairsText(item, given.pairs);
  if (given.fix !== undefined) {
    const word = Array.isArray(item.spans) && given.span != null ? item.spans[given.span] : null;
    return word ? `${word} → ${given.fix}` : String(given.fix || '');
  }
  return '';
}

/** The correct answer, rendered as one readable line. */
function answerText(item) {
  switch (item.type) {
    case 'mcq':
    case 'vfn':
      return optionText(item, item.correctOption);
    case 'reorder':
      return item.answer || (item.order || []).map((id) => tokenText(item, id)).join(' ');
    case 'match':
      return pairsText(item, item.pairs);
    case 'errorCorrect': {
      const word = Array.isArray(item.spans) && item.errorSpan != null ? item.spans[item.errorSpan] : null;
      return word ? `${word} → ${item.fix}` : String(item.fix || '');
    }
    default:
      return item.answer || '';
  }
}

/** The exact spelling to show in an accent / typo toast. */
function expectedSpelling(item, result) {
  if (result && typeof result.expected === 'string' && result.expected) return result.expected;
  if (typeof item.answer === 'string' && item.answer) return item.answer;
  return answerText(item);
}

/** What layer 2 asks the learner to reproduce — always a real string. */
function retypeTarget(item) {
  if (typeof item.answer === 'string' && item.answer) return item.answer;
  if (item.type === 'errorCorrect' && item.fix) return String(item.fix);
  if (item.type === 'reorder') return (item.order || []).map((id) => tokenText(item, id)).join(' ');
  if (item.type === 'mcq' || item.type === 'vfn') return optionText(item, item.correctOption);
  if (item.type === 'match') {
    const first = Object.keys(item.pairs || {})[0];
    if (first) return `${tokenText(item, first)} ${tokenText(item, item.pairs[first])}`;
  }
  return answerText(item);
}

function acceptedFor(item, target) {
  if (target === item.answer) return item.accepted || [];
  if (item.type === 'errorCorrect' && target === item.fix) return item.fixAccepted || [];
  return [];
}

// ----------------------------------------------------------------------
// Toasts
// ----------------------------------------------------------------------

let toastHost = null;

function host() {
  if (toastHost && toastHost.isConnected) return toastHost;
  toastHost = el('div', 'toast-host');
  toastHost.setAttribute('role', 'status');
  toastHost.setAttribute('aria-live', 'polite');
  document.body.appendChild(toastHost);
  return toastHost;
}

/**
 * Small transient notice. French is always shown; the English line appears
 * under the EN toggle.
 * @param {string} msgFr
 * @param {string} [msgEn]
 * @param {'info'|'success'|'warning'|'error'} [variant]
 * @returns {HTMLElement} the toast node (already scheduled for removal)
 */
export function toast(msgFr, msgEn, variant) {
  const kind = variant || 'info';
  const node = el('div', `toast toast-item${kind === 'info' ? '' : ` toast-${kind}`}`);
  const text = el('div', 'toast-text');
  const fr = el('div', 'toast-fr', msgFr || '');
  const en = el('div', 'toast-en', msgEn || '');
  en.hidden = !(msgEn && getLang() === 'en');
  text.append(fr, en);
  node.appendChild(text);
  host().appendChild(node);

  const unsubscribe = onChange(() => { en.hidden = !(msgEn && getLang() === 'en'); });
  const remove = () => {
    unsubscribe();
    node.classList.add('toast-leaving');
    setTimeout(() => node.remove(), 260);
  };
  setTimeout(remove, 4200);
  return node;
}

function flash(mount) {
  if (!mount) return;
  const node = el('div', 'fb-flash');
  const mark = el('span', 'fb-flash-mark', '✓');
  mark.setAttribute('aria-hidden', 'true');
  node.append(mark, srOnly(t('common.correct')));
  node.setAttribute('role', 'status');
  mount.appendChild(node);
  setTimeout(() => node.remove(), 1100);
}

// ----------------------------------------------------------------------
// Layer 3 visuals
// ----------------------------------------------------------------------

function timelineVisual(appliers) {
  const wrap = el('div', 'fb-timeline');
  const labImp = el('div', 'tl-lab');
  const barImp = el('div', 'tl-bar tl-imp');
  const labPc = el('div', 'tl-lab');
  const barPc = el('div', 'tl-bar tl-pc');
  barImp.setAttribute('aria-hidden', 'true');
  barPc.setAttribute('aria-hidden', 'true');
  wrap.append(labImp, barImp, labPc, barPc);
  appliers.push(() => {
    labImp.textContent = bilingual('feedback.timelineImp');
    labPc.textContent = bilingual('feedback.timelinePc');
  });
  return wrap;
}

function endingsVisual(endings, appliers) {
  const wrap = el('div', 'fb-endings');
  const title = el('h4', 'fb-sub');
  const row = el('div', 'fb-chip-row');
  endings.forEach((e) => {
    const text = typeof e === 'string' ? e : `${e.ending} → ${e.gender}${e.exampleFr ? ` (${e.exampleFr})` : ''}`;
    row.appendChild(el('span', 'chip fb-ending', text));
  });
  wrap.append(title, row);
  appliers.push(() => { title.textContent = bilingual('feedback.endings'); });
  return wrap;
}

function collocationsVisual(collocations, appliers) {
  const wrap = el('div', 'fb-colloc');
  const title = el('h4', 'fb-sub');
  const list = el('ul', 'fb-colloc-list');
  const noteAppliers = [];
  collocations.forEach((c) => {
    const li = el('li');
    if (typeof c === 'string') {
      li.appendChild(el('b', 'fb-fr', c));
    } else {
      li.appendChild(el('b', 'fb-fr', c.fr || ''));
      const note = el('span', 'fb-note', '');
      li.append(' ', note);
      noteAppliers.push(() => {
        const text = getLang() === 'en' ? (c.noteEn || c.noteFr) : (c.noteFr || c.noteEn);
        note.textContent = text ? `(${text})` : '';
        note.hidden = !text;
      });
    }
    list.appendChild(li);
  });
  wrap.append(title, list);
  appliers.push(() => { title.textContent = bilingual('feedback.collocations'); });
  noteAppliers.forEach((fn) => appliers.push(fn));
  return wrap;
}

function visualFor(fb, appliers) {
  if (!fb) return null;
  if (fb.errorClass === 'aspect') return timelineVisual(appliers);
  if (fb.errorClass === 'gender' && Array.isArray(fb.endings) && fb.endings.length) {
    return endingsVisual(fb.endings, appliers);
  }
  if (fb.errorClass === 'preposition' && Array.isArray(fb.collocations) && fb.collocations.length) {
    return collocationsVisual(fb.collocations, appliers);
  }
  return null;
}

// ----------------------------------------------------------------------
// Layers
// ----------------------------------------------------------------------

function layer1(item, result, appliers) {
  const fb = item.feedback || {};
  const box = el('div', 'fb-l1');

  const line = el('p', 'fb-line');
  const given = givenText(item, result);
  const wrongLabel = srOnly('');
  const wrong = el('span', given ? 'fb-wrong' : 'fb-wrong fb-wrong-empty');
  const cross = el('span', 'fb-mark fb-mark-no', '✗');
  cross.setAttribute('aria-hidden', 'true');
  const arrow = el('span', 'fb-arrow', '→');
  arrow.setAttribute('aria-hidden', 'true');
  const rightLabel = srOnly('');
  const right = el('span', 'fb-right', answerText(item));
  const tick = el('span', 'fb-mark fb-mark-ok', '✓');
  tick.setAttribute('aria-hidden', 'true');

  line.append(cross, wrongLabel, wrong, arrow, tick, rightLabel, right);
  box.appendChild(line);

  const tagFr = el('span', 'fb-tag', fb.tagFr || '');
  const tagEn = el('span', 'fb-tag-en', fb.tagEn || '');
  if (fb.tagFr || fb.tagEn) box.append(tagFr, tagEn);

  appliers.push(() => {
    const lang = getLang();
    wrong.textContent = given || label('feedback.noAnswer', lang);
    wrongLabel.textContent = `${label('feedback.yourAnswer', lang)}${colon(lang)}`;
    rightLabel.textContent = `${label('feedback.correctAnswer', lang)}${colon(lang)}`;
    tagFr.hidden = !fb.tagFr;
    tagEn.hidden = !(fb.tagEn && lang === 'en');
  });

  return box;
}

// Layer 2 — the gate. Retype for everything except mcq/vfn items that carry a
// micro-check. Returns {node, onUnlock} where onUnlock is wired by the caller.
function layer2(item, appliers, unlock) {
  const fb = item.feedback || {};
  const box = el('div', 'fb-l2');
  const micro = fb.microCheck;
  const isOption = item.type === 'mcq' || item.type === 'vfn';
  const microPresent = isOption && micro && Array.isArray(micro.options) && micro.options.length;
  // Defensive validation: a curriculum typo where microCheck.correct doesn't
  // match any of its own options.id would otherwise permanently strand the
  // learner at this gate (no button click could ever call unlock()). Fall
  // back to the retype path instead.
  const microValid = microPresent && micro.options.some((opt) => opt && opt.id === micro.correct);
  if (microPresent && !microValid) {
    console.warn(
      `[feedback] item "${item.id || '?'}" has a malformed feedback.microCheck ` +
      `(correct:"${micro.correct}" is not among its own options ids) — falling back to the retype gate.`,
    );
  }

  if (microValid) {
    const prompt = el('p', 'fb-label');
    const list = el('div', 'fb-micro');
    list.setAttribute('role', 'group');
    const verdict = el('p', 'fb-verdict');
    verdict.setAttribute('role', 'status');
    const enBits = [];

    micro.options.forEach((opt) => {
      const b = button('fb-micro-opt');
      const fr = el('span', 'fb-micro-fr', opt.textFr || opt.id);
      const en = el('span', 'fb-micro-en', opt.textEn || '');
      b.append(fr, en);
      enBits.push(() => { en.hidden = !(opt.textEn && getLang() === 'en'); });
      b.addEventListener('click', () => {
        if (opt.id === micro.correct) {
          b.classList.add('fb-micro-ok');
          list.querySelectorAll('button').forEach((n) => { n.disabled = true; });
          verdict.className = 'fb-verdict fb-verdict-ok';
          verdict.textContent = `✓ ${label('feedback.perfect')}`;
          unlock();
        } else {
          b.classList.add('fb-micro-no');
          b.disabled = true;
          verdict.className = 'fb-verdict fb-verdict-no';
          verdict.textContent = label('feedback.tryAgain');
        }
      });
      list.appendChild(b);
    });

    box.append(prompt, list, verdict);
    appliers.push(() => {
      // A microCheck may carry its own question. The generic label asks
      // "Quelle règle s'applique ?", which only fits a rule-shaped check; the
      // form-shaped ones generated for the all-QCM modules ask which form was
      // correct instead, and would read as a non-sequitur under that label.
      const own = micro.questionFr
        ? (getLang() === 'en' && micro.questionEn && micro.questionEn !== micro.questionFr
          ? `${micro.questionFr} · ${micro.questionEn}`
          : micro.questionFr)
        : null;
      prompt.textContent = own || bilingual('feedback.microCheck');
      enBits.forEach((fn) => fn());
    });
    return { node: box, focus: () => { const first = list.querySelector('button'); if (first) first.focus(); } };
  }

  // Retype gate.
  const target = retypeTarget(item);
  const accepted = acceptedFor(item, target);
  const lab = el('label', 'fb-label');
  const input = el('input', 'input fb-retype');
  input.type = 'text';
  input.id = `fb-retype-${item.id || Math.random().toString(36).slice(2)}`;
  input.autocomplete = 'off';
  input.spellcheck = false;
  input.setAttribute('autocapitalize', 'off');
  input.setAttribute('autocorrect', 'off');
  input.lang = 'fr';
  lab.htmlFor = input.id;
  const verdict = el('p', 'fb-verdict');
  verdict.setAttribute('role', 'status');
  const bar = accentBar(input);

  let accentToasted = false;
  let unlocked = false;

  function evaluate() {
    if (unlocked) return; // the gate is a latch: reproduced once is enough
    const value = input.value;
    if (!value.trim()) {
      verdict.className = 'fb-verdict';
      verdict.textContent = '';
      return;
    }
    const r = grade({ type: 'cloze', answer: target, accepted }, value);
    if (r.verdict === 'incorrect') {
      verdict.className = 'fb-verdict fb-verdict-no';
      verdict.textContent = label('feedback.notYet');
      return;
    }
    if (r.verdict === 'correctWarn') {
      verdict.className = 'fb-verdict fb-verdict-warn';
      verdict.textContent = `✓ ${label('feedback.accentWarn')}${colon()}${target}`;
      if (!accentToasted) {
        accentToasted = true;
        accentToast(target);
      }
    } else {
      verdict.className = 'fb-verdict fb-verdict-ok';
      verdict.textContent = `✓ ${label('feedback.perfect')}`;
    }
    unlocked = true;
    unlock();
  }

  input.addEventListener('input', evaluate);
  input.addEventListener('keydown', (e) => {
    if (e.key !== 'Enter') return;
    e.preventDefault();
    evaluate();
    if (unlocked) box.dispatchEvent(new CustomEvent('fb-enter', { bubbles: true }));
  });

  box.append(lab, input, verdict, bar);
  appliers.push(() => {
    lab.textContent = bilingual('feedback.retype');
    bar.applyLang();
  });
  return { node: box, focus: () => input.focus() };
}

function accentToast(expected) {
  const e = entry('feedback.accentWarn') || {
    fr: 'Correct — attention à l’accent',
    en: 'Correct — watch the accent',
  };
  toast(`✓ ${e.fr} : ${expected}`, `✓ ${e.en}: ${expected}`, 'warning');
}

function layer3(item, result, appliers) {
  const fb = item.feedback || {};
  const hasWhy = fb.whyEn || fb.whyFr;
  const visualAppliers = [];
  const visual = visualFor(fb, visualAppliers);
  const given = result && (result.given !== undefined ? result.given : result.response);
  const chosen = given && typeof given === 'object' ? given.optionId : null;
  const optionWhy = fb.optionWhy && chosen ? fb.optionWhy[chosen] : null;
  if (!hasWhy && !visual && !optionWhy) return null;

  const box = el('details', 'fb-details fb-l3');
  const summary = el('summary', 'fb-summary');
  const body = el('div', 'fb-body');
  box.append(summary, body);

  if (fb.whyEn) {
    const p = el('p', 'fb-why-en');
    p.append(el('b', null, 'EN'), ` — ${fb.whyEn}`);
    body.appendChild(p);
  }
  if (fb.whyFr) {
    const p = el('p', 'fb-why-fr');
    p.append(el('b', null, 'FR'), ` — ${fb.whyFr}`);
    body.appendChild(p);
  }
  if (visual) body.appendChild(visual);

  if (optionWhy) {
    const p = el('p', 'fb-option-why');
    const strong = el('b', null, '');
    const text = document.createTextNode('');
    p.append(strong, text);
    body.appendChild(p);
    appliers.push(() => {
      const lang = getLang();
      strong.textContent = `${label('feedback.whyOption', lang)} « ${optionText(item, chosen)} » — `;
      text.textContent = (lang === 'en' ? optionWhy.en || optionWhy.fr : optionWhy.fr || optionWhy.en) || '';
    });
  }

  appliers.push(() => { summary.textContent = bilingual('feedback.why'); });
  visualAppliers.forEach((fn) => appliers.push(fn));
  return box;
}

function layer4(item, appliers) {
  const fb = item.feedback || {};
  const examples = Array.isArray(fb.moreExamples) ? fb.moreExamples : [];
  if (!examples.length) return null;

  const box = el('details', 'fb-details fb-l4');
  const summary = el('summary', 'fb-summary');
  const list = el('ul', 'fb-examples');
  box.append(summary, list);

  const noteAppliers = [];
  examples.forEach((ex) => {
    const li = el('li');
    li.appendChild(el('b', 'fb-fr', ex.fr || ''));
    const note = el('span', 'fb-note', '');
    li.append(' ', note);
    list.appendChild(li);
    noteAppliers.push(() => {
      const lang = getLang();
      const text = lang === 'en' ? (ex.noteEn || ex.noteFr) : (ex.noteFr || ex.noteEn);
      note.textContent = text ? `(${text})` : '';
      note.hidden = !text;
    });
  });

  appliers.push(() => { summary.textContent = bilingual('feedback.moreExamples'); });
  noteAppliers.forEach((fn) => appliers.push(fn));
  return box;
}

function alsoNoticed(result, appliers) {
  const list = Array.isArray(result && result.alsoNoticed) ? result.alsoNoticed : [];
  if (!list.length) return null;
  const box = el('div', 'fb-also');
  const title = el('h4', 'fb-sub');
  const ul = el('ul', 'fb-also-list');
  const itemAppliers = [];
  list.forEach((entryText) => {
    const li = el('li');
    ul.appendChild(li);
    itemAppliers.push(() => {
      const lang = getLang();
      if (typeof entryText === 'string') li.textContent = entryText;
      else li.textContent = (lang === 'en' ? entryText.en || entryText.fr : entryText.fr || entryText.en) || '';
    });
  });
  box.append(title, ul);
  appliers.push(() => { title.textContent = bilingual('feedback.alsoNoticed'); });
  itemAppliers.forEach((fn) => appliers.push(fn));
  return box;
}

// ----------------------------------------------------------------------
// Public entry point
// ----------------------------------------------------------------------

/**
 * Show feedback for one graded answer.
 * @param {object} item - the curriculum item
 * @param {{verdict:string, label:string, expected:*, given?:*, alsoNoticed?:Array}} result
 * @param {HTMLElement} mount
 * @returns {Promise<void>} resolves when the learner may continue
 */
export function showFeedback(item, result, mount) {
  if (!result) return Promise.resolve();
  const verdict = result.verdict;
  const kind = result.label;

  if (verdict === 'correct' && (kind === 'exact' || kind === 'synonym')) {
    flash(mount);
    return Promise.resolve();
  }

  if (verdict === 'correct' && kind === 'typo-tolerant') {
    flash(mount);
    const expected = expectedSpelling(item, result);
    toast(
      `${label('feedback.corrected', 'fr')} : ${expected}`,
      `${label('feedback.corrected', 'en')}: ${expected}`,
      'success',
    );
    return Promise.resolve();
  }

  if (verdict === 'correctWarn') {
    accentToast(expectedSpelling(item, result));
    return Promise.resolve();
  }

  if (verdict !== 'incorrect') return Promise.resolve();

  // ---- the 4-layer mistake card ----
  // Fix round 1 (A7 review, Important #3): same dispose contract as
  // renderItem — a card that is torn down before the learner clicks
  // Continuer must not leave its i18n subscription (and the card subtree it
  // pins) behind. Additive; `await showFeedback(...)` is unaffected.
  let disposeFn = null;
  const promise = new Promise((resolve) => {
    const appliers = [];
    let settled = false;
    let everMounted = false;
    let unsubscribe = null;

    const drop = () => {
      if (unsubscribe) unsubscribe();
      unsubscribe = null;
    };
    disposeFn = drop;

    const card = el('section', 'fb-card');
    card.setAttribute('aria-live', 'polite');
    if (item.feedback && item.feedback.errorClass) card.dataset.errorClass = item.feedback.errorClass;

    const cont = button('btn fb-continue');
    cont.disabled = true;
    const unlock = () => { cont.disabled = false; };

    const l1 = layer1(item, result, appliers);
    const l2 = layer2(item, appliers, unlock);
    const l3 = layer3(item, result, appliers);
    const l4 = layer4(item, appliers);
    const also = alsoNoticed(result, appliers);

    l2.node.appendChild(cont);
    card.append(l1, l2.node);
    if (l3) card.appendChild(l3);
    if (l4) card.appendChild(l4);
    if (also) card.appendChild(also);

    function done() {
      if (settled || cont.disabled) return;
      settled = true;
      drop();
      cont.disabled = true;
      card.classList.add('fb-done');
      resolve();
    }

    cont.addEventListener('click', done);
    // Enter inside the retype field continues once the gate is open.
    card.addEventListener('fb-enter', done);

    function applyLang() {
      if (everMounted && !card.isConnected) {
        drop();
        return;
      }
      cont.textContent = t('session.continue');
      appliers.forEach((fn) => fn());
    }

    // Mount first, so the initial applyLang() sees a connected card.
    mount.appendChild(card);
    everMounted = card.isConnected;

    unsubscribe = onChange(applyLang);
    applyLang();
    if (l2.focus) l2.focus();
  });

  promise.dispose = () => { if (disposeFn) disposeFn(); };
  return promise;
}
