// app/session.js
// Pure session-composition logic for Cap B1 (spec §6). Assembles the four
// phases of a daily 25-minute session — échauffement (warmup), révisions
// (review), nouveau (newChunk), mélange (mix) — from the persisted `db`
// (see store.js for its exact shape) and the loaded curriculum content.
// Zero DOM, zero randomness: the only external dependency is fsrs.js's
// `isDue`, so this module is fully Node-testable and fully deterministic
// given its inputs.
//
// Public API:
//   composeSession(db, content, nowIso)
//     -> {warmup, review, newChunk, mix, suggestReviewOnly, reentry}
//   interleave(itemIds, itemPointOf, confusableGroupOf)   (exported for testing)
//
// `content` = {curriculum, modulesById} — curriculum.json plus an
// {moduleId -> module json} map, both pre-loaded by the caller.

import { isDue } from './fsrs.js';

const DAY_MS = 24 * 3600 * 1000;

// ----------------------------------------------------------------------
// content lookup helpers (built once per composeSession call)
// ----------------------------------------------------------------------

/**
 * Flat index over every item across every module in `content.modulesById`:
 *   byId: itemId -> item object (point, type, difficulty, ...)
 *   moduleOf: itemId -> the id of the module whose bank the item lives in
 */
function buildItemIndex(content) {
  const byId = new Map();
  const moduleOf = new Map();
  const modulesById = (content && content.modulesById) || {};
  Object.keys(modulesById).forEach((moduleId) => {
    const mod = modulesById[moduleId];
    ((mod && mod.items) || []).forEach((it) => {
      byId.set(it.id, it);
      moduleOf.set(it.id, moduleId);
    });
  });
  return { byId, moduleOf };
}

function pointOf(itemId, index) {
  const it = index.byId.get(itemId);
  return it ? it.point : undefined;
}

function confusableGroupOfPoint(point, curriculum) {
  const registry = (curriculum && curriculum.points) || {};
  const meta = registry[point];
  return meta ? meta.confusableGroup : undefined;
}

/** Every point (from the curriculum registry) sharing a confusableGroup
 * with any of `points`, `points` itself excluded. */
function siblingPointsOf(points, curriculum) {
  const registry = (curriculum && curriculum.points) || {};
  const groups = new Set();
  points.forEach((p) => {
    const g = confusableGroupOfPoint(p, curriculum);
    if (g) groups.add(g);
  });
  const siblings = new Set();
  if (groups.size) {
    Object.keys(registry).forEach((pid) => {
      if (groups.has(registry[pid].confusableGroup) && !points.has(pid)) siblings.add(pid);
    });
  }
  return siblings;
}

// ----------------------------------------------------------------------
// interleave (rule 2): no 3 consecutive same-point items; confusable-group
// partners are preferred to land adjacent to each other (discriminative
// contrast) while their buckets are still comparably sized — once one side
// of a pair runs low, the fair most-remaining-first greedy takes back over
// so no bucket gets stranded into a forced run at the tail.
//
// Fix round 1 (2026-08-24, review Important #2): the no-3-consecutive
// invariant is feasibility-conditional, not unconditional — under a heavy
// enough single-point skew, NO arrangement can avoid a run >2 (pigeonhole:
// spreading `maxCount` copies of the dominant point into the `gapCount =
// n - maxCount + 1` gaps left by every other item, as evenly as possible,
// bottoms out at ceil(maxCount / gapCount)). `interleave()` now dispatches
// on that bound: whenever it's <=2 a genuinely violation-free arrangement
// exists and `greedyInterleave` (unchanged from before this fix round —
// review-confirmed correct in the feasible region, and it's what produces
// the confusable-adjacency preference) finds one; otherwise
// `degradedInterleave` takes over to *minimize* — not eliminate — the
// damage, hitting that same ceil() bound exactly rather than the old
// greedy's much worse (front-loaded-breakers) actual result.
// ----------------------------------------------------------------------

