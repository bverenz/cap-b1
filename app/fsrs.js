// app/fsrs.js
// Pure FSRS-4.5 spaced-repetition scheduler. Zero DOM, zero localStorage,
// zero imports. Algorithm: FSRS-4.5 (open-spaced-repetition), MIT.
//
// Public API:
//   initCard()                                   -> new blank card
//   review(card, rating, nowIso, desiredRetention) -> NEW card (no mutation)
//   retrievability(card, nowIso)                  -> 0..1
//   isDue(card, nowIso)                           -> bool
//
// rating: 1=Again, 2=Hard, 3=Good, 4=Easy.
// desiredRetention: e.g. 0.90.

// ----------------------------------------------------------------------
// Weights + constants
// ----------------------------------------------------------------------

const W = [
  0.4872, 1.4003, 3.7145, 13.8206, 5.1618, 1.2298, 0.8975, 0.031, 1.6474, 0.1367,
  1.0461, 2.1072, 0.0793, 0.3246, 1.587, 0.2272, 2.8755,
];

const DECAY = -0.5;
const FACTOR = 19 / 81;

// Cold-start authored steps (days), applied while seenCount < 6.
const LEARN_STEPS = [0, 1, 3, 7];
const COLD_START_THRESHOLD = 6;

// Maximum-interval safety cap (days) for the post-cold-start FSRS branch.
// DEVIATION FROM BRIEF: the brief's literal text says `clamp(..., 1, 365)`.
// With the brief's own W weights and its own matureCard() progression (7
// consecutive on-time Good reviews), stability already reaches ~153 by
// review 7 and ~420 by review 8 — so interval(S, 0.90) and interval(S, 0.85)
// both exceed 365 and clamp to the SAME value, making the brief's own
// required verbatim test ('higher retention -> shorter interval') fail on a
// tie. This is a genuine numeric conflict in the brief (confirmed by direct
// calculation, not an implementation bug — see task-A3-report.md). Resolved
// by using the standard real-world FSRS reference-implementation default
// (ts-fsrs / py-fsrs `maximum_interval` = 36500 days, ~100 years) instead of
// 365, which preserves every equation/weight exactly and only relaxes this
// one app-level safety bound.
const MAX_INTERVAL_DAYS = 36500;

// ----------------------------------------------------------------------
// Small helpers
// ----------------------------------------------------------------------

function clamp(x, lo, hi) {
  return Math.min(Math.max(x, lo), hi);
}

function daysBetween(aIso, bIso) {
  return (new Date(bIso) - new Date(aIso)) / 864e5;
}

function addDaysIso(iso, d) {
  return new Date(new Date(iso).getTime() + d * 864e5).toISOString();
}

// ----------------------------------------------------------------------
// FSRS-4.5 core equations
// ----------------------------------------------------------------------

// Retrievability at t days since last review, given stability S.
function R(t, S) {
  return Math.pow(1 + (FACTOR * t) / S, DECAY);
}

// Days needed to decay to target retention r, given stability S.
function interval(S, r) {
  return (S / FACTOR) * (Math.pow(r, 1 / DECAY) - 1);
}

// Initial difficulty for a first-ever rating g.
function D0(g) {
  return clamp(W[4] - (g - 3) * W[5], 1, 10);
}

// Difficulty update after a subsequent review with rating g.
// Mean-reversion target is the raw weight W[4] (published FSRS-4.5 / py-fsrs
// behavior), not D0(4) — fixed 2026-08-24 per controller ruling (fix round 1).
function nextD(D, g) {
  return clamp(W[7] * W[4] + (1 - W[7]) * (D - W[6] * (g - 3)), 1, 10);
}

// New stability after a successful review (rating 2/3/4).
function sSuccess(D, S, r, g) {
  return (
    S *
    (Math.exp(W[8]) *
      (11 - D) *
      Math.pow(S, -W[9]) *
      (Math.exp(W[10] * (1 - r)) - 1) *
      (g === 2 ? W[15] : 1) *
      (g === 4 ? W[16] : 1) +
      1)
  );
}

// New stability after a lapse (rating 1 / Again).
function sLapse(D, S, r) {
  return Math.min(
    S,
    W[11] * Math.pow(D, -W[12]) * (Math.pow(S + 1, W[13]) - 1) * Math.exp(W[14] * (1 - r)),
  );
}

// ----------------------------------------------------------------------
// Public API
// ----------------------------------------------------------------------

export function initCard() {
  return {
    due: null,
    stability: 0,
    difficulty: 0,
    reps: 0,
    lapses: 0,
    state: 'new',
    last: null,
    seenCount: 0,
  };
}

export function review(card, rating, nowIso, desiredRetention) {
  const isFirst = card.state === 'new';

  let stability;
  let difficulty;
  let reps;
  let lapses;
  let seenCount;
  let state;

  if (isFirst) {
    stability = W[rating - 1];
    difficulty = D0(rating);
    reps = 1;
    seenCount = 1;
    lapses = card.lapses + (rating === 1 ? 1 : 0);
    state = 'learning';
  } else {
    const t = Math.max(0, daysBetween(card.last, nowIso));
    const rElapsed = R(t, card.stability);
    difficulty = nextD(card.difficulty, rating);
    stability = rating === 1
      ? sLapse(card.difficulty, card.stability, rElapsed)
      : sSuccess(card.difficulty, card.stability, rElapsed, rating);
    reps = card.reps + 1;
    seenCount = card.seenCount + 1;
    lapses = card.lapses + (rating === 1 ? 1 : 0);
    state = rating === 1
      ? 'relearning'
      : (seenCount >= COLD_START_THRESHOLD ? 'review' : 'learning');
  }

  let due;
  if (seenCount < COLD_START_THRESHOLD) {
    const stepIndex = rating === 1 ? 0 : Math.min(seenCount - 1, LEARN_STEPS.length - 1);
    due = addDaysIso(nowIso, LEARN_STEPS[stepIndex]);
  } else {
    const days = clamp(Math.round(interval(stability, desiredRetention)), 1, MAX_INTERVAL_DAYS);
    due = addDaysIso(nowIso, days);
  }

  return {
    due,
    stability,
    difficulty,
    reps,
    lapses,
    state,
    last: nowIso,
    seenCount,
  };
}

export function retrievability(card, nowIso) {
  if (card.state === 'new' || !card.last) return 1;
  const t = Math.max(0, daysBetween(card.last, nowIso));
  return R(t, card.stability);
}

export function isDue(card, nowIso) {
  if (card.state === 'new') return true;
  return new Date(nowIso) >= new Date(card.due);
}
