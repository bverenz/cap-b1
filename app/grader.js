// app/grader.js
// Pure answer-grading core for every exercise type. Zero DOM, zero
// localStorage, zero imports. Consumed by app/tests.js and (later) by the
// exercise-runner UI.
//
// Three rules below deliberately SUPERSEDE the original task brief — the
// stage-4 typo formula, the minimal-pair guard, and homophoneStrict
// dictation — each per a controller design ruling. The rule as it now
// stands is documented at its implementation site; the round-by-round
// history lives in .superpowers/sdd/2026-08-23-cap-b1-stage1/
// task-A2-report.md and task-A2-review.md.
//
// Structural invariant worth knowing before editing: once a response has
// been normalized, every comparison works on TOKEN ARRAYS, never on raw
// strings. That is what keeps punctuation attached to a word ("sûr,",
// "(tâche)", "« bonjour »") from hiding it from a check, and it must hold
// uniformly across the whole ladder — exact, minimal-pair guard,
// accent-lenient, typo — or a learner slips between two steps that
// disagree about punctuation.

// ----------------------------------------------------------------------
// String normalization
// ----------------------------------------------------------------------

const APOSTROPHE_VARIANTS = /[’´‘]/g; // ’ ´ ‘ → '
const TERMINAL_PUNCT = /[.!?;:,]+\s*$/;

/**
 * NFC-normalize, lowercase, unify apostrophe variants, collapse whitespace,
 * trim, and strip terminal sentence punctuation ( . ! ? ; : , ).
 */
export function normalize(s) {
  let out = String(s).normalize('NFC').toLowerCase();
  out = out.replace(APOSTROPHE_VARIANTS, "'");
  out = out.replace(/\s+/g, ' ').trim();
  out = out.replace(TERMINAL_PUNCT, '').trim();
  return out;
}

/**
 * NFD-decompose and strip Unicode combining marks (accents), leaving base
 * letters (é → e, ç → c, …). Ligatures such as œ have no decomposition and
 * pass through unchanged.
 */
export function stripAccents(s) {
  return String(s).normalize('NFD').replace(/[̀-ͯ]/g, '');
}

