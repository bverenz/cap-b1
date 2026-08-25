// app/bootgate.js
// Decides what render() is allowed to do, given how far boot() has progressed.
//
// WHY THIS EXISTS (2026-08-25)
// ---------------------------
// The header tabs went completely dead for a learner. The root cause was NOT
// in this app: a stale copy of the local static server was still running
// pre-patch code and 403'd content/curriculum.json. But the app turned that
// recoverable data error into a frozen-looking UI, and that part WAS ours:
//
//   window.addEventListener('hashchange', render)
//
// used to sit on the LAST line of boot(), behind every early return. A failed
// boot bailed out before reaching it, so the nav was never wired at all.
// Clicking a tab changed the URL hash and nothing listened — the app looked
// frozen rather than broken, which is a far harder symptom to diagnose than an
// honest error. (The header's active-tab highlight lives in index.html and kept
// working, which made it look even more like the app was responding.)
//
// The listener now registers FIRST, before any await. That closes the dead-nav
// hole but opens a new one: render() can now be reached while state is still
// empty, or after boot has given up. Both would throw — and worse, render()
// calls clear(mount) BEFORE it reads state, so a throw would wipe the error
// card off the screen and leave a blank page. This gate is what makes an early
// render() call safe.
//
// The module now holds both of render()'s pure entry guards: bootGate() stops it
// rendering before the data is there, and isAnchorFragment() stops it treating
// an in-page anchor as a route.
//
// Pure and DOM-free on purpose. engine.js resolves #app at import time and so
// cannot be loaded by the Node test runner; this module can, which is what lets
// app/tests.js cover both regressions headlessly.

/** Boot finished cleanly — render() may route to a view. */
export const GATE_ROUTE = 'route';
/** Boot gave up — render() must re-show the error/recovery card, not a view. */
export const GATE_FATAL = 'fatal';
/** Boot is still in flight — render() must leave what is on screen alone. */
export const GATE_LOADING = 'loading';

/**
 * @param {object} state engine.js's module-level `state`
 * @returns {{show: string, allow: boolean, fatal: object|null}}
 */
export function bootGate(state) {
  if (!state || typeof state !== 'object') {
    // Defensive: called before the module finished evaluating. Never throw
    // from the gate itself — it is the thing standing between a bad boot and
    // a blank page.
    return { show: GATE_LOADING, allow: false, fatal: null };
  }

  // Ordering is deliberate: a fatal raised LATE (a bad progress.json shape is
  // only detectable after the file loads) must still outrank the readiness
  // check below, or a half-populated state would route into views that assume
  // the data is sound.
  if (state.fatal) {
    return { show: GATE_FATAL, allow: false, fatal: state.fatal };
  }

  if (!state.db || !state.content || !state.index) {
    return { show: GATE_LOADING, allow: false, fatal: null };
  }

  return { show: GATE_ROUTE, allow: true, fatal: null };
}

/**
 * Is this fragment an in-page anchor rather than a route?
 *
 * index.html ships `<a class="skip-link" href="#app">Aller au contenu</a>` as
 * the first focusable element on every page — the standard accessibility
 * affordance. Activating it sets location.hash to "#app", which fires
 * hashchange. render() used to run that through ROUTES, find no match, and
 * "correct" it with `location.hash = '#/home'`; that assignment fired a SECOND
 * hashchange whose render() reached teardown(), aborting a running exercise and
 * closing the session record. Pressing the skip link mid-lesson ended the
 * lesson.
 *
 * Every real route in this app is written `#/name`, so a fragment that does not
 * begin with '/' is an anchor and the router must leave it alone.
 *
 * @param {string} raw location.hash with the leading '#' already stripped
 */
export function isAnchorFragment(raw) {
  const s = typeof raw === 'string' ? raw : '';
  return s !== '' && !s.startsWith('/');
}