/** Per-point item counts (no ordering/bucketing overhead beyond that). */
function countByPoint(itemIds, itemPointOf) {
  const counts = new Map();
  itemIds.forEach((id) => {
    const p = itemPointOf(id);
    counts.set(p, (counts.get(p) || 0) + 1);
  });
  return counts;
}

/** The true best-achievable max run for the single largest bucket, given
 * every other item as a potential separator — see the fix-round comment
 * above for the derivation. <=2 iff a 0-violation arrangement exists. */
function optimalDominantRun(itemIds, itemPointOf) {
  const counts = countByPoint(itemIds, itemPointOf);
  let maxCount = 0;
  counts.forEach((c) => { if (c > maxCount) maxCount = c; });
  const gapCount = itemIds.length - maxCount + 1;
  return Math.ceil(maxCount / gapCount);
}

function greedyInterleave(itemIds, itemPointOf, confusableGroupOf) {
  const buckets = new Map(); // point -> [itemId, ...] (FIFO, priority order preserved)
  const order = []; // points, first-seen order — deterministic tie-break
  itemIds.forEach((id) => {
    const p = itemPointOf(id);
    if (!buckets.has(p)) {
      buckets.set(p, []);
      order.push(p);
    }
    buckets.get(p).push(id);
  });

  // partner(point) = the "next" point sharing its confusableGroup, cyclically,
  // among the points actually present in this batch.
  const groupPoints = new Map();
  order.forEach((p) => {
    const g = confusableGroupOf(p);
    if (!g) return;
    if (!groupPoints.has(g)) groupPoints.set(g, []);
    groupPoints.get(g).push(p);
  });
  const partnerOf = new Map();
  groupPoints.forEach((pts) => {
    if (pts.length < 2) return;
    pts.forEach((p, i) => partnerOf.set(p, pts[(i + 1) % pts.length]));
  });

  const remaining = new Map(order.map((p) => [p, buckets.get(p).length]));
  const result = [];

  while (result.length < itemIds.length) {
    const last1 = result.length >= 1 ? itemPointOf(result[result.length - 1]) : null;
    const last2 = result.length >= 2 ? itemPointOf(result[result.length - 2]) : null;
    const avoid = last1 !== null && last1 === last2 ? last1 : null; // would-be 3rd-in-a-row

    let pool = order.filter((p) => remaining.get(p) > 0 && p !== avoid);
    if (pool.length === 0) pool = order.filter((p) => remaining.get(p) > 0); // forced repeat, unavoidable

    const maxRemaining = Math.max(...pool.map((p) => remaining.get(p)));
    const partner = last1 !== null ? partnerOf.get(last1) : undefined;

    let chosen;
    if (partner && pool.includes(partner) && remaining.get(partner) >= maxRemaining - 1) {
      chosen = partner; // still a comparably-sized bucket: juxtapose the confusable pair
    } else {
      pool.sort((a, b) => remaining.get(b) - remaining.get(a) || order.indexOf(a) - order.indexOf(b));
      [chosen] = pool;
    }

    result.push(buckets.get(chosen).shift());
    remaining.set(chosen, remaining.get(chosen) - 1);
  }

  return result;
}

/** Genuinely infeasible input: spread the single dominant point's items as
 * evenly as possible into the gaps around everything else (the "everything
 * else" sub-batch is itself recursively interleaved — purely for quality,
 * e.g. so a confusable pair inside it still lands adjacent, never for
 * correctness: whenever this function's branch actually triggers, dominant
 * items fill every gap, so no two rest-items ever end up directly adjacent
 * to begin with — rest-internal adjacency can never compound with the
 * dominant run). Recursion strictly shrinks itemIds each call (the entire
 * dominant bucket is removed), so it always terminates. */
