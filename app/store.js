// app/store.js
// Progress persistence + domain reducers for Cap B1.
//
// Two layers:
//   1. `_core` — pure reducers (zero DOM, zero localStorage, zero
//      IndexedDB, zero File System Access). Fully Node-testable, mirrors
//      the fsrs.js / grader.js "pure core" pattern used elsewhere in this
//      app. Only imports other pure modules (grader.js, fsrs.js).
//   2. `store` — the stateful singleton. Owns the live `db` object,
//      wraps every mutation through `mutate()` (localStorage sync write +
//      debounced file write), and does all browser I/O behind explicit
//      feature detection so importing this module under Node (no
//      window/document/localStorage/indexedDB) never throws.
//
// Public API — see task-A4-brief.md for the exact contract.

import { toFsrsRating, normalize } from './grader.js';
import { initCard, review } from './fsrs.js';

// ----------------------------------------------------------------------
// Constants
// ----------------------------------------------------------------------

const LS_KEY = 'capb1.progress';
const IDB_NAME = 'capb1';
const IDB_STORE = 'handles';
const IDB_HANDLE_KEY = 'progress';
const FILE_WRITE_DEBOUNCE_MS = 2000;
const DAY_MS = 24 * 3600 * 1000;

// ----------------------------------------------------------------------
// Default state
// ----------------------------------------------------------------------

function defaultState(nowIso) {
  return {
    version: 1,
    created: nowIso,
    updated: nowIso,
    settings: { uiLang: 'fr', frOnlyFeedback: false, dailyTargetMin: 25 },
    placement: null,
    fsrs: {},
    mastery: {},
    modules: {},
    mistakes: [],
    sessions: [],
    writing: [],
    remediation: [],
  };
}

function isValidState(s) {
  return !!s && typeof s === 'object' && s.version === 1;
}

// Fix round 1 (2026-08-24), Critical finding C1 (task-A4-review.md): a
// single valid candidate whose `updated` is still `null` (e.g. the
// pristine data/progress.json default, read on a genuinely fresh
// browser with no localStorage key yet) is "no real data" for stamping
// purposes, even though isValidState() accepts it (version===1). Without
// this, reconcile() returned that candidate byte-for-byte and
// created/updated stayed null forever. A candidate that already carries
// a real (non-null) `updated` — i.e. a genuinely LOADED state — passes
// through untouched, keeping its own timestamps.
function stampIfFresh(state, nowIso) {
  if (state.updated === null) {
    return { ...state, created: nowIso, updated: nowIso };
  }
  return state;
}

// ----------------------------------------------------------------------
// Pure core reducers
// ----------------------------------------------------------------------