// Dictation strips ALL punctuation, not just terminal — a learner
// transcribing speech is not being tested on commas. Apostrophes stay:
// they are word-forming (j'ai, l'école).
function dictationNormalize(s) {
  let out = String(s).normalize('NFC').toLowerCase();
  out = out.replace(APOSTROPHE_VARIANTS, "'");
  out = out.replace(/[^\p{L}\p{N}\s']/gu, ' ');
  out = out.replace(/\s+/g, ' ').trim();
  return out;
}

// ----------------------------------------------------------------------
// Tokenization — the one tokenizer every comparison below shares
// ----------------------------------------------------------------------

// Punctuation at a token's edges is dropped; apostrophes are kept, so
// l'école stays a single token and l'a never collapses into la.
const TOKEN_EDGE_PUNCT = /^[^\p{L}\p{N}']+|[^\p{L}\p{N}']+$/gu;

function tokenizeForCompare(s) {
  return s.split(' ').map((t) => t.replace(TOKEN_EDGE_PUNCT, '')).filter(Boolean);
}

// ----------------------------------------------------------------------
// Minimal pairs
// ----------------------------------------------------------------------

export const MINIMAL_PAIRS = new Set([
  'a', 'à',
  'ou', 'où',
  'du', 'dû',
  'sur', 'sûr',
  'la', 'là',
  'mur', 'mûr',
  'cru', 'crû',
  'tache', 'tâche',
  'jeune', 'jeûne',
]);

// Minimal-pair guard — supersedes the brief's aligned-tokens-only version.
// Two complementary checks over punctuation-stripped tokens; either one
// firing means "this candidate does not match the response":
//
//   1. Membership (count-independent): every MINIMAL_PAIRS word in the
//      answer must appear verbatim — accent intact — somewhere among the
//      response tokens. Deliberately asymmetric, and independent of token
//      counts, so it survives a dropped hyphen splitting one token in two.
//   2. Alignment (only when token counts match): an aligned pair that are
//      both MINIMAL_PAIRS words and differ is a hit even though check 1 is
//      satisfied. This catches a straight SWAP — "il a été à Paris" →
//      "il à été a Paris" keeps both members present, just traded — which
//      membership alone reads as clean.
function minimalPairGuard(aTokens, bTokens) {
  for (const at of aTokens) {
    if (MINIMAL_PAIRS.has(at) && !bTokens.includes(at)) return true;
  }

  if (aTokens.length === bTokens.length) {
    for (let i = 0; i < aTokens.length; i++) {
      const at = aTokens[i];
      const bt = bTokens[i];
      if (at !== bt && MINIMAL_PAIRS.has(at) && MINIMAL_PAIRS.has(bt)) return true;
    }
  }

  return false;
}

// ----------------------------------------------------------------------
// Damerau-Levenshtein distance (true/full variant, adjacent transposition
// counts as a single edit; based on the standard Lowrance/Wagner algorithm)
// ----------------------------------------------------------------------

export function damerau(a, b) {
  const n = a.length;
  const m = b.length;
  if (n === 0) return m;
  if (m === 0) return n;

  const maxdist = n + m;
  const d = [];
  for (let i = 0; i <= n + 1; i++) d.push(new Array(m + 2).fill(0));

  d[0][0] = maxdist;
  for (let i = 0; i <= n; i++) {
    d[i + 1][0] = maxdist;
    d[i + 1][1] = i;
  }
  for (let j = 0; j <= m; j++) {
    d[0][j + 1] = maxdist;
    d[1][j + 1] = j;
  }

  const da = new Map();
  for (let i = 1; i <= n; i++) {
    let db = 0;
    for (let j = 1; j <= m; j++) {
      const k = da.get(b[j - 1]) || 0;
      const l = db;
      let cost;
      if (a[i - 1] === b[j - 1]) {
        cost = 0;
        db = j;
      } else {
        cost = 1;
      }
      d[i + 1][j + 1] = Math.min(
        d[i][j] + cost, // substitution (or match)
        d[i + 1][j] + 1, // insertion
        d[i][j + 1] + 1, // deletion
        d[k][l] + (i - k - 1) + 1 + (j - l - 1), // transposition
      );
    }
    da.set(a[i - 1], i);
  }
  return d[n + 1][m + 1];
}

// ----------------------------------------------------------------------
// Token-aligned, morphology-safe typo tolerance
//
// Supersedes the brief's whole-string threshold `max(1, floor(A.length/6))`,
// which handed full credit to meaning-changing French slips (étais/était,
// partes/pars, l'a/la) and scaled unboundedly with sentence length.
//
// Token counts must already match (the caller enforces that). A differing
// token pair is tolerated only if ALL of:
//   (a) both tokens are at least 5 characters
//   (b) their Damerau-Levenshtein distance is exactly 1
//   (c) the edit ends before the answer token's last 2 characters — French
//       inflection lives at the ending (-s -t -e -es -ent, é/er/ez)
//   (d) the edit touches no apostrophe (elision: l'a/la, m'a/ma)
//   (e) neither token is a MINIMAL_PAIRS word
//   (f) unless the edit is a transposition, the edited character is not a
//       vowel inside the answer token's last 4 characters — a near-ending
//       vowel change is morphology, not a typing slip (parlons/parlions,
//       restaurant/restaurent), while a transposition there stays
//       tolerated (restaurant/restuarant)
// and at most one token may differ per three answer tokens, capped at 2
// overall, with a floor of 1 so a single-token answer can still qualify.
// ----------------------------------------------------------------------

const VOWELS = new Set(['a', 'e', 'i', 'o', 'u', 'y', 'à', 'â', 'é', 'è', 'ê', 'ë', 'î', 'ï', 'ô', 'ù', 'û', 'œ']);

// Locates the single edit between `a` and `b` (assumes damerau(a,b) === 1)
// by trimming the common prefix and suffix. `start` is shared by both
// sides; the span is zero-width on whichever side lacks the edited
// character (an insertion into `a`, or a deletion from it).
function singleEditSpan(a, b) {
  const la = a.length;
  const lb = b.length;
  let p = 0;
  while (p < la && p < lb && a[p] === b[p]) p++;
  const maxSuffix = Math.min(la - p, lb - p);
  let s = 0;
  while (s < maxSuffix && a[la - 1 - s] === b[lb - 1 - s]) s++;
  return { start: p, aEnd: la - s, bEnd: lb - s };
}

// The characters the edit actually touches, both sides concatenated: two
// for a substitution or a transposition, one for an insertion or deletion
// (it exists only on the longer side).
function editedChars(a, b, span) {
  return a.slice(span.start, span.aEnd) + b.slice(span.start, span.bEnd);
}

function isTolerableTokenEdit(aTok, rTok) {
  if (aTok.length < 5 || rTok.length < 5) return false; // (a)
  if (MINIMAL_PAIRS.has(aTok) || MINIMAL_PAIRS.has(rTok)) return false; // (e)
  if (damerau(aTok, rTok) !== 1) return false; // (b)

  const span = singleEditSpan(aTok, rTok);
  const touched = editedChars(aTok, rTok, span);
  if (touched.includes("'")) return false; // (d)
  if (span.aEnd > aTok.length - 2) return false; // (c)

  // span width: 0 insertion, 1 substitution/deletion, 2 transposition
  const isTransposition = aTok.length === rTok.length && span.aEnd - span.start === 2;
  if (!isTransposition
    && span.start >= aTok.length - 4
    && [...touched].some((ch) => VOWELS.has(ch))) return false; // (f)

  return true;
}

// Caller guarantees aTokens.length === rTokens.length && > 0.
function typoTolerantMatch(aTokens, rTokens) {
  const maxDiff = Math.max(1, Math.min(2, Math.floor(aTokens.length / 3)));
  let diffCount = 0;
  for (let i = 0; i < aTokens.length; i++) {
    if (aTokens[i] === rTokens[i]) continue;
    diffCount++;
    if (!isTolerableTokenEdit(aTokens[i], rTokens[i])) return false;
  }
  return diffCount > 0 && diffCount <= maxDiff;
}

// ----------------------------------------------------------------------
// Core string comparison — the grading ladder for one (candidate,
// response) pair, both already normalized.
// ----------------------------------------------------------------------

/**
 * @returns {{verdict: string, label: string}|null} null means "this
 * candidate does not match" — including when the minimal-pair guard fires.
 * The caller simply moves on to the next candidate; only when every
 * candidate has returned null is the response graded incorrect.
 */
function compareCore(a, r) {
  if (r === a) return { verdict: 'correct', label: 'exact' };

  const aTokens = tokenizeForCompare(a);
  const rTokens = tokenizeForCompare(r);

  // A different number of tokens means a different sentence: only the raw
  // equality above can pass. (Accent-stripping never changes token
  // structure, so no accent-lenient match is lost here, and typo tolerance
  // requires alignment by construction.)
  if (aTokens.length === 0 || aTokens.length !== rTokens.length) return null;

  // Punctuation-only difference: every token matches character for
  // character. `exact` is the honest label — an accent difference could
  // not survive token-wise `===`.
  if (aTokens.every((t, i) => t === rTokens[i])) return { verdict: 'correct', label: 'exact' };

  if (minimalPairGuard(aTokens, rTokens)) return null;

  // Accent-lenient, compared PER TOKEN like every other rung of the
  // ladder: a learner who drops the accents usually drops the attached
  // comma too, and a whole-string compare here would send them to
  // `incorrect` for the comma alone.
  if (aTokens.every((t, i) => stripAccents(t) === stripAccents(rTokens[i]))) {
    return { verdict: 'correctWarn', label: 'accent-lenient' };
  }

  if (typoTolerantMatch(aTokens, rTokens)) return { verdict: 'correct', label: 'typo-tolerant' };

  return null;
}

// Shared pipeline for every string-response item type, given a normalizer
// (general `normalize`, or dictation's strip-all-punctuation variant).
//
// The model answer is simply the first candidate: it is graded by the same
// ladder as every accepted[] entry, and a guard hit against it disqualifies
// only itself. (Hard-stopping on the primary answer would silently disable
// accepted[] for any item whose answer contains a, à, la, là, du, … —
// among the most frequent words in French.) The only thing that
// distinguishes the primary answer is that a match on it is not a synonym.
function gradeStringLike(item, response, normalizeFn) {
  const expected = item.answer;
  const r = normalizeFn(response);
  const candidates = [item.answer, ...(Array.isArray(item.accepted) ? item.accepted : [])];

  for (let i = 0; i < candidates.length; i++) {
    const hit = compareCore(normalizeFn(candidates[i]), r);
    if (!hit) continue;
    const isSynonym = i > 0 && (hit.label === 'exact' || hit.label === 'accent-lenient');
    return { verdict: hit.verdict, label: isSynonym ? 'synonym' : hit.label, expected };
  }

  return { verdict: 'incorrect', label: 'wrong', expected };
}

// ----------------------------------------------------------------------
// Dictation
// ----------------------------------------------------------------------

// Reduces a verb-ending homophone token to its shared root, or null if the
// token doesn't end in one of the é / er / ez forms.
function verbEndingRoot(tok) {
  if (tok.length > 2 && (tok.endsWith('ez') || tok.endsWith('er'))) return tok.slice(0, -2);
  if (tok.length > 1 && tok.endsWith('é')) return tok.slice(0, -1);
  return null;
}

function homophoneEndingMismatch(a, r) {
  if (a === r) return false;
  const ra = verbEndingRoot(a);
  const rr = verbEndingRoot(r);
  return ra !== null && rr !== null && ra === rr;
}

// homophoneStrict dictation, per controller ruling: ZERO typo tolerance and
// zero accent-leniency — only a literal match after dictationNormalize
// (punctuation and case stripped, accents intact) counts. Typo tolerance
// here forgave exactly what a dictation exercise exists to test: dropped
// silent plural marks ("les enfants" → "les enfant") and single-edit
// homophone swaps (es/est, son/sont, ais/ait).
//
// The two per-token guards below can only ever reject a candidate the
// exact comparison would reject anyway (both require a differing token,
// which already breaks equality). They are kept as the explicit encoding
// of the brief's é/er/ez rule and the minimal-pair rule for this item
// type, so that loosening the exact-match rule later cannot silently drop
// them. Like everywhere else, a guard hit disqualifies this candidate
// only, never the whole item.
function dictationStrictCandidateMatches(candidate, r, rTokens) {
  const cTokens = tokenizeForCompare(candidate);
  if (cTokens.length === rTokens.length) {
    for (let i = 0; i < cTokens.length; i++) {
      if (homophoneEndingMismatch(cTokens[i], rTokens[i])) return false;
    }
  }
  if (minimalPairGuard(cTokens, rTokens)) return false;
  return candidate === r;
}

function gradeDictationHomophoneStrict(item, response) {
  const expected = item.answer;
  const r = dictationNormalize(response);
  const rTokens = tokenizeForCompare(r);
  const candidates = [item.answer, ...(Array.isArray(item.accepted) ? item.accepted : [])];

  for (let i = 0; i < candidates.length; i++) {
    if (dictationStrictCandidateMatches(dictationNormalize(candidates[i]), r, rTokens)) {
      return { verdict: 'correct', label: i === 0 ? 'exact' : 'synonym', expected };
    }
  }

  return { verdict: 'incorrect', label: 'wrong', expected };
}

function gradeDictation(item, response) {
  if (item.homophoneStrict) return gradeDictationHomophoneStrict(item, response);
  return gradeStringLike(item, response, dictationNormalize);
}

// ----------------------------------------------------------------------
// Generic cloze-family string grading (cloze, clozeLemma, transform,
// translate) — the transform/keyword exam rule, then the shared pipeline
// ----------------------------------------------------------------------

function gradeClozeFamily(item, response) {
  if (item.type === 'transform' && item.keyword
    && !normalize(response).includes(normalize(item.keyword))) {
    return { verdict: 'incorrect', label: 'wrong', expected: item.answer };
  }
  return gradeStringLike(item, response, normalize);
}

// ----------------------------------------------------------------------
// C-test (multi-gap passage completion)
//
// Authored shape (content/modules/b11-m00.json, item.type === 'ctest'):
// item.spans = [{id, stub, answer, word, point, hintFr, hintEn}, …]. `stub`
// is the visible word-start items.js renders inline in the passage; `answer`
// is the missing ending graded here — the same role item.answer plays for
// every other string-response type, just scoped to one gap. `word` (stub +
// answer) is authoring/feedback-only, never read by the grader. No span in
// the authored data carries its own `accepted` array, but one is supported
// here for parity with every other string-response type, exactly as the gap
// contract's `{id, answer, accepted?}` shape allows.
//
// response = {gaps: {<gapId>: <text>}} — one gap's worth of the SUFFIX the
// learner typed (never the whole reconstructed word). Each gap is graded
// through the same gradeStringLike() pipeline as a standalone cloze item, so
// accent-lenient / typo-tolerant leniency and minimal-pair strictness all
// apply per gap exactly as they do everywhere else.
// ----------------------------------------------------------------------

function gradeCtest(item, response) {
  const spans = Array.isArray(item.spans) ? item.spans : [];
  const given = (response && typeof response === 'object' && response.gaps) || {};
  const perGap = {};
  const expected = {};
  let correct = 0;

  spans.forEach((sp) => {
    const gapResponse = given[sp.id] == null ? '' : given[sp.id];
    const gapResult = gradeStringLike({ answer: sp.answer, accepted: sp.accepted }, gapResponse, normalize);
    perGap[sp.id] = { verdict: gapResult.verdict, label: gapResult.label };
    expected[sp.id] = sp.answer;
    if (gapResult.verdict !== 'incorrect') correct += 1;
  });

  const score = spans.length ? correct / spans.length : 0;
  // Item-level verdict is a simple pass/fail on the gap fraction — never
  // correctWarn (that nuance lives in perGap, per gap); label is always
  // 'exact' since there is no single "spelling" to hand back at this level.
  return {
    verdict: score >= 0.5 ? 'correct' : 'incorrect',
    label: 'exact',
    expected,
    perGap,
    score,
  };
}

// ----------------------------------------------------------------------
// Non-string types
// ----------------------------------------------------------------------

const verdictFor = (ok, expected) => (ok
  ? { verdict: 'correct', label: 'exact', expected }
  : { verdict: 'incorrect', label: 'wrong', expected });

function gradeOption(item, response) {
  return verdictFor(!!response && response.optionId === item.correctOption, item.correctOption);
}

function gradeMatch(item, response) {
  const wantKeys = Object.keys(item.pairs || {});
  const gotPairs = (response && response.pairs) || {};
  const ok = wantKeys.length === Object.keys(gotPairs).length
    && wantKeys.every((k) => gotPairs[k] === item.pairs[k]);
  return verdictFor(ok, item.pairs);
}

function gradeReorder(item, response) {
  const got = (response && response.order) || [];
  const ok = Array.isArray(item.order) && Array.isArray(got)
    && item.order.length === got.length
    && item.order.every((v, i) => v === got[i]);
  return verdictFor(ok, item.order);
}

function gradeErrorCorrect(item, response) {
  const expected = item.fix;
  if (!response || response.span !== item.errorSpan) return verdictFor(false, expected);

  const fixResult = grade(
    { type: 'cloze', answer: item.fix, accepted: item.fixAccepted || [] },
    response.fix,
  );
  if (fixResult.verdict === 'incorrect') return verdictFor(false, expected);
  return { verdict: fixResult.verdict, label: fixResult.label, expected };
}

// ----------------------------------------------------------------------
// Public entry point
// ----------------------------------------------------------------------

/**
 * Grade a learner response against an exercise item.
 * @returns {{verdict: 'correct'|'correctWarn'|'incorrect', label: 'exact'|'accent-lenient'|'typo-tolerant'|'synonym'|'wrong', expected: *}}
 *   ctest additionally carries `perGap: {<gapId>: {verdict, label}}` and
 *   `score` (fraction of gaps correct, [0,1]) — see gradeCtest() above.
 */
export function grade(item, response) {
  switch (item.type) {
    case 'mcq':
    case 'vfn':
      return gradeOption(item, response);
    case 'match':
      return gradeMatch(item, response);
    case 'reorder':
      return gradeReorder(item, response);
    case 'errorCorrect':
      return gradeErrorCorrect(item, response);
    case 'dictation':
      return gradeDictation(item, response);
    case 'ctest':
      return gradeCtest(item, response);
    default:
      // cloze, clozeLemma, transform, translate (and any unrecognized
      // string-response type) share the generic pipeline.
      return gradeClozeFamily(item, response);
  }
}

// ----------------------------------------------------------------------
// FSRS rating mapping
// ----------------------------------------------------------------------

/**
 * @param {{verdict: string, label: string}} result - a grade() return value
 * @param {number} elapsedMs - time taken to answer
 * @returns {1|2|3|4} FSRS rating: 1 Again, 2 Hard, 3 Good, 4 Easy
 */
export function toFsrsRating(result, elapsedMs) {
  if (result.verdict === 'incorrect') return 1;
  if (result.verdict === 'correctWarn' || result.label === 'typo-tolerant') return 2;
  return elapsedMs < 8000 ? 4 : 3;
}