function degradedInterleave(itemIds, itemPointOf, confusableGroupOf) {
  const buckets = new Map();
  const order = [];
  itemIds.forEach((id) => {
    const p = itemPointOf(id);
    if (!buckets.has(p)) { buckets.set(p, []); order.push(p); }
    buckets.get(p).push(id);
  });

  let dominant = order[0];
  order.forEach((p) => { if (buckets.get(p).length > buckets.get(dominant).length) dominant = p; });

  const domItems = buckets.get(dominant);
  const restIds = itemIds.filter((id) => itemPointOf(id) !== dominant);
  const restSeq = restIds.length ? interleave(restIds, itemPointOf, confusableGroupOf) : [];

  const gapCount = restSeq.length + 1;
  const perGap = Math.floor(domItems.length / gapCount);
  const extra = domItems.length % gapCount;

  const result = [];
  let domIdx = 0;
  for (let gap = 0; gap < gapCount; gap += 1) {
    const take = perGap + (gap < extra ? 1 : 0);
    for (let k = 0; k < take; k += 1) {
      result.push(domItems[domIdx]);
      domIdx += 1;
    }
    if (gap < restSeq.length) result.push(restSeq[gap]);
  }
  return result;
}

export function interleave(itemIds, itemPointOf, confusableGroupOf) {
  if (!itemIds || itemIds.length <= 1) return itemIds ? itemIds.slice() : [];
  if (optimalDominantRun(itemIds, itemPointOf) > 2) {
    return degradedInterleave(itemIds, itemPointOf, confusableGroupOf);
  }
  return greedyInterleave(itemIds, itemPointOf, confusableGroupOf);
}

// ----------------------------------------------------------------------
// warmup (rule 1)
// ----------------------------------------------------------------------

function lastCompletedSession(db) {
  const sessions = db.sessions || [];
  for (let i = sessions.length - 1; i >= 0; i -= 1) {
    if (!sessions[i]._open) return sessions[i];
  }
  return null;
}

/** An alternate item is safe to swap in only if it isn't itself already
 * due (which would double-book it into review[] too). Never-seen items
 * (no fsrs card yet) are always eligible. */
function isEligibleAlternate(altId, db, nowIso) {
  const card = db.fsrs[altId];
  if (!card) return true;
  return !isDue(card, nowIso);
}

/** Anti-memorization swap: another item in the same module bank, same
 * point, different type, not currently due, and not already placed
 * elsewhere in this same warmup build (`exclude` — fix round 1, review
 * Critical: without this a second same-point mistake could independently
 * pick the SAME alternate another slot already used, or the alternate a
 * later slot needs turns out to already be taken by an earlier slot's own
 * raw id). Deterministic pick via a stable rotation seeded by `seed`
 * (rule 6) when several qualify. */
function findAlternate(itemId, db, content, index, nowIso, seed, exclude) {
  const orig = index.byId.get(itemId);
  if (!orig) return null;
  const moduleId = index.moduleOf.get(itemId);
  const mod = content.modulesById && content.modulesById[moduleId];
  if (!mod) return null;
  const candidates = (mod.items || [])
    .filter((it) => it.id !== itemId
      && it.point === orig.point
      && it.type !== orig.type
      && !(exclude && exclude.has(it.id))
      && isEligibleAlternate(it.id, db, nowIso))
    .sort((a, b) => a.id.localeCompare(b.id));
  if (!candidates.length) return null;
  return candidates[seed % candidates.length].id;
}

/** Fix round 1 (2026-08-24, review Critical): `warmup[]` must be a set of
 * DISTINCT itemIds. Substitution runs sequentially, tracking every id
 * already placed (`used`) so a later slot's alternate can never collide
 * with an earlier slot's chosen id (whether that earlier id was itself a
 * substitution or the raw original) — `findAlternate` is given `used` to
 * exclude from its own candidate search, and the final `used.has(chosen)`
 * check is a second, unconditional backstop. On the rare collision that
 * survives both (original id AND its only alternate are both already
 * taken), the slot is dropped rather than duplicated — warmup can come in
 * under 5 items, but never with a repeat. */