export const _core = {
  /**
   * Desired FSRS retention target for an item's mastery-point kind.
   * vocab items are held to a lower bar than grammar items.
   */
  retentionFor(kind) {
    return kind === 'vocab' ? 0.85 : 0.90;
  },

  /**
   * Apply one graded answer to `db` in place. Updates (in order):
   *   1. db.fsrs[itemId]  — for every mode EXCEPT 'exam' (amendment,
   *      2026-08-24, controller ruling per an A6-review cross-module
   *      seam: session-player lesson-chunk answers submit mode 'new' for
   *      tallying purposes, and those items must still enter FSRS or new
   *      material never gets scheduled for review). Exam answers alone
   *      never touch scheduling.
   *   2. db.mastery[point] — EWMA(alpha=0.15) always updates, regardless
   *      of mode, including exam answers.
   *   3. the currently-open session's tallies (new/reviews counts,
   *      sameDay/delayed accuracy counters), if one is open.
   *
   * `deps` injects the external pure functions (toFsrsRating from
   * grader.js, initCard/review from fsrs.js) so this reducer itself has
   * no module-level imports beyond what `store.js` wires in — keeping it
   * trivially mockable in tests.
   */
  applyAnswer(db, args, deps) {
    const {
      itemId, point, kind, result, elapsedMs, mode, nowIso,
    } = args;
    const { toFsrsRating: fRating, initCard: fInitCard, review: fReview } = deps;

    const rating = fRating(result, elapsedMs);
    const card = db.fsrs[itemId] || fInitCard();
    const wasSeen = !!card.last;
    const gapMs = wasSeen ? (new Date(nowIso) - new Date(card.last)) : 0;
    const isDelayed = wasSeen && gapMs >= DAY_MS;

    if (mode !== 'exam') {
      db.fsrs[itemId] = fReview(card, rating, nowIso, _core.retentionFor(kind));
    }

    const m = db.mastery[point] || (db.mastery[point] = {
      score: 0, evidence: 0, gapEvidence: false, history: [],
    });
    const value = result.verdict === 'correct' ? 1 : (result.verdict === 'correctWarn' ? 0.7 : 0);
    m.score = +(m.score + 0.15 * (value - m.score)).toFixed(4);
    m.evidence += 1;
    if (isDelayed) m.gapEvidence = true;
    m.history.push({ date: nowIso, score: m.score, cause: mode });

    const session = db.sessions.length ? db.sessions[db.sessions.length - 1] : null;
    if (session && session._open) {
      if (mode === 'new') session.new += 1;
      else if (mode === 'review') session.reviews += 1;
      const ok = result.verdict !== 'incorrect';
      if (isDelayed) {
        session.delayedN += 1;
        if (ok) session.delayedOk += 1;
      } else {
        session.sameDayN += 1;
        if (ok) session.sameDayOk += 1;
      }
    }

    return db;
  },

  /**
   * Push a mistake record. If an earlier mistake on the same item OR the
   * same mastery point carries the same normalized `given` text, that
   * older record is flagged promotable (a candidate distractor / repeat
   * error) — the new record is still pushed unconditionally, never
   * deduplicated away.
   */
  applyMistake(db, args) {
    const {
      itemId, given, expected, errorClass, point, matchLabel, nowIso,
    } = args;
    const normGiven = normalize(given);
    const dup = db.mistakes.find(
      (mistake) => (mistake.itemId === itemId || mistake.point === point)
        && normalize(mistake.given) === normGiven,
    );
    if (dup) dup.promotable = true;
    db.mistakes.push({
      date: nowIso, itemId, given, expected, errorClass, point, matchLabel,
      resolvedCount: 0, promotable: false,
    });
    return db;
  },

  // -- extra pure reducers (beyond the brief's minimum _core surface) --
  // startSession/endSession need no I/O either, so they live here too:
  // keeps every db-shape change Node-testable without touching `store`.

  startSession(db, nowIso) {
    const lastN = db.sessions.length ? db.sessions[db.sessions.length - 1].n : 0;
    const session = {
      n: lastN + 1,
      date: nowIso,
      minutes: 0,
      new: 0,
      reviews: 0,
      sameDayAcc: null,
      delayedAcc: null,
      // transient tally counters; stripped by endSession()
      sameDayOk: 0,
      sameDayN: 0,
      delayedOk: 0,
      delayedN: 0,
      _open: true,
    };
    db.sessions.push(session);
    return session;
  },

  endSession(db, nowIso) {
    const session = db.sessions.length ? db.sessions[db.sessions.length - 1] : null;
    if (!session || !session._open) return null;
    session.minutes = Math.max(0, Math.round((new Date(nowIso) - new Date(session.date)) / 60000));
    session.sameDayAcc = session.sameDayN > 0 ? +(session.sameDayOk / session.sameDayN).toFixed(4) : null;
    session.delayedAcc = session.delayedN > 0 ? +(session.delayedOk / session.delayedN).toFixed(4) : null;
    delete session.sameDayOk;
    delete session.sameDayN;
    delete session.delayedOk;
    delete session.delayedN;
    delete session._open;
    return session;
  },
};

// ----------------------------------------------------------------------
// Reconciliation (init precedence: file vs localStorage, by `updated`)
// ----------------------------------------------------------------------

// Exported for the report's static-review trail; not part of the brief's
// required public surface but harmless to expose for direct testing.
export function reconcile(fileState, lsState, nowIso) {
  const fileValid = isValidState(fileState);
  const lsValid = isValidState(lsState);
  if (!fileValid && !lsValid) return defaultState(nowIso);
  if (fileValid && !lsValid) return stampIfFresh(fileState, nowIso);
  if (!fileValid && lsValid) return stampIfFresh(lsState, nowIso);

  const fu = fileState.updated;
  const lu = lsState.updated;
  if (fu === null && lu === null) return defaultState(nowIso);
  if (fu === lu) return fileState; // identical timestamps: no real conflict
  if (fu === null) return lsState; // file never touched; localStorage has real data
  if (lu === null) return fileState; // localStorage never touched; file has real data

  const fileWins = new Date(fu) >= new Date(lu);
  const winner = fileWins ? fileState : lsState;
  const loser = fileWins ? lsState : fileState;
  // eslint-disable-next-line no-console
  console.warn('store: progress.json and localStorage diverged; keeping the newer copy and stashing the older one at db.__conflictBackup (in-memory only, not persisted).');
  winner.__conflictBackup = loser;
  return winner;
}