function buildWarmup(db, content, index, nowIso) {
  const last = lastCompletedSession(db);
  if (!last) return [];
  const cutoff = new Date(last.date).getTime();

  const relevant = (db.mistakes || [])
    .filter((m) => m.resolvedCount === 0 && new Date(m.date).getTime() >= cutoff)
    .sort((a, b) => new Date(b.date) - new Date(a.date)); // most recent first

  const ids = [];
  const seenSource = new Set();
  for (let i = 0; i < relevant.length && ids.length < 5; i += 1) {
    const { itemId } = relevant[i];
    if (seenSource.has(itemId)) continue; // eslint-disable-line no-continue
    seenSource.add(itemId);
    ids.push(itemId);
  }

  const seed = (db.sessions || []).length;
  const used = new Set();
  const result = [];
  ids.forEach((id) => {
    const alt = findAlternate(id, db, content, index, nowIso, seed, used);
    const chosen = alt && !used.has(alt) ? alt : id;
    if (used.has(chosen)) return; // both the alternate and the original are already taken -> drop, never duplicate
    used.add(chosen);
    result.push(chosen);
  });
  return result;
}

// ----------------------------------------------------------------------
// review (rule 2)
// ----------------------------------------------------------------------

function allDueIds(db, nowIso) {
  return Object.keys(db.fsrs || {}).filter((id) => isDue(db.fsrs[id], nowIso));
}

function buildReview(db, content, index, nowIso, due) {
  const sorted = due.slice().sort((a, b) => {
    const overdueA = new Date(nowIso) - new Date(db.fsrs[a].due);
    const overdueB = new Date(nowIso) - new Date(db.fsrs[b].due);
    return overdueB - overdueA; // most-overdue first
  });
  const capped = sorted.slice(0, 24);
  return interleave(
    capped,
    (id) => pointOf(id, index),
    (point) => confusableGroupOfPoint(point, content.curriculum),
  );
}

// ----------------------------------------------------------------------
// newChunk (rule 3)
// ----------------------------------------------------------------------

function flattenModuleOrder(curriculum) {
  const tiers = (curriculum && curriculum.tiers) || [];
  const out = [];
  tiers.forEach((t) => ((t && t.modules) || []).forEach((id) => out.push(id)));
  return out;
}

function statusOf(db, moduleId) {
  const st = db.modules && db.modules[moduleId];
  return st ? st.status : 'locked'; // store.js's default shape
}

function lessonIndexOf(db, moduleId) {
  const st = db.modules && db.modules[moduleId];
  return st ? (st.lessonIndex || 0) : 0;
}

/** First module (in tier order) that is neither passed nor examReady.
 * Missing db.modules[id] defaults to 'locked' (store.js shape), which is
 * eligible — matches the brief: "composer just picks first non-passed,
 * non-examReady module". */
function findActiveModuleId(db, content) {
  const order = flattenModuleOrder(content.curriculum);
  for (let i = 0; i < order.length; i += 1) {
    const status = statusOf(db, order[i]);
    if (status !== 'passed' && status !== 'examReady') return order[i];
  }
  return null;
}

/** Advance from `lessonIndex` through the module's lesson array (rule
 * cards included) until the next practice entry would push the running
 * practice-itemId count past 8, or the array ends. Always includes at
 * least one practice entry so a chunk can never be a zero-progress no-op
 * purely because a single block already exceeds the cap. */
function buildChunk(content, moduleId, lessonIndex) {
  const mod = content.modulesById && content.modulesById[moduleId];
  const lesson = (mod && mod.lesson) || [];
  let idx = lessonIndex;
  let practiceCount = 0;
  while (idx < lesson.length) {
    const entry = lesson[idx];
    if (entry.kind === 'practice') {
      const n = (entry.itemIds || []).length;
      if (practiceCount > 0 && practiceCount + n > 8) break;
      practiceCount += n;
      idx += 1;
      if (practiceCount >= 8) break;
    } else {
      idx += 1;
    }
  }
  return { moduleId, from: lessonIndex, to: idx };
}

// ----------------------------------------------------------------------
// mix (rule 4)
// ----------------------------------------------------------------------

/** Past items (already introduced — i.e. carrying an fsrs card) whose
 * point is today's active module's point(s) or a confusableGroup sibling,
 * excluding anything already scheduled into review[] this session.
 * Prefers difficulty >= 2, deterministic tie-break by itemId, capped at 6.
 *
 * The "has an fsrs card" proxy for "past item from a completed lesson
 * chunk" (there's no separate completed-chunk log in the db shape) DEPENDS
 * on `store.js`'s `_core.applyAnswer` writing `db.fsrs[itemId]` for every
 * mode except 'exam' — confirmed as of the 2026-08-24 controller ruling
 * (store.js:115, `if (mode !== 'exam')`), which folded in `mode: 'new'`
 * (freshly-introduced lesson-chunk items) alongside 'practice'/'review'.
 * If that store.js rule ever regresses to excluding 'new' again, this
 * proxy silently starves: newChunk items would never enter the mix[] pool
 * until they separately became FSRS-due much later. */
function buildMix(db, content, index, activeModuleId, reviewIds) {
  if (!activeModuleId) return [];
  const mod = content.modulesById && content.modulesById[activeModuleId];
  if (!mod) return [];

  const todaysPoints = new Set(mod.grammarPoints || []);
  const siblings = siblingPointsOf(todaysPoints, content.curriculum);
  const targetPoints = new Set([...todaysPoints, ...siblings]);
  const reviewSet = new Set(reviewIds);

  const candidates = [];
  index.byId.forEach((item, id) => {
    if (!targetPoints.has(item.point)) return;
    if (!(id in db.fsrs)) return; // must already be a "past" (introduced) item
    if (reviewSet.has(id)) return; // avoid double-scheduling with review[]
    candidates.push(item);
  });

  candidates.sort((a, b) => {
    const pa = a.difficulty >= 2 ? 0 : 1;
    const pb = b.difficulty >= 2 ? 0 : 1;
    if (pa !== pb) return pa - pb;
    return a.id.localeCompare(b.id);
  });

  return candidates.slice(0, 6).map((it) => it.id);
}

// ----------------------------------------------------------------------
// composeSession — public entry point
// ----------------------------------------------------------------------

export function composeSession(db, content, nowIso) {
  const index = buildItemIndex(content);

  const due = allDueIds(db, nowIso);
  const suggestReviewOnly = due.length > 40; // uncapped due count, per the brief's literal "due count"

  const last = lastCompletedSession(db);
  const reentry = !!last && (new Date(nowIso) - new Date(last.date)) > 7 * DAY_MS;

  const warmup = buildWarmup(db, content, index, nowIso);
  // Fix round 1 (review Critical): no double-scheduling across phases —
  // anything already shown in warmup[] is pulled out of the review[]
  // candidate pool before sorting/capping/interleaving. suggestReviewOnly
  // deliberately still uses the unfiltered `due` count above (the brief's
  // "due count" is the raw FSRS backlog, not this session's phase split).
  const warmupSet = new Set(warmup);
  const review = buildReview(db, content, index, nowIso, due.filter((id) => !warmupSet.has(id)));

  const activeModuleId = findActiveModuleId(db, content);
  const activeStatus = activeModuleId ? statusOf(db, activeModuleId) : null;
  // Fix round 1 (review Important #3): a module can be "active" (in tier
  // order, not passed/examReady) while its content simply hasn't been
  // authored/loaded into content.modulesById yet — real state of this repo
  // today (no b11-m00..m08 module files exist). Without this guard
  // buildChunk degrades to a silent {from:X,to:X} no-op instead of the
  // caller-visible null a truly-missing chunk should be.
  const activeModuleContent = activeModuleId
    ? (content.modulesById && content.modulesById[activeModuleId])
    : null;

  const newChunk = (suggestReviewOnly || reentry || !activeModuleId
    || activeStatus === 'examReady' || !activeModuleContent)
    ? null
    : buildChunk(content, activeModuleId, lessonIndexOf(db, activeModuleId));

  // Re-entry sessions are review-only (spec §6): no new chunk, no mix —
  // just the warmup + capped review to rebuild momentum before new content resumes.
  const mix = reentry ? [] : buildMix(db, content, index, activeModuleId, review);

  return {
    warmup, review, newChunk, mix, suggestReviewOnly, reentry,
  };
}