// ----------------------------------------------------------------------
// Browser I/O feature detection (all lazy — never touched at module
// load, so `import`ing this file under Node is always safe)
// ----------------------------------------------------------------------

function hasWindow() {
  return typeof window !== 'undefined';
}

function isFsAccessSupported() {
  return hasWindow() && 'showSaveFilePicker' in window;
}

function hasLocalStorage() {
  return typeof localStorage !== 'undefined';
}

function hasIndexedDB() {
  return typeof indexedDB !== 'undefined';
}

function hasDocument() {
  return typeof document !== 'undefined';
}

function openHandleDb() {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(IDB_NAME, 1);
    req.onupgradeneeded = () => {
      if (!req.result.objectStoreNames.contains(IDB_STORE)) {
        req.result.createObjectStore(IDB_STORE);
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

async function storeHandleInIndexedDB(handle) {
  if (!hasIndexedDB()) return;
  const idb = await openHandleDb();
  await new Promise((resolve, reject) => {
    const tx = idb.transaction(IDB_STORE, 'readwrite');
    tx.objectStore(IDB_STORE).put(handle, IDB_HANDLE_KEY);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

async function getStoredHandle() {
  if (!hasIndexedDB()) return null;
  try {
    const idb = await openHandleDb();
    return await new Promise((resolve, reject) => {
      const tx = idb.transaction(IDB_STORE, 'readonly');
      const req = tx.objectStore(IDB_STORE).get(IDB_HANDLE_KEY);
      req.onsuccess = () => resolve(req.result || null);
      req.onerror = () => reject(req.error);
    });
  } catch (e) {
    // eslint-disable-next-line no-console
    console.warn('store: IndexedDB handle read failed', e);
    return null;
  }
}

function formatYYYYMMDD(d) {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}${m}${day}`;
}

// Fix round 1 (2026-08-24), Important finding I1 (task-A4-review.md):
// `db.__conflictBackup` (set by reconcile() on a real file-vs-localStorage
// divergence) must stay in-memory only per the brief. It is deliberately
// left ON `store._db` so the live object stays inspectable until reload,
// but every serialization path (localStorage, the linked file, and the
// manual export) must omit it — otherwise it bloats and re-imports itself
// forever, and compounds into a nested backup on a second conflict.
function stripConflictBackup(key, value) {
  return key === '__conflictBackup' ? undefined : value;
}

function serializeDb(db, pretty) {
  return pretty ? JSON.stringify(db, stripConflictBackup, 2) : JSON.stringify(db, stripConflictBackup);
}

// ----------------------------------------------------------------------
// The stateful singleton
// ----------------------------------------------------------------------

export const store = {
  _db: null,
  _handle: null,
  _fileTimer: null,
  _visibilityBound: false,
  // Which localStorage key every persistence path reads and writes.
  // Production never changes this; see useStorageNamespace() below.
  _lsKey: LS_KEY,
  _isolated: false,

  get db() {
    return this._db;
  },

  /**
   * Final fix wave (2026-08-24), Critical finding C-1 (final-review.md):
   * app/tests.html exercises the real `store` singleton in a real browser,
   * and every mutate() therefore persisted a test fixture over the
   * learner's real `capb1.progress` — wiping their progress and then
   * bricking boot. Test harnesses call this FIRST to point the whole
   * persistence layer at a throwaway namespace ('capb1.test.progress'):
   *
   *   store.useStorageNamespace('capb1.test.progress');
   *
   * A non-default namespace is by definition not the learner's data, so it
   * also drops any linked File-System-Access handle and disables the
   * automatic (debounced) file writes — a test run must never reach
   * data/progress.json either. Call with no argument to restore the
   * production key. Production code never calls this; nothing in the
   * default path changes.
   */
  useStorageNamespace(key) {
    const next = (typeof key === 'string' && key) ? key : LS_KEY;
    this._lsKey = next;
    this._isolated = next !== LS_KEY;
    if (this._isolated) {
      if (this._fileTimer) {
        clearTimeout(this._fileTimer);
        this._fileTimer = null;
      }
      this._handle = null;
    }
    return next;
  },

  /**
   * Load state. `content` is an optional pre-fetched copy of
   * data/progress.json (object, or a JSON string) — the caller's job
   * (e.g. `fetch('data/progress.json').then(r => r.json())`) since this
   * module never assumes a relative-URL fetch is meaningful/available.
   * If a File-System-Access handle is already linked (found in
   * IndexedDB) AND its permission is already 'granted', that live file
   * read wins over `content` as "the file" side of the precedence
   * comparison below. If permission is only 'prompt', we deliberately do
   * NOT prompt during init (per brief) — fileStatus() still reports
   * 'linked', and the UI is expected to offer a reconnect action that
   * calls linkFile() again (which re-triggers the picker/permission).
   */
  async init(content) {
    let fileCandidate = null;

    if (isFsAccessSupported()) {
      try {
        const handle = await getStoredHandle();
        if (handle) {
          this._handle = handle;
          const perm = await handle.queryPermission({ mode: 'readwrite' });
          if (perm === 'granted') {
            const file = await handle.getFile();
            const text = await file.text();
            fileCandidate = JSON.parse(text);
          }
          // perm === 'prompt' (or 'denied'): leave fileCandidate null,
          // status stays 'linked' but unread until the user re-links.
        }
      } catch (e) {
        // eslint-disable-next-line no-console
        console.warn('store: failed reading linked file handle', e);
      }
    }

    if (fileCandidate === null && content !== undefined && content !== null) {
      try {
        fileCandidate = typeof content === 'string' ? JSON.parse(content) : content;
      } catch (e) {
        // eslint-disable-next-line no-console
        console.warn('store: failed parsing supplied content', e);
      }
    }

    let lsCandidate = null;
    if (hasLocalStorage()) {
      try {
        const raw = localStorage.getItem(this._lsKey);
        if (raw) lsCandidate = JSON.parse(raw);
      } catch (e) {
        // eslint-disable-next-line no-console
        console.warn('store: failed parsing localStorage state', e);
      }
    }

    const nowIso = new Date().toISOString();
    this._db = reconcile(fileCandidate, lsCandidate, nowIso);
    this._persist();
    this._bindVisibilityFlush();
    return this._db;
  },

  /**
   * Synchronously apply `fn(db)`, stamp db.updated, then persist
   * (localStorage immediately; linked file debounced 2s).
   */
  mutate(fn) {
    fn(this._db);
    this._db.updated = new Date().toISOString();
    this._persist();
    return this._db;
  },

  /**
   * Prompt the user to pick/create data/progress.json via the File
   * System Access API and persist the resulting handle. Returns false
   * (no throw) when unsupported, when the user cancels the picker, or
   * on any picker/IndexedDB failure.
   */
  async linkFile() {
    if (!isFsAccessSupported()) return false;
    try {
      let handle;
      const opts = {
        suggestedName: 'progress.json',
        types: [{ description: 'JSON', accept: { 'application/json': ['.json'] } }],
      };
      if ('showSaveFilePicker' in window) {
        handle = await window.showSaveFilePicker(opts);
      } else if ('showOpenFilePicker' in window) {
        const [h] = await window.showOpenFilePicker(opts);
        handle = h;
      } else {
        return false;
      }
      this._handle = handle;
      await storeHandleInIndexedDB(handle);
      await this._flushFile();
      return true;
    } catch (e) {
      // eslint-disable-next-line no-console
      console.warn('store: linkFile failed or was cancelled', e);
      return false;
    }
  },

  /** 'linked' | 'unlinked' | 'unsupported' */
  fileStatus() {
    if (!isFsAccessSupported()) return 'unsupported';
    return this._handle ? 'linked' : 'unlinked';
  },

  /** Trigger a browser download of the current db. */
  exportJson() {
    this._flushNow();
    if (!hasDocument()) return;
    const filename = `progress-export-${formatYYYYMMDD(new Date())}.json`;
    const blob = new Blob([serializeDb(this._db, true)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  },

  /** File object -> replaces db after JSON.parse + version validation. */
  /**
   * @param {File} file
   * @param {(db:object)=>?string} [validate] optional deep-shape check, run
   *   BEFORE the parsed file replaces anything. Return a problem string to
   *   reject the import. isValidState() only checks `version === 1`, so without
   *   this a file like {"version":1} was accepted, persisted over the learner's
   *   real progress, and only then exploded in the first view that read it.
   */
  async importJson(file, validate) {
    const text = await file.text();
    let parsed;
    try {
      parsed = JSON.parse(text);
    } catch (e) {
      throw new Error('store.importJson: invalid JSON');
    }
    if (!isValidState(parsed)) {
      throw new Error('store.importJson: unsupported or missing version (expected version 1)');
    }
    if (typeof validate === 'function') {
      const problem = validate(parsed);
      if (problem) throw new Error(`store.importJson: ${problem}`);
    }
    this._db = parsed;
    this._db.updated = new Date().toISOString();
    this._persist();
    return this._db;
  },

  /** The raw persisted JSON string, exactly as stored — no reserialization.
   *  Used by the boot recovery card so a corrupt blob can be exported for
   *  rescue byte-for-byte, including whatever made it unparseable. */
  rawPersisted() {
    if (!hasLocalStorage()) return null;
    try {
      return localStorage.getItem(this._lsKey);
    } catch (e) {
      return null;
    }
  },

  /**
   * Final fix wave (2026-08-24), Critical finding C-1: last-resort repair
   * for a progress blob the app cannot use. Replaces db with a pristine
   * default and writes it through synchronously to localStorage, then to
   * the linked file if one is connected (so the corruption is not re-read
   * from disk on the next load). Awaitable — the caller reloads after.
   * Destructive: only ever call behind an explicit user confirmation.
   */
  async resetToDefault() {
    this._db = defaultState(new Date().toISOString());
    if (hasLocalStorage()) {
      try {
        localStorage.setItem(this._lsKey, serializeDb(this._db));
      } catch (e) {
        // eslint-disable-next-line no-console
        console.warn('store: localStorage write failed', e);
      }
    }
    if (this._fileTimer) {
      clearTimeout(this._fileTimer);
      this._fileTimer = null;
    }
    if (!this._isolated) await this._flushFile();
    return this._db;
  },

  // -- domain helpers --

  startSession(nowIso) {
    let session;
    this.mutate((db) => { session = _core.startSession(db, nowIso); });
    return session;
  },

  endSession(nowIso) {
    let session;
    this.mutate((db) => { session = _core.endSession(db, nowIso); });
    return session;
  },

  recordAnswer(args) {
    this.mutate((db) => {
      _core.applyAnswer(db, args, { toFsrsRating, initCard, review });
    });
    return this._db;
  },

  recordMistake(args) {
    this.mutate((db) => { _core.applyMistake(db, args); });
    return this._db;
  },

  /** db.modules[moduleId], creating the default shape on first access. */
  moduleState(moduleId) {
    if (!this._db.modules[moduleId]) {
      this.mutate((db) => {
        if (!db.modules[moduleId]) {
          db.modules[moduleId] = {
            status: 'locked', lessonIndex: 0, examAttempts: [],
            productionDone: false, typesUsed: [], itemsDone: 0,
          };
        }
      });
    }
    return this._db.modules[moduleId];
  },

  // -- internal persistence plumbing --

  _persist() {
    if (hasLocalStorage()) {
      try {
        localStorage.setItem(this._lsKey, serializeDb(this._db));
      } catch (e) {
        // eslint-disable-next-line no-console
        console.warn('store: localStorage write failed', e);
      }
    }
    this._scheduleFileWrite();
  },

  _scheduleFileWrite() {
    if (this._isolated || !this._handle) return;
    if (this._fileTimer) clearTimeout(this._fileTimer);
    this._fileTimer = setTimeout(() => { this._flushFile(); }, FILE_WRITE_DEBOUNCE_MS);
  },

  /** Cancel any pending debounce and write the linked file right now. */
  _flushNow() {
    if (this._fileTimer) {
      clearTimeout(this._fileTimer);
      this._fileTimer = null;
    }
    this._flushFile();
  },

  async _flushFile() {
    if (!this._handle) return;
    try {
      const perm = await this._handle.queryPermission({ mode: 'readwrite' });
      if (perm !== 'granted') return; // never prompt silently from a background write
      const writable = await this._handle.createWritable();
      await writable.write(serializeDb(this._db, true));
      await writable.close();
    } catch (e) {
      // eslint-disable-next-line no-console
      console.warn('store: file write failed', e);
    }
  },

  _bindVisibilityFlush() {
    if (this._visibilityBound || !hasDocument()) return;
    document.addEventListener('visibilitychange', () => {
      if (document.hidden) this._flushNow();
    });
    this._visibilityBound = true;
  },
};
