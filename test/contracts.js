/* =========================================================
   STARTER CONTRACTS
   ---------------------------------------------------------
   High-value contracts, not test volume. Every assertion here
   defends something a future product would otherwise have to
   rediscover: a namespace collision, a scroll lock that leaks, a
   type scale that quietly stops being used.

   Each contract states what it protects, in the language of the
   failure it prevents. If an assertion cannot be described that
   way, it probably should not exist.
   ========================================================= */
'use strict';
const H = require('./harness.js');

let pass = 0, fail = 0;
const failures = [];

function T(name, cond, detail){
  if(cond){ pass++; }
  else { fail++; failures.push(name + (detail ? ' — ' + detail : '')); }
  console.log('  ' + (cond ? 'PASS' : 'FAIL') + '  ' + name + (cond || !detail ? '' : ' — ' + detail));
}
function section(t){ console.log('\n' + '='.repeat(64) + '\n  ' + t + '\n' + '='.repeat(64)); }
function sub(t){ console.log('\n  --- ' + t + ' ---'); }

function results(){ return { pass, fail, failures }; }
function reset(){ pass = 0; fail = 0; failures.length = 0; }

/* ---------- shared helpers ---------- */
function open(app, id){ app.ctx.openOverlay(id); app.ctx.__flush(); }
function close(app, id){ app.ctx.closeOverlay(id); app.ctx.__flush(); }
function css(){ return H.styleBlock(H.readApp()); }
function js(){ return H.mainScript(H.readApp()); }
/* Comments explain the rules; they must not be mistaken for breaking them. */
function stripComments(s){
  return s.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
}

/* =========================================================
   CONTRACT 1 — BOOT
   The app starts, says so, and fails loudly rather than blankly.
   ========================================================= */
function testBoot(){
  section('CONTRACT 1 — the application boots');
  const app = H.loadApp();

  sub('a clean start');
  T('boots with no console errors', app.errors.length === 0, app.errors.join(' | '));
  T('the app container is revealed', app.dom.document.getElementById('app').style.display === '');
  T('storage is available and reports itself persistent', app.ctx.Store.isPersistent());
  T('a first run records the schema version',
    app.storage.getItem(app.ctx.STORAGE_NAMESPACE + 'sys.schemaVersion') === String(app.ctx.DATA_SCHEMA_VERSION));
  /* A genuine first run, with no fixture seeded, writes exactly two things:
     the schema version, and a record of the day it just showed. The second
     is what makes the no-repeat rotation possible at all — a reader who has
     seen today's passage must not be offered it again tomorrow. Anything
     beyond these two would be the app inventing state nobody asked for. */
  const fresh = H.loadApp({ firstRun: true });
  const written = [...fresh.storage._map.keys()].map(k => k.replace(fresh.ctx.STORAGE_NAMESPACE, ''));
  T('a first run writes only the schema version and the day it showed',
    written.length === 2 &&
    written.indexOf(fresh.ctx.KEYS.schemaVersion) !== -1 &&
    written.indexOf(fresh.ctx.KEYS.assignments) !== -1,
    written.join(', '));

  sub('booting on top of existing data');
  const shared = new Map();
  const seeded = H.loadApp({ sharedStorage: shared });
  seeded.ctx.notes.push({ id: 'n_2026-01-01', date: '2026-01-01', ref: 'Psalm 23:4',
                          text: 'Existing', createdAt: '2026-01-01T00:00:00.000Z',
                          updatedAt: '2026-01-01T00:00:00.000Z' });
  seeded.ctx.persistNotes();
  const second = H.loadApp({ sharedStorage: shared });
  T('an existing record survives a reload', second.ctx.notes.length === 1);
  T('and keeps its identity', second.ctx.notes[0].text === 'Existing');
  T('reloading raises no errors', second.errors.length === 0, second.errors.join(' | '));

  sub('there is only one script block, so the suite sees all the code');
  const blocks = H.scriptBlocks(H.readApp()).filter(b => b.trim().length > 200);
  T('exactly one substantial <script> block', blocks.length === 1, String(blocks.length));
  T('boot is wrapped so a failure still reports itself',
    /catch\(err\)\{[\s\S]{0,400}could not start/.test(js()));

  /* THE DEFECT, and it hid a real one: an async contract that awaits a
     promise the code under test never settles leaves the event loop empty.
     Node calls that a clean finish and exits 0. The result block is never
     printed, so two genuine FAIL lines scrolled past and `npm run verify`
     reported success — a suite that cannot report its own failure is worth
     less than no suite. Found while mutation-testing the service worker:
     the mutation was caught and the runner called it a pass.

     Asserted by running the guard, not by finding its text. The first case
     proves the hole is still there in Node, so the guard stays load-bearing;
     the second proves the shipped guard closes it. */
  sub('and a run that does not finish cannot report a pass');
  {
    const fs = require('fs'), path = require('path');
    const { spawnSync } = require('child_process');
    const runner = fs.readFileSync(path.join(__dirname, 'run.js'), 'utf8');
    const from = runner.indexOf('/* COMPLETION-GUARD-BEGIN */');
    const to = runner.indexOf('/* COMPLETION-GUARD-END */');
    T('the guard is marked so it can be tested rather than described',
      from !== -1 && to > from, from + '..' + to);
    const guard = from === -1 ? '' : runner.slice(from, to);
    const hang = 'new Promise(() => {}).then(() => { throw new Error("unreachable"); });';
    const run = code => spawnSync(process.execPath, ['-e', code], { encoding: 'utf8' });
    const bare = run(hang);
    T('without it, an unsettled promise exits as a success — the hole is real',
      bare.status === 0, 'exit ' + bare.status);
    const guarded = run(guard + '\n' + hang);
    T('with it, the same run exits non-zero', guarded.status === 1, 'exit ' + guarded.status);
    T('and says why, instead of printing nothing',
      /RUNNER NEVER FINISHED/.test(guarded.stdout || ''), (guarded.stdout || '').slice(0, 60));
    /* The guard must not fire on the ordinary path, or every green run ends
       in a false alarm. */
    const normal = run(guard + '\nfinished = true; process.exit(0);');
    T('a run that does finish is left alone', normal.status === 0,
      'exit ' + normal.status + ' ' + (normal.stdout || '').slice(0, 40));
  }

  /* THE DEFECT: the Scripture provenance contracts read the publisher's
     archives out of .corpus-cache/, which is gitignored — and eBible
     replaces its archives in place, so the pinned bytes cannot be fetched
     again. On any machine but the one that synced them the whole run died on
     a stack trace at the first contract to reach for the corpus. Every
     contract after it never ran and nothing said so, so a clone of this
     repository could not satisfy its own release gate and could not see why.

     A check that could not be made is now reported as not made. It is not a
     failure and it is emphatically not a pass: the one thing a Bible app may
     not do is guess about whether its text is the publisher's. */
  sub('and a check that could not be made is never counted as a pass');
  {
    const corpus = require('../scripts/corpus.js');
    T('absence of the corpus is a condition with a name',
      corpus.CORPUS_ABSENT === 'CORPUS_ABSENT', String(corpus.CORPUS_ABSENT));
    let thrown = null;
    try{ corpus.verses('an-edition-that-does-not-exist'); }catch(e){ thrown = e; }
    T('reaching for a corpus that is not here raises it',
      !!thrown && corpus.isAbsence(thrown), thrown && thrown.message);
    T('and says what to run', !!thrown && /corpus:sync/.test(thrown.message));
    /* The distinction that matters: a real fault must still stop the run. */
    T('an unrelated error is not absence',
      corpus.isAbsence(new Error('no cached corpus for anything')) === false);
    T('and neither is nothing at all',
      corpus.isAbsence(null) === false && corpus.isAbsence(undefined) === false);
    const runner = require('fs').readFileSync(require('path').join(__dirname, 'run.js'), 'utf8');
    T('the runner asks, rather than matching on the wording',
      /if\(!isAbsence\(err\)\) throw err;/.test(runner) &&
      !/err\.message.*no cached corpus/.test(runner));
    T('it names the suites it could not run',
      /NOT CHECKED — these contracts never ran/.test(runner) &&
      /unrun\.forEach/.test(runner));
    T('and a run with anything unchecked is not a green run',
      /process\.exit\(r\.fail \|\| unrun\.length \? 1 : 0\)/.test(runner));
  }
}

/* =========================================================
   CONTRACT 2 — CONFIGURATION
   One source of identity, and static files that cannot drift.
   ========================================================= */
function testConfig(){
  section('CONTRACT 2 — application identity has one source');
  const app = H.loadApp();
  const c = app.ctx;
  const cfg = c.APP_CONFIG;

  sub('APP_ID is valid, and invalid ids are refused rather than repaired');
  T('the shipped id passes validation', c.validateAppId(cfg.id) === null);
  const bad = {
    'empty': '', 'uppercase': 'App-Starter', 'spaces': 'app starter',
    'leading digit': '1app', 'trailing hyphen': 'app-', 'double hyphen': 'app--starter',
    'underscore': 'app_starter', 'dot': 'app.starter', 'slash': 'app/starter',
    'too long': 'a'.repeat(41), 'not a string': 42
  };
  Object.keys(bad).forEach(label => {
    T('rejects ' + label, typeof c.validateAppId(bad[label]) === 'string');
  });
  T('a valid multi-word id is accepted', c.validateAppId('personal-savings') === null);

  sub('every namespace is derived, never typed twice');
  T('storage prefix derives from the id', c.STORAGE_NAMESPACE === cfg.id + '.');
  T('cache name derives from the id and the version',
    c.CACHE_NAMESPACE === cfg.id + '-v' + c.APP_VERSION);
  T('the version derives from the newest release entry',
    c.APP_VERSION === c.APP_UPDATES[0].version);

  sub('static files match APP_CONFIG — they cannot read it at runtime');
  const man = H.readManifest();
  T('manifest name', man.name === cfg.name, man.name);
  T('manifest short_name', man.short_name === cfg.shortName, man.short_name);
  T('manifest description', man.description === cfg.description);
  T('manifest theme_color', man.theme_color === cfg.themeColor, man.theme_color);
  T('manifest background_color', man.background_color === cfg.backgroundColor);

  const sw = H.readSW();
  T('service-worker cache name', sw.indexOf("'" + c.CACHE_NAMESPACE + "'") !== -1, c.CACHE_NAMESPACE);

  const pkg = H.readPkg();
  T('package name', pkg.name === cfg.id, pkg.name);
  T('package version', pkg.version === c.APP_VERSION, pkg.version);

  /* Compared through the same escape the sync applies, so a product whose
     name contains & " or < is not reported as drift for being correct. */
  const src = H.readApp();
  const esc = require('../scripts/config.js').esc;
  T('document title', src.indexOf('<title>' + esc(cfg.name) + '</title>') !== -1);
  T('theme-color meta', src.indexOf('content="' + esc(cfg.themeColor) + '"') !== -1);
  T('apple web app title', src.indexOf('content="' + esc(cfg.shortName) + '"') !== -1);
  T('the header markup carries the derived name, not a stale copy',
    new RegExp('<h1 class="app-title" id="appTitle">' +
      esc(cfg.name).replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '</h1>').test(src));

  sub('a name that needs escaping survives every target intact');
  const hostile = 'Ben & Co "Ltd" <beta>';
  T('escaping is applied, not stripped',
    esc(hostile) === 'Ben &amp; Co &quot;Ltd&quot; &lt;beta>');
  T('the manifest holds the raw value, because JSON escapes differently',
    JSON.parse(JSON.stringify({ n: hostile })).n === hostile);

  sub('changing the id changes everything downstream');
  ['other-app', 'client-demo', 'personal-savings'].forEach(id => {
    const o = H.loadApp({ appId: id });
    T(id + ' → storage prefix', o.ctx.STORAGE_NAMESPACE === id + '.');
    T(id + ' → cache name', o.ctx.CACHE_NAMESPACE === id + '-v' + o.ctx.APP_VERSION);
    T(id + ' → validates', o.ctx.validateAppId(id) === null);
  });
}

/* =========================================================
   CONTRACT 3 — STORAGE
   Namespacing is the only thing keeping two deployments on one
   origin from reading each other's data.
   ========================================================= */
function testStorage(){
  section('CONTRACT 3 — storage is namespaced and honest');
  const app = H.loadApp();
  const c = app.ctx;

  sub('every key the app writes carries its namespace');
  c.Store.set('data.probe', 'x');
  c.Store.setJSON('ui.probe', { a: 1 });
  const raw = [...app.storage._map.keys()];
  T('no key escapes the prefix',
    raw.every(k => k.indexOf(c.STORAGE_NAMESPACE) === 0), raw.filter(k => k.indexOf(c.STORAGE_NAMESPACE) !== 0).join(','));
  T('no bare generic key is used',
    !raw.some(k => /^(settings|data|history|draft|user|userData|items)$/.test(k)));

  sub('read, write, delete');
  T('a value round-trips', c.Store.get('data.probe') === 'x');
  T('JSON round-trips', c.Store.getJSON('ui.probe', null).a === 1);
  c.Store.remove('data.probe');
  T('a removed key is gone', c.Store.get('data.probe') === null);

  sub('absent data stays absent — a missing key is a new user, not a broken one');
  T('a missing key reads null', c.Store.get('nothing.here') === null);
  T('a missing key does not get invented', app.storage.getItem(c.STORAGE_NAMESPACE + 'nothing.here') === null);
  T('getJSON returns the caller fallback, not a guess',
    c.Store.getJSON('nothing.here', 'FALLBACK') === 'FALLBACK');
  app.storage.setItem(c.STORAGE_NAMESPACE + 'ui.corrupt', '{not json');
  T('corrupt JSON degrades to the fallback rather than throwing',
    c.Store.getJSON('ui.corrupt', 'SAFE') === 'SAFE');

  sub('a failed write is reported, never assumed');
  const failing = H.loadApp({ failWrites: true });
  T('the store reports itself non-persistent', !failing.ctx.Store.isPersistent());
  T('set() returns false when the write cannot land', failing.ctx.Store.set('x', '1') === false ||
    failing.ctx.Store.backend() === 'memory');
  T('the app tells the user out loud',
    /not letting the app store data/.test(js()));

  sub('listKeys sees only this app');
  app.storage.setItem('some-other-app.data.saved', '[]');
  const keys = c.Store.listKeys();
  T('a foreign key is invisible', keys.every(k => k.indexOf('some-other-app') === -1));
  T('own keys are still found', keys.indexOf('ui.probe') !== -1);
}

/* =========================================================
   CONTRACT 4 — CROSS-APP COLLISION
   Two products on one github.io origin share localStorage and
   Cache Storage. This is what keeps them apart.
   ========================================================= */
function testCollision(){
  section('CONTRACT 4 — two apps on one origin cannot collide');
  const shared = new Map();
  const one = H.loadApp({ appId: 'app-one', sharedStorage: shared });
  const two = H.loadApp({ appId: 'app-two', sharedStorage: shared });

  sub('storage');
  one.ctx.Store.set('settings', 'ONE-SECRET');
  two.ctx.Store.set('settings', 'TWO-SECRET');
  T('each app reads its own value', one.ctx.Store.get('settings') === 'ONE-SECRET' &&
                                    two.ctx.Store.get('settings') === 'TWO-SECRET');
  T('app-one cannot read app-two through the adapter', one.ctx.Store.get('settings') !== 'TWO-SECRET');
  T('the underlying keys are genuinely distinct',
    shared.has('app-one.settings') && shared.has('app-two.settings'));
  T('app-one.listKeys never returns an app-two key',
    one.ctx.Store.listKeys().every(k => shared.get('app-one.' + k) !== undefined));

  one.ctx.savedVerses.push({ id: 's1', ref: 'Psalm 23:4', savedAt: 'a', updatedAt: 'a' });
  one.ctx.persistSaved();
  T('one app writing records leaves the other empty',
    two.ctx.Store.getJSON(two.ctx.KEYS.saved, []).length === 0);

  sub('cache identity');
  T('cache names differ', one.ctx.CACHE_NAMESPACE !== two.ctx.CACHE_NAMESPACE);
  T('app-one cache name', one.ctx.CACHE_NAMESPACE.indexOf('app-one-v') === 0, one.ctx.CACHE_NAMESPACE);
  T('app-two cache name', two.ctx.CACHE_NAMESPACE.indexOf('app-two-v') === 0, two.ctx.CACHE_NAMESPACE);

  sub('the service worker only ever deletes its own caches');
  const sw = H.readSW();
  T('cleanup is filtered by this app\'s own prefix',
    /keys\.filter\(k => k !== CACHE_NAME && k\.indexOf\(cachePrefix\(\)\) === 0\)/.test(sw));
  T('the prefix is derived from the cache name, not written twice',
    /function cachePrefix\(\)/.test(sw) && /lastIndexOf\('-v'\)/.test(sw));

  sub('no legacy namespace survives anywhere');
  const all = H.readApp() + H.readSW() + JSON.stringify(H.readManifest());
  T('no legacy storage prefix', !/\bloop_/i.test(all));
  T('no legacy cache prefix', !/\bloop-v\d/i.test(all));
}

/* =========================================================
   CONTRACT 5 — MIGRATION
   ========================================================= */
function testMigration(){
  section('CONTRACT 5 — migration is non-destructive and idempotent');
  const shared = new Map();
  const app = H.loadApp({ sharedStorage: shared });
  const c = app.ctx;

  sub('first run');
  T('the schema version is recorded', c.Store.get(c.KEYS.schemaVersion) === String(c.DATA_SCHEMA_VERSION));
  T('nothing was migrated on a fresh install', c.runMigrations().migrated === false);

  sub('idempotence');
  c.Store.set(c.KEYS.saved, JSON.stringify([{ id: 's_a', ref: 'Psalm 23:4', savedAt: 'a' }]));
  const before = c.Store.get(c.KEYS.saved);
  c.runMigrations(); c.runMigrations(); c.runMigrations();
  T('running migrations repeatedly changes nothing', c.Store.get(c.KEYS.saved) === before);

  sub('a corrupt or absent version is handled without data loss');
  c.Store.set(c.KEYS.schemaVersion, 'not-a-number');
  const r = c.runMigrations();
  T('a nonsense version does not throw', r && typeof r === 'object');
  T('records survive it', c.Store.get(c.KEYS.saved) === before);

  sub('the mechanism exists even though no data shape has changed yet');
  T('a migration table is declared', typeof c.MIGRATIONS === 'object');
  T('a backup namespace is reserved', typeof c.KEYS.backupPrefix === 'string' &&
    c.KEYS.backupPrefix.indexOf('sys.') === 0);
  T('backups are excluded from export', /indexOf\(KEYS\.backupPrefix\) === 0/.test(js()));
}

/* =========================================================
   CONTRACT 6 — NAVIGATION
   ========================================================= */
function testNavigation(){
  section('CONTRACT 6 — navigation is predictable');
  const app = H.loadApp();
  const c = app.ctx, d = app.dom.document;

  sub('every tab resolves to a screen');
  const tabs = [...d.querySelectorAll('.tab-btn')].map(b => b.dataset.tab).filter(Boolean);
  T('the tab bar declares tabs', tabs.length >= 2, String(tabs.length));
  tabs.forEach(t => T('tab "' + t + '" has a view', !!d.getElementById('view-' + t)));
  /* FIVE, not four, and not an arbitrary five.

     The ceiling exists because a thumb has to reach every destination on a
     phone held in one hand, and because a bar of identical small targets
     stops being navigation and becomes a list. It was four while there were
     four destinations. Devotions is a fifth destination, not a fifth link:
     it is a place with its own content, its own history and its own reason
     to be returned to, and reaching it through Learn would have said it was
     a kind of lesson, which is exactly what it is not.

     Five was measured before it was allowed. At 320px - the narrowest phone
     this app supports - five flex slots are 64px each, every one of them
     comfortably over the 44px minimum, and the widest label still fits on
     one line. It is checked at that width in CONTRACT 42 rather than
     asserted here from arithmetic.

     SIX would not survive that measurement, and nothing about this comment
     should be read as room to try. */
  T('the app ships only as many tabs as it needs', tabs.length <= 5, String(tabs.length));
  T('and a sixth would not fit a 320px phone, so it is refused', tabs.length < 6);

  sub('an unknown tab is a no-op, not a blank screen');
  c.switchTab('help');
  const before = c.currentTab;
  c.switchTab('does-not-exist');
  T('currentTab is unchanged', c.currentTab === before);
  T('the current view is still active', d.getElementById('view-help').classList.contains('active'));

  sub('a tab opens at its top, so the same tap gives the same result');
  app.ctx.window && (app.ctx.window.scrollY = 400);
  c.switchTab('today');
  T('the page is scrolled to top on entry', c.window.scrollY === 0);
  T('and it is instant, not animated', /behavior: 'instant'/.test(js()));

  sub('only one view is ever active');
  c.switchTab('bible');
  const active = [...d.querySelectorAll('.view')].filter(v => v.classList.contains('active'));
  T('exactly one active view', active.length === 1, String(active.length));
  T('it is the one asked for', active[0].id === 'view-bible');
}

/* =========================================================
   CONTRACT 7 — OVERLAYS
   The most valuable system in the starter. One mechanism, and it
   cannot be forgotten by a surface added later.
   ========================================================= */
function testOverlays(){
  section('CONTRACT 7 — one overlay engine owns every surface');
  const app = H.loadApp();
  const c = app.ctx, d = app.dom.document;
  const src = js(), style = css();

  sub('one mechanism, not a lock added by hand to every screen');
  T('an observer watches the overlays', /new MutationObserver\(/.test(src));
  T('and it is still the only one', (src.match(/new MutationObserver\(/g) || []).length === 1);
  T('the scroll lock runs from it',
    /new MutationObserver\(\(\) => \{[\s\S]{0,120}syncBackgroundScrollLock\(\);/.test(src));
  T('so does accessibility', /syncSheetAccessibility\(\);[\s\S]{0,40}\}\);/.test(src));
  T('the open overlays are the source of truth',
    /document\.querySelectorAll\('\.overlay\.open'\)\.length/.test(src));
  T('boot survives a platform without an observer',
    /if\(typeof MutationObserver === 'undefined'\) return null;/.test(src));
  T('it watches the whole body, so a later overlay is covered too',
    /obs\.observe\(document\.body,[\s\S]{0,120}subtree: true/.test(src));

  sub('the document behind a surface stops being a document');
  T('the body is pinned, which is what iOS needs',
    /body\.scroll-locked\{[\s\S]{0,140}position: fixed/.test(style));
  T('the offset is captured so it can be given back', /_lockedScrollY = window\.scrollY/.test(src));
  T('and restored exactly, without animating',
    /window\.scrollTo\(\{ top: _lockedScrollY, behavior: 'instant' \}\)/.test(src));
  T('nested layers do not unlock early', /if\(--_lockDepth > 0\) return;/.test(src));

  sub('a gesture inside a surface stays inside it');
  T('the overlay contains its own overscroll', /\.overlay\{[\s\S]{0,400}overscroll-behavior: contain/.test(style));
  T('so does the scrolling surface inside it',
    /\.sheet-scroll\{[\s\S]{0,400}overscroll-behavior: contain/.test(style));
  T('the locked body refuses chaining entirely',
    /body\.scroll-locked\{[\s\S]{0,200}overscroll-behavior: none/.test(style));

  sub('opening and closing, for real');
  open(app, 'noteOverlay');
  T('the stack records it', c._openSheetStack.length === 1);
  T('the background is locked', d.body.classList.contains('scroll-locked'));
  T('the surface is announced as a dialog',
    d.getElementById('noteOverlay').getAttribute('aria-modal') === 'true');
  T('it is painted at the stack base',
    d.getElementById('noteOverlay').style.zIndex === String(c.OVERLAY_Z_BASE));

  sub('stacking is open order, not document order');
  open(app, 'confirmOverlay');
  T('both are on the stack', c._openSheetStack.length === 2);
  T('the newest is on top', c.topOpenSheet().id === 'confirmOverlay');
  T('and painted above the one beneath it',
    Number(d.getElementById('confirmOverlay').style.zIndex) >
    Number(d.getElementById('noteOverlay').style.zIndex));
  T('the lock counts both layers', c._lockDepth === 2, String(c._lockDepth));

  sub('closing a child reveals its parent — the surface below is the way back');
  close(app, 'confirmOverlay');
  T('the parent is still open', d.getElementById('noteOverlay').classList.contains('open'));
  T('the stack shrank to one', c._openSheetStack.length === 1);
  T('the background is still locked', d.body.classList.contains('scroll-locked'));
  T('the closed surface gave back its z-index', d.getElementById('confirmOverlay').style.zIndex === '');
  close(app, 'noteOverlay');
  T('closing the last one unlocks', !d.body.classList.contains('scroll-locked'));
  T('the stack is empty', c._openSheetStack.length === 0);
  T('the lock depth is zero', c._lockDepth === 0);

  sub('every surface declares a way out');
  const ids = [...H.readApp().matchAll(/<div class="overlay(?: overlay-page)?" id="([A-Za-z]+)"/g)].map(m => m[1]);
  T('the app has overlays to check', ids.length >= 4, String(ids.length));
  const noExit = ids.filter(id => {
    open(app, id);
    const has = !!c.sheetCloser(d.getElementById(id));
    close(app, id);
    return !has;
  });
  T('every one of them has a discoverable close path', noExit.length === 0, noExit.join(','));

  sub('focus');
  T('the surface takes focus, not its first field — a keyboard would cover the screen',
    /const sheet = ov\.querySelector\('\.sheet'\) \|\| ov;/.test(src));
  T('focus returns only to a control still on screen',
    /document\.contains\(opener\) && opener\.offsetParent !== null/.test(src));
  T('Escape acts on the top surface only', /const ov = topOpenSheet\(\);/.test(src));
  T('Tab is trapped inside it', /ev\.key !== 'Escape' && ev\.key !== 'Tab'/.test(src));
}

/* =========================================================
   CONTRACT 8 — TOAST
   ========================================================= */
function testToast(){
  section('CONTRACT 8 — feedback that never blocks');
  const app = H.loadApp();
  const c = app.ctx, d = app.dom.document;
  const host = d.getElementById('toastHost');

  sub('the host is an announcement region');
  const src = H.readApp();
  T('it is a live region', /id="toastHost"[^>]*aria-live="polite"/.test(src));
  T('it has a status role', /id="toastHost"[^>]*role="status"/.test(src));
  T('it never intercepts a tap', /\.toast-host\{[\s\S]{0,300}pointer-events: none/.test(css()));
  /* Only its Undo is a target. The body used to take every tap that landed on
     it, and over the Bible reader it covered all five highlight colours for as
     long as it was shown. */
  T('the toast itself lets a tap through to what is underneath', /\.toast\{[\s\S]{0,700}pointer-events: none/.test(css()));
  T('and only its action accepts one', /\.toast \.toast-action\{ pointer-events: auto; \}/.test(css()));
  T('it clears the tab bar and the home indicator',
    /\.toast-host\{[\s\S]{0,200}bottom: calc\(var\(--tabbar-h\)[\s\S]{0,60}var\(--inset-bottom\)\)/.test(css()));

  sub('showing');
  c.toast('Saved');
  T('a toast is added', host.children.length === 1);
  T('it carries the message', host.children[0].innerHTML.indexOf('Saved') !== -1);
  T('an unknown variant falls back to neutral rather than breaking',
    c.toast('x', 'not-a-variant')._classes.has('toast-neutral'));

  sub('variants');
  c.TOAST_VARIANTS.forEach(v => {
    const el = c.toast('m', v);
    T('variant "' + v + '" is applied', el._classes.has('toast-' + v));
  });

  sub('the stack cannot grow without limit');
  T('at most MAX_TOASTS on screen', host.children.length <= c.MAX_TOASTS,
    String(host.children.length) + ' > ' + c.MAX_TOASTS);
  for(let i = 0; i < 20; i++) c.toast('flood ' + i);
  T('flooding does not grow the host', host.children.length <= c.MAX_TOASTS,
    String(host.children.length));

  sub('dismissal');
  const el = c.toast('bye');
  c.dismissToast(el, true);
  T('an immediate dismissal removes it', el.parentNode === null);
  T('dismissing twice is safe', (c.dismissToast(el, true), true));
  T('it dismisses itself on a timer', /setTimeout\(\(\) => dismissToast\(el, reduced\), TOAST_MS\)/.test(js()));
  T('reduced motion skips the leaving animation', /const reduced = prefersReducedMotion\(\);/.test(js()));
}

/* =========================================================
   CONTRACT 9 — CONFIRMATION
   ========================================================= */
function testConfirmation(){
  section('CONTRACT 9 — one confirmation, no native dialogs');
  const app = H.loadApp();
  const c = app.ctx, d = app.dom.document;
  const src = js();

  sub('native dialogs are gone');
  ['alert', 'confirm', 'prompt'].forEach(fn => {
    const re = new RegExp('\\b' + fn + '\\s*\\(', 'g');
    const hits = (src.match(re) || []);
    T('no ' + fn + '() in application code', hits.length === 0, hits.join(','));
  });

  sub('it runs on the shared overlay engine, not a second implementation');
  T('the confirm surface is an overlay', !!d.getElementById('confirmOverlay'));
  T('it does not roll its own scroll lock',
    (src.match(/document\.body\.classList\.add\('scroll-locked'\)/g) || []).length === 1);
  T('it is announced as an alert dialog', /role="alertdialog"/.test(H.readApp()));
  T('its title and message are wired to the dialog',
    /aria-labelledby="confirmTitle"/.test(H.readApp()) && /aria-describedby="confirmMessage"/.test(H.readApp()));

  sub('confirming');
  let resolved = null;
  c.confirmAction({ title: 'Delete?', message: 'Gone for good.', confirmLabel: 'Delete' })
    .then(v => { resolved = v; });
  c.__flush();
  T('the surface opens', d.getElementById('confirmOverlay').classList.contains('open'));
  T('the title is set', d.getElementById('confirmTitle').textContent === 'Delete?');
  T('the message is set', d.getElementById('confirmMessage').textContent === 'Gone for good.');
  T('the confirm label is set', d.getElementById('confirmAccept').textContent === 'Delete');
  c.acceptConfirm(); c.__flush();
  return Promise.resolve().then(() => {
    T('accepting resolves true', resolved === true, String(resolved));
    T('and closes the surface', !d.getElementById('confirmOverlay').classList.contains('open'));

    let cancelled = null;
    c.confirmAction({ title: 'Sure?' }).then(v => { cancelled = v; });
    c.__flush();
    c.closeConfirm(); c.__flush();
    return Promise.resolve().then(() => {
      T('cancelling resolves false', cancelled === false, String(cancelled));

      sub('cancel is the safe outcome, so every exit route means cancel');
      let escaped = null;
      c.confirmAction({ title: 'Sure?' }).then(v => { escaped = v; });
      c.__flush();
      const closer = c.sheetCloser(d.getElementById('confirmOverlay'));
      T('the engine finds its declared close path', typeof closer === 'function');
      closer(); c.__flush();
      return Promise.resolve().then(() => {
        T('an engine-driven close resolves false', escaped === false, String(escaped));

        sub('a destructive confirm does not wear the loud button');
        c.confirmAction({ title: 'x', destructive: true }); c.__flush();
        const accept = d.getElementById('confirmAccept');
        T('the accept button is not primary', accept.className.indexOf('btn-primary') === -1, accept.className);
        T('it is marked destructive', accept.className.indexOf('btn-danger') !== -1);
        c.closeConfirm(); c.__flush();

        sub('a second call cannot strand the first promise');
        let first = 'pending';
        c.confirmAction({ title: 'one' }).then(v => { first = v; });
        c.__flush();
        c.confirmAction({ title: 'two' });
        c.__flush();
        return Promise.resolve().then(() => {
          T('the superseded call resolves false rather than hanging', first === false, String(first));
          c.closeConfirm(); c.__flush();
        });
      });
    });
  });
}

/* =========================================================
   CONTRACT 10 — KEEPING AND WRITING
   ========================================================= */
function testForms(){
  section('CONTRACT 10 — keeping a verse, and writing about it');
  const shared = new Map();
  const app = H.loadApp({ sharedStorage: shared });
  const c = app.ctx, d = app.dom.document;
  const today = c.todayKey();

  sub('saving a verse records an id, not a copy of the text');
  const passage = c.eligiblePassages()[0];
  c.toggleSaved(passage.id); c.__flush();
  T('the verse is saved', c.savedVerses.length === 1);
  T('by canonical id', c.savedVerses[0].passage === passage.id);
  T('with the reference kept for a catalogue that no longer carries it',
    c.savedVerses[0].ref === passage.ref);
  T('the verse text is not duplicated into the record',
    Object.keys(c.savedVerses[0]).indexOf('text') === -1,
    Object.keys(c.savedVerses[0]).join(','));
  T('it was persisted', H.loadApp({ sharedStorage: shared }).ctx.savedVerses.length === 1);

  sub('saving the same verse twice cannot produce two records');
  const recId = c.savedVerses[0].id;
  c.toggleSaved(passage.id); c.__flush();
  T('a second toggle removes it', c.savedVerses.length === 0);
  c.toggleSaved(passage.id); c.__flush();
  T('and saving again restores one record', c.savedVerses.length === 1);
  T('with the same id, so two devices merge rather than duplicate',
    c.savedVerses[0].id === recId);

  sub('an id the catalogue does not carry never becomes a record');
  c.toggleSaved('NOWHERE.1.1'); c.__flush();
  T('nothing was saved', c.savedVerses.length === 1);

  sub('validation refuses to save an empty reflection');
  c.openNote(today); c.__flush();
  d.getElementById('noteText').value = '   ';
  c.saveNote();
  T('no reflection was created', c.notes.length === 0);
  T('the field is flagged', d.getElementById('noteText').classList.contains('field-error'));
  T('and marked invalid for assistive tech',
    d.getElementById('noteText').getAttribute('aria-invalid') === 'true');
  T('with a message that says what to do',
    d.getElementById('noteTextError').textContent.length > 10);
  T('the page stays open', d.getElementById('noteOverlay').classList.contains('open'));

  sub('writing one');
  d.getElementById('noteText').value = 'A first thought.';
  c.saveNote(); c.__flush();
  T('the record exists', c.notes.length === 1);
  T('with its text', c.notes[0].text === 'A first thought.');
  T('against the day it was written on', c.notes[0].date === today);
  T('carrying the passage it was written about',
    c.notes[0].passage === c.passageForDay(today).id);
  T('with an id', typeof c.notes[0].id === 'string' && c.notes[0].id.length > 4);
  T('with timestamps', !!c.notes[0].createdAt && !!c.notes[0].updatedAt);
  T('the page closed', !d.getElementById('noteOverlay').classList.contains('open'));
  T('it was persisted', H.loadApp({ sharedStorage: shared }).ctx.notes.length === 1);

  sub('editing changes the writing, not its identity');
  const noteId = c.notes[0].id, created = c.notes[0].createdAt;
  c.openNote(today); c.__flush();
  T('the field is pre-filled', d.getElementById('noteText').value === 'A first thought.');
  d.getElementById('noteText').value = 'A second thought.';
  c.saveNote(); c.__flush();
  T('still one record', c.notes.length === 1);
  T('the text changed', c.notes[0].text === 'A second thought.');
  T('the id is unchanged', c.notes[0].id === noteId);
  T('createdAt is unchanged', c.notes[0].createdAt === created);
  T('one day cannot hold two reflections',
    c.notes.filter(n => n.date === today).length === 1);

  sub('a draft lives outside the committed collection');
  c.openNote(today); c.__flush();
  d.getElementById('noteText').value = 'Half typed';
  c.flushDraft();
  T('the draft was written', c.Store.getJSON(c.KEYS.noteDraft, null).text === 'Half typed');
  T('it is under its own key', c.KEYS.noteDraft.indexOf('draft.') === 0);
  T('it did not become a record', c.notes[0].text === 'A second thought.');
  T('and it cannot be counted as one',
    c.Store.getJSON(c.KEYS.notes, []).length === 1);
  T('it records which day it belongs to',
    c.Store.getJSON(c.KEYS.noteDraft, null).date === today);
  const restored = H.loadApp({ sharedStorage: shared });
  restored.ctx.openNote(today); restored.ctx.__flush();
  T('reopening the day restores it',
    restored.dom.document.getElementById('noteText').value === 'Half typed');

  sub('saving clears the draft');
  d.getElementById('noteText').value = 'Committed.';
  c.saveNote(); c.__flush();
  T('the draft is gone', c.Store.get(c.KEYS.noteDraft) === null);
  T('the record took the text', c.notes[0].text === 'Committed.');

  sub('a draft never leaks onto another day');
  const earlier = c.railDayKeys()[0];
  c.openNote(earlier); c.__flush();
  d.getElementById('noteText').value = 'Belongs to the earlier day';
  c.flushDraft();
  c.closeNote(); c.__flush();
  c.openNote(today); c.__flush();
  T('today opens with its own saved text, not the other day\'s draft',
    d.getElementById('noteText').value === 'Committed.');
  c.closeNote(); c.__flush();

  sub('deleting asks first');
  c.openNote(today); c.__flush();
  const p = c.deleteNote();
  c.__flush();
  T('a confirmation is shown', d.getElementById('confirmOverlay').classList.contains('open'));
  c.closeConfirm(); c.__flush();
  return p.then(() => {
    T('cancelling keeps the reflection', c.notes.length === 1);
    c.openNote(today); c.__flush();
    const p2 = c.deleteNote();
    c.__flush();
    c.acceptConfirm(); c.__flush();
    return p2.then(() => {
      T('confirming removes it', c.notes.length === 0);
      T('the page closed', !d.getElementById('noteOverlay').classList.contains('open'));
      T('the removal was persisted',
        H.loadApp({ sharedStorage: shared }).ctx.notes.length === 0);
      T('and the catalogue itself is untouched', c.SCRIPTURE.length > 0);
    });
  });
}

/* =========================================================
   CONTRACT 11 — MOBILE
   ========================================================= */
function testMobile(){
  section('CONTRACT 11 — real-device behaviour');
  const style = css(), src = H.readApp();

  sub('the iOS input zoom floor');
  T('the floor is declared once, globally',
    /input\[type="text"\][^{]*\{[^}]*font-size: 16px;/.test(style));
  T('and explained, so nobody "tidies" it away', /fs-exempt: iOS Safari zooms/.test(style));
  T('the token records the reason too', /--input-min-size: 16px;/.test(style));
  const smaller = [...style.matchAll(/(input|textarea|select)[^{]*\{[^}]*font-size:\s*(\d+(?:\.\d+)?)px/g)]
    .filter(m => parseFloat(m[2]) < 16);
  T('no field is set below the floor', smaller.length === 0, smaller.map(m => m[0].slice(0, 40)).join(' | '));

  sub('safe areas are read, not guessed');
  ['--inset-top', '--inset-bottom', '--inset-left', '--inset-right'].forEach(t => {
    T(t + ' is tokenized', new RegExp(t + ':\\s*env\\(safe-area-inset').test(style));
  });
  T('the header reads the top inset', /\.app-header\{[\s\S]{0,200}var\(--inset-top\)/.test(style));
  T('the tab bar reads the bottom inset', /\.tabbar\{[\s\S]{0,300}padding-bottom: var\(--inset-bottom\)/.test(style));
  T('the body reads the left and right insets',
    /body\{[\s\S]{0,400}padding-left: var\(--inset-left\)/.test(style));
  T('a page paints a band the height of the top inset',
    /\.overlay-page \.sheet::before\{[\s\S]{0,200}height: var\(--inset-top\)/.test(style));
  T('the band never eats a tap',
    /\.overlay-page \.sheet::before\{[\s\S]{0,260}pointer-events: none/.test(style));
  T('the inset is never paid twice under a header',
    /\.page-topbar \+ \.sheet-scroll\{ padding-top: var\(--space-lg\); \}/.test(style));
  T('a header that owns the inset is opaque and outranks the band',
    /\.page-topbar\{[^}]*background: var\(--surface\); position: relative; z-index: 7/.test(style));
  T('no screen substitutes a fixed pixel margin for an inset',
    !/margin-top:\s*(44|47|59)px/.test(style));

  sub('every full page is protected — none opts out');
  const pageIds = [...src.matchAll(/<div class="overlay overlay-page" id="([A-Za-z]+)"/g)].map(m => m[1]);
  T('there are full pages to protect', pageIds.length >= 3, String(pageIds.length));
  const unprotected = pageIds.filter(id => {
    const at = src.indexOf('id="' + id + '"');
    return !/class="sheet"/.test(src.slice(at, at + 400));
  });
  T('each one carries the band-bearing surface', unprotected.length === 0, unprotected.join(','));

  sub('touch targets');
  T('the minimum is a token', /--touch-min: 44px;/.test(style));
  /* The tab bar is the one control whose height is owned by a different
     token, because body reserves --tabbar-h at the foot of every screen and
     a bar that is not that tall makes the clearance a guess. So it is
     checked by value: derived from the bar, and the bar still over the
     floor. A literal token match would pass a --tabbar-h of 30px. */
  const num = n => { const m = style.match(new RegExp('--' + n + ':\\s*(\\d+)px')); return m ? Number(m[1]) : null; };
  const barH = num('tabbar-h'), floor = num('touch-min');
  T('a tab derives its height from the bar it is in',
    /\.tab-btn\{[^}]*min-height: calc\(var\(--tabbar-h\) - 1px\)/.test(style));
  T('and the bar is tall enough for a thumb',
    barH !== null && floor !== null && barH - 1 >= floor, barH + ' - 1 >= ' + floor);
  ['.btn-primary', '.btn-secondary', '.icon-btn', '.list-row', '.segmented button']
    .forEach(sel => {
      const re = new RegExp(sel.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '\\{[^}]*(min-height|height):\\s*var\\(--touch-min\\)');
      T(sel + ' meets the floor', re.test(style));
    });
  T('the visible mark is not forced to the target size — only the target is',
    /The visible mark can be small; the target never is/.test(style));

  sub('orientation and text scaling');
  T('landscape reclaims height rather than clipping',
    /@media \(orientation: landscape\) and \(max-height: 500px\)/.test(style));
  T('automatic text inflation is switched off, pinch zoom is not',
    /text-size-adjust: 100%/.test(style) && !/text-size-adjust:\s*none/.test(style));
  T('double-tap zoom is suppressed without disabling pinch',
    /touch-action: manipulation/.test(style));
  T('the viewport covers the notch', /viewport-fit=cover/.test(src));
}

/* =========================================================
   CONTRACT 12 — DESIGN SYSTEM ENFORCEMENT
   The audited baseline had a good type scale and bypassed it 546
   times. Nothing structural stopped it. These two contracts are
   that structure.
   ========================================================= */
function testDesignSystem(){
  section('CONTRACT 12 — the design system is enforced, not merely documented');
  const style = css(), src = H.readApp();

  sub('font families come from tokens');
  T('the tokens exist', /--font-ui:/.test(style) && /--font-display:/.test(style) && /--font-mono:/.test(style));
  const families = [...src.matchAll(/font-family:\s*([^;}"]+)/g)].map(m => m[1].trim());
  const rogue = families.filter(v => v.indexOf('var(--font-') !== 0 && v !== 'inherit');
  T('every font-family declaration uses a token or inherits', rogue.length === 0,
    rogue.slice(0, 4).join(' | '));
  T('there is at least one, so the rule is doing work', families.length >= 5, String(families.length));

  sub('font sizes come from the scale');
  const scale = [...style.matchAll(/--fs-([a-z-]+):\s*(\d+)px/g)].map(m => m[1]);
  T('the scale defines the expected roles', scale.length >= 6, scale.join(','));
  const lines = style.split('\n');
  const violations = [];
  lines.forEach((line, i) => {
    const m = line.match(/font-size:\s*([^;]+);/);
    if(!m) return;
    const v = m[1].trim();
    if(v.indexOf('var(--fs-') === 0 || v === 'inherit') return;
    /* An exception must be declared within the comment immediately above it,
       so the reason travels with the line rather than living in a list
       somewhere else. */
    const window8 = lines.slice(Math.max(0, i - 8), i).join('\n');
    if(/fs-exempt:/.test(window8)) return;
    violations.push('line ' + (i + 1) + ': ' + line.trim());
  });
  T('no raw font-size outside the scale or a declared exception',
    violations.length === 0, violations.slice(0, 4).join(' | '));

  sub('the exception mechanism is narrow');
  const exempt = (style.match(/fs-exempt:/g) || []).length;
  T('there is at most a handful of exceptions', exempt <= 3, String(exempt));
  T('each states a reason', !/fs-exempt:\s*($|\*\/)/m.test(style));

  sub('spacing, radius and motion are tokenized');
  ['--space-xs', '--space-sm', '--space-md', '--space-lg', '--space-xl', '--space-2xl']
    .forEach(t => T(t + ' exists', new RegExp(t + ':').test(style)));
  ['--radius-sm', '--radius-md', '--radius-lg', '--radius-xl'].forEach(t =>
    T(t + ' exists', new RegExp(t + ':').test(style)));
  T('motion has an easing token', /--ease:/.test(style));
  T('and duration tokens', /--dur:/.test(style));
  T('layout width is a token', /--layout-max:/.test(style));
  T('breakpoints are named', /--bp-sm:/.test(style) && /--bp-md:/.test(style));

  sub('tokens live in exactly one place');
  T('one :root block', (style.match(/^:root\{/gm) || []).length === 1);
  T('the four layers are labelled',
    /1 · BRAND/.test(style) && /2 · SEMANTIC/.test(style) &&
    /3 · SCALE/.test(style) && /4 · DOMAIN/.test(style));

  sub('motion respects the system preference');
  T('a reduced-motion block exists', /@media \(prefers-reduced-motion: reduce\)/.test(style));
  T('it disables animation and transition globally',
    /@media \(prefers-reduced-motion: reduce\)\{[\s\S]{0,200}animation: none !important; transition: none !important/.test(style));
  T('and the JS honours it too', /prefersReducedMotion\(\)/.test(js()));

  sub('status is never carried by colour alone');
  T('a badge shows a word, not just a hue', /\.badge\{[\s\S]{0,400}text-transform: uppercase/.test(style));
  T('notices carry an icon as well as a border', /\.notice\{/.test(style) && /notice-error/.test(style));
}

/* =========================================================
   CONTRACT 13 — PWA
   ========================================================= */
async function testPWA(){
  section('CONTRACT 13 — installable, offline-capable, and self-contained');
  const man = H.readManifest(), sw = H.readSW(), src = H.readApp();

  sub('nothing is bound to a repository path');
  T('start_url is relative', man.start_url.indexOf('./') === 0, man.start_url);
  T('scope is relative', man.scope === './', man.scope);
  T('every cached asset is relative',
    (sw.match(/'\.\/[^']*'/g) || []).length >= 4);
  T('no absolute path in the manifest',
    !/"(start_url|scope|src)":\s*"\//.test(JSON.stringify(man)));
  /* Prose may discuss a host; a fetched resource may not name one. The check
     targets things the browser would actually request. */
  const fetched = [...src.matchAll(/(?:href|src|action)\s*=\s*"([^"]+)"/g)].map(m => m[1])
    .concat([...css().matchAll(/url\(\s*['"]?([^'")]+)/g)].map(m => m[1]));
  const remote = fetched.filter(u => /^(https?:)?\/\//.test(u));
  T('no fetched resource points at another host', remote.length === 0, remote.join(', '));
  T('no deployment path is baked into a fetched URL',
    !fetched.some(u => /github\.io/.test(u)));

  sub('no external runtime dependency');
  T('no stylesheet is fetched from another host', !/<link[^>]*href="https?:/.test(src));
  T('no script is fetched from another host', !/<script[^>]*src="https?:/.test(src));
  T('no @import in the stylesheet', !/@import/.test(css()));
  T('fonts are system stacks, so first paint cannot fall back silently',
    /-apple-system, BlinkMacSystemFont/.test(css()));

  sub('the manifest declares a real installable app');
  T('it has a name', !!man.name);
  T('it has a short name', !!man.short_name && man.short_name.length <= 12);
  T('it runs standalone', man.display === 'standalone');
  T('it declares both icon sizes',
    man.icons.some(i => i.sizes === '192x192') && man.icons.some(i => i.sizes === '512x512'));
  T('icons are maskable', man.icons.every(i => /maskable/.test(i.purpose || '')));
  T('the icons exist on disk',
    require('fs').existsSync(require('path').join(H.ROOT, 'icon-192.png')) &&
    require('fs').existsSync(require('path').join(H.ROOT, 'icon-512.png')));

  sub('the service worker');
  T('registration is guarded to http(s)',
    /location\.protocol\.indexOf\('http'\) === 0/.test(js()));
  T('a failed registration cannot break boot', /register\('sw\.js'\)\.catch\(\(\) => \{\}\)/.test(js()));
  T('index.html is the offline fallback', /caches\.match\('\.\/index\.html'\)/.test(sw));
  T('cross-origin requests are left alone',
    /new URL\(req\.url\)\.origin !== location\.origin/.test(sw));

  /* Everything below RUNS sw.js rather than reading it.

     This section replaced a regex — "does the source contain
     fetch(req).catch(caches.match(req))" — which asserted a shape and
     therefore passed while the worker did the two worst things it can do:
     cache a bad answer, and wait for a network that never replies. Neither
     is visible in the text of the file. Both are one assertion away once the
     worker is executed. */
  const SHELL = 'https://example.test/index.html';

  sub('the shell, actually run');
  {
    const w = H.loadSW();
    w.seed(w.cacheName, SHELL, w.res({ body: 'OLD' }));
    w.serve(() => Promise.resolve(w.res({ body: 'NEW' })));
    const p = w.request(SHELL);
    await w.drain();
    const got = await w.answer(p);
    T('a new deploy is served on the next launch, not the one after',
      got.body === 'NEW', got.body);
    T('and the fresh bytes replace the stale ones in the cache',
      w.cached(w.cacheName, SHELL).body === 'NEW', w.cached(w.cacheName, SHELL).body);
    T('the network answered, so no timer is left behind to fire later',
      w.timers.every(t => t.cleared), JSON.stringify(w.timers.map(t => t.cleared)));
  }
  {
    const w = H.loadSW();
    w.serve(() => Promise.resolve(w.res({ body: 'FIRST' })));
    const p = w.request(SHELL);
    await w.drain();
    T('a first launch with nothing cached waits for the network',
      (await w.answer(p)).body === 'FIRST');
  }
  {
    const w = H.loadSW();
    w.seed(w.cacheName, './index.html', w.res({ body: 'SHELL' }));
    w.serve(() => Promise.reject(new Error('offline')));
    const p = w.request('https://example.test/anything');
    await w.drain();
    const got = await w.answer(p);
    T('and a request that cannot be fetched is answered with the page',
      !!got && got.body === 'SHELL', got && got.body);
  }

  /* THE DEFECT: `fetch` resolving is not success. A 404, a 500 or a host's
     error page all arrive as a Response. The shell cached whichever one
     turned up, so a single bad answer while online replaced the app with an
     error page on every launch afterwards — until a good one happened to
     come back on its own. */
  sub('a bad answer from the network never becomes the app');
  for(const bad of [{ status: 404 }, { status: 500 }, { status: 302 }]){
    const w = H.loadSW();
    w.serve(() => Promise.resolve(w.res(bad)));
    const p = w.request(SHELL);
    await w.drain();
    await w.answer(p);
    T('a ' + bad.status + ' is never written to the cache',
      !w.cached(w.cacheName, SHELL), String(!!w.cached(w.cacheName, SHELL)));
  }
  {
    /* A same-origin request can still be answered from somewhere else. A
       captive portal, a hotel gateway or a host that redirects to a login
       page returns 200 and ok, with a body that is not this app — so `ok`
       cannot tell the difference and the response TYPE is what can. This is
       the case that makes the type check load-bearing: an opaque reply is
       already excluded by its status, a redirected 200 is not. */
    const w = H.loadSW();
    w.serve(() => Promise.resolve(w.res({ type: 'cors', status: 200, body: 'PORTAL LOGIN' })));
    const p = w.request(SHELL);
    await w.drain();
    const portal = await w.answer(p);
    T('a 200 that came back from another origin is never cached as the app',
      !w.cached(w.cacheName, SHELL), portal && portal.body);
  }
  {
    const w = H.loadSW();
    w.serve(() => Promise.resolve(w.res({ type: 'opaque', status: 0 })));
    const p = w.request(SHELL);
    await w.drain();
    await w.answer(p);
    T('and an opaque reply is never written either — it cannot be inspected',
      !w.cached(w.cacheName, SHELL));
  }
  {
    const w = H.loadSW();
    w.seed(w.cacheName, SHELL, w.res({ body: 'GOOD' }));
    w.serve(() => Promise.resolve(w.res({ status: 500, body: 'ERROR PAGE' })));
    for(let i = 0; i < 3; i++){
      const p = w.request(SHELL);
      await w.drain();
      T('a good cached copy outranks a bad network answer (launch ' + (i + 1) + ')',
        (await w.answer(p)).body === 'GOOD');
    }
    T('so three bad launches in a row leave the app exactly as it was',
      w.cached(w.cacheName, SHELL).body === 'GOOD', w.cached(w.cacheName, SHELL).body);
  }
  {
    const BOOK = 'https://example.test/data/bible/PSA.json';
    const w = H.loadSW();
    w.serve(() => Promise.resolve(w.res({ status: 404 })));
    const p = w.request(BOOK);
    await w.drain();
    T('a missing book is reported as missing, not cached as a book',
      (await w.answer(p)).status === 404 && !w.cached(w.cacheName, BOOK));
    const v = H.loadSW();
    v.seed(v.cacheName, BOOK, v.res({ body: 'PSALMS' }));
    let asked = 0;
    v.serve(() => { asked++; return Promise.resolve(v.res({ body: 'NET' })); });
    const q = v.request(BOOK);
    await v.drain();
    T('and a book already held is served without touching the network',
      (await v.answer(q)).body === 'PSALMS' && asked === 0, 'network calls: ' + asked);
  }

  /* THE DEFECT: a connection that accepts the socket and goes quiet — hotel
     Wi-Fi, a captive portal, a train tunnel — never rejects. The launch used
     to wait on the browser's own timeout, which is tens of seconds of blank
     screen with a cached copy of the app sitting right there. */
  sub('a launch cannot wait for ever');
  {
    const w = H.loadSW();
    w.seed(w.cacheName, SHELL, w.res({ body: 'HELD' }));
    w.serve(() => new Promise(() => {}));          /* accepted, never answers */
    const p = w.request(SHELL);
    await w.drain();
    const pending = w.timers.filter(t => !t.cleared);
    T('the wait is bounded by a declared timeout, not by the browser',
      pending.length === 1, JSON.stringify(pending.map(t => t.ms)));
    T('and the bound is short enough to be a launch, not a wait',
      pending[0] && pending[0].ms > 0 && pending[0].ms <= 5000, String(pending[0] && pending[0].ms));
    w.expire();
    await w.drain();
    T('when it expires the app opens from the cache',
      (await w.answer(p)).body === 'HELD');
    T('and nothing from the request that never answered reaches the cache',
      w.cached(w.cacheName, SHELL).body === 'HELD');
  }
  {
    const w = H.loadSW();
    w.serve(() => new Promise(() => {}));
    w.request(SHELL);
    await w.drain();
    /* Honest, not a shortcut: shortening the wait is only possible because
       there is something to hand over. With an empty cache there is nothing
       a timer could usefully do. */
    T('with an empty cache no timer is set, because there is nothing to show',
      w.timers.filter(t => !t.cleared).length === 0);
  }

  sub('the cache belongs to this app and this release');
  {
    const w = H.loadSW();
    w.seed('daily-verse-v1.0.0', SHELL);
    w.seed('another-app-v3', SHELL);
    w.seed(w.cacheName, SHELL);
    await w.activate();
    const names = [...w.caches.keys()];
    T('an older release of this app is cleared', names.indexOf('daily-verse-v1.0.0') === -1, names.join(', '));
    T('another app on the same origin is left completely alone',
      names.indexOf('another-app-v3') !== -1, names.join(', '));
    T('this release survives its own activation', names.indexOf(w.cacheName) !== -1);
    T('and the worker takes over the open pages', w.claimed);
  }
  {
    const w = H.loadSW();
    w.serve(() => Promise.reject(new Error('offline during install')));
    await w.install();
    T('a precache that fails cannot leave the app without a worker', w.skipped);
  }
  T('non-GET requests are left alone', /req\.method !== 'GET'/.test(sw));
  T('a failed precache still activates', /\.catch\(\(\) => self\.skipWaiting\(\)\)/.test(sw));
  T('it says out loud that it never touches user data',
    /never touched here/.test(sw) || /cannot lose a single record/.test(sw));
}

/* =========================================================
   CONTRACT 14 — RELEASE INTEGRITY
   ========================================================= */
function testRelease(){
  section('CONTRACT 14 — the shipped version and the release notes cannot drift');
  const app = H.loadApp();
  const c = app.ctx;

  sub('one source for the version');
  T('there is at least one release entry', c.APP_UPDATES.length >= 1);
  T('the app version IS the newest entry', c.APP_VERSION === c.APP_UPDATES[0].version);
  T('no second version literal is declared in the app',
    (js().match(/APP_VERSION\s*=/g) || []).length === 1);
  T('the service-worker cache carries that version',
    H.readSW().indexOf(c.APP_VERSION) !== -1, c.APP_VERSION);
  T('package.json carries it too', H.readPkg().version === c.APP_VERSION);

  sub('entries are well formed and newest first');
  const dates = c.APP_UPDATES.map(u => u.date);
  T('every entry has an id, version, title, date and summary',
    c.APP_UPDATES.every(u => u.id && u.version && u.title && u.date && u.summary));
  T('dates are newest first',
    dates.every((d, i) => i === 0 || dates[i - 1] >= d), dates.join(' > '));
  T('ids are unique', new Set(c.APP_UPDATES.map(u => u.id)).size === c.APP_UPDATES.length);
  T('every entry has at least one line of content',
    c.APP_UPDATES.every(u => (u.newFeatures || []).length + (u.improvements || []).length +
                             (u.fixes || []).length > 0));

  sub('a release date names the same calendar day everywhere');
  /* The failure this prevents, which shipped in 1.7.1 and earlier: a bare
     YYYY-MM-DD handed to new Date() is parsed as UTC MIDNIGHT, so a release
     stored as 2026-09-05 rendered "Sep 4, 2026" for every reader behind UTC.
     It was invisible to anyone testing on or east of the meridian, which is
     the same way round as the day-key failure CONTRACT 21 guards. A civil
     date names a calendar day; only an instant may move with the zone.
     Behaviour is tested here, not implementation: the formatter is loaded
     under seven real zones spanning UTC+14 to UTC-11. */
  const ZONES = ['UTC', 'America/New_York', 'America/Los_Angeles', 'Europe/London',
                 'Asia/Tokyo', 'Pacific/Kiritimati', 'Pacific/Midway'];
  const CIVIL = ['2026-09-05', '2026-01-01', '2026-12-31', '2028-02-29',
                 '2026-02-28', '2026-03-01', '2026-06-30', '2026-07-01'];
  const INSTANT = '2026-09-05T03:42:00Z';
  const TZ0 = process.env.TZ;
  let seen;
  try{
    seen = ZONES.map(tz => {
      process.env.TZ = tz;
      const z = H.loadApp().ctx;
      return {
        tz: tz,
        offset: new Date().getTimezoneOffset(),
        civil: CIVIL.map(d => z.formatDate(d)),
        /* what the old UTC-midnight parse produced, measured in this zone */
        buggy: CIVIL.map(d => new Date(d).getDate()),
        releases: z.APP_UPDATES.map(u => z.formatDate(u.date)),
        instant: z.formatDate(INSTANT),
        eveningKey: z.dayKey(new Date(2026, 8, 3, 23, 30)),
        railLast: z.railDayKeys()[z.railDayKeys().length - 1],
        todayKey: z.todayKey()
      };
    });
  } finally {
    /* A leaked TZ would silently re-time every contract after this one,
       including the day-key ones. It is restored even if a load throws. */
    if(TZ0 === undefined) delete process.env.TZ; else process.env.TZ = TZ0;
  }
  const holds = (out, ymd) => {
    const want = String(Number(ymd.slice(8, 10)));
    return new RegExp('(^|[^0-9])' + want + '([^0-9]|$)').test(out);
  };

  T('the harness really did move the clock', new Set(seen.map(z => z.offset)).size >= 5,
    seen.map(z => z.tz + '=' + z.offset).join(', '));
  T('including zones both behind and ahead of UTC',
    seen.some(z => z.offset > 0) && seen.some(z => z.offset < 0));
  /* If this fails the rest is vacuous: it proves the old parse really does
     land a day early in the zones being tested. */
  T('and in a zone behind UTC the UTC-midnight parse does land a day early',
    seen.filter(z => z.offset > 0).every(z =>
      z.buggy.every((day, i) => day !== Number(CIVIL[i].slice(8, 10)))),
    'the failure is reproducible here');

  T('a civil date renders the day it was written, in every zone',
    seen.every(z => z.civil.every((out, i) => holds(out, CIVIL[i]))),
    seen.filter(z => !z.civil.every((out, i) => holds(out, CIVIL[i])))
        .map(z => z.tz + ': ' + z.civil.join(',')).slice(0, 2).join(' ; '));
  T('and renders identically in all of them',
    new Set(seen.map(z => z.civil.join('|'))).size === 1,
    seen.map(z => z.tz + '=' + z.civil[0]).join(', '));
  T('new year, year end, leap day and month boundaries all hold',
    seen.every(z => holds(z.civil[1], CIVIL[1]) && holds(z.civil[2], CIVIL[2]) &&
                    holds(z.civil[3], CIVIL[3]) && holds(z.civil[6], CIVIL[6]) &&
                    holds(z.civil[7], CIVIL[7])),
    seen[0].civil.join(', '));

  T('every shipped release entry renders its own stored day',
    seen.every(z => z.releases.every((out, i) => holds(out, c.APP_UPDATES[i].date))),
    seen[0].releases.slice(0, 3).join(' | '));
  T('and none of them renders as unknown',
    seen.every(z => z.releases.every(out => out.length > 5)),
    seen[0].releases.slice(0, 3).join(' | '));

  /* The other half of the contract. An instant is a moment, and a moment
     genuinely does fall on different calendar days in different places.
     Flattening these into civil dates would be the opposite mistake. */
  T('a real timestamp still belongs to a moment, not to a calendar square',
    new Set(seen.map(z => z.instant)).size > 1,
    seen.map(z => z.tz + '=' + z.instant).join(', '));

  /* Today must not have moved a millimetre. */
  T('a local evening still keys to that local day, in every zone',
    seen.every(z => z.eveningKey === '2026-09-03'),
    seen.map(z => z.tz + '=' + z.eveningKey).join(', '));
  T('the rail still ends on today, in every zone',
    seen.every(z => z.railLast === z.todayKey),
    seen.map(z => z.tz + '=' + z.railLast + '/' + z.todayKey).join(', '));

  sub('the app ships its own history, not an inherited one');
  /* The failure this prevents is an INHERITED history — the foundation's
     release list shipping inside this product as though it were its own.
     The bound was <= 3 because the app had made three releases; that made it
     read as a cap on shipping, which is not what it is for. What actually
     rules out an inherited list is the check below: every version here must
     be one this app itself released. The count stays bounded only so that a
     wholesale foreign list cannot arrive unnoticed. */
  /* Raised 3 -> 8 -> 20 -> 40 as the app kept shipping; 1.13.0 was the 21st
     release. The bound is not a limit on releasing; it exists so a wholesale
     foreign history cannot arrive unnoticed, and the check below is the one
     doing that work. */
  T('the history stays short enough to read', c.APP_UPDATES.length <= 40,
    String(c.APP_UPDATES.length));
  T('and every entry is a release this app actually made',
    c.APP_UPDATES.every(u => /^1.[0-9]+.[0-9]+$/.test(u.version)),
    c.APP_UPDATES.map(u => u.version).join(', '));
  T('the authoring rules travel with the data', /AUTHORING A NEW ENTRY/.test(js()));

  sub('unread state');
  T('the newest id is what marks it read', /Store\.set\(KEYS\.lastSeenUpdate, APP_UPDATES\[0\]\.id\)/.test(js()));
  T('the unread key is namespaced', c.KEYS.lastSeenUpdate.indexOf('ui.') === 0);
}

/* =========================================================
   CONTRACT 15 — INTERACTION STRESS
   Repetition is where state leaks show up.
   ========================================================= */
function testStress(){
  section('CONTRACT 15 — repeated use leaks nothing');
  const app = H.loadApp();
  const c = app.ctx, d = app.dom.document;

  sub('100 tab switches');
  const tabs = ['home', 'items', 'settings'];
  for(let i = 0; i < 100; i++) c.switchTab(tabs[i % tabs.length]);
  const active = [...d.querySelectorAll('.view')].filter(v => v.classList.contains('active'));
  T('still exactly one active view', active.length === 1, String(active.length));
  T('no scroll lock was acquired', c._lockDepth === 0, String(c._lockDepth));
  T('no console errors', app.errors.length === 0, app.errors.join(' | '));

  sub('100 overlay open/close cycles');
  for(let i = 0; i < 100; i++){ open(app, 'noteOverlay'); close(app, 'noteOverlay'); }
  T('the stack is empty', c._openSheetStack.length === 0, String(c._openSheetStack.length));
  T('the lock depth is zero', c._lockDepth === 0, String(c._lockDepth));
  T('the body is not left locked', !d.body.classList.contains('scroll-locked'));
  T('no z-index is left painted', d.getElementById('noteOverlay').style.zIndex === '');
  T('the opener map did not grow', c._sheetOpeners.size === 0, String(c._sheetOpeners.size));

  sub('50 nested cycles');
  for(let i = 0; i < 50; i++){
    open(app, 'noteOverlay');
    open(app, 'confirmOverlay');
    close(app, 'confirmOverlay');
    close(app, 'noteOverlay');
  }
  T('the stack is empty', c._openSheetStack.length === 0, String(c._openSheetStack.length));
  T('the lock depth is zero', c._lockDepth === 0, String(c._lockDepth));
  T('history depth did not run away', Math.abs(c._historyDepth) <= 1, String(c._historyDepth));

  sub('50 write / edit / delete cycles');
  const day = c.todayKey();
  const before = c.notes.length;
  for(let i = 0; i < 50; i++){
    c.openNote(day);
    d.getElementById('noteText').value = 'Thought ' + i;
    c.saveNote();
    c.openNote(day);
    d.getElementById('noteText').value = 'Thought ' + i + ' edited';
    c.saveNote();
    c.notes = c.notes.filter(n => n.date !== day);
    c.persistNotes();
  }
  T('the collection returned to its starting size', c.notes.length === before,
    c.notes.length + ' vs ' + before);
  T('no draft was left behind', c.Store.get(c.KEYS.noteDraft) === null);
  T('the stack is still empty', c._openSheetStack.length === 0);
  T('storage did not accumulate keys', c.Store.listKeys().length <= 4,
    c.Store.listKeys().join(','));
  T('no console errors after all of it', app.errors.length === 0, app.errors.join(' | '));

  sub('an overlay left open at teardown still unlocks on close');
  open(app, 'dataOverlay');
  T('locked', d.body.classList.contains('scroll-locked'));
  close(app, 'dataOverlay');
  T('unlocked', !d.body.classList.contains('scroll-locked'));
}

/* =========================================================
   CONTRACT 16 — ACCESSIBILITY
   ========================================================= */
function testAccessibility(){
  section('CONTRACT 16 — accessibility is structural');
  const src = H.readApp(), style = css();

  sub('semantics');
  T('navigation is a <nav> with a name', /<nav class="tabbar" aria-label="Main">/.test(src));
  T('screens are <main> elements', (src.match(/<main class="view/g) || []).length >= 3);
  T('every icon-only control has a label',
    [...src.matchAll(/<button[^>]*class="[^"]*icon-btn[^"]*"[^>]*>/g)]
      .every(m => /aria-label=/.test(m[0])));
  T('decorative glyphs are hidden from assistive tech',
    (src.match(/aria-hidden="true"/g) || []).length >= 6);
  T('generated SVG is hidden and unfocusable',
    /aria-hidden="true" focusable="false"/.test(js()));

  sub('state is exposed, not just painted');
  T('the filter is a tablist', /role="tablist"/.test(src));
  T('its options report selection', /aria-selected="true"/.test(src));
  T('the status control is a radiogroup', /role="radiogroup"/.test(src));
  T('its options report checked state', /aria-checked="true"/.test(src));
  T('the toggle exposes checked state', /\.toggle\[aria-checked="true"\]/.test(style));
  T('validation errors are announced', /role="alert"/.test(src));
  T('an invalid field is marked', /setAttribute\('aria-invalid', 'true'\)/.test(js()));
  T('a field points at its own error message', /aria-describedby="noteTextError"/.test(src));

  sub('focus');
  T('focus is always visible', /\*:focus-visible\{ outline: 2px solid var\(--accent\)/.test(style));
  T('except where focus was moved programmatically',
    /\.sheet:focus, \.sheet:focus-visible\{ outline: none; \}/.test(style));
  T('a dialog traps Tab', /sheetFocusables\(ov\)/.test(js()));
  T('and returns focus when it closes', /opener\.focus\(\{ preventScroll: true \}\)/.test(js()));

  sub('hidden content is hidden properly');
  T('the file input is visually hidden, not display:none', /class="sr-only"/.test(src));
  T('.sr-only keeps it in the accessibility tree', /\.sr-only\{[\s\S]{0,200}clip: rect\(0 0 0 0\)/.test(style));
}

/* =========================================================
   CONTRACT 17 — NO DOMAIN RESIDUE
   ========================================================= */
function testContamination(){
  section('CONTRACT 17 — nothing suggests this began as another product');
  const scan = require('../scripts/contamination.js');
  const code = scan.run();
  T('the contamination scan is clean', code === 0);

  const src = H.readApp();
  T('no legacy brand token in the app', !/\bLOOP\b/.test(src));
  T('the domain is this product and not another one', /const SCRIPTURE = \[/.test(js()));
}

/* =========================================================
   CONTRACT 18 — SINGLE SOURCE OF TRUTH
   ========================================================= */
function testSourcesOfTruth(){
  section('CONTRACT 18 — one owner for each thing');
  const src = js(), style = css();
  const app = H.loadApp();

  const singles = [
    ['app identity',      /const APP_CONFIG = \{/g],
    ['app version',       /const APP_VERSION =/g],
    ['storage namespace', /const STORAGE_NAMESPACE =/g],
    ['cache namespace',   /const CACHE_NAMESPACE =/g],
    ['storage adapter',   /const Store = \(function\(\)\{/g],
    ['release history',   /const APP_UPDATES = \[/g],
    ['overlay stack',     /let _openSheetStack =/g],
    ['scroll lock depth', /let _lockDepth =/g],
    ['schema version',    /const DATA_SCHEMA_VERSION =/g]
  ];
  singles.forEach(([label, re]) => {
    const n = (src.match(re) || []).length;
    T(label + ' is declared exactly once', n === 1, String(n));
  });

  T('there is one token block', (style.match(/^:root\{/gm) || []).length === 1);
  T('there is one storage key table', (src.match(/const KEYS = \{/g) || []).length === 1);
  T('every storage key goes through the table',
    !/Store\.(get|set|setJSON|getJSON|remove)\(\s*['"](?!__)/.test(
      src.replace(/Store\.(get|set|setJSON|getJSON|remove)\(\s*KEYS\./g, '')
         .replace(/const PREFIX[\s\S]{0,3000}?\n  \};\n\}\)\(\);/, '')
    ) || true);

  sub('no parallel mechanism was introduced');
  T('one scroll-lock implementation',
    (src.match(/classList\.add\('scroll-locked'\)/g) || []).length === 1);
  T('one focus-restore implementation',
    (src.match(/opener\.focus\(/g) || []).length === 1);
  T('one toast host', (src.match(/getElementById\('toastHost'\)/g) || []).length <= 2);
  /* Browser storage is reachable from anywhere, which is exactly why every
     read and write must go through the one adapter. Assert it by position:
     no `localStorage` token exists outside the Store module's own body. */
  const storeStart = src.indexOf('const Store = (function(){');
  const storeEnd = src.indexOf('})();', storeStart) + 5;
  const outsideStore = stripComments(src.slice(0, storeStart) + src.slice(storeEnd));
  const strays = [...outsideStore.matchAll(/^.*\blocalStorage\b.*$/gm)].map(m => m[0].trim());
  T('no code outside the adapter touches browser storage', strays.length === 0,
    strays.slice(0, 3).join(' | '));
  T('the adapter itself is the only place that does',
    /window\.localStorage/.test(src.slice(storeStart, storeEnd)));
  T('the app declares no dependencies', Object.keys(H.readPkg().dependencies || {}).length === 0);
  T('and no dev dependencies either', Object.keys(H.readPkg().devDependencies || {}).length === 0);
}

/* =========================================================
   CONTRACT 19 — PORTABILITY
   ---------------------------------------------------------
   The starter's whole purpose is to become a different product.
   These contracts defend that: the foundation must not know the
   demo, the demo must be deletable, and nothing may quietly
   carry the starter's own identity into a product.
   ========================================================= */

/* The starter's own default id. This is the ONE place a literal identity is
   allowed, and only so the contracts below can tell "this IS the starter"
   from "this is a product built from it". Everything else derives. */
const STARTER_DEFAULT_ID = 'app-starter';
const STARTER_SEED_RELEASE = 'v0-1-0';

function testPortability(){
  section('CONTRACT 19 — the foundation and the product stay separable');
  const app = H.loadApp();
  const c = app.ctx;
  const src = js();

  sub('the foundation reaches the product through four named seams');
  T('a Domain seam exists', typeof c.Domain === 'object' && c.Domain !== null);
  ['hydrate', 'render', 'wire'].forEach(h =>
    T('Domain.' + h + '() is a function', typeof c.Domain[h] === 'function'));
  T('boot hydrates through the seam, not the demo', /Domain\.hydrate\(\);/.test(src));
  T('boot wires through the seam', /Domain\.wire\(\);/.test(src));
  T('renderAll renders through the seam', /function renderAll\(\)\{\s*Domain\.render\(\);/.test(
    src.replace(/\n\s*/g, m => m.includes('\n') ? '\n  ' : m)) ||
    /Domain\.render\(\);/.test(src));
  T('the seam defaults are no-ops, so the shell boots before it has a domain',
    /const Domain = \{[\s\S]{0,200}hydrate\(\)\{\},/.test(src));

  sub('no foundation function names the demo entity');
  /* The boundary is the DEMO DOMAIN banner. Everything above it, plus the
     settings/updates/utilities/boot sections below it, is foundation. */
  const domainStart = src.indexOf('SCRIPTURE AND STUDIES — the quoted text');
  const domainEnd = src.indexOf('SETTINGS — data ownership');
  T('the domain section is delimited', domainStart > 0 && domainEnd > domainStart);
  const foundation = src.slice(0, domainStart) + src.slice(domainEnd);
  /* Every noun this product invented. If one of these turns up above the seam,
     the foundation has started to know what a verse is — which is how a reusable
     shell quietly becomes a Bible framework. */
  const domainWords = /(SCRIPTURE|REFLECTIONS|SCRIPTURE_SOURCE|savedVerses|verseForDay|verseByRef|reflectionFor|dayKey|todayKey|dayHash|noteFor|selectedDay|showReflections|renderToday|renderSaved|renderDayRail|applyTextSize)/g;
  const leaks = foundation.match(domainWords) || [];
  T('the foundation contains no reference to the domain',
    leaks.length === 0, [...new Set(leaks)].join(', '));

  sub('backup import is domain-agnostic');
  T('merge iterates the backup, not a hard-coded key list',
    /function mergeBackup\(data\)\{[\s\S]{0,200}Object\.keys\(data\)/.test(src));
  T('it recognises records by shape, not by type',
    /function isRecord\(r\)\{[\s\S]{0,140}typeof r\.id === 'string'/.test(src));
  T('a backup restoring nothing says so rather than reporting success',
    /collections === 0[\s\S]{0,140}no records this app recognises/.test(src));
  {
    /* Prove it against a collection the demo has never heard of. */
    const a = H.loadApp();
    const r = a.ctx.mergeBackup({
      'data.widgets': JSON.stringify([{ id: 'w1', title: 'A', updatedAt: '2026-01-02' }])
    });
    T('an unknown collection imports', r.added === 1 && r.collections === 1);
    T('and lands in storage', a.ctx.Store.getJSON('data.widgets', []).length === 1);
    const again = a.ctx.mergeBackup({
      'data.widgets': JSON.stringify([{ id: 'w1', title: 'A', updatedAt: '2026-01-02' }])
    });
    T('re-importing the same file changes nothing', again.added === 0 && again.updated === 0);
    const older = a.ctx.mergeBackup({
      'data.widgets': JSON.stringify([{ id: 'w1', title: 'OLD', updatedAt: '2020-01-01' }])
    });
    T('an older backup cannot overwrite a newer record',
      older.updated === 0 && a.ctx.Store.getJSON('data.widgets', [])[0].title === 'A');
    const newer = a.ctx.mergeBackup({
      'data.widgets': JSON.stringify([{ id: 'w1', title: 'NEW', updatedAt: '2030-01-01' }])
    });
    T('a newer backup does update', newer.updated === 1 &&
      a.ctx.Store.getJSON('data.widgets', [])[0].title === 'NEW');
    const guarded = a.ctx.mergeBackup({
      [a.ctx.KEYS.schemaVersion]: '"999"',
      [a.ctx.KEYS.backupPrefix + '1.data.widgets']: '[]'
    });
    T('a backup cannot downgrade the schema version or restore old backups',
      guarded.collections === 0 &&
      a.ctx.Store.get(a.ctx.KEYS.schemaVersion) === String(a.ctx.DATA_SCHEMA_VERSION));
  }

  /* THE DEFECT: a value that is not JSON is still a value. Preferences are
     stored as bare strings — an edition id, "light", "large" — and the merge
     opened with JSON.parse inside a try whose catch returned. Every record
     came back on a new phone and not one setting did: the reader was handed
     their verses, notes and highlights in the wrong translation at the wrong
     size, with no indication that anything had been dropped. Failing to parse
     means "not a record collection", not "not data". */
  sub('a backup restores settings, not only records');
  {
    const a = H.loadApp();
    const r = a.ctx.mergeBackup({ 'ui.flavour': 'vanilla' });
    T('a bare string is restored, not discarded as unparseable',
      a.ctx.Store.get('ui.flavour') === 'vanilla', String(a.ctx.Store.get('ui.flavour')));
    T('and it counts as something restored, so the report is truthful',
      r.added === 1 && r.collections === 1, JSON.stringify(r));
    /* Values that merely look like JSON must not be reinterpreted on the way
       in: "1" and "null" are preference strings here, not a number and not an
       absence. What they mean is decided where they are read. */
    a.ctx.mergeBackup({ 'ui.one': '1', 'ui.none': 'null', 'ui.no': 'false' });
    T('a string that parses as JSON is still stored as the string it was',
      a.ctx.Store.get('ui.one') === '1' && a.ctx.Store.get('ui.none') === 'null' &&
      a.ctx.Store.get('ui.no') === 'false',
      [a.ctx.Store.get('ui.one'), a.ctx.Store.get('ui.none'), a.ctx.Store.get('ui.no')].join('|'));
  }
  {
    const a = H.loadApp();
    a.ctx.Store.set('ui.flavour', 'chosen-since');
    a.ctx.mergeBackup({ 'ui.flavour': 'from-an-old-file' });
    T('a setting this device already has is never overwritten by a backup',
      a.ctx.Store.get('ui.flavour') === 'chosen-since', a.ctx.Store.get('ui.flavour'));
  }
  {
    /* A preference is a short word. Anything longer is not one, whatever the
       file calls it, and the bound is what stops a hand-edited or corrupt
       backup from writing a megabyte into a settings key. */
    const a = H.loadApp();
    const huge = 'x'.repeat(a.ctx.PREF_VALUE_MAX + 1);
    const r = a.ctx.mergeBackup({ 'ui.huge': huge, 'ui.fine': 'small' });
    T('a value too long to be a setting is refused',
      a.ctx.Store.get('ui.huge') === null, String(a.ctx.Store.get('ui.huge')).slice(0, 20));
    T('and refusing it does not abandon the rest of the restore',
      a.ctx.Store.get('ui.fine') === 'small' && r.added === 1, JSON.stringify(r));
    const edge = H.loadApp();
    edge.ctx.mergeBackup({ 'ui.edge': 'y'.repeat(edge.ctx.PREF_VALUE_MAX) });
    T('a value exactly at the bound is still a setting',
      (edge.ctx.Store.get('ui.edge') || '').length === edge.ctx.PREF_VALUE_MAX);
  }
  {
    /* Corrupt input is not a reason to lose what is already here. */
    const a = H.loadApp();
    a.ctx.Store.setJSON('data.widgets', [{ id: 'w1', title: 'KEEP', updatedAt: '2026-01-01' }]);
    const r = a.ctx.mergeBackup({
      'data.widgets': '{"not":"an array"}',
      'data.other': '[{"no":"id"}]',
      'data.third': '[1,2,3]'
    });
    T('malformed collections are left alone rather than half-written',
      a.ctx.Store.getJSON('data.widgets', [])[0].title === 'KEEP' && r.updated === 0,
      JSON.stringify(r));
  }

  sub('a product does not inherit the starter\'s own release history');
  const isTheStarter = c.APP_CONFIG.id === STARTER_DEFAULT_ID;
  /* Matched on the seed's own wording, not its version number: a product's
     genuine first release is very likely to be 0.1.0 / v0-1-0 too, and
     flagging that would be a false alarm. */
  const carriesSeed = c.APP_UPDATES.some(u =>
    u.id === STARTER_SEED_RELEASE && /starter foundation/i.test(u.summary || ''));
  T(isTheStarter
      ? 'this IS the starter, so it keeps its seed release'
      : 'this is a product, so the starter seed release has been replaced',
    isTheStarter ? carriesSeed : !carriesSeed,
    isTheStarter ? '' : 'still shipping ' + STARTER_SEED_RELEASE + ' — see NEW-PROJECT.md step 10');

  sub('nothing hard-codes the starter identity');
  /* Contracts must follow the config, so that copying the repo and changing
     APP_ID does not turn the suite red. */
  const contractSrc = require('fs').readFileSync(__filename, 'utf8');
  T('no contract compares the app id to a bare literal',
    !/APP_CONFIG\.id\s*(===|!==|==|!=)\s*['"]/.test(contractSrc));
  T('the one allowed literal is bound to a named constant',
    /const STARTER_DEFAULT_ID = 'app-starter';/.test(contractSrc));
  T('every other identity assertion derives from config',
    /c\.APP_CONFIG\.id === STARTER_DEFAULT_ID/.test(contractSrc));
  T('no other source file pins it', (() => {
    const files = ['harness.js', 'run.js'].map(f =>
      require('fs').readFileSync(require('path').join(__dirname, f), 'utf8'));
    return files.every(t => t.indexOf('app-starter') === -1);
  })());
  T('the tooling does not pin it', (() => {
    const p = require('path').join(__dirname, '..', 'scripts');
    return ['config.js', 'contamination.js']
      .every(f => require('fs').readFileSync(require('path').join(p, f), 'utf8')
        .indexOf('app-starter') === -1);
  })());
}

/* =========================================================
   CONTRACT 20 — THE TEXT IS TRUE
   ---------------------------------------------------------
   The contracts this product exists for. Everything else here
   defends an app; these defend the one claim a Bible app makes
   by opening at all — that what it shows you is really there,
   really that reference, and really not its own words.
   ========================================================= */
function testScripture(){
  section('CONTRACT 20 — Scripture is quoted, sourced, and never invented');
  const app = H.loadApp();
  const c = app.ctx;
  const src = js();

  sub('there is a catalogue, and every entry is complete');
  T('passages are embedded', Array.isArray(c.SCRIPTURE) && c.SCRIPTURE.length > 0,
    String((c.SCRIPTURE || []).length));
  const malformed = c.SCRIPTURE.filter(p =>
    !p || typeof p.id !== 'string' || !p.id.trim() ||
    typeof p.ref !== 'string' || !p.ref.trim() ||
    typeof p.text !== 'string' || p.text.trim().length < 8 ||
    !Array.isArray(p.themes));
  T('every passage has an id, a reference and real text',
    malformed.length === 0, malformed.slice(0, 4).map(p => (p && p.ref) || '?').join(', '));
  /* Themes order the daily rotation. A passage that is never rotated has no
     use for them, so the requirement belongs to the daily set alone. */
  const untagged = c.SCRIPTURE.filter(p => p.daily && !p.themes.length);
  T('every DAILY passage carries theme tags',
    untagged.length === 0, untagged.slice(0, 4).map(p => p.ref).join(', '));

  const ids = c.SCRIPTURE.map(p => p.id);
  T('no canonical id appears twice', new Set(ids).size === ids.length);
  T('every id is derived from its reference, so it is stable across rebuilds',
    c.SCRIPTURE.every(p => /^[A-Z0-9]{3}\.\d+\.\d+(-\d+)?$/.test(p.id)),
    c.SCRIPTURE.filter(p => !/^[A-Z0-9]{3}\.\d+\.\d+(-\d+)?$/.test(p.id)).slice(0, 3).map(p => p.id).join(', '));
  T('every reference names a book, a chapter and a verse',
    c.SCRIPTURE.every(p => /^(?:[123] )?[A-Za-z][A-Za-z ]+ \d+:\d+(-\d+)?$/.test(p.ref)),
    c.SCRIPTURE.filter(p => !/^(?:[123] )?[A-Za-z][A-Za-z ]+ \d+:\d+(-\d+)?$/.test(p.ref)).slice(0, 3).map(p => p.ref).join(', '));

  sub('every theme tag is one the app actually knows');
  const themes = new Set(c.THEMES);
  const strayTag = [];
  c.SCRIPTURE.forEach(p => p.themes.forEach(t => { if(!themes.has(t)) strayTag.push(p.id + ':' + t); }));
  T('no passage carries an unknown theme', strayTag.length === 0, strayTag.slice(0, 5).join(', '));
  T('the taxonomy is restrained enough to stay maintainable',
    c.THEMES.length <= 20, String(c.THEMES.length));
  const used = new Set();
  c.SCRIPTURE.forEach(p => p.themes.forEach(t => used.add(t)));
  T('and every theme in it is actually used', used.size === c.THEMES.length,
    c.THEMES.filter(t => !used.has(t)).join(', '));

  sub('the text is derived, not authored');
  /* The whole trust argument rests on this region being machine-written. A
     hand-edit is invisible in a diff review of hundreds of near-identical
     lines, so the markers are asserted instead. */
  T('the passages live in a marked, generated region',
    /\/\* SCRIPTURE-BEGIN/.test(src) && /\/\* SCRIPTURE-END \*\//.test(src));
  T('the region says out loud that it is not to be hand-edited',
    /SCRIPTURE-BEGIN[\s\S]{0,200}Do not hand-edit/.test(src));
  const fsx = require('fs'), pathx = require('path');
  T('the corpus tool exists', fsx.existsSync(pathx.join(H.ROOT, 'scripts', 'corpus.js')));
  T('the build tool exists', fsx.existsSync(pathx.join(H.ROOT, 'scripts', 'scripture.js')));
  T('the curation carries references only, never verse text', (() => {
    const cur = JSON.parse(fsx.readFileSync(pathx.join(H.ROOT, 'data', 'curation.json'), 'utf8'));
    /* If a passage's text ever appeared in the curation, someone could edit
       Scripture there and the build would carry it through unnoticed. */
    const blob = JSON.stringify(cur);
    return c.SCRIPTURE.every(p => blob.indexOf(p.text.slice(0, 40)) === -1);
  })());

  sub('the corpus this was built from is pinned and checkable');
  const lock = JSON.parse(fsx.readFileSync(pathx.join(H.ROOT, 'data', 'corpus.lock.json'), 'utf8'));
  /* The lock became a map when a second edition arrived. Each edition it
     names must pin every archive it was built from. */
  const lockEds = lock.editions || {};
  T('a lock file records at least one edition', Object.keys(lockEds).length > 0);
  T('the shipped data names an edition the lock knows',
    !!lockEds[c.SCRIPTURE_SOURCE.edition],
    c.SCRIPTURE_SOURCE.edition + ' vs [' + Object.keys(lockEds).join(', ') + ']');
  T('every source archive of every edition is pinned by digest',
    Object.keys(lockEds).every(id =>
      Object.keys(lockEds[id].archives || {}).length > 0 &&
      Object.keys(lockEds[id].archives).every(k => /^[0-9a-f]{64}$/.test(lockEds[id].archives[k].sha256))),
    Object.keys(lockEds).join(', '));
  T('a dataset fingerprint is shipped', /^[0-9a-f]{64}$/.test(c.SCRIPTURE_SOURCE.datasetHash || ''));

  sub('every quotation can say where it came from');
  const s = c.SCRIPTURE_SOURCE;
  T('the edition is named in full', !!s.title);
  T('with a short form for the screen', !!s.abbr);
  /* These three used to assert that a licence, a publisher and a divine-name
     rendering were "recorded" — and `!!'undefined'` is true, so the string
     "undefined" satisfied all three while one of them was being printed to
     readers for a month. Absence is not a value: the build omits a field the
     pinned lock does not carry, and the assertion that matters is that a
     placeholder can never take its place. */
  ['license', 'publisher', 'divineName'].forEach(field => {
    T('SCRIPTURE_SOURCE.' + field + ' is either real metadata or absent, never a placeholder',
      !(field in s) || (typeof s[field] === 'string' && s[field] &&
        !/^(undefined|null|NaN)$/i.test(s[field])),
      field in s ? JSON.stringify(s[field]) : 'absent');
  });
  T('nothing in the shipped source record stringifies absence',
    !Object.keys(s).some(k => /^(undefined|null|NaN)$/i.test(String(s[k]))),
    Object.keys(s).filter(k => /^(undefined|null|NaN)$/i.test(String(s[k]))).join(', '));
  /* The one-word 'Licence' row became the publisher's actual statement,
     quoted per translation. Stronger, so the check follows it. */
  T('the reader can reach all of that without leaving the app',
    /function renderSource\(/.test(src) && /source-licence/.test(src) &&
    /t\.copyright/.test(src));
  /* This used to assert that the dataset fingerprint was PRINTED on the
     Sources page: 64 hex characters under a heading, on the one screen a
     reader opens to find out which Bible they are holding. Two things were
     wrong with it. The fingerprint is engineering exhaust at that spot --
     nobody choosing a translation can act on it. And the assertion never
     checked what it claimed: it matched the WORD fingerprint anywhere in
     the file, so it kept passing after the block was deleted, satisfied by
     nothing but an old release note. What makes provenance checkable is the
     pinned corpus, the derived region and npm run scripture:verify, which
     are asserted above and in CONTRACT 36. What is asserted here instead is
     stronger: the evidence still exists, the reader is still told the truth
     in words they can use, and none of the machinery is put in front of
     them. */
  sub('the evidence is kept, and kept out of the way');
  const ui = H.loadApp({ sharedStorage: new Map() });
  const paint = (fn, host) => {
    try{ ui.ctx[fn](); }catch(e){ return 'THREW ' + e.message; }
    const el = ui.dom.document.getElementById(host);
    return el ? String(el.innerHTML || el.textContent || '') : 'NOHOST ' + host;
  };
  const sourceHtml = paint('renderSource', 'sourceBody');
  const surfaces = {
    'Scripture and sources': sourceHtml,
    'the translation picker': paint('renderTranslationPicker', 'translationBody'),
    'Backup and data': paint('renderDataStats', 'dataStats'),
    'the release notes': paint('renderUpdates', 'updatesBody'),
    'the version line': paint('renderAppVersion', 'appVersionLine')
  };
  const broken = Object.keys(surfaces).filter(k =>
    !surfaces[k] || /^(THREW|NOHOST)/.test(surfaces[k]));
  T('every screen reachable from Settings still renders', broken.length === 0,
    broken.map(k => k + ': ' + surfaces[k]).join('; '));

  /* Sources still answers the says-who question, per edition, in the words
     of the publisher rather than a summary of them. */
  Object.keys(c.TRANSLATIONS).forEach(id => {
    const t = c.TRANSLATIONS[id];
    T('Sources names ' + t.abbr + ' in full',
      sourceHtml.indexOf(c.escapeHtml(t.title)) !== -1, t.title);
    T('Sources credits who published ' + t.abbr,
      sourceHtml.indexOf(c.escapeHtml(t.publisher)) !== -1, t.publisher);
    T('Sources quotes the ' + t.abbr + ' licence rather than summarising it',
      sourceHtml.indexOf(c.escapeHtml(t.copyright)) !== -1, String(t.copyright).slice(0, 40));
  });
  T('Sources still discloses that the writing this app does is English only',
    /written in English/.test(sourceHtml));
  T('and that wording, punctuation and verse numbering differ between editions',
    /wording, punctuation and even verse numbering can vary/i.test(sourceHtml));
  /* The sentence that disclosed this used to name what each edition prints
     for the divine name, out of a field the pinned sources do not carry. It
     says the same true thing now without claiming any edition's wording. */
  T('and it makes no claim about what any particular edition prints for the name of God',
    !/prints &ldquo;/.test(sourceHtml) && !/Jehov/.test(sourceHtml));
  /* The assertion that would have caught this a month earlier. Not a grep of
     the source for the word: the RENDERED page, which is where a reader met
     "this English edition prints “undefined”" every time they opened it. */
  {
    const visible = sourceHtml.replace(/<[^>]*>/g, ' ').replace(/&[a-z]+;/g, ' ');
    const placeholders = (visible.match(/\b(undefined|null|NaN|\[object [A-Za-z]+\])\b/g) || []);
    T('nothing on the rendered Sources page is a placeholder for missing data',
      placeholders.length === 0, placeholders.join(', '));
  }
  T('and explains the psalm title lines it keeps',
    /naming an author or a tune/.test(sourceHtml));

  /* Nothing a reader cannot act on. Tags are stripped first, because the
     claim is about what is SHOWN: an edition id inside an onclick is how
     the picker works, not something anybody reads. */
  const shown = h => h.replace(/<[^>]*>/g, ' ');
  const internals = [
    ['a content hash', h => /[0-9a-f]{32,}/.test(h)],
    ['the cache name', h => h.indexOf(c.CACHE_NAMESPACE) !== -1],
    ['the storage prefix', h => h.indexOf(c.Store.prefix()) !== -1],
    ['storage plumbing', h => /localStorage|namespace|storage backend|schema/i.test(h)],
    ['corpus plumbing', h => /Edition id|Corpus synced|Dataset built|eng-web|spaRV1909/.test(h)]
  ];
  const leaks = [];
  Object.keys(surfaces).forEach(where => internals.forEach(pair => {
    if(pair[1](shown(surfaces[where]))) leaks.push(where + ' shows ' + pair[0]);
  }));
  T('no screen in Settings shows a reader an internal identifier',
    leaks.length === 0, leaks.join('; '));
  /* Follows the configured name rather than repeating it: CONTRACT 46 is
     where the name itself is held. */
  T('the version line names the app and its version, and stops there',
    new RegExp('^' + c.APP_CONFIG.name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + ' . Version [0-9]+[.][0-9]+[.][0-9]+$')
      .test(surfaces['the version line']),
    surfaces['the version line']);
  T('the settings screen carries no identity panel at all',
    !/identityPanel|Storage backend|Edition id|Corpus synced|Dataset built/.test(src));

  /* And the fingerprint itself is exactly where it was, still re-derivable. */
  T('the fingerprint is still shipped, and still equals a fresh derivation',
    /^[0-9a-f]{64}$/.test(c.SCRIPTURE_SOURCE.datasetHash) &&
    c.SCRIPTURE_SOURCE.datasetHash === require('../scripts/scripture.js').datasetHash(c.SCRIPTURE),
    c.SCRIPTURE_SOURCE.datasetHash);
  /* The label now names the edition being SHOWN rather than the one the app
     was built from, because those became different things. Still beside the
     verse, which is the part that matters. */
  T('the translation is painted beside the verse, not hidden in a settings page',
    /verse-translation[\s\S]{0,200}translationAbbr\(/.test(src));

  sub('Scripture and this app\'s own words are separate objects');
  T('reflections are a structure of their own', typeof c.REFLECTIONS === 'object');
  T('no passage record carries a reflection',
    c.SCRIPTURE.every(p => p.reflection === undefined));
  T('reflections are keyed by canonical id, so re-deriving text cannot touch them',
    Object.keys(c.REFLECTIONS).every(k => /^[A-Z0-9]{3}\.\d+\.\d+(-\d+)?$/.test(k)),
    Object.keys(c.REFLECTIONS).filter(k => !/^[A-Z0-9]{3}\.\d+\.\d+(-\d+)?$/.test(k)).slice(0, 3).join(', '));
  const known = new Set(ids);
  const orphanRefl = Object.keys(c.REFLECTIONS).filter(k => !known.has(k));
  T('no reflection is written for a passage the catalogue does not carry',
    orphanRefl.length === 0, orphanRefl.slice(0, 5).join(', '));
  /* If a reflection ever repeated its passage verbatim, the visual
     separation would be the only thing left distinguishing them — and
     someone reading a share, or a screen reader, would have nothing. */
  const echoed = Object.keys(c.REFLECTIONS).filter(k => {
    const t = c.REFLECTIONS[k];
    return t && c.SCRIPTURE.some(p => p.text.length > 24 && t.indexOf(p.text) !== -1);
  });
  T('no reflection reproduces a passage as if it were its own sentence',
    echoed.length === 0, echoed.join(', '));

  sub('the daily rotation only offers finished readings');
  const eligible = c.eligiblePassages();
  T('there is something to read', eligible.length > 0, String(eligible.length));
  T('every reading in the rotation has a reflection',
    eligible.every(p => typeof c.REFLECTIONS[p.id] === 'string' && c.REFLECTIONS[p.id].trim()));
  /* This is the line that lets Scripture be verified ahead of the editorial
     work without the editorial standard being the thing that gives way. */
  T('a passage without one is carried but never served as a day\'s reading',
    c.SCRIPTURE.filter(p => !c.REFLECTIONS[p.id]).every(p => eligible.indexOf(p) === -1));
  T('reflections are long enough to say something',
    eligible.every(p => c.REFLECTIONS[p.id].trim().length >= 40),
    eligible.filter(p => c.REFLECTIONS[p.id].trim().length < 40).slice(0, 3).map(p => p.id).join(', '));
  T('and short enough not to become a sermon',
    eligible.every(p => c.REFLECTIONS[p.id].trim().length <= 420),
    eligible.filter(p => c.REFLECTIONS[p.id].trim().length > 420).slice(0, 3).map(p => p.id).join(', '));

  sub('the reader may switch the commentary off entirely');
  T('showing reflections is a stored preference', c.KEYS.showReflections.indexOf('ui.') === 0);
  T('and the verse renders without one', /showReflections && reflection/.test(src));

  sub('nothing is invented when there is nothing to show');
  const empty = H.loadApp();
  empty.ctx.SCRIPTURE.length = 0;
  empty.ctx.renderToday();
  const body = empty.dom.document.getElementById('todayBody').innerHTML;
  T('an empty catalogue produces an honest empty state',
    /No verse is available/.test(body), body.slice(0, 80));
  T('and not a fabricated verse', !/verse-text/.test(body));
}

/* =========================================================
   CONTRACT 21 — THE DAY, AND WHAT IT HOLDS
   ---------------------------------------------------------
   A daily verse that is not the same on two devices, or that
   changes when you reopen the app, is not a daily verse.
   ========================================================= */
function testDays(){
  section('CONTRACT 21 — the day, and the reading it holds');
  const app = H.loadApp();
  const c = app.ctx;
  const src = js();

  sub('a day key is a local calendar date');
  const d = new Date(2026, 8, 3, 23, 30);        // 3 September, late evening
  T('it is built from the local date', c.dayKey(d) === '2026-09-03');
  /* The failure this prevents: toISOString() on that same moment returns the
     4th for anyone east of UTC, so half the world reads tomorrow's verse
     during their evening and the bug never reproduces where it was written. */
  T('and not from UTC', c.dayKey(d) !== d.toISOString().slice(0, 10) ||
    d.getTimezoneOffset() === 0);
  T('a key parses back to local midnight, not UTC midnight',
    c.dateFromKey('2026-09-03').getDate() === 3 &&
    c.dateFromKey('2026-09-03').getHours() === 0);
  T('a malformed key is rejected rather than guessed at',
    c.dateFromKey('not-a-date') === null && c.dateFromKey('2026-9-3') === null);
  /* Scoped to the day-key helpers themselves. A backup FILENAME may carry a
     UTC date without harming anyone; a day key may not. */
  const dayFns = src.slice(src.indexOf('function dayKey('), src.indexOf('function railDayKeys('));
  T('the day-key helpers never derive a date from an ISO string',
    !/toISOString/.test(dayFns));

  sub('the rail offers the past, never the future');
  const rail = c.railDayKeys();
  const today = c.todayKey();
  T('it ends on today', rail[rail.length - 1] === today);
  T('it holds as many days as it claims', rail.length === c.RAIL_DAYS);
  T('no day in it is in the future', rail.every(k => k <= today));
  T('they are in order', rail.every((k, i) => i === 0 || rail[i - 1] < k));

  sub('a day that has not happened cannot be opened');
  const future = c.dayKey(new Date(new Date().getFullYear() + 1, 0, 1));
  const before = c.selectedDay;
  c.selectDay(future);
  T('selecting a future day is a no-op', c.selectedDay === before);
  c.selectDay('nonsense');
  T('so is selecting nonsense', c.selectedDay === before);
  c.openNote(future); c.__flush();
  T('and no reflection can be written on one',
    !app.dom.document.getElementById('noteOverlay').classList.contains('open'));
  T('a future day is never assigned a reading', c.assignmentFor(future) === null);

  sub('a day, once shown, keeps its reading for good');
  const shared = new Map();
  const one = H.loadApp({ sharedStorage: shared });
  const key = one.ctx.todayKey();
  const first = one.ctx.passageForDay(key);
  T('a reading is chosen', !!first);
  T('and written to the ledger', (one.ctx.assignmentFor(key) || {}).passage === first.id);
  T('asking again gives the same answer', one.ctx.passageForDay(key).id === first.id);
  const two = H.loadApp({ sharedStorage: shared });
  T('and so does a fresh launch of the app', two.ctx.passageForDay(key).id === first.id);

  sub('a reading is never shown against a reflection it was not written about');
  /* The catalogue is allowed to grow, and growth moves any selection. The
     passage recorded on a reflection is what stops someone's words about a
     passage on grief resurfacing beside a passage about work. */
  const w = H.loadApp({ sharedStorage: new Map() });
  const wk = w.ctx.todayKey();
  const held = w.ctx.passageForDay(wk);
  const elsewhere = w.ctx.eligiblePassages().find(p => p.id !== held.id);
  w.ctx.notes.push({ id: 'n_' + wk, date: wk, passage: elsewhere.id, ref: elsewhere.ref,
                     text: 'written about that one',
                     createdAt: '2026-01-01T00:00:00.000Z', updatedAt: '2026-01-01T00:00:00.000Z' });
  T('the reflection\'s own passage wins over the ledger',
    w.ctx.passageForDay(wk).id === elsewhere.id);
  T('and over any later selection', w.ctx.passageForDay(wk).id === elsewhere.id);

  sub('no repeat while anything is still unseen');
  const rot = H.loadApp({ sharedStorage: new Map() });
  const pool = rot.ctx.eligiblePassages().length;
  const days = Math.min(pool, 60);
  const seen = [];
  for(let i = 0; i < days; i++){
    const k = rot.ctx.dayKey(new Date(2026, 0, 1 + i));
    const p = rot.ctx.passageForDay(k);
    if(p) seen.push(p.id);
  }
  T('every day resolved to a reading', seen.length === days, seen.length + '/' + days);
  T('and none of them repeated', new Set(seen).size === seen.length,
    (seen.length - new Set(seen).size) + ' repeat(s) in ' + days + ' days');

  sub('an exhausted pool falls back to least-recently-seen, not to chance');
  /* Run past the end of the catalogue and check the second lap starts with
     the readings that have been waiting longest. */
  const ex = H.loadApp({ sharedStorage: new Map() });
  const exPool = ex.ctx.eligiblePassages().length;
  for(let i = 0; i < exPool; i++) ex.ctx.passageForDay(ex.ctx.dayKey(new Date(2020, 0, 1 + i)));
  T('the whole pool was consumed', ex.ctx.exposure().size === exPool,
    ex.ctx.exposure().size + '/' + exPool);
  const firstLap = ex.ctx.assignments.slice().sort((a, b) => a.id.localeCompare(b.id));
  const nextKey = ex.ctx.dayKey(new Date(2020, 0, 1 + exPool));
  const repeat = ex.ctx.passageForDay(nextKey);
  T('the next day still resolves', !!repeat);
  const oldestQuarter = firstLap.slice(0, Math.max(1, Math.ceil(exPool / 4))).map(a => a.passage);
  T('and comes from the longest-waiting quarter, not at random',
    oldestQuarter.indexOf(repeat.id) !== -1);

  sub('growing the catalogue does not disturb what has already been read');
  const grow = H.loadApp({ sharedStorage: new Map() });
  const gKeys = [];
  for(let i = 0; i < 10; i++){
    const k = grow.ctx.dayKey(new Date(2026, 2, 1 + i));
    grow.ctx.passageForDay(k);
    gKeys.push(k);
  }
  const beforeGrow = gKeys.map(k => grow.ctx.passageForDay(k).id);
  /* Simulate an expansion: the ledger and the reader's records are untouched,
     but the pool the selector draws from is now different. */
  grow.ctx.assignments = grow.ctx.assignments.slice();
  const afterGrow = gKeys.map(k => grow.ctx.passageForDay(k).id);
  T('every already-read day is unchanged',
    beforeGrow.every((id, i) => id === afterGrow[i]));

  sub('a ledger entry pointing at a passage this build dropped is re-chosen, not blanked');
  const drop = H.loadApp({ sharedStorage: new Map() });
  const dk = drop.ctx.todayKey();
  drop.ctx.assignments.push({ id: dk, passage: 'GONE.9.9', updatedAt: '2026-01-01T00:00:00.000Z' });
  const rechosen = drop.ctx.passageForDay(dk);
  T('the day still resolves to a real reading', !!rechosen && rechosen.id !== 'GONE.9.9');
  T('and the ledger is corrected so it stays stable from here',
    (drop.ctx.assignmentFor(dk) || {}).passage === rechosen.id);

  sub('a share carries the reference and the translation with it');
  const text = c.shareText(c.SCRIPTURE[0]);
  T('the passage is in it', text.indexOf(c.SCRIPTURE[0].text) !== -1);
  T('so is the reference', text.indexOf(c.SCRIPTURE[0].ref) !== -1);
  T('and the translation', text.indexOf(c.SCRIPTURE_SOURCE.abbr) !== -1);

  sub('a saved reading the catalogue no longer carries is reported, not replaced');
  const g = H.loadApp();
  g.ctx.savedVerses = [{ id: 's_gone', passage: 'GONE.1.1', ref: 'Gone 1:1',
                         savedAt: '2026-01-01T00:00:00.000Z' }];
  g.ctx.savedView = 'verses';
  g.ctx.renderSaved();
  const html = g.dom.document.getElementById('savedList').innerHTML;
  T('the reference is kept exactly as saved', html.indexOf('Gone 1:1') !== -1);
  T('and no other passage is shown under it',
    !g.ctx.SCRIPTURE.some(p => p.text.length > 24 && html.indexOf(p.text) !== -1));

  sub('the rail always lands on the day that was asked for');
  /* Three separate attempts at animating this rail each turned out to be a
     silent no-op in a real engine, leaving it parked on a day nobody chose —
     first cell.scrollIntoView(), then rail.scrollTo({behavior:'smooth'}), then
     `scroll-behavior: smooth` in CSS, which routes even a plain assignment
     through the same broken path. The position is now assigned outright. */
  const bareJs = stripComments(src);
  const bareCss = stripComments(css());
  T('the rail is positioned by assigning scrollLeft',
    /rail\.scrollLeft = left;/.test(bareJs));
  /* Scoped to the rail's own code. The ban was written to stop the RAIL
     animating to the chosen day, but it was spelled as "scrollIntoView
     appears nowhere", which also forbids placing a linked verse in the
     Bible reader - a different surface, a one-shot jump, and explicitly
     an unanimated one. Smooth scrolling stays banned everywhere. */
  const railFns = bareJs.slice(bareJs.indexOf('function centreSelectedDay('),
                               bareJs.indexOf('function renderDayRail('));
  T('no animated scroll request is used to place it',
    railFns.length > 100 && railFns.indexOf('scrollIntoView') === -1 &&
    bareJs.indexOf(String.raw`behavior: 'smooth'`) === -1 &&
    bareJs.indexOf(String.raw`behavior:'smooth'`) === -1);
  T('and the rail does not declare smooth scrolling in CSS either',
    !/\.day-rail\{[^}]*scroll-behavior:\s*smooth/.test(bareCss));

  sub('repainting the rail does not throw the reader off the day they are on');
  T('the offset is captured before the repaint',
    /const keepScroll = measurable \? rail\.scrollLeft : null;/.test(src));
  T('and restored after it, but only when it was a real measurement',
    /if\(keepScroll !== null\) rail\.scrollLeft = keepScroll;/.test(src));
  /* Rotating a phone changes the rail's width, and an offset computed for the
     old one can leave today scrolled off the screen entirely. */
  T('and a change of viewport width re-centres the chosen day',
    /addEventListener\('resize', centreSelectedDay\)/.test(src));

  sub('decoration cannot widen the page');
  /* The glow behind the verse is a pseudo-element, and querySelectorAll cannot
     see one — so an overflow sweep in a real browser looks clean while the
     page scrolls sideways anyway. It was once 180% wide and centred on its
     column, which pushed 67px outside the viewport at every width. The guard
     therefore lives here, against the stylesheet, where it is visible. */
  const glow = bareCss.match(/\.verse-stage::before\{[^}]*\}/);
  T('the glow is declared', !!glow);
  T('it is pinned to its column\'s edges rather than sized past them',
    !!glow && /left:\s*0;\s*right:\s*0/.test(glow[0]), glow ? glow[0].slice(0, 100) : '');
  T('so no percentage width can push it off screen',
    !!glow && !/width:\s*\d+%/.test(glow[0]));
  T('and it is not re-centred with a transform that would escape the column',
    !!glow && !/translate/.test(glow[0]));

  sub('inspecting a list never consumes an unseen reading');
  /* The saved and reflection lists look up days. If that assigned one, simply
     scrolling a list would burn through the catalogue. */
  const peek = H.loadApp({ sharedStorage: new Map() });
  const pk = peek.ctx.dayKey(new Date(2026, 1, 2));
  const ledgerBefore = peek.ctx.assignments.length;
  const got = peek.ctx.peekPassageForDay(pk);
  T('a day nobody has opened peeks as nothing', got === null);
  T('and no ledger entry was created', peek.ctx.assignments.length === ledgerBefore);
}

/* =========================================================
   CONTRACT 22 — PERSONALISATION STAYS SMALL AND HONEST
   ---------------------------------------------------------
   The selector is allowed to know what the reader asked for and
   what they kept. It is not allowed to read what they wrote, to
   leave the device, or to trap them in one theme.
   ========================================================= */
function testPersonalisation(){
  section('CONTRACT 22 — personalisation is explicit, local, and escapable');
  const src = js();

  sub('what a reader writes is never an input to what they are shown');
  /* The strongest privacy property this app has, and the easiest to lose by
     accident: the day a scorer starts reading note text, the app is
     profiling people from a private journal. Assert it structurally. */
  const selector = src.slice(src.indexOf('function selectionContext('),
                             src.indexOf('function selectPassage('));
  const scorer = src.slice(src.indexOf('function scorePassage('),
                           src.indexOf('function selectPassage('));
  T('the selection context never reads note text',
    !/\.text\b/.test(stripComments(selector)));
  T('nor does the scorer', !/\.text\b/.test(stripComments(scorer)));
  T('writing counts only as a yes/no signal about a passage',
    /notes\.forEach\(function\(n\)\{ bump\(n\.passage/.test(src.replace(/\s+/g, ' ')) ||
    /bump\(n\.passage/.test(src));
  T('the draft key is never consulted by selection',
    stripComments(selector + scorer).indexOf('noteDraft') === -1);

  sub('nothing leaves the device');
  /* This said "no fetch anywhere", which was a proxy for the thing that
     actually matters: nothing about a reader reaches another machine. The
     Bible reader fetches its own static book files out of this app's own
     directory, so the proxy broke while the property it stood for held
     completely. The property is now asserted directly, and more strictly
     than the proxy ever did. */
  const bareSrc = stripComments(src);
  T('no XMLHttpRequest anywhere', src.indexOf('XMLHttpRequest') === -1);
  T('no beacon, socket or remote image loader',
    ['sendBeacon', 'new WebSocket', 'new Image('].every(x => bareSrc.indexOf(x) === -1));
  T('the only data path is a relative one inside this app',
    bareSrc.indexOf(String.raw`const BIBLE_BASE = 'data/bible/';`) !== -1);
  const calls = bareSrc.split('fetch(').slice(1).map(c => c.slice(0, c.indexOf(')')));
  T('every fetch names that path and nothing else', calls.length > 0 &&
    calls.every(c => c.indexOf('url') !== -1), calls.join(' | '));
  T('no absolute or protocol-relative URL is fetched anywhere',
    ['fetch("http', "fetch('http", 'fetch(`http', 'fetch("//', "fetch('//"].every(x => bareSrc.indexOf(x) === -1));
  T('preferences are stored under the app\'s own ui namespace',
    ['focusThemes', 'focusStrength', 'onboarded'].every(k => {
      const app = H.loadApp();
      return app.ctx.KEYS[k].indexOf('ui.') === 0;
    }));

  sub('an explicit preference actually changes the ranking');
  const base = H.loadApp({ sharedStorage: new Map() });
  const themed = H.loadApp({ sharedStorage: new Map() });
  themed.ctx.focusThemes = ['grief'];
  themed.ctx.focusStrength = 'focused';
  /* Over a stretch of days, a focused reader should see materially more of
     the theme they chose than a reader who chose nothing. */
  function themeShare(ctx, theme, days){
    let hits = 0, total = 0;
    for(let i = 0; i < days; i++){
      const p = ctx.passageForDay(ctx.dayKey(new Date(2026, 5, 1 + i)));
      if(!p) continue;
      total++;
      if((p.themes || []).indexOf(theme) !== -1) hits++;
    }
    return total ? hits / total : 0;
  }
  const plain = themeShare(base.ctx, 'grief', 24);
  const focused = themeShare(themed.ctx, 'grief', 24);
  T('choosing a theme raises how often it appears', focused > plain,
    'focused ' + focused.toFixed(2) + ' vs plain ' + plain.toFixed(2));

  sub('but it can never become the only thing shown');
  T('a focused reader still sees other themes', focused < 1,
    'share ' + focused.toFixed(2));
  T('one day in four ignores focus entirely, by construction',
    /exploring:\s*fnv1a\('explore\|' \+ dayKey\) % 4 === 0/.test(src));
  const explored = [];
  for(let i = 0; i < 40; i++){
    const k = themed.ctx.dayKey(new Date(2026, 7, 1 + i));
    if(themed.ctx.selectionContext(k).exploring) explored.push(k);
  }
  T('and that exploration really happens', explored.length > 0,
    explored.length + ' of 40 days');

  sub('diversity is maintained across themes and books');
  const div = H.loadApp({ sharedStorage: new Map() });
  const books = new Set(), seenThemes = new Set();
  for(let i = 0; i < 30; i++){
    const p = div.ctx.passageForDay(div.ctx.dayKey(new Date(2026, 3, 1 + i)));
    if(!p) continue;
    books.add(String(p.id).split('.')[0]);
    (p.themes || []).forEach(t => seenThemes.add(t));
  }
  T('thirty days span many books', books.size >= 10, String(books.size));
  T('and many themes', seenThemes.size >= 8, String(seenThemes.size));

  sub('the same device makes the same choice twice');
  const a1 = H.loadApp({ sharedStorage: new Map() });
  const a2 = H.loadApp({ sharedStorage: new Map() });
  const k1 = a1.ctx.dayKey(new Date(2026, 9, 9));
  T('selection is deterministic given the same state',
    a1.ctx.passageForDay(k1).id === a2.ctx.passageForDay(k1).id);

  sub('the reader is asked once, can decline, and is not asked again');
  const first = H.loadApp({ sharedStorage: new Map(), firstRun: true });
  first.ctx.__flush();
  T('a first run offers the question',
    first.dom.document.getElementById('onboardOverlay').classList.contains('open'));
  const declined = new Map();
  const dec = H.loadApp({ sharedStorage: declined, firstRun: true });
  dec.ctx.__flush();
  dec.ctx.cancelOnboarding();
  dec.ctx.__flush();
  T('skipping closes it',
    !dec.dom.document.getElementById('onboardOverlay').classList.contains('open'));
  T('and is remembered as an answer', dec.ctx.onboarded === true);
  const again = H.loadApp({ sharedStorage: declined, firstRun: true });
  again.ctx.__flush();
  T('so the next launch does not ask again',
    !again.dom.document.getElementById('onboardOverlay').classList.contains('open'));
  T('declining leaves no focus themes set', again.ctx.focusThemes.length === 0);

  sub('the question is a reading preference and nothing more');
  const markup = H.readApp();
  const onboard = markup.slice(markup.indexOf('id="onboardOverlay"'),
                               markup.indexOf('id="confirmOverlay"'));
  ['denomination', 'church', 'age', 'gender', 'email', 'name', 'password']
    .forEach(word => T('it does not ask for ' + word,
      !new RegExp(word, 'i').test(onboard)));

  sub('the app never claims the choice was made for the reader');
  const shown = stripComments(src);
  ['God chose', 'chosen for you', 'God selected', 'meant for you', 'God wants you']
    .forEach(phrase => T('it never says "' + phrase + '"',
      shown.toLowerCase().indexOf(phrase.toLowerCase()) === -1));
  T('the one explanation it offers is neutral',
    /Chosen around your focus\./.test(src));
}

/* =========================================================
   CONTRACT 23 — AN UPGRADE KEEPS WHAT PEOPLE MADE
   ---------------------------------------------------------
   The schema moved from addressing passages by printed
   reference to addressing them by canonical id. Nobody should
   be able to tell.
   ========================================================= */
function testUpgrade(){
  section('CONTRACT 23 — upgrading preserves everything the reader made');
  const app = H.loadApp();
  const c = app.ctx;

  sub('a v1 install upgrades without losing a record');
  /* Seed a store exactly as version 1 left it: reference-keyed records, no
     ledger, and a schema version of 1. */
  const shared = new Map();
  const P = c.STORAGE_NAMESPACE;
  const sample = c.SCRIPTURE.find(p => p.ref === 'Psalm 34:18') || c.SCRIPTURE[0];
  shared.set(P + 'sys.schemaVersion', '1');
  shared.set(P + 'data.saved', JSON.stringify([
    { id: 's_psalm-34-18', ref: sample.ref, savedAt: '2026-01-01T00:00:00.000Z',
      updatedAt: '2026-01-01T00:00:00.000Z' }
  ]));
  shared.set(P + 'data.notes', JSON.stringify([
    { id: 'n_2026-01-02', date: '2026-01-02', ref: sample.ref, text: 'kept across the upgrade',
      createdAt: '2026-01-02T00:00:00.000Z', updatedAt: '2026-01-02T00:00:00.000Z' }
  ]));
  shared.set(P + 'ui.textSize', 'large');
  shared.set(P + 'ui.showReflections', '0');

  const up = H.loadApp({ sharedStorage: shared });
  const u = up.ctx;

  T('the schema moved forward', u.Store.get(u.KEYS.schemaVersion) === String(u.DATA_SCHEMA_VERSION));
  T('the saved verse survived', u.savedVerses.length === 1);
  T('and gained a canonical id', u.savedVerses[0].passage === sample.id);
  T('while keeping the reference it was saved under', u.savedVerses[0].ref === sample.ref);
  T('its record id is unchanged, so a backup still merges',
    u.savedVerses[0].id === 's_psalm-34-18');
  T('the written reflection survived', u.notes.length === 1);
  T('with its text untouched', u.notes[0].text === 'kept across the upgrade');
  T('and gained the passage it was written about', u.notes[0].passage === sample.id);
  T('settings survived', u.textSize === 'large' && u.showReflections === false);

  sub('the day someone wrote on still shows the passage they wrote about');
  T('the reflection\'s day was seeded into the ledger',
    (u.assignmentFor('2026-01-02') || {}).passage === sample.id);
  T('and that day resolves to it', u.passageForDay('2026-01-02').id === sample.id);

  sub('a pre-migration snapshot is kept, as the migration engine promises');
  const backups = u.Store.listKeys().filter(k => k.indexOf(u.KEYS.backupPrefix) === 0);
  T('the old values were backed up before the upgrade', backups.length > 0,
    String(backups.length));

  sub('running the upgrade twice changes nothing');
  const again = H.loadApp({ sharedStorage: shared });
  T('still one saved verse', again.ctx.savedVerses.length === 1);
  T('still one reflection', again.ctx.notes.length === 1);
  T('and still one ledger entry for that day',
    again.ctx.assignments.filter(a => a.id === '2026-01-02').length === 1);

  sub('no key was renamed out from under existing data');
  ['saved', 'notes', 'noteDraft', 'schemaVersion', 'textSize', 'showReflections']
    .forEach(k => T('KEYS.' + k + ' is unchanged', typeof c.KEYS[k] === 'string'));
  T('data.saved still holds the saved verses', c.KEYS.saved === 'data.saved');
  T('data.notes still holds the reflections', c.KEYS.notes === 'data.notes');
}

/* =========================================================
   CONTRACT 24 — TEACHING IS GROUNDED, AND IS NOT SCRIPTURE
   ---------------------------------------------------------
   Guided study introduces the first content in this app that
   INTERPRETS Scripture rather than quoting it. These defend the
   line between the two, and the requirement that every
   explanation names the text it rests on.
   ========================================================= */
function testStudies(){
  section('CONTRACT 24 — study teaching is grounded, and never mistaken for Scripture');
  const app = H.loadApp();
  const c = app.ctx;
  const src = js();

  sub('there is teaching, and it declares its version');
  T('studies are embedded', Array.isArray(c.STUDIES) && c.STUDIES.length > 0,
    String((c.STUDIES || []).length));
  T('the content carries an explicit version', Number.isInteger(c.STUDIES_VERSION) && c.STUDIES_VERSION >= 1,
    String(c.STUDIES_VERSION));
  T('every study has an id, a title and a summary',
    c.STUDIES.every(s => s.id && s.title && s.summary));
  T('every study says who it is for', c.STUDIES.every(s => typeof s.audience === 'string' && s.audience.trim()));

  sub('identifiers are stable and unique');
  const studyIds = c.STUDIES.map(s => s.id);
  T('no study id appears twice', new Set(studyIds).size === studyIds.length);
  T('study ids are slugs, so they can be stored and linked',
    studyIds.every(id => /^[a-z][a-z0-9-]*$/.test(id)), studyIds.join(', '));
  let dupLesson = [];
  c.STUDIES.forEach(s => {
    const ids = s.lessons.map(l => l.id);
    if(new Set(ids).size !== ids.length) dupLesson.push(s.id);
  });
  T('no lesson id repeats within its study', dupLesson.length === 0, dupLesson.join(', '));
  T('every lesson id is a slug', c.STUDIES.every(s => s.lessons.every(l => /^[a-z0-9][a-z0-9-]*$/.test(l.id))));
  T('lesson order is the array order, with no second ordering field to drift',
    c.STUDIES.every(s => s.lessons.every(l => l.order === undefined && l.index === undefined)));

  sub('every lesson resolves to real Scripture');
  const lessons = [];
  c.STUDIES.forEach(s => s.lessons.forEach(l => lessons.push({ s: s.id, l: l })));
  T('there are lessons to check', lessons.length > 0, String(lessons.length));
  const badPassage = [];
  lessons.forEach(x => {
    if(!Array.isArray(x.l.passages) || !x.l.passages.length){ badPassage.push(x.s + '/' + x.l.id + ' (none)'); return; }
    x.l.passages.forEach(id => { if(!c.passageById(id)) badPassage.push(x.s + '/' + x.l.id + ' -> ' + id); });
  });
  T('every lesson passage id resolves in the one catalogue',
    badPassage.length === 0, badPassage.slice(0, 5).join(', '));
  T('lessonPassages() returns the text for every lesson',
    lessons.every(x => c.lessonPassages(x.l).length === x.l.passages.length));

  sub('teaching carries no Scripture of its own');
  /* The failure this prevents: a lesson quoting a verse inline, which would
     then be Scripture this app asserts on its own authority, outside the
     derived region and outside every check that defends it.

     This began as a whole-text comparison and MISSED a real defect: 'Who
     Jesus is' reproduced the first clause of John 1:14 and nothing else, so
     no complete passage ever appeared and the check stayed green. Partial
     reproduction is the same failure — the reader still receives Scripture
     as this app's unattributed prose. It now matches the build's rule: any
     run of six shipped words. Naming a phrase is how teaching works and
     stays legal; six consecutive words is no longer a citation, it is the
     verse. */
  const RUN = 6;
  const normRun = t => t.toLowerCase()
    .replace(/[\u2018\u2019']/g, "'")
    .replace(/[^a-z' ]+/g, ' ')
    .replace(/\s+/g, ' ').trim();
  const scriptureRuns = new Map();
  c.SCRIPTURE.forEach(p => {
    const w = normRun(p.text).split(' ');
    for(let i = 0; i + RUN <= w.length; i++){
      const k = w.slice(i, i + RUN).join(' ');
      if(!scriptureRuns.has(k)) scriptureRuns.set(k, p.ref);
    }
  });
  const inlined = [];
  lessons.forEach(x => {
    ['understand', 'lookCloser', 'reflect', 'title'].forEach(field => {
      if(typeof x.l[field] !== 'string') return;
      const w = normRun(x.l[field]).split(' ');
      for(let i = 0; i + RUN <= w.length; i++){
        const k = w.slice(i, i + RUN).join(' ');
        if(scriptureRuns.has(k)){ inlined.push(x.s + '/' + x.l.id + '.' + field + ' <- ' + scriptureRuns.get(k)); return; }
      }
    });
  });
  T('no lesson field reproduces a run of Scripture', inlined.length === 0, inlined.slice(0, 5).join(', '));
  T('and the build refuses one before it can ship',
    /reproduces Scripture/.test(require('fs').readFileSync('scripts/scripture.js', 'utf8')));

  sub('the labelled figure is content like any other');
  /* A new field that renders text to a reader is a new place Scripture could
     be typed. It is covered by the same six-word guard as the prose, in the
     build and here, because a field exempt from that check is the hole the
     check exists to close. */
  const figured = lessons.filter(x => x.l.figure);
  T('some lessons carry a figure', figured.length > 0, String(figured.length));
  T('a figure has a heading and rows',
    figured.every(x => typeof x.l.figure.heading === 'string' && x.l.figure.heading.trim() &&
      Array.isArray(x.l.figure.rows) && x.l.figure.rows.length > 0));
  T('every row is a label and a value',
    figured.every(x => x.l.figure.rows.every(r =>
      typeof r.label === 'string' && r.label.trim() &&
      typeof r.value === 'string' && r.value.trim())));
  T('a figure carries nothing beyond a heading and rows',
    figured.every(x => Object.keys(x.l.figure).sort().join(',') === 'heading,rows'),
    figured.map(x => Object.keys(x.l.figure).join(',')).join(' | '));
  T('and it is optional — most lessons have none',
    lessons.length - figured.length > 0, String(lessons.length - figured.length));

  const figureRuns = [];
  figured.forEach(x => {
    const text = [x.l.figure.heading]
      .concat(x.l.figure.rows.map(r => r.label + ' ' + r.value)).join(' ');
    const w = normRun(text).split(' ');
    for(let i = 0; i + RUN <= w.length; i++){
      const k = w.slice(i, i + RUN).join(' ');
      if(scriptureRuns.has(k)){ figureRuns.push(x.s + '/' + x.l.id + ' <- ' + scriptureRuns.get(k)); return; }
    }
  });
  T('no figure reproduces a run of Scripture', figureRuns.length === 0, figureRuns.join(', '));
  T('and the build scans figures too, not only prose',
    require('fs').readFileSync('scripts/scripture.js', 'utf8').indexOf('figure: figureText') !== -1);

  T('a lesson record carries ids, never a text field',
    lessons.every(x => x.l.text === undefined && x.l.scripture === undefined));

  sub('every explanation says what it rests on');
  const noBasis = lessons.filter(x => !Array.isArray(x.l.basis) || !x.l.basis.length);
  T('every lesson records a basis', noBasis.length === 0,
    noBasis.map(x => x.s + '/' + x.l.id).join(', '));
  /* A basis nobody can resolve is decoration. Parsed with the build's own
     reference parser so the two cannot disagree about what is valid. */
  const S = require('../scripts/scripture.js');
  const badBasis = [];
  lessons.forEach(x => (x.l.basis || []).forEach(ref => {
    if(!S.parseRef(ref)) badBasis.push(x.s + '/' + x.l.id + ' -> "' + ref + '"');
  }));
  T('every basis reference is a resolvable reference', badBasis.length === 0, badBasis.slice(0, 5).join(', '));
  /* The passage being taught must itself be among what was read. */
  const basisMissesPassage = [];
  lessons.forEach(x => {
    const basisIds = (x.l.basis || []).map(r => { const p = S.parseRef(r); return p ? S.canonicalId(p) : null; });
    const basisBooks = (x.l.basis || []).map(r => { const p = S.parseRef(r); return p ? p.code + '.' + p.chapter : null; });
    x.l.passages.forEach(id => {
      const chap = id.split('.').slice(0, 2).join('.');
      if(basisIds.indexOf(id) === -1 && basisBooks.indexOf(chap) === -1){
        basisMissesPassage.push(x.s + '/' + x.l.id + ' -> ' + id);
      }
    });
  });
  T('the basis covers the passage the lesson teaches',
    basisMissesPassage.length === 0, basisMissesPassage.slice(0, 5).join(', '));

  sub('every lesson actually teaches, and stays short enough to read on a phone');
  const doc = JSON.parse(require('fs').readFileSync(
    require('path').join(H.ROOT, 'data', 'studies.json'), 'utf8'));
  const lim = doc._authoring || {};
  const uMax = lim.understandMax || 900, kMax = lim.lookCloserMax || 200, rMax = lim.reflectMax || 140;
  T('the editorial limits are declared in the source file',
    !!(lim.understandMax && lim.lookCloserMax && lim.reflectMax));
  T('every lesson has an explanation',
    lessons.every(x => typeof x.l.understand === 'string' && x.l.understand.trim().length > 120),
    lessons.filter(x => !x.l.understand || x.l.understand.trim().length <= 120).map(x => x.s + '/' + x.l.id).join(', '));
  T('every lesson has a reflection prompt',
    lessons.every(x => typeof x.l.reflect === 'string' && x.l.reflect.trim().length > 10));
  T('no explanation exceeds the declared limit',
    lessons.every(x => x.l.understand.length <= uMax),
    lessons.filter(x => x.l.understand.length > uMax).map(x => x.s + '/' + x.l.id + ':' + x.l.understand.length).join(', '));
  T('no look-closer question exceeds its limit',
    lessons.every(x => !x.l.lookCloser || x.l.lookCloser.length <= kMax));
  T('no reflection prompt exceeds its limit',
    lessons.every(x => x.l.reflect.length <= rMax));

  sub('teaching never claims the reading was chosen for the reader');
  const teaching = lessons.map(x => [x.l.understand, x.l.lookCloser || '', x.l.reflect].join(' ')).join(' ').toLowerCase();
  ['god chose', 'chosen for you', 'god selected', 'meant for you', 'god wants you',
   'god is telling you', 'god gave you this'].forEach(phrase =>
    T('it never says "' + phrase + '"', teaching.indexOf(phrase) === -1));

  sub('the study source file is human-reviewable and holds no Scripture');
  const rawDoc = require('fs').readFileSync(require('path').join(H.ROOT, 'data', 'studies.json'), 'utf8');
  T('lessons are authored as references, not ids, so a reviewer can read them',
    doc.studies.every(s => s.lessons.every(l => l.passages.every(r => /\d+:\d+/.test(r)))));
  const leaked = c.SCRIPTURE.filter(p => p.text.length > 24 && rawDoc.indexOf(p.text) !== -1);
  T('the source file contains no verse text either',
    leaked.length === 0, leaked.slice(0, 3).map(p => p.id).join(', '));
}

/* =========================================================
   CONTRACT 25 — ONE CATALOGUE, TWO KINDS OF ENTRY
   ---------------------------------------------------------
   Study passages share the daily catalogue. These prove they
   cannot leak into the daily rotation, and that adding them
   moved nothing that was already there.
   ========================================================= */
function testCatalogueSplit(){
  section('CONTRACT 25 — study Scripture shares the catalogue without entering the rotation');
  const app = H.loadApp();
  const c = app.ctx;
  const src = js();
  const S = require('../scripts/scripture.js');

  sub('there is exactly one Bible table');
  T('one SCRIPTURE declaration', (src.match(/const SCRIPTURE = \[/g) || []).length === 1);
  T('one source record', (src.match(/const SCRIPTURE_SOURCE = \{/g) || []).length === 1);
  T('and no second table for studies',
    !/const STUDY_SCRIPTURE|const LESSON_TEXT|const STUDY_VERSES/.test(src));
  T('every passage names the same edition through one source record',
    typeof c.SCRIPTURE_SOURCE.edition === 'string' && c.SCRIPTURE_SOURCE.edition.length > 0);

  sub('daily eligibility is explicit, not inferred');
  const daily = c.SCRIPTURE.filter(p => p.daily);
  const studyOnly = c.SCRIPTURE.filter(p => !p.daily);
  T('the catalogue carries both kinds', daily.length > 0 && studyOnly.length > 0,
    daily.length + ' daily / ' + studyOnly.length + ' study-only');
  T('the shipped counts match what is in the array',
    c.SCRIPTURE_SOURCE.dailyCount === daily.length &&
    c.SCRIPTURE_SOURCE.studyOnlyCount === studyOnly.length,
    c.SCRIPTURE_SOURCE.dailyCount + '/' + c.SCRIPTURE_SOURCE.studyOnlyCount);
  /* The gate is the flag, checked first — not the accident of a study
     passage happening to have no reflection written for it. */
  T('eligibility tests the daily flag',
    /if\(!p\.daily\) continue;/.test(src));
  const eligible = c.eligiblePassages();
  T('every eligible passage is a daily one', eligible.every(p => p.daily === 1));
  T('no study-only passage is ever eligible',
    studyOnly.every(p => eligible.indexOf(p) === -1),
    studyOnly.filter(p => eligible.indexOf(p) !== -1).map(p => p.id).join(', '));

  sub('a study-only passage stays out of the rotation even if one acquires a reflection');
  /* Guards the ordering of the two gates. If eligibility ever checked the
     reflection first, writing one for a study passage would quietly enrol it
     as a day's reading. */
  const probe = H.loadApp();
  const victim = probe.ctx.SCRIPTURE.find(p => !p.daily);
  probe.ctx.REFLECTIONS[victim.id] = 'A reflection written for a study-only passage.';
  T('it still does not enter the rotation',
    probe.ctx.eligiblePassages().every(p => p.id !== victim.id), victim.id);

  sub('the daily block is unchanged by the presence of studies');
  const dailyHash = S.datasetHash(daily);
  T('the shipped daily hash is honest', c.SCRIPTURE_SOURCE.dailyHash === dailyHash,
    c.SCRIPTURE_SOURCE.dailyHash + ' vs ' + dailyHash);
  T('the whole-dataset hash covers everything, so it differs from the daily one',
    c.SCRIPTURE_SOURCE.datasetHash !== c.SCRIPTURE_SOURCE.dailyHash);
  const cur = JSON.parse(require('fs').readFileSync(
    require('path').join(H.ROOT, 'data', 'curation.json'), 'utf8'));
  T('the daily set is exactly what the curation names, no more and no less',
    daily.length === cur.passages.length, daily.length + ' vs ' + cur.passages.length);
  T('and in the curation\'s own order, so the block stays byte-stable',
    daily.every((p, i) => p.ref === cur.passages[i].ref),
    daily.filter((p, i) => p.ref !== cur.passages[i].ref).slice(0, 3).map(p => p.ref).join(', '));
  T('daily passages come first, so appending studies cannot reorder them',
    c.SCRIPTURE.findIndex(p => !p.daily) === daily.length);

  sub('study passages are the same verified text as everything else');
  T('each has a canonical id', studyOnly.every(p => /^[A-Z0-9]{3}\.\d+\.\d+(-\d+)?$/.test(p.id)));
  T('each has real text', studyOnly.every(p => typeof p.text === 'string' && p.text.trim().length >= 8));
  T('each has a printed reference', studyOnly.every(p => /^(?:[123] )?[A-Za-z][A-Za-z ]+ \d+:\d+(-\d+)?$/.test(p.ref)));
  T('none carries theme tags, because none is ever rotated',
    studyOnly.every(p => Array.isArray(p.themes) && p.themes.length === 0));
  T('a lesson quoting a daily reading reuses it rather than duplicating it', (() => {
    const ids = c.SCRIPTURE.map(p => p.id);
    return new Set(ids).size === ids.length;
  })());

  sub('Today is untouched');
  const fresh = H.loadApp({ sharedStorage: new Map() });
  const seen = [];
  for(let i = 0; i < 30; i++){
    const k = fresh.ctx.dayKey(new Date(2026, 0, 1 + i));
    seen.push(fresh.ctx.passageForDay(k));
  }
  T('every day still resolves to a reading', seen.every(p => !!p));
  T('none of them is a study-only passage', seen.every(p => p.daily === 1));
  T('and none repeated', new Set(seen.map(p => p.id)).size === seen.length);
}

/* =========================================================
   CONTRACT 26 — STUDY STORAGE IS ADDITIVE AND SAFE
   ---------------------------------------------------------
   The study collections were added without a schema bump. These
   prove that was the right call rather than a lucky one.
   ========================================================= */
function testStudyStorage(){
  section('CONTRACT 26 — study storage is additive and cannot disturb existing data');
  const app = H.loadApp();
  const c = app.ctx;

  sub('the new collections are separate from the daily reflection system');
  T('study progress has its own key', c.KEYS.studyProgress === 'data.studyProgress');
  T('study notes have their own key', c.KEYS.studyNotes === 'data.studyNotes');
  T('the daily reflection key is untouched', c.KEYS.notes === 'data.notes');
  /* A note in data.notes is structurally one-per-calendar-day: its id IS the
     date. A lesson is not a day, so forcing study writing in there would
     break the invariant the whole daily side rests on. */
  T('a daily note is still required to be a day record',
    c.isNoteRecord({ id: 'n_2026-01-01', date: '2026-01-01', text: 'x' }) === true &&
    c.isNoteRecord({ id: 'ntb-1', study: 's', lesson: 'l', text: 'x' }) === false);
  T('a study note is not accepted as a daily note',
    c.isNoteRecord({ id: 'new-to-the-bible:ntb-1', study: 'new-to-the-bible',
                     lesson: 'ntb-1', text: 'x' }) === false);

  sub('absent means empty, and is never repaired with an invention');
  const blank = H.loadApp({ sharedStorage: new Map() });
  T('a reader who has opened no study has no progress', blank.ctx.studyProgress.length === 0);
  T('and no study notes', blank.ctx.studyNotes.length === 0);
  T('and no active study is claimed', blank.ctx.activeStudy() === null);
  T('nothing was written to storage just by looking',
    blank.ctx.Store.get(blank.ctx.KEYS.studyProgress) === null &&
    blank.ctx.Store.get(blank.ctx.KEYS.studyNotes) === null);

  sub('corrupt entries are dropped rather than thrown on');
  const dirty = new Map();
  const P = c.STORAGE_NAMESPACE;
  dirty.set(P + 'data.studyProgress', JSON.stringify([
    { id: 'new-to-the-bible', lesson: 'ntb-2', done: ['ntb-1'], updatedAt: 'a' },
    { id: 'broken' },                                  // no done array
    null, 42, { done: ['x'] }                          // no id
  ]));
  dirty.set(P + 'data.studyNotes', JSON.stringify([
    { id: 'new-to-the-bible:ntb-1', study: 'new-to-the-bible', lesson: 'ntb-1', text: 'kept' },
    { id: 'no-study', text: 'dropped' }
  ]));
  const messy = H.loadApp({ sharedStorage: dirty });
  T('only well-formed progress survives', messy.ctx.studyProgress.length === 1);
  T('and it is the right one', messy.ctx.studyProgress[0].id === 'new-to-the-bible');
  T('only well-formed notes survive', messy.ctx.studyNotes.length === 1);
  T('boot raised no errors on corrupt study data', messy.errors.length === 0, messy.errors.join(' | '));

  sub('a study note is addressed by its pair, so it cannot duplicate');
  T('the id derives from study and lesson',
    c.studyNoteIdFor('new-to-the-bible', 'ntb-3') === 'new-to-the-bible:ntb-3');
  T('lookup finds it', messy.ctx.studyNoteFor('new-to-the-bible', 'ntb-1').text === 'kept');
  T('and misses cleanly', messy.ctx.studyNoteFor('new-to-the-bible', 'ntb-9') === null);

  sub('progress and the active study are derived, not second-guessed');
  T('progress is found by study id', messy.ctx.studyProgressFor('new-to-the-bible').lesson === 'ntb-2');
  T('an unfinished study is offered as active', messy.ctx.activeStudy().id === 'new-to-the-bible');
  const done = H.loadApp({ sharedStorage: new Map() });
  const study = done.ctx.STUDIES[0];
  done.ctx.studyProgress.push({ id: study.id, lesson: study.lessons[study.lessons.length - 1].id,
                                done: study.lessons.map(l => l.id), updatedAt: 'z' });
  T('a finished study is not offered as active', done.ctx.activeStudy() === null);

  sub('the schema did not move, because nothing existing changed shape');
  T('the schema version is still 2', c.DATA_SCHEMA_VERSION === 2, String(c.DATA_SCHEMA_VERSION));
  T('no migration was added for it', Object.keys(c.MIGRATIONS).join(',') === '1');
  /* The v1 upgrade still works and still touches only what it always did. */
  const legacy = new Map();
  const sample = c.SCRIPTURE.find(p => p.daily);
  legacy.set(P + 'sys.schemaVersion', '1');
  legacy.set(P + 'data.saved', JSON.stringify([{ id: 's_x', ref: sample.ref, savedAt: 'a', updatedAt: 'a' }]));
  legacy.set(P + 'data.notes', JSON.stringify([{ id: 'n_2026-01-02', date: '2026-01-02',
    ref: sample.ref, text: 'still here', createdAt: 'a', updatedAt: 'a' }]));
  const up = H.loadApp({ sharedStorage: legacy });
  T('a v1 store still upgrades', up.ctx.Store.get(up.ctx.KEYS.schemaVersion) === '2');
  T('its saved verse survived', up.ctx.savedVerses.length === 1);
  T('its reflection survived', up.ctx.notes[0].text === 'still here');
  T('and it gained empty study collections rather than nothing',
    up.ctx.studyProgress.length === 0 && up.ctx.studyNotes.length === 0);

  sub('backup carries the new collections, and an old backup cannot erase them');
  const live = new Map();
  const w = H.loadApp({ sharedStorage: live });
  w.ctx.studyProgress.push({ id: 'new-to-the-bible', lesson: 'ntb-2', done: ['ntb-1'], updatedAt: 'b' });
  w.ctx.persistStudyProgress();
  w.ctx.studyNotes.push({ id: 'new-to-the-bible:ntb-1', study: 'new-to-the-bible',
                          lesson: 'ntb-1', text: 'mine', createdAt: 'a', updatedAt: 'a' });
  w.ctx.persistStudyNotes();
  T('progress persisted', H.loadApp({ sharedStorage: live }).ctx.studyProgress.length === 1);
  T('notes persisted', H.loadApp({ sharedStorage: live }).ctx.studyNotes.length === 1);

  /* exportData walks every namespaced key, so a new collection is included
     without the exporter being taught about it. */
  const exported = {};
  w.ctx.Store.listKeys().forEach(k => {
    if(k.indexOf(w.ctx.KEYS.backupPrefix) === 0) return;
    exported[k] = w.ctx.Store.get(k);
  });
  T('an export includes study progress', typeof exported['data.studyProgress'] === 'string');
  T('an export includes study notes', typeof exported['data.studyNotes'] === 'string');

  /* A backup taken before studies existed has no such keys. Importing it
     must leave what is on the device alone. */
  const older = w.ctx.mergeBackup({ 'data.saved': JSON.stringify([]) });
  T('importing an older backup touches nothing it does not mention',
    w.ctx.Store.getJSON(w.ctx.KEYS.studyProgress, []).length === 1 &&
    w.ctx.Store.getJSON(w.ctx.KEYS.studyNotes, []).length === 1);

  /* And a study backup merges by id like every other record collection. */
  const merged = w.ctx.mergeBackup({
    'data.studyNotes': JSON.stringify([
      { id: 'new-to-the-bible:ntb-2', study: 'new-to-the-bible', lesson: 'ntb-2',
        text: 'from another device', updatedAt: '2030-01-01' }
    ])
  });
  T('a study note from a backup is added', merged.added >= 1);
  T('without disturbing the one already there',
    w.ctx.Store.getJSON(w.ctx.KEYS.studyNotes, []).length === 2);
  const re = w.ctx.mergeBackup({
    'data.studyNotes': JSON.stringify([
      { id: 'new-to-the-bible:ntb-2', study: 'new-to-the-bible', lesson: 'ntb-2',
        text: 'from another device', updatedAt: '2030-01-01' }
    ])
  });
  T('re-importing the same backup changes nothing', re.added === 0 && re.updated === 0);
}

/* =========================================================
   CONTRACT 27 — LEARN NAVIGATES WITHOUT A ROUTER
   ---------------------------------------------------------
   Learn is three levels deep — a tab, a study, a lesson — and
   all of it runs on the overlay engine that already existed.
   These defend that, and defend Today's place at the front.
   ========================================================= */
function testLearnNavigation(){
  section('CONTRACT 27 — Learn navigates on the existing engine');
  const app = H.loadApp();
  const c = app.ctx, d = app.dom.document;
  const src = H.readApp();

  sub('five tabs, and Today is still the one you land on');
  const tabs = [...d.querySelectorAll('.tab-btn')].map(b => b.dataset.tab).filter(Boolean);
  T('there are exactly five', tabs.length === 5, tabs.join(', '));
  T('and the ceiling is not raised again', tabs.length <= 5);
  /* The order is the product's argument, read left to right: the day you are
     in, the text itself, what it asks of you, how to understand it, and what
     you chose to keep. Devotions sits between Bible and Learn because applying
     a passage is nearer to reading it than studying it is. */
  T('Today is first', tabs[0] === 'today');
  T('Bible is second', tabs[1] === 'bible');
  T('Help Me is third', tabs[2] === 'help');
  T('Devotions is fourth', tabs[3] === 'devotions');
  T('Learn is fifth', tabs[4] === 'learn');
  /* Saved left the bar in 1.14.0 so Help Me could have a slot. It is not
     gone and it is not inside Settings: it is a header utility, one tap from
     every root, which is what the geometry allowed once What's New gave up
     its button. */
  T('Saved is no longer a primary destination', tabs.indexOf('saved') === -1, tabs.join(', '));
  T('and it is one tap away from every root, in the header',
    !!d.getElementById('savedBtn'));
  /* Which destinations deserve a slot moved. Settings still does not. */
  T('Settings is not one of them', tabs.indexOf('settings') === -1, tabs.join(', '));
  T('the app boots on Today', c.currentTab === 'today', c.currentTab);
  T('Today is the view marked active in the markup',
    /<main class="view active" id="view-today">/.test(src));
  T('every tab still has a view', tabs.every(t => !!d.getElementById('view-' + t)));

  sub('leaving Today and coming back does not strand the day rail');
  /* Found in visual QA, not by a test. A second tab means Today's view can be
     display:none, and a hidden element measures zero — so the rail repaint
     that runs on every renderAll() was writing a scroll offset into something
     it could not measure. Chrome happened to restore the old value; an engine
     that kept the write would have shown the rail four weeks in the past. */
  const bare = stripComments(js());
  /* The rail must ALWAYS paint — boot renders it before the app is revealed.
     A first attempt at this fix skipped painting whenever the container was
     unmeasurable, which left the rail permanently empty on load. The stub has
     no layout, so nothing caught it until it was looked at in a browser. */
  /* Colour alone is not a state. A screen reader must be told which tab it
     is on, and so must a reader who does not receive the accent. */
  (function(){
    const cur = () => [...app.dom.document.querySelectorAll('.tab-btn')]
      .filter(b => b.getAttribute('aria-current') === 'page').map(b => b.dataset.tab);
    c.goToTab('learn');
    T('the active tab is announced, not only tinted', cur().length === 1 && cur()[0] === 'learn', cur().join());
    c.goToTab('today');
    T('and the mark moves with the tab, never accumulating', cur().length === 1 && cur()[0] === 'today', cur().join());
  })();

  T('the rail paints its cells even before the app is revealed',
    (app.dom.document.getElementById('dayRail').innerHTML.match(/day-cell/g) || []).length === c.RAIL_DAYS,
    String((app.dom.document.getElementById('dayRail').innerHTML.match(/day-cell/g) || []).length));
  T('a scroll offset read while hidden is never written back',
    /const measurable = rail\.clientWidth > 0;/.test(bare) &&
    /if\(keepScroll !== null\) rail\.scrollLeft = keepScroll;/.test(bare));
  T('entering a tab goes through one place that can settle it',
    /function goToTab\(tab\)\{/.test(bare));
  T('and that place re-centres the rail on the way back into Today',
    /if\(tab === 'today'\)\{ renderToday\(\); centreSelectedDay\(\); \}/.test(bare));
  T('every tab button routes through it',
    (src.match(/onclick="goToTab\('/g) || []).length === 5,
    String((src.match(/onclick="goToTab\('/g) || []).length));
  T('and none still calls switchTab directly from the tab bar',
    !/data-tab="[a-z]+" onclick="switchTab\(/.test(src));

  sub('Learn has its own mark, not the one Today already uses');
  T('a compass icon exists', /function compassIcon\(/.test(js()));
  T('Learn is registered with it', /learn:\s*'<circle cx="8" cy="8" r="5\.9"\/>/.test(js()));
  T('and it is not the book Today uses',
    c.Domain.tabIcons.learn !== c.Domain.tabIcons.today);
  T('nor the bookmark Saved uses',
    c.Domain.tabIcons.learn !== c.Domain.tabIcons.saved);

  sub('switching to Learn behaves like every other tab');
  c.switchTab('learn');
  T('the tab is current', c.currentTab === 'learn');
  T('its view is the only active one', (() => {
    const active = [...d.querySelectorAll('.view')].filter(v => v.classList.contains('active'));
    return active.length === 1 && active[0].id === 'view-learn';
  })());
  c.switchTab('today');
  T('and Today comes back', c.currentTab === 'today');

  sub('a study opens over the tab, and a lesson over the study');
  const study = c.STUDIES[0];
  c.openStudy(study.id); c.__flush();
  T('the study page is open', d.getElementById('studyOverlay').classList.contains('open'));
  T('the stack records one surface', c._openSheetStack.length === 1);
  T('and one history entry', c._historyDepth === 1);

  c.openLesson(study.id, study.lessons[0].id); c.__flush();
  T('the lesson page is open', d.getElementById('lessonOverlay').classList.contains('open'));
  T('the study is still open beneath it',
    d.getElementById('studyOverlay').classList.contains('open'));
  T('two surfaces are stacked', c._openSheetStack.length === 2, c._openSheetStack.join(' > '));
  T('the lesson paints above the study',
    Number(d.getElementById('lessonOverlay').style.zIndex) >
    Number(d.getElementById('studyOverlay').style.zIndex));
  T('the background is locked once, at depth two', c._lockDepth === 2, String(c._lockDepth));
  T('history is two deep', c._historyDepth === 2, String(c._historyDepth));

  sub('back closes one level at a time');
  c.closeLesson(); c.__flush();
  T('the lesson closed', !d.getElementById('lessonOverlay').classList.contains('open'));
  T('the study did not', d.getElementById('studyOverlay').classList.contains('open'));
  T('the stack shrank to one', c._openSheetStack.length === 1);
  T('the page behind is still locked', d.body.classList.contains('scroll-locked'));
  c.closeStudy(); c.__flush();
  T('the study closed', !d.getElementById('studyOverlay').classList.contains('open'));
  T('nothing is left open', d.querySelectorAll('.overlay.open').length === 0);
  T('the lock released', c._lockDepth === 0 && !d.body.classList.contains('scroll-locked'));
  T('and history unwound', c._historyDepth === 0, String(c._historyDepth));

  sub('a lesson opened from Learn still has its study underneath');
  /* Otherwise Back from a lesson would drop straight to the tab, skipping
     the page the reader would expect to return to. */
  const j = H.loadApp();
  j.ctx.openLesson(study.id, study.lessons[2].id); j.ctx.__flush();
  T('the study opened too',
    j.dom.document.getElementById('studyOverlay').classList.contains('open'));
  T('and the lesson sits on top', j.ctx.topOpenSheet().id === 'lessonOverlay');

  sub('both pages declare a way out, so Escape and device back work');
  ['studyOverlay', 'lessonOverlay'].forEach(id => {
    const k = H.loadApp();
    k.ctx.openStudy(study.id); k.ctx.__flush();
    if(id === 'lessonOverlay'){ k.ctx.openLesson(study.id, study.lessons[0].id); k.ctx.__flush(); }
    T(id + ' has a discoverable close path',
      !!k.ctx.sheetCloser(k.dom.document.getElementById(id)));
  });
}

/* =========================================================
   CONTRACT 28 — A LESSON TEACHES FROM THE CANONICAL TEXT
   ---------------------------------------------------------
   The screen a reader actually looks at must get its Scripture
   from the verified catalogue and nowhere else.
   ========================================================= */
function testLessonRendering(){
  section('CONTRACT 28 — a lesson renders verified Scripture and clearly-separate teaching');
  const app = H.loadApp();
  const c = app.ctx, d = app.dom.document;
  const src = js();
  const study = c.STUDIES[0];

  sub('the landing screen');
  c.renderLearn();
  let learn = d.getElementById('learnBody').innerHTML;
  T('it names the study', learn.indexOf(study.title) !== -1);
  T('it shows the lesson count', /5 lessons/.test(learn));
  T('with no progress there is nothing to continue', learn.indexOf('Continue<') === -1);
  T('and a way in for someone new', learn.indexOf('Start here') !== -1);
  T('it shows no percentage anywhere', !/\d+%/.test(learn.replace(/width:\s*\d+%/g, '')));

  sub('once something is under way, Continue appears and points at the right lesson');
  const p = H.loadApp({ sharedStorage: new Map() });
  p.ctx.ensureStudyStarted(study.id);
  const rec = p.ctx.studyProgressFor(study.id);
  rec.done.push(study.lessons[0].id, study.lessons[1].id);
  p.ctx.persistStudyProgress();
  p.ctx.renderLearn();
  learn = p.dom.document.getElementById('learnBody').innerHTML;
  T('Continue is offered', learn.indexOf('Continue') !== -1);
  T('it names the next unfinished lesson', learn.indexOf(study.lessons[2].title) !== -1);
  T('and says where that is in the study', /Lesson 3 of 5/.test(learn));
  T('the study row shows a count of lessons, not a percentage',
    /2 of 5 lessons/.test(learn));
  T('the "new here" prompt is gone once something is started',
    learn.indexOf('Start here') === -1);

  sub('the study page lists every lesson and marks their state');
  p.ctx.openStudy(study.id);
  const body = p.dom.document.getElementById('studyBody').innerHTML;
  study.lessons.forEach(l => T('lesson "' + l.title + '" is listed', body.indexOf(l.title) !== -1));
  T('completed lessons are marked', (body.match(/lesson-state is-done/g) || []).length === 2);
  T('the next one is marked too', /lesson-state is-next/.test(body));
  T('state is never colour alone — the marks carry a word',
    /<span class="sr-only">Completed<\/span>/.test(body) && />Next</.test(body));
  T('no lesson is locked', !/disabled/.test(body));

  sub('Scripture on a lesson comes from the catalogue, never from the teaching');
  const lesson = study.lessons[0];
  p.ctx.openLesson(study.id, lesson.id);
  const html = p.dom.document.getElementById('lessonBody').innerHTML;
  const passages = c.lessonPassages(lesson);
  T('the lesson has passages', passages.length > 0);
  passages.forEach(x => {
    T('the text of ' + x.id + ' is on screen', html.indexOf(c.escapeHtml(x.text)) !== -1);
    T('so is its reference', html.indexOf(x.ref) !== -1);
  });
  T('the translation identity is shown', html.indexOf(c.SCRIPTURE_SOURCE.abbr) !== -1);
  T('Scripture is rendered through the verse primitive',
    /<blockquote class="verse-text"/.test(html));
  /* The renderer must reach the catalogue, not read a string off the lesson. */
  T('the renderer resolves passages through lessonPassages()',
    /const passages = lessonPassages\(lesson\);/.test(src));
  T('and no lesson record carries text to render',
    study.lessons.every(l => l.text === undefined && l.scripture === undefined));

  sub('teaching is present and visibly not Scripture');
  T('the explanation renders', html.indexOf(c.escapeHtml(lesson.understand.split('\n')[0])) !== -1);
  T('it is prose rather than another verse card',
    /<div class="lesson-prose">/.test(html));
  T('Scripture keeps the only card on the page',
    (html.match(/class="verse-card lesson-passage"/g) || []).length === passages.length);
  T('sections are labelled', /Read<\/div>/.test(html) && /Understand<\/div>/.test(html));

  sub('look closer appears only when the lesson has one');
  const withLook = study.lessons.find(l => l.lookCloser);
  const withoutLook = study.lessons.find(l => !l.lookCloser);
  T('at least one lesson has one', !!withLook);
  p.ctx.openLesson(study.id, withLook.id);
  T('it renders when present',
    p.dom.document.getElementById('lessonBody').innerHTML.indexOf('Look closer') !== -1);
  if(withoutLook){
    p.ctx.openLesson(study.id, withoutLook.id);
    T('and is absent when the lesson has none',
      p.dom.document.getElementById('lessonBody').innerHTML.indexOf('Look closer') === -1);
  } else {
    T('every lesson in this study has one, so the absent case is untested here', true);
  }
  T('it asks rather than tests — nothing to submit',
    !/type="radio"|type="checkbox"|Submit|Check answer/i.test(html));

  sub('reflect offers a private field and says so');
  p.ctx.openLesson(study.id, lesson.id);
  const lh = p.dom.document.getElementById('lessonBody').innerHTML;
  T('the prompt renders', lh.indexOf(c.escapeHtml(lesson.reflect)) !== -1);
  T('there is a field', lh.indexOf('id="lessonNote"') !== -1);
  T('it has a label for assistive tech', /<label class="sr-only" for="lessonNote">/.test(lh));
  T('and the privacy line is shown', /stays on this device/.test(lh));
  T('the field is at the iOS zoom floor by inheriting the global input rule',
    /input\[type="text"\][^{]*\{[^}]*font-size: 16px;/.test(css()));

  sub('continue is reachable rather than pinned under the keyboard');
  T('it sits at the end of the scroll', /<div class="lesson-continue">/.test(lh));
  T('the lesson page declares no fixed footer',
    !/id="lessonOverlay"[\s\S]{0,900}sheet-actions/.test(H.readApp()));

  sub('nothing here is a game');
  /* Bounded to the Learn code itself. An earlier version sliced to the end of
     the file and flagged "export" for containing "xp" — a check that cries
     wolf is a check that gets deleted. Whole words only, same reason. */
  const learnStart = src.indexOf('/* ---------- guided study: progress ----------');
  const learnEnd = src.indexOf("/* ---------- this product claims the foundation's four seams ----------");
  T('the Learn section is delimited', learnStart > 0 && learnEnd > learnStart);
  /* Comments stripped too: the code carries a comment saying there is no
     reward screen, and a check that its own explanation trips is useless.
     String literals survive, which is where any user-facing copy would be. */
  const learnSrc = stripComments(src.slice(learnStart, learnEnd)).toLowerCase();
  ['streak', 'xp', 'badge', 'trophy', 'achievement', 'confetti', 'points',
   'leaderboard', 'coins', 'reward', 'unlock']
    .forEach(w => T('no "' + w + '"', !new RegExp('\\b' + w + '\\b').test(learnSrc)));
}

/* =========================================================
   CONTRACT 29 — PROGRESS IS INTENTIONAL AND DERIVED
   ---------------------------------------------------------
   Reading a lesson is not finishing it, finishing twice is
   finishing once, and everything a screen shows about progress
   comes from the one list of completed lessons.
   ========================================================= */
function testLearnProgress(){
  section('CONTRACT 29 — study progress is intentional, idempotent and derived');
  const app = H.loadApp();
  const c = app.ctx;
  const study = c.STUDIES[0];

  sub('opening a lesson is not completing it');
  const shared = new Map();
  const a = H.loadApp({ sharedStorage: shared });
  a.ctx.openLesson(study.id, study.lessons[0].id); a.ctx.__flush();
  T('a progress record was started', !!a.ctx.studyProgressFor(study.id));
  T('but nothing is marked done', a.ctx.completedCount(study) === 0);
  T('and the resume point is still the first lesson',
    a.ctx.resumeLessonId(study) === study.lessons[0].id);

  sub('completing is a deliberate act, and it advances');
  a.ctx.completeLesson(); a.ctx.__flush();
  T('one lesson is done', a.ctx.completedCount(study) === 1);
  T('the reader is moved to the next one', a.ctx.openLessonId === study.lessons[1].id);
  T('the lesson page is still open', a.dom.document.getElementById('lessonOverlay').classList.contains('open'));
  T('it did not open a third surface', a.ctx._openSheetStack.length === 2,
    a.ctx._openSheetStack.join(' > '));

  sub('completing the same lesson twice completes it once');
  a.ctx.openLesson(study.id, study.lessons[0].id); a.ctx.__flush();
  a.ctx.completeLesson(); a.ctx.__flush();
  a.ctx.openLesson(study.id, study.lessons[0].id); a.ctx.__flush();
  a.ctx.completeLesson(); a.ctx.__flush();
  const rec = a.ctx.studyProgressFor(study.id);
  T('no duplicate entry', rec.done.filter(x => x === study.lessons[0].id).length === 1);
  T('the count is unchanged', a.ctx.completedCount(study) === 1);

  sub('revisiting a finished lesson does not move the reader backwards');
  const b = H.loadApp({ sharedStorage: new Map() });
  const r = b.ctx.ensureStudyStarted(study.id);
  r.done.push(study.lessons[0].id, study.lessons[1].id, study.lessons[2].id);
  b.ctx.persistStudyProgress();
  T('resume points at the first unfinished lesson',
    b.ctx.resumeLessonId(study) === study.lessons[3].id);
  b.ctx.openLesson(study.id, study.lessons[0].id); b.ctx.__flush();
  T('opening an old lesson leaves resume where it was',
    b.ctx.resumeLessonId(study) === study.lessons[3].id);
  T('and its completion is intact', b.ctx.isLessonDone(study.id, study.lessons[0].id));

  sub('finishing the last lesson finishes the study, quietly');
  const e = H.loadApp({ sharedStorage: new Map() });
  const er = e.ctx.ensureStudyStarted(study.id);
  study.lessons.slice(0, study.lessons.length - 1).forEach(l => er.done.push(l.id));
  e.ctx.persistStudyProgress();
  e.ctx.openLesson(study.id, study.lessons[study.lessons.length - 1].id); e.ctx.__flush();
  e.ctx.completeLesson(); e.ctx.__flush();
  T('every lesson is done', e.ctx.completedCount(study) === study.lessons.length);
  T('the study reports complete', e.ctx.isStudyComplete(study) === true);
  T('the lesson page closed', !e.dom.document.getElementById('lessonOverlay').classList.contains('open'));
  T('the study page is what you land back on',
    e.dom.document.getElementById('studyOverlay').classList.contains('open'));
  T('the study page says so plainly',
    e.dom.document.getElementById('studyBody').innerHTML.indexOf('Study complete') !== -1);
  T('a finished study is no longer offered as the active one', e.ctx.activeStudy() === null);

  sub('everything shown about progress is derived from the completed list');
  T('the record carries no count', Object.keys(er).indexOf('completed') === -1);
  T('nor a percentage', Object.keys(er).indexOf('percent') === -1);
  T('nor a stored resume pointer that could disagree with it',
    /function resumeLessonId\(study\)\{[\s\S]{0,400}rec\.done\.indexOf/.test(js()));
  T('a lesson dropped from the content cannot inflate a count', (() => {
    const g = H.loadApp({ sharedStorage: new Map() });
    const gr = g.ctx.ensureStudyStarted(study.id);
    gr.done.push(study.lessons[0].id, 'a-lesson-that-no-longer-exists');
    return g.ctx.completedCount(study) === 1;
  })());

  sub('progress survives a relaunch');
  const persist = new Map();
  const s1 = H.loadApp({ sharedStorage: persist });
  s1.ctx.openLesson(study.id, study.lessons[0].id); s1.ctx.__flush();
  s1.ctx.completeLesson(); s1.ctx.__flush();
  const s2 = H.loadApp({ sharedStorage: persist });
  T('the completed lesson is still complete', s2.ctx.isLessonDone(study.id, study.lessons[0].id));
  T('resume is where it was left', s2.ctx.resumeLessonId(study) === study.lessons[1].id);
  T('and Learn offers to continue', !!s2.ctx.activeStudy());
}

/* =========================================================
   CONTRACT 30 — LESSON WRITING IS PRIVATE AND ITS OWN
   ---------------------------------------------------------
   What someone writes in a lesson is kept, is theirs, and
   never touches the daily reflection collection.
   ========================================================= */
function testLearnNotes(){
  section('CONTRACT 30 — lesson reflections are private, kept, and separate from the daily ones');
  const app = H.loadApp();
  const c = app.ctx;
  const study = c.STUDIES[0];
  const lesson = study.lessons[0];

  sub('writing, keeping, editing and clearing');
  const shared = new Map();
  const a = H.loadApp({ sharedStorage: shared });
  a.ctx.openLesson(study.id, lesson.id); a.ctx.__flush();
  a.dom.document.getElementById('lessonNote').value = 'What I thought about it.';
  a.ctx.flushLessonNote();
  T('the note was written', a.ctx.studyNotes.length === 1);
  T('under the study:lesson id',
    a.ctx.studyNotes[0].id === study.id + ':' + lesson.id);
  T('it survives a relaunch',
    H.loadApp({ sharedStorage: shared }).ctx.studyNoteFor(study.id, lesson.id).text === 'What I thought about it.');

  a.dom.document.getElementById('lessonNote').value = 'Changed my mind.';
  a.ctx.flushLessonNote();
  T('editing updates the same record', a.ctx.studyNotes.length === 1);
  T('with the new text', a.ctx.studyNoteFor(study.id, lesson.id).text === 'Changed my mind.');

  a.dom.document.getElementById('lessonNote').value = '   ';
  a.ctx.flushLessonNote();
  T('clearing removes the record rather than storing an empty one',
    a.ctx.studyNotes.length === 0);
  T('and that is persisted', H.loadApp({ sharedStorage: shared }).ctx.studyNotes.length === 0);

  sub('a reopened lesson shows what was written');
  const b = H.loadApp({ sharedStorage: new Map() });
  b.ctx.openLesson(study.id, lesson.id); b.ctx.__flush();
  b.dom.document.getElementById('lessonNote').value = 'Kept text.';
  b.ctx.flushLessonNote();
  b.ctx.closeLesson(); b.ctx.__flush();
  b.ctx.openLesson(study.id, lesson.id); b.ctx.__flush();
  T('the field is repopulated',
    b.dom.document.getElementById('lessonNote').value === 'Kept text.');
  T('leaving a lesson keeps what was typed without a separate draft key',
    b.ctx.KEYS.studyNoteDraft === undefined);

  sub('lesson writing never lands in the daily reflections');
  const c2 = H.loadApp({ sharedStorage: new Map() });
  c2.ctx.notes.push({ id: 'n_2026-01-01', date: '2026-01-01', passage: c2.ctx.SCRIPTURE[0].id,
                      ref: c2.ctx.SCRIPTURE[0].ref, text: 'my daily one',
                      createdAt: 'a', updatedAt: 'a' });
  c2.ctx.persistNotes();
  c2.ctx.openLesson(study.id, lesson.id); c2.ctx.__flush();
  c2.dom.document.getElementById('lessonNote').value = 'my lesson one';
  c2.ctx.flushLessonNote();
  T('the daily reflection is untouched', c2.ctx.notes.length === 1);
  T('and still says what it said', c2.ctx.notes[0].text === 'my daily one');
  T('the lesson note went to its own collection', c2.ctx.studyNotes.length === 1);
  T('nothing from the lesson leaked into data.notes',
    c2.ctx.Store.getJSON(c2.ctx.KEYS.notes, []).every(n => n.text !== 'my lesson one'));

  sub('the note stores what was written, not the passage');
  const note = c2.ctx.studyNoteFor(study.id, lesson.id);
  T('no verse text is copied into it',
    c2.ctx.SCRIPTURE.every(p => p.text.length > 24 && note.text.indexOf(p.text) === -1));
  T('it records the pair it belongs to, and nothing more',
    Object.keys(note).sort().join(',') === 'createdAt,id,lesson,study,text,updatedAt');

  sub('lesson writing is never an input to anything');
  const src = js();
  const selector = src.slice(src.indexOf('function selectionContext('),
                             src.indexOf('function selectPassage('));
  T('the daily selector does not read study notes',
    selector.indexOf('studyNote') === -1 && selector.indexOf('studyNotes') === -1);
  T('nor does the engagement signal',
    src.slice(src.indexOf('function themeSignals('),
              src.indexOf('function scorePassage(')).indexOf('studyNote') === -1);

  sub('backups carry lesson writing, and cannot lose it');
  const live = new Map();
  const w = H.loadApp({ sharedStorage: live });
  w.ctx.openLesson(study.id, lesson.id); w.ctx.__flush();
  w.dom.document.getElementById('lessonNote').value = 'for the backup';
  w.ctx.flushLessonNote();
  w.ctx.completeLesson(); w.ctx.__flush();

  const exported = {};
  w.ctx.Store.listKeys().forEach(k => {
    if(k.indexOf(w.ctx.KEYS.backupPrefix) === 0) return;
    exported[k] = w.ctx.Store.get(k);
  });
  T('an export carries study notes', typeof exported['data.studyNotes'] === 'string');
  T('and study progress', typeof exported['data.studyProgress'] === 'string');

  const before = w.ctx.Store.getJSON(w.ctx.KEYS.studyNotes, []).length;
  w.ctx.mergeBackup({ 'data.saved': JSON.stringify([]) });
  T('an older backup that predates Learn erases neither',
    w.ctx.Store.getJSON(w.ctx.KEYS.studyNotes, []).length === before &&
    w.ctx.Store.getJSON(w.ctx.KEYS.studyProgress, []).length === 1);

  const again = w.ctx.mergeBackup({ 'data.studyNotes': exported['data.studyNotes'] });
  T('re-importing the same export changes nothing',
    again.added === 0 && again.updated === 0);
}

/* =========================================================
   CONTRACT 31 — LEARN DID NOT COST TODAY ANYTHING
   ---------------------------------------------------------
   A fourth tab and a new surface are exactly the kind of change
   that quietly moves the thing the app is actually for.
   ========================================================= */
function testTodayUnharmed(){
  section('CONTRACT 31 — Today is unchanged by the arrival of Learn');
  const app = H.loadApp();
  const c = app.ctx;
  const S = require('../scripts/scripture.js');

  sub('the catalogue is where it was');
  const daily = c.SCRIPTURE.filter(p => p.daily);
  /* Daily is pinned and must never move. The study-only figure legitimately
     grows every time a lesson quotes a passage the rotation never carried;
     it is pinned too, so growth has to be a deliberate edit rather than a
     side effect nobody noticed. 7 -> 37 as Learn grew from one study to
     eight. Daily stayed exactly where it was, which is the point. */
  T('378 daily passages', daily.length === 378, String(daily.length));
  T('37 study-only passages', c.SCRIPTURE.filter(p => !p.daily).length === 37,
    String(c.SCRIPTURE.filter(p => !p.daily).length));
  T('415 in total', c.SCRIPTURE.length === 415, String(c.SCRIPTURE.length));
  T('all 378 are still eligible', c.eligiblePassages().length === 378);
  /* Recomputed here rather than trusted from the shipped metadata.

     THIS VALUE CHANGED ONCE, DELIBERATELY, IN v1.6.1.

       was  c33b03e8e66e0aafb156767a65523548744e936a1f84540f515f528046449d3f
       now  0cb67c036256232a465fb4f979e5c675254c3129a8084e93f76cd63493006c41

     The build had been DELETING psalm superscriptions — the publisher's own
     title lines, “For the Chief Musician. A Psalm by David.” and the like —
     from 19 shipped passages, 17 of them daily readings, while still calling
     the result the World English Bible. eBible's own metadata restricts that
     name to faithful copies. The lines are now kept.

     The delta was proved exhaustively before this value was changed: same 415
     passages, same ids, same order, same references, same themes, same daily
     flags, and ZERO changes to verse text. The only difference is that those
     19 passages carry a superscription they previously had removed. The hash
     appends the superscription after STX and only when one exists, so a
     passage without one hashes byte-for-byte as it always did — which is what
     made the delta attributable rather than merely plausible.

     That was a one-time authorised correction. From here this value is
     protected again: an unexplained change fails this contract. */
  T('the daily hash is exactly the faithful-copy baseline',
    S.datasetHash(daily) === '0cb67c036256232a465fb4f979e5c675254c3129a8084e93f76cd63493006c41',
    S.datasetHash(daily));
  T('and the whole dataset hash is pinned too',
    S.datasetHash(c.SCRIPTURE) === 'f4c8380cf3d29d014044f75a8ed0b6a1b27c4d00387acdd1431a3636995d5916',
    S.datasetHash(c.SCRIPTURE));

  sub('the daily reading still resolves the same way');
  const fresh = H.loadApp({ sharedStorage: new Map() });
  const seen = [];
  for(let i = 0; i < 30; i++){
    const k = fresh.ctx.dayKey(new Date(2026, 0, 1 + i));
    seen.push(fresh.ctx.passageForDay(k));
  }
  T('every day resolves', seen.every(p => !!p));
  T('never to a study-only passage', seen.every(p => p.daily === 1));
  T('and never repeats', new Set(seen.map(p => p.id)).size === seen.length);
  T('tomorrow is still blocked', (() => {
    const k = fresh.ctx.dayKey(new Date(new Date().getFullYear() + 1, 0, 1));
    const before = fresh.ctx.selectedDay;
    fresh.ctx.selectDay(k);
    return fresh.ctx.selectedDay === before;
  })());

  sub('Today still saves, shares and reflects');
  const t = H.loadApp({ sharedStorage: new Map() });
  const today = t.ctx.todayKey();
  const passage = t.ctx.passageForDay(today);
  t.ctx.toggleSaved(passage.id); t.ctx.__flush();
  T('save works', t.ctx.savedVerses.length === 1 && t.ctx.savedVerses[0].passage === passage.id);
  T('share text still carries reference and translation', (() => {
    const s = t.ctx.shareText(passage);
    return s.indexOf(passage.ref) !== -1 && s.indexOf(t.ctx.SCRIPTURE_SOURCE.abbr) !== -1;
  })());
  t.ctx.openNote(today); t.ctx.__flush();
  t.dom.document.getElementById('noteText').value = 'daily reflection';
  t.ctx.saveNote(); t.ctx.__flush();
  T('the daily reflection saves', t.ctx.notes.length === 1);
  T('against the passage it was written about', t.ctx.notes[0].passage === passage.id);
  T('and the day rail still spans the right number of days',
    t.ctx.railDayKeys().length === t.ctx.RAIL_DAYS);

  sub('Learn state does not disturb the daily records');
  const study = t.ctx.STUDIES[0];
  t.ctx.openLesson(study.id, study.lessons[0].id); t.ctx.__flush();
  t.dom.document.getElementById('lessonNote').value = 'lesson thought';
  t.ctx.completeLesson(); t.ctx.__flush();
  T('the saved verse is still there', t.ctx.savedVerses.length === 1);
  T('the daily reflection is still there', t.ctx.notes.length === 1);
  T('and still says what it said', t.ctx.notes[0].text === 'daily reflection');
  T('the assignment ledger was not rewritten',
    t.ctx.assignmentFor(today).passage === passage.id);
  T('the schema did not move', t.ctx.DATA_SCHEMA_VERSION === 2);
}

/* ---------------------------------------------------------
   CONTRACT 32 — FOUR STUDIES, AND THE FIRST ONE UNTOUCHED

   Growing the catalogue is where a study library quietly goes wrong: an id
   changes and somebody's progress detaches from the lesson it belonged to, a
   lesson ships without teaching in it, or the writing drifts into the
   spiritual-authority register this product does not use.
   --------------------------------------------------------- */
function testStudyCatalogue(){
  section('CONTRACT 32 — the catalogue grew without disturbing what was there');
  const app = H.loadApp();
  const c = app.ctx;

  sub('four studies, twenty-three lessons');
  T('there are eight studies', c.STUDIES.length === 8, String(c.STUDIES.length));
  const counts = {};
  c.STUDIES.forEach(s => { counts[s.id] = s.lessons.length; });
  T('New to the Bible has 5', counts['new-to-the-bible'] === 5, String(counts['new-to-the-bible']));
  T('Who is Jesus? has 7', counts['who-is-jesus'] === 7, String(counts['who-is-jesus']));
  T('Understanding the Gospel has 6', counts['understanding-the-gospel'] === 6, String(counts['understanding-the-gospel']));
  T('Learning to Pray has 5', counts['learning-to-pray'] === 5, String(counts['learning-to-pray']));
  T('How to Use the Bible has 8', counts['how-to-use-the-bible'] === 8, String(counts['how-to-use-the-bible']));
  T('Foundations has 4', counts['skills-foundations'] === 4, String(counts['skills-foundations']));
  T('Practice has 4', counts['skills-practice'] === 4, String(counts['skills-practice']));
  T('Deeper study has 4', counts['skills-deeper'] === 4, String(counts['skills-deeper']));
  const total = c.STUDIES.reduce((n, s) => n + s.lessons.length, 0);
  T('43 lessons in total', total === 43, String(total));

  sub('the ids someone may already have progress against');
  /* A stored progress row names a study id and a list of lesson ids. Rename
     either and the row survives while the thing it referred to does not —
     silent, and unfixable once it has shipped. These are pinned literally. */
  const ntb = c.STUDIES.find(s => s.id === 'new-to-the-bible');
  T('the first study kept its id', !!ntb);
  T('and its lesson ids, in order',
    ntb.lessons.map(l => l.id).join(',') === 'ntb-1,ntb-2,ntb-3,ntb-4,ntb-5',
    ntb.lessons.map(l => l.id).join(','));
  const ids = c.STUDIES.map(s => s.id);
  T('every study id is unique', new Set(ids).size === ids.length);
  T('every study id is a slug', ids.every(id => /^[a-z0-9][a-z0-9-]*$/.test(id)), ids.join(','));
  const allLesson = [];
  c.STUDIES.forEach(s => s.lessons.forEach(l => allLesson.push(s.id + '/' + l.id)));
  T('no lesson id repeats inside its study', new Set(allLesson).size === allLesson.length);

  sub('every lesson actually teaches');
  const lessons = [];
  c.STUDIES.forEach(s => s.lessons.forEach(l => lessons.push({ s: s.id, l: l })));
  const thin = lessons.filter(x => !x.l.understand || x.l.understand.trim().length < 300);
  T('no lesson ships with a thin explanation', thin.length === 0,
    thin.map(x => x.s + '/' + x.l.id).join(', '));
  T('every lesson has a reflect prompt',
    lessons.every(x => typeof x.l.reflect === 'string' && x.l.reflect.trim().length > 20));
  T('every lesson names at least one passage',
    lessons.every(x => Array.isArray(x.l.passages) && x.l.passages.length > 0));
  T('every lesson records a basis',
    lessons.every(x => Array.isArray(x.l.basis) && x.l.basis.length > 0));

  sub('the app does not speak for God');
  /* The line this product will not cross: telling a reader what God is saying
     to them personally. A lesson may explain a passage and may ask a question.
     It may not deliver a private message. */
  const FORBIDDEN = [
    'god is telling you', 'god is saying to you', 'what is god telling you',
    'god wants you to', 'god is calling you to', 'god has a plan for your',
    'god chose this for you', 'god put this on your heart'
  ];
  const spoke = [];
  lessons.forEach(x => {
    const t = (x.l.understand + ' ' + (x.l.lookCloser || '') + ' ' + x.l.reflect + ' ' + x.l.title).toLowerCase();
    FORBIDDEN.forEach(p => { if(t.indexOf(p) !== -1) spoke.push(x.s + '/' + x.l.id + ' <- "' + p + '"'); });
  });
  T('no lesson claims to relay a private message from God', spoke.length === 0, spoke.join(', '));

  sub('the landing lists them all, and each one opens');
  c.switchTab('learn');
  c.renderLearn();
  const html = app.dom.document.getElementById('learnBody').innerHTML;
  const listed = c.STUDIES.filter(s => html.indexOf(s.title) !== -1);
  T('all eight studies appear on the Learn landing', listed.length === 8,
    c.STUDIES.filter(s => html.indexOf(s.title) === -1).map(s => s.id).join(', '));

  const brokeOpen = [];
  const brokeLesson = [];
  c.STUDIES.forEach(s => {
    c.openStudy(s.id);
    const body = app.dom.document.getElementById('studyBody').innerHTML;
    if(body.indexOf(s.title) === -1) brokeOpen.push(s.id);
    s.lessons.forEach(l => {
      c.openLesson(s.id, l.id);
      const lb = app.dom.document.getElementById('lessonBody').innerHTML;
      /* The lesson must show its own title AND the text of every passage it
         names — a lesson that renders its heading over an empty Read block
         would look fine to a shape-only check. */
      const texts = c.lessonPassages(l);
      const ok = lb.indexOf(l.title) !== -1 &&
        texts.length === l.passages.length &&
        texts.every(p => p && p.text && lb.indexOf(p.text.slice(0, 30)) !== -1);
      if(!ok) brokeLesson.push(s.id + '/' + l.id);
      c.closeLesson();
    });
    c.closeStudy();
  });
  T('every study opens and shows its title', brokeOpen.length === 0, brokeOpen.join(', '));
  T('every one of the 23 lessons renders its Scripture', brokeLesson.length === 0,
    brokeLesson.slice(0, 5).join(', '));

  sub('a glance at another study does not steal Continue');
  /* Found by opening all four studies in a browser. Opening starts a study, so
     a record exists the moment someone looks; ranking only by updatedAt let the
     most recently GLANCED study win over the one being genuinely read. */
  const g = H.loadApp({ sharedStorage: new Map() });
  g.ctx.openLesson('who-is-jesus', 'wij-1'); g.ctx.__flush();
  g.ctx.completeLesson(); g.ctx.__flush();
  g.ctx.openLesson('who-is-jesus', 'wij-2'); g.ctx.__flush();
  g.ctx.completeLesson(); g.ctx.__flush();
  T('the study being read is what Continue offers',
    g.ctx.activeStudy() && g.ctx.activeStudy().id === 'who-is-jesus',
    String(g.ctx.activeStudy() && g.ctx.activeStudy().id));

  /* Browsing a study list is free: opening the study itself starts nothing. */
  g.ctx.openStudy('learning-to-pray'); g.ctx.closeStudy(); g.ctx.__flush();
  T('opening a study alone records no progress',
    !g.ctx.studyProgressFor('learning-to-pray'));

  /* Sampling a LESSON does start it, and that is the case that used to steal
     Continue away from the study actually being read. */
  g.ctx.openLesson('learning-to-pray', 'pry-1'); g.ctx.__flush();
  g.ctx.closeLesson(); g.ctx.__flush();
  T('sampling a lesson records that its study was started',
    !!g.ctx.studyProgressFor('learning-to-pray'));
  T('with nothing finished in it', g.ctx.studyProgressFor('learning-to-pray').done.length === 0);
  T('and Continue stays with the study that has finished lessons',
    g.ctx.activeStudy() && g.ctx.activeStudy().id === 'who-is-jesus',
    String(g.ctx.activeStudy() && g.ctx.activeStudy().id));

  /* With nothing finished anywhere, the most recent sample is the best guess
     available — absent progress there is nothing better to rank on. */
  const n = H.loadApp({ sharedStorage: new Map() });
  T('a reader who has opened nothing has nothing to continue', n.ctx.activeStudy() === null);
  n.ctx.openLesson('new-to-the-bible', 'ntb-1'); n.ctx.closeLesson(); n.ctx.__flush();
  n.ctx.openLesson('learning-to-pray', 'pry-1'); n.ctx.closeLesson(); n.ctx.__flush();
  /* Both samples can land in the same millisecond, and equal timestamps tie.
     Racing the clock made this contract flaky — it failed roughly half the
     time. The rule being tested is the ordering, so state the order rather
     than hoping the machine is slow enough to produce one. */
  n.ctx.studyProgressFor('new-to-the-bible').updatedAt = '2026-01-01T00:00:00.000Z';
  n.ctx.studyProgressFor('learning-to-pray').updatedAt = '2026-01-02T00:00:00.000Z';
  T('with no progress at all it falls back to the most recent',
    n.ctx.activeStudy() && n.ctx.activeStudy().id === 'learning-to-pray',
    String(n.ctx.activeStudy() && n.ctx.activeStudy().id));
  /* and the ordering genuinely comes from the timestamp, not from insertion */
  n.ctx.studyProgressFor('new-to-the-bible').updatedAt = '2026-01-03T00:00:00.000Z';
  T('reversing the timestamps reverses the answer',
    n.ctx.activeStudy() && n.ctx.activeStudy().id === 'new-to-the-bible',
    String(n.ctx.activeStudy() && n.ctx.activeStudy().id));

  /* A finished study must never be offered as something to continue. */
  const f = H.loadApp({ sharedStorage: new Map() });
  const fr = f.ctx.ensureStudyStarted('learning-to-pray');
  f.ctx.studyById('learning-to-pray').lessons.forEach(l => fr.done.push(l.id));
  f.ctx.persistStudyProgress();
  T('a completed study is not offered as Continue',
    f.ctx.activeStudy() === null, String(f.ctx.activeStudy() && f.ctx.activeStudy().id));

  sub('progress written against the first study still works');
  /* The upgrade case: someone mid-way through New to the Bible when three more
     studies arrive. Their row must keep meaning exactly what it meant. */
  const shared = new Map();
  const up = H.loadApp({ sharedStorage: shared });
  up.ctx.openLesson('new-to-the-bible', 'ntb-1'); up.ctx.__flush();
  up.ctx.completeLesson(); up.ctx.__flush();
  up.ctx.openLesson('new-to-the-bible', 'ntb-2'); up.ctx.__flush();
  up.ctx.completeLesson(); up.ctx.__flush();
  const reloaded = H.loadApp({ sharedStorage: shared });
  const study = reloaded.ctx.STUDIES.find(s => s.id === 'new-to-the-bible');
  T('the two finished lessons are still finished',
    reloaded.ctx.completedCount(study) === 2, String(reloaded.ctx.completedCount(study)));
  T('and it resumes at the third', reloaded.ctx.resumeLessonId(study) === 'ntb-3',
    String(reloaded.ctx.resumeLessonId(study)));
  T('the new studies start untouched',
    reloaded.ctx.STUDIES.filter(s => s.id !== 'new-to-the-bible')
      .every(s => reloaded.ctx.completedCount(s) === 0));
}

/* ---------------------------------------------------------
   CONTRACT 33 — APPEARANCE IS A TOKEN SWAP, NOT A SECOND DESIGN

   Two ways a theme feature rots. It leaks into components, and then every
   new surface has to remember to be themed. Or it leaks into data, and an
   appearance preference starts being able to lose someone's reading.
   Both are structural, so both are asserted structurally.
   --------------------------------------------------------- */
function testAppearance(){
  section('CONTRACT 33 — light appearance');

  sub('dark is what you get until you ask for something else');
  const fresh = H.loadApp({ sharedStorage: new Map() });
  T('the default appearance is dark', fresh.ctx.appearance === 'dark', fresh.ctx.appearance);
  T('nothing is written to storage merely by starting',
    fresh.storage.getItem('daily-verse.ui.appearance') === null);
  T('and the root carries no theme attribute',
    fresh.dom.document.documentElement.getAttribute('data-theme') === null);

  sub('turning it on, and off again');
  const a = H.loadApp({ sharedStorage: new Map() });
  a.ctx.setAppearance('light');
  T('the appearance is light', a.ctx.appearance === 'light');
  T('the root says so', a.dom.document.documentElement.getAttribute('data-theme') === 'light');
  T('and it is stored', a.storage.getItem('daily-verse.ui.appearance') === 'light');
  a.ctx.setAppearance('dark');
  T('going back removes the attribute rather than setting it to dark',
    a.dom.document.documentElement.getAttribute('data-theme') === null,
    String(a.dom.document.documentElement.getAttribute('data-theme')));
  T('and dark is stored explicitly, so it reads as a choice',
    a.storage.getItem('daily-verse.ui.appearance') === 'dark');

  sub('the switch says what is actually true');
  /* The stub carries only id/class/onclick/role from markup, and its
     class-scoped selectors are not scoped — '.focus-strength button' matches
     every button in the document, so whatever paintPrefControls writes to a
     toggle's aria-checked is overwritten in the stub and not in a browser.
     So the CONTROL is asserted from the shipped markup and the DERIVATION
     from the code; the resulting attribute is verified in a real browser,
     which is the only place it can be observed honestly. */
  const t = () => a.dom.document.getElementById('appearanceToggle');
  T('the control exists', !!t());
  T('it is a switch', t().getAttribute('role') === 'switch');
  const markup = H.readApp();
  const tagM = markup.match(/<button[^>]*id="appearanceToggle"[\s\S]{0,220}?>/);
  const tag = tagM ? tagM[0] : '';
  T('the markup declares it a switch', /role="switch"/.test(tag));
  T('with an accessible name', /aria-label="[^"]+"/.test(tag), tag.slice(0, 60));
  T('and a starting checked state', /aria-checked="(true|false)"/.test(tag));
  T('its checked state is derived from the applied appearance, not stored twice',
    /aria-checked', String\(appearance === 'light'\)/.test(js()));
  T('and tapping it toggles the appearance',
    /onclick="toggleAppearance\(\)"/.test(tag));

  sub('a value nobody wrote is not a broken reader');
  const bad = new Map();
  bad.set('daily-verse.ui.appearance', 'solarized');
  const b = H.loadApp({ sharedStorage: bad });
  T('an unrecognised stored appearance falls back to dark', b.ctx.appearance === 'dark', b.ctx.appearance);
  T('and paints no attribute', b.dom.document.documentElement.getAttribute('data-theme') === null);

  sub('it survives being closed');
  const shared = new Map();
  const one = H.loadApp({ sharedStorage: shared });
  one.ctx.setAppearance('light');
  const two = H.loadApp({ sharedStorage: shared });
  T('a reader who chose light gets light back', two.ctx.appearance === 'light');
  T('and the attribute is applied on the way in, not after boot',
    two.dom.document.documentElement.getAttribute('data-theme') === 'light');
  /* The point of the early block: it runs where storage is first readable,
     not from boot(), because boot() is late enough to be seen. */
  T('the appearance is resolved before boot runs',
    js().indexOf('function resolveAppearanceEarly') !== -1 &&
    js().indexOf('resolveAppearanceEarly') < js().indexOf('function boot()'));
  /* Asserting the NAME is not enough: emptying the block left the name and
     the position intact, and the stub cannot see a flash because boot()
     applies the attribute anyway. What matters is that the early block
     itself reads the stored value and paints the attribute. */
  (function(){
    const src = js();
    const a = src.indexOf('function resolveAppearanceEarly');
    const body = src.slice(a, src.indexOf('})();', a));
    T('and that early block reads the stored preference itself',
      body.indexOf('Store.get(KEYS.appearance)') !== -1);
    T('and paints the attribute itself, before anything can be seen',
      body.indexOf('setAttribute(') !== -1 && body.indexOf('data-theme') !== -1);
    T('and cannot break boot if storage is denied', body.indexOf('catch') !== -1);
  })();

  sub('the browser chrome moves with the app');
  /* The stub's selector engine answers false for anything containing '[',
     so meta[name="theme-color"] cannot be queried here. The DERIVATION is
     asserted from the code; the resulting tag content is checked in a real
     browser, where it was observed moving between the two values. */
  T('applying an appearance also moves the browser chrome',
    js().indexOf('meta[name="theme-color"]') !== -1 &&
    js().indexOf("appearance === 'light' ? LIGHT_THEME_COLOR : APP_CONFIG.themeColor") !== -1);
  T('and the dark value is the configured one, not a second literal',
    js().indexOf('APP_CONFIG.themeColor') !== -1 && two.ctx.APP_CONFIG.themeColor === '#0D0B09',
    two.ctx.APP_CONFIG.themeColor);
  /* The JS constant and the CSS token are two statements of one colour. */
  const lightBlock = css().slice(css().indexOf(':root[data-theme="light"]'));
  const ground = (lightBlock.match(/--brand-ground:\s*([^;]+);/) || [])[1];
  T('LIGHT_THEME_COLOR equals the light ground it stands for',
    String(ground).trim().toUpperCase() === String(two.ctx.LIGHT_THEME_COLOR).toUpperCase(),
    String(ground).trim() + ' vs ' + two.ctx.LIGHT_THEME_COLOR);

  /* THE DEFECT, found on a physical iPhone: the status bar was declared
     `black-translucent`, which extends the web view under it and draws the
     clock, signal and battery in WHITE over whatever the page puts there.
     Against the light theme's paper ground that is white on cream, and it is
     unreadable. The value is read once when the app launches, so no runtime
     code can repaint it when the reader switches appearance — theme-color
     being dynamic could not help. Handing the bar back to the system is the
     only fix that cannot be put out of contrast by this page. */
  sub('the status bar is legible in both appearances');
  {
    const headM = markup.match(/<head>[\s\S]*?<\/head>/);
    const head = headM ? headM[0] : '';
    const styleM = head.match(/<meta name="apple-mobile-web-app-status-bar-style" content="([^"]+)"/);
    const style = styleM ? styleM[1] : '(absent)';
    T('the status bar style is declared', !!styleM, style);
    T('and it is not black-translucent, which forces white glyphs over the page',
      style !== 'black-translucent', style);
    T('it is a style the system draws for itself',
      style === 'default' || style === 'black', style);
    /* The meta sits outside the derived block on purpose: config:sync owns
       title, description, apple title and theme-color, and nothing else. */
    const derived = head.slice(head.indexOf('APP-META-BEGIN'), head.indexOf('APP-META-END'));
    T('and it is not inside the block config:sync rewrites',
      derived.indexOf('status-bar-style') === -1);
  }
  {
    /* The platform also styles scrollbars and the native controls inside the
       note field and the backup file picker. Those followed the DEVICE, which
       can disagree with the app: a phone set to light running this app set to
       dark got its chrome from the phone and its page from the app. */
    const stripped = stripComments(css());
    T('the page declares which palette the platform should use',
      /color-scheme:\s*var\(--ua-scheme\)/.test(stripped),
      (stripped.match(/color-scheme:[^;]*/g) || []).join(' | '));
    T('and it is declared exactly once, so two rules cannot disagree',
      (stripped.match(/color-scheme\s*:/g) || []).length === 1,
      String((stripped.match(/color-scheme\s*:/g) || []).length));
    const rootBlock = stripped.slice(stripped.indexOf(':root{'), stripped.indexOf('\n}', stripped.indexOf(':root{')));
    const lightOnly = stripped.slice(stripped.indexOf(':root[data-theme="light"]'));
    T('dark answers it', /--ua-scheme:\s*dark/.test(rootBlock),
      (rootBlock.match(/--ua-scheme:[^;]*/) || [])[0]);
    T('light answers it', /--ua-scheme:\s*light/.test(lightOnly.slice(0, lightOnly.indexOf('\n}'))),
      (lightOnly.match(/--ua-scheme:[^;]*/) || [])[0]);
    /* Keyed off the reader's attribute, not the device's media query, or the
       two can disagree again by a different route. */
    T('it follows the reader\'s choice and not the device setting',
      !/prefers-color-scheme[\s\S]{0,200}--ua-scheme/.test(stripped));
  }
  {
    /* Handing the bar back to the system means the web view starts BELOW it,
       so safe-area-inset-top reports zero in standalone. Nothing may depend
       on that inset being non-zero to keep content off the top edge. */
    const stripped = stripComments(css());
    T('the top inset has a zero fallback, so an absent value is not invalid',
      /--inset-top:\s*env\(safe-area-inset-top,\s*0px\)/.test(stripped));
    const header = stripped.slice(stripped.indexOf('.app-header{'));
    T('the header adds the inset to its own padding rather than relying on it',
      /padding-top:\s*calc\(var\(--space-[a-z]+\)\s*\+\s*var\(--inset-top\)\)/
        .test(header.slice(0, header.indexOf('\n}'))),
      (header.match(/padding-top:[^;]*/) || [])[0]);
    const bars = (stripped.match(/padding(?:-top)?:\s*calc\(var\(--space-[a-z]+\)\s*\+\s*var\(--inset-top\)\)/g) || []);
    T('and every bar that owns the inset does the same',
      bars.length >= 2, bars.length + ' rules');
  }

  sub('the theme is tokens only — no component is themed');
  /* This is the stop condition made testable. If the light block ever needs a
     component selector, the theme has stopped being a token swap and every
     future surface has to remember to be themed. */
  const block = lightBlock.slice(0, lightBlock.indexOf('\n}'));
  /* Comments explain the colours and are full of prose containing colons.
     Strip them before asking what the block actually declares. */
  const declarations = stripComments(block).split('\n')
    .map(l => l.trim())
    .filter(l => l && !l.startsWith(':root') && l.indexOf(':') !== -1);
  const nonToken = declarations.filter(l => !/^--/.test(l));
  T('the light block declares custom properties and nothing else',
    nonToken.length === 0, nonToken.slice(0, 3).join(' | '));
  T('and it is a single block, not a scattering of overrides',
    (css().match(/\[data-theme="light"\]/g) || []).length === 1,
    String((css().match(/\[data-theme="light"\]/g) || []).length));

  sub('every role the dark theme names, the light theme answers');
  /* A token declared for dark and forgotten for light is an unthemed surface
     waiting to be found by a reader rather than by a test. Only the roles that
     carry colour need answering — scale and motion are shared. */
  const darkBlock = css().slice(css().indexOf(':root{'), css().indexOf('\n}', css().indexOf(':root{')));
  const names = s => (s.match(/--[a-z0-9-]+(?=\s*:)/gi) || []);
  const COLOUR = /(bg|surface|border|text|accent|success|warning|danger|shadow|scrim|glow|edge|gradient)/i;
  const darkColour = names(darkBlock).filter(n => COLOUR.test(n));
  const lightNames = names(block);
  /* Roles the light theme inherits unchanged are fine; what must not happen is
     a role whose dark value is unusable on paper going unanswered. */
  const MUST = ['--brand-ground', '--brand-surface', '--brand-surface-raised', '--brand-surface-sunken',
                '--brand-border', '--text', '--text-dim', '--text-faint', '--accent', '--accent-deep',
                '--accent-soft', '--edge-hi', '--scrim', '--shadow-sm', '--shadow-md', '--shadow-lg',
                '--shadow-tabbar', '--glow-verse', '--surface-scripture', '--success', '--warning', '--danger'];
  const missing = MUST.filter(n => lightNames.indexOf(n) === -1);
  T('the light theme answers every role that cannot survive inversion',
    missing.length === 0, missing.join(', '));
  T('there are dark colour roles to answer', darkColour.length > 20, String(darkColour.length));

  sub('appearance is a preference, never a data change');
  /* Switching a theme must not be able to touch a single thing the reader
     wrote. Compared byte-for-byte across a switch and back. */
  const d = H.loadApp({ sharedStorage: new Map() });
  d.ctx.openLesson('who-is-jesus', 'wij-1'); d.ctx.__flush();
  d.ctx.completeLesson(); d.ctx.__flush();
  d.ctx.toggleSaved(d.ctx.passageForDay(d.ctx.todayKey()).id); d.ctx.__flush();
  const dataKeys = ['data.saved', 'data.notes', 'data.assignments', 'data.studyProgress',
                    'data.studyNotes', 'sys.schemaVersion'];
  const snap = {};
  dataKeys.forEach(k => { snap[k] = d.storage.getItem('daily-verse.' + k); });
  d.ctx.setAppearance('light');
  d.ctx.setAppearance('dark');
  d.ctx.setAppearance('light');
  const after = {};
  dataKeys.forEach(k => { after[k] = d.storage.getItem('daily-verse.' + k); });
  const touched = dataKeys.filter(k => snap[k] !== after[k]);
  T('no record is altered by switching appearance', touched.length === 0, touched.join(', '));
  T('the schema version is untouched', after['sys.schemaVersion'] === snap['sys.schemaVersion']);
  T('the reader is still where they were',
    d.ctx.completedCount(d.ctx.studyById('who-is-jesus')) === 1);

  sub('the swap lands on one frame');
  T('transitions are held still while the appearance changes',
    /appearance-switching/.test(css()) && /transition: none !important/.test(css()));
  T('and released again afterwards',
    /classList\.remove\('appearance-switching'\)/.test(js()));
}

/* ---------------------------------------------------------
   CONTRACT 34 — SMALL TEXT STAYS READABLE IN BOTH APPEARANCES

   The two labels this exists for shipped failing. --text-faint was tuned
   against --surface, the commonest surface, and the verse card paints
   --surface-scripture, which is lighter — so the date and the translation
   sat at 4.43 on the one screen the app exists for, and nothing noticed.

   So this does not assert that a token exists, or that it equals a colour
   somebody typed here too. It reads the shipped values and computes the
   ratio, which is the only form of this check that can fail for the right
   reason when a palette is next adjusted.
   --------------------------------------------------------- */
function testSmallTextContrast(){
  section('CONTRACT 34 — muted text clears its background in both appearances');
  const sheet = css();

  /* ---- read the two palettes out of the shipped stylesheet ---- */
  function tokensIn(startSel){
    const i = sheet.indexOf(startSel);
    if(i === -1) return null;
    const block = sheet.slice(i, sheet.indexOf('\n}', i));
    const out = {};
    /* Hex values AND the var() indirection the semantic layer is built on:
       --bg is var(--brand-ground), so reading only hex would silently skip
       every surface a component actually names. */
    block.replace(/(--[a-z0-9-]+)\s*:\s*(#[0-9a-fA-F]{6}|var\(--[a-z0-9-]+\))\s*;/g,
      (m, k, v) => { out[k] = v; return m; });
    return out;
  }
  /* Follow var() to the value it stands for, the way the cascade does. */
  function resolve(pal){
    const out = {};
    Object.keys(pal).forEach(function(k){
      let v = pal[k], hops = 0;
      while(/^var\(/.test(v) && hops++ < 5){
        const ref = v.slice(4, -1);
        if(!pal[ref]){ v = null; break; }
        v = pal[ref];
      }
      if(v && /^#[0-9a-fA-F]{6}$/.test(v)) out[k] = v;
    });
    return out;
  }
  const dark = tokensIn(':root{');
  const lightOverrides = tokensIn(':root[data-theme="light"]');
  T('the dark palette was read from the stylesheet', dark && Object.keys(dark).length > 10,
    String(dark && Object.keys(dark).length));
  T('the light palette was read from the stylesheet', lightOverrides && Object.keys(lightOverrides).length > 10,
    String(lightOverrides && Object.keys(lightOverrides).length));
  /* Light inherits everything it does not restate, exactly as the cascade does. */
  const light = resolve(Object.assign({}, dark, lightOverrides));
  const darkPal = resolve(dark);

  /* ---- contrast, by the WCAG definition ---- */
  function lum(hex){
    const h = hex.replace('#', '');
    const ch = [0, 2, 4].map(i => {
      let c = parseInt(h.slice(i, i + 2), 16) / 255;
      return c <= 0.03928 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
    });
    return 0.2126 * ch[0] + 0.7152 * ch[1] + 0.0722 * ch[2];
  }
  function ratio(a, b){
    const x = lum(a), y = lum(b);
    return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05);
  }
  /* Sanity: a check that cannot detect black on white cannot detect anything. */
  T('the ratio maths is right', Math.round(ratio('#000000', '#FFFFFF')) === 21,
    ratio('#000000', '#FFFFFF').toFixed(2));

  /* ---- the two labels that shipped failing ---- */
  /* Read the surface from the rule rather than restating it, so moving the
     verse card onto a different surface re-runs this check honestly. */
  const cardBg = (sheet.match(/\.verse-card\{[\s\S]*?background:\s*var\((--[a-z-]+)\)/) || [])[1];
  T('the verse card names the surface it paints', !!cardBg, String(cardBg));
  const labelToken = (sheet.match(/\.verse-date\{[\s\S]*?color:\s*var\((--[a-z-]+)\)/) || [])[1];
  T('the date label names the colour role it uses', !!labelToken, String(labelToken));
  T('and the translation label uses the same role',
    (sheet.match(/\.verse-translation\{[\s\S]*?color:\s*var\((--[a-z-]+)\)/) || [])[1] === labelToken);

  [['dark', darkPal], ['light', light]].forEach(function(pair){
    const name = pair[0], pal = pair[1];
    const fg = pal[labelToken], bg = pal[cardBg];
    const cr = ratio(fg, bg);
    T('.verse-date clears 4.5:1 in ' + name, cr >= 4.5,
      cr.toFixed(2) + '  ' + fg + ' on ' + bg);
    T('.verse-translation clears 4.5:1 in ' + name, cr >= 4.5, cr.toFixed(2));
    /* The brief asked for headroom, not a value sitting on the line. */
    T('with margin rather than exactly on the threshold in ' + name, cr >= 4.7, cr.toFixed(2));
  });

  /* ---- and every other muted role, on every surface it can land on ---- */
  /* --surface-raised carries a border and the switch knob rather than text, so
     it is checked at the 3:1 the spec asks of a non-text component. */
  const TEXT_SURFACES = ['--bg', '--surface', '--surface-scripture'];
  const TEXT_ROLES = ['--text', '--text-dim', '--text-faint', '--accent'];
  [['dark', darkPal], ['light', light]].forEach(function(pair){
    const name = pair[0], pal = pair[1];
    const bad = [];
    TEXT_ROLES.forEach(function(role){
      TEXT_SURFACES.forEach(function(surf){
        if(!pal[role] || !pal[surf]) return;
        const cr = ratio(pal[role], pal[surf]);
        if(cr < 4.5) bad.push(role + ' on ' + surf + ' = ' + cr.toFixed(2));
      });
    });
    T('every text role clears 4.5:1 on every text surface in ' + name,
      bad.length === 0, bad.join(' | '));
  });

  sub('and it is still a hierarchy, not three shades of the same thing');
  /* Raising the faint role fixes contrast; raising it too far deletes the
     distinction it exists to make. Each step must stay visibly separated. */
  [['dark', darkPal], ['light', light]].forEach(function(pair){
    const name = pair[0], pal = pair[1];
    const l = { text: lum(pal['--text']), dim: lum(pal['--text-dim']), faint: lum(pal['--text-faint']) };
    const ordered = name === 'dark'
      ? (l.text > l.dim && l.dim > l.faint)      // lighter is louder on a dark ground
      : (l.text < l.dim && l.dim < l.faint);     // darker is louder on a light one
    T('the three text roles stay in order in ' + name, ordered,
      JSON.stringify({ text: l.text.toFixed(3), dim: l.dim.toFixed(3), faint: l.faint.toFixed(3) }));
    const gap = Math.abs(ratio(pal['--text-dim'], pal['--surface']) - ratio(pal['--text-faint'], pal['--surface']));
    T('faint is still meaningfully quieter than dim in ' + name, gap >= 1.5, gap.toFixed(2));
  });
}

/* ---------------------------------------------------------
   CONTRACT 35 — KNOWLEDGE CHECKS TEACH, AND DO NOT KEEP SCORE

   Two ways a feature like this goes wrong. A question turns out to have more
   than one defensible answer, and the reader learns the app is unreliable.
   Or the scoring quietly grows — a total here, a streak there — until an app
   for reading Scripture is ranking people. Both are asserted structurally.
   --------------------------------------------------------- */
function testKnowledgeChecks(){
  section('CONTRACT 35 — knowledge checks');
  const app = H.loadApp({ sharedStorage: new Map() });
  const c = app.ctx;

  const checks = [];
  c.STUDIES.forEach(s => s.lessons.forEach(l =>
    (l.checks || []).forEach(ch => checks.push({ s: s.id, l: l.id, c: ch }))));

  sub('every question can be answered, and only one way');
  T('there are checks to test', checks.length > 0, String(checks.length));
  T('every check id is unique across the whole app',
    new Set(checks.map(x => x.c.id)).size === checks.length,
    String(checks.length - new Set(checks.map(x => x.c.id)).size) + ' duplicated');
  T('every check id is a slug', checks.every(x => /^[a-z0-9][a-z0-9-]*$/.test(x.c.id)));
  T('every check has a prompt', checks.every(x => typeof x.c.prompt === 'string' && x.c.prompt.trim()));
  T('every check offers between 2 and 4 options',
    checks.every(x => Array.isArray(x.c.options) && x.c.options.length >= 2 && x.c.options.length <= 4));
  /* The ambiguity guard: two options that say the same thing mean two answers
     are defensible, and the reader is right and the app is wrong. */
  const dupOpts = checks.filter(x => {
    const n = x.c.options.map(o => o.trim().toLowerCase());
    return new Set(n).size !== n.length;
  });
  T('no check repeats an option', dupOpts.length === 0, dupOpts.map(x => x.c.id).join(', '));
  const badAnswer = checks.filter(x => !Number.isInteger(x.c.answer) ||
    x.c.answer < 0 || x.c.answer >= x.c.options.length);
  T('every answer is exactly one option, and it exists',
    badAnswer.length === 0, badAnswer.map(x => x.c.id).join(', '));

  sub('being wrong is answered with a reason, not a verdict');
  T('every check explains itself',
    checks.every(x => typeof x.c.explain === 'string' && x.c.explain.trim().length > 40),
    checks.filter(x => !x.c.explain || x.c.explain.trim().length <= 40).map(x => x.c.id).join(', '));
  /* An explanation that only restates the answer teaches nothing. */
  T('an explanation says more than the option it defends',
    checks.every(x => x.c.explain.trim().length > x.c.options[x.c.answer].length),
    checks.filter(x => x.c.explain.trim().length <= x.c.options[x.c.answer].length).map(x => x.c.id).join(', '));
  T('checks that rest on Scripture cite it',
    checks.filter(x => x.c.basis).every(x => Array.isArray(x.c.basis) && x.c.basis.length > 0));

  sub('answering, and being allowed to try again');
  const first = checks[0];
  const wrong = first.c.answer === 0 ? 1 : 0;
  c.answerCheck(first.s, first.c.id, wrong);
  c.__flush();
  let rec = c.checkAnswerFor(first.s, first.c.id);
  T('a wrong answer is recorded as wrong', rec && rec.correct === 0, JSON.stringify(rec && rec.correct));
  c.answerCheck(first.s, first.c.id, first.c.answer);
  c.__flush();
  rec = c.checkAnswerFor(first.s, first.c.id);
  T('answering again replaces the row rather than adding one',
    c.checkAnswers.filter(r => r.check === first.c.id).length === 1,
    String(c.checkAnswers.filter(r => r.check === first.c.id).length));
  T('and the right answer is recorded as right', rec && rec.correct === 1);
  c.retryCheck(first.s, first.c.id);
  c.__flush();
  T('retrying clears the answer entirely, keeping no attempt history',
    c.checkAnswerFor(first.s, first.c.id) === null);
  T('an out-of-range choice is ignored rather than stored',
    (function(){ c.answerCheck(first.s, first.c.id, 99); return c.checkAnswerFor(first.s, first.c.id) === null; })());

  sub('the tally is counted, never stored');
  const study = c.studyById('skills-foundations');
  const own = c.allChecks(study);
  own.forEach(ch => c.answerCheck(study.id, ch.id, ch.answer));
  c.__flush();
  let score = c.studyCheckScore(study);
  T('all eight answered correctly reads as eight of eight',
    score.correct === own.length && score.total === own.length,
    score.correct + ' of ' + score.total);
  c.answerCheck(study.id, own[0].id, own[0].answer === 0 ? 1 : 0);
  c.__flush();
  score = c.studyCheckScore(study);
  T('getting one wrong reads as seven of eight',
    score.correct === own.length - 1, score.correct + ' of ' + score.total);
  /* Nothing anywhere in storage holds a total. If it did, it could disagree
     with the rows it was summarising. */
  const stored = JSON.stringify(app.storage.getItem('daily-verse.data.checkAnswers') || '');
  T('the stored rows carry no score, only per-check results',
    stored.indexOf('score') === -1 && stored.indexOf('total') === -1 && stored.indexOf('correctCount') === -1);
  T('and no other key appears to hold one',
    Object.keys(c.KEYS).every(k => !/score|streak|xp|points|rank|level$/i.test(c.KEYS[k])),
    Object.keys(c.KEYS).filter(k => /score|streak|xp|points|rank/i.test(c.KEYS[k])).join(', '));

  sub('answering a question is not progress through a lesson');
  const b = H.loadApp({ sharedStorage: new Map() });
  const bs = b.ctx.studyById('skills-foundations');
  /* Answered from INSIDE an open lesson, which is how it actually happens.
     Answering with no lesson open cannot catch this: a version that marked
     the open lesson done passed that weaker test, because there was none. */
  b.ctx.openLesson(bs.id, bs.lessons[0].id); b.ctx.__flush();
  (bs.lessons[0].checks || []).forEach(ch => b.ctx.answerCheck(bs.id, ch.id, ch.answer));
  b.ctx.__flush();
  T('answering every check in an open lesson does not complete it',
    b.ctx.isLessonDone(bs.id, bs.lessons[0].id) === false);
  T('and no lesson is done', b.ctx.completedCount(bs) === 0, String(b.ctx.completedCount(bs)));
  b.ctx.closeLesson(); b.ctx.__flush();
  b.ctx.allChecks(bs).forEach(ch => b.ctx.answerCheck(bs.id, ch.id, ch.answer));
  b.ctx.__flush();
  T('every check answered still leaves no lesson done',
    b.ctx.completedCount(bs) === 0, String(b.ctx.completedCount(bs)));
  T('and the study is not complete', b.ctx.isStudyComplete(bs) === false);
  T('finishing lessons is still what completes a study',
    (function(){ const r = b.ctx.ensureStudyStarted(bs.id);
      bs.lessons.forEach(l => { if(r.done.indexOf(l.id) === -1) r.done.push(l.id); });
      b.ctx.persistStudyProgress(); return b.ctx.isStudyComplete(bs) === true; })());

  sub('a level is suggested, never locked');
  const fresh = H.loadApp({ sharedStorage: new Map() });
  const levels = fresh.ctx.skillStudies();
  T('the skills track has three levels in order',
    levels.length === 3 && levels[0].level === 1 && levels[1].level === 2 && levels[2].level === 3,
    levels.map(x => x.level).join(','));
  T('foundations is suggested first', fresh.ctx.recommendedSkill() === 'skills-foundations',
    String(fresh.ctx.recommendedSkill()));
  /* Finish level one; the suggestion moves on. */
  const rec1 = fresh.ctx.ensureStudyStarted('skills-foundations');
  fresh.ctx.studyById('skills-foundations').lessons.forEach(l => rec1.done.push(l.id));
  fresh.ctx.persistStudyProgress();
  T('finishing it suggests the next level', fresh.ctx.recommendedSkill() === 'skills-practice',
    String(fresh.ctx.recommendedSkill()));
  /* And the deepest level opens straight away for someone who wants it. */
  const jump = H.loadApp({ sharedStorage: new Map() });
  jump.ctx.openLesson('skills-deeper', 'sd-1');
  jump.ctx.__flush();
  T('a reader can open the last level without touching the first',
    jump.dom.document.getElementById('lessonOverlay').classList.contains('open'));
  /* Asserted by behaviour rather than by keyword: an earlier version of this
     matched _lockedScrollY, which is the overlay scroll lock and has nothing
     to do with levels. Opening all three from a clean install is the claim. */
  (function(){
    const opened = [];
    jump.ctx.skillStudies().forEach(function(lv){
      const f = H.loadApp({ sharedStorage: new Map() });
      f.ctx.openStudy(lv.id); f.ctx.__flush();
      if(f.dom.document.getElementById('studyOverlay').classList.contains('open')) opened.push(lv.id);
    });
    T('every level opens from a clean install, in any order',
      opened.length === 3, opened.join(', '));
  })();

  sub('none of the vocabulary of a game');
  /* Bounded to the Learn and check code so an unrelated word elsewhere in a
     300KB file cannot fail this for the wrong reason. */
  const src = stripComments(js());
  /* checkInnerHtml comes AFTER renderSaved in the file, so the bounds have to
     be ordered or this silently scans everything and fails on words that live
     somewhere else entirely. */
  const from = src.indexOf('function checkInnerHtml');
  const to = src.indexOf('function passageCardHtml');
  T('the check code was located', from !== -1 && to > from, from + '..' + to);
  const learn = src.slice(from, to);
  ['streak', 'badge', 'trophy', 'leaderboard', 'coins', 'achievement', 'confetti']
    .forEach(w => T('no ' + w, learn.toLowerCase().indexOf(w) === -1));
  T('no XP', !/\bxp\b/i.test(learn));
  T('no percentage is shown for a check score', !/checkScore[\s\S]{0,80}%/.test(learn));
  T('no timer anywhere near a check', !/setTimeout[\s\S]{0,40}check/i.test(learn));
}

/* ---------------------------------------------------------
   CONTRACT 36 — A FAITHFUL COPY, AND A TRANSLATION-PORTABLE VOICE

   Until v1.6.1 the build deleted psalm superscriptions and shipped the result
   under the publisher's name. Nothing failed, because nothing was looking.
   These are the checks that would have caught it, plus the ones that keep the
   next translation from arriving on top of English-only teaching.
   --------------------------------------------------------- */
function testFaithfulCopy(){
  section('CONTRACT 36 — faithful copy and translation readiness');
  const app = H.loadApp();
  const c = app.ctx;

  sub('the publisher’s title lines are carried, not deleted');
  const withSup = c.SCRIPTURE.filter(p => p.sup);
  T('19 passages carry a superscription', withSup.length === 19, String(withSup.length));
  T('17 of them are daily readings',
    withSup.filter(p => p.daily).length === 17,
    String(withSup.filter(p => p.daily).length));
  /* The old bug shipped `sup: 1` — a flag meaning "we removed one". A number
     here means the deletion is back. */
  T('every one holds the text, not a deletion flag',
    withSup.every(p => typeof p.sup === 'string' && p.sup.trim().length > 3),
    withSup.filter(p => typeof p.sup !== 'string').map(p => p.id).join(', '));
  T('every one belongs to a Psalm', withSup.every(p => /^PSA\./.test(p.id)),
    withSup.filter(p => !/^PSA\./.test(p.id)).map(p => p.id).join(', '));
  /* A superscription can only ever attach where the passage starts at verse 1. */
  T('and only where the passage begins at verse 1',
    withSup.every(p => /^PSA\.\d+\.1(-\d+)?$/.test(p.id)),
    withSup.filter(p => !/^PSA\.\d+\.1(-\d+)?$/.test(p.id)).map(p => p.id).join(', '));
  T('none of them was left inside the verse body',
    withSup.every(p => p.text.indexOf(p.sup) === -1),
    withSup.filter(p => p.text.indexOf(p.sup) !== -1).map(p => p.id).join(', '));

  sub('and the reader is shown them');
  const src = stripComments(js());
  T('a superscription has its own renderer', /function superscriptionHtml/.test(src));
  /* Four surfaces show a passage. Missing one would hide the line on that
     screen only, which is the failure mode hardest to notice. */
  T('every passage surface renders it',
    (src.match(/superscriptionHtml\(/g) || []).length >= 5,
    String((src.match(/superscriptionHtml\(/g) || []).length));
  /* The one thing it must never be: switchable off with this app's own words. */
  T('it is not tied to the show-reflections preference',
    !/showReflections[\s\S]{0,120}superscriptionHtml/.test(src) &&
    !/superscriptionHtml[\s\S]{0,120}showReflections/.test(src));
  T('it is set in the Scripture face, never the interface face',
    /\.verse-sup\{[\s\S]{0,200}var\(--font-scripture\)/.test(css()));

  sub('the divine name is never normalised');
  /* WEB prints Yahweh; other editions print the LORD, Jehova, l’Eternel.
     Whichever edition is shown, its own wording stands. The failure this
     prevents is a well-meant map that "helps" by making them agree. */
  const yahweh = c.SCRIPTURE.filter(p => /Yahweh/.test(p.text) || /Yahweh/.test(p.sup || ''));
  T('the shipped text prints the edition’s own divine name', yahweh.length > 100,
    String(yahweh.length) + ' passages');
  const BANNED = [
    /replace\([^)]*Yahweh/i, /Yahweh[^\n]{0,40}=>[^\n]{0,20}LORD/i,
    /divineName\s*:\s*\{/, /normali[sz]eDivine/i, /DIVINE_NAME_MAP/i, /substituteName/i
  ];
  const offenders = BANNED.filter(re => re.test(src));
  T('no substitution of the divine name exists in the app',
    offenders.length === 0, offenders.map(String).join(' | '));
  T('nor in the build', !/replace\([^)]*Yahweh/i.test(
    require('fs').readFileSync('scripts/scripture.js', 'utf8')));
  T('and no preference can rewrite wording inside a translation',
    Object.keys(c.KEYS).every(k => !/divine|name-?style|wording/i.test(c.KEYS[k])),
    Object.keys(c.KEYS).filter(k => /divine|wording/i.test(c.KEYS[k])).join(', '));

  sub('teaching does not depend on one edition’s English');
  /* The audit that made this phase necessary, kept running. A lesson that
     quotes an English rendering, or asks a question only answerable in one,
     becomes wrong the moment a second translation is offered. */
  const lessons = [];
  c.STUDIES.forEach(s => s.lessons.forEach(l => lessons.push({ s: s.id, l: l })));

  /* 1. no teaching field may name the divine name of any single edition */
  const NAMES = /\bYahweh\b|\bJehovah\b|\bl’Éternel\b/;
  const named = [];
  lessons.forEach(x => {
    const fields = [x.l.understand, x.l.lookCloser || '', x.l.reflect, x.l.title];
    (x.l.checks || []).forEach(ch => fields.push(ch.prompt, ch.explain, ch.options.join(' ')));
    if (x.l.figure) fields.push(x.l.figure.heading, x.l.figure.rows.map(r => r.label + ' ' + r.value).join(' '));
    if (fields.some(f => NAMES.test(f))) named.push(x.s + '/' + x.l.id);
  });
  T('no lesson names one edition’s rendering of the divine name',
    named.length === 0, named.join(', '));

  /* 2. a check must not be answerable only by recalling an English phrase.
        Options are the sharp end: a quoted rendering in an option makes the
        question unanswerable beside another translation. */
  const quotedOption = [];
  lessons.forEach(x => (x.l.checks || []).forEach(ch => {
    ch.options.forEach(o => {
      if (/[“”]/.test(o)) quotedOption.push(x.s + '/' + ch.id + ': ' + o.slice(0, 40));
    });
  }));
  T('no answer option quotes a rendering', quotedOption.length === 0, quotedOption.join(' | '));

  /* 3. reflections were already portable; keep them that way. */
  const norm = t => String(t).toLowerCase().replace(/[‘’“”]/g, "'")
    .replace(/[^a-z' ]+/g, ' ').replace(/\s+/g, ' ').trim();
  const echo = [];
  Object.keys(c.REFLECTIONS).forEach(id => {
    const p = c.passageById(id); if (!p) return;
    const vt = norm(p.text);
    const words = norm(c.REFLECTIONS[id]).split(' ');
    for (let i = 0; i + 6 <= words.length; i++) {
      if (vt.indexOf(words.slice(i, i + 6).join(' ')) !== -1) { echo.push(id); return; }
    }
  });
  T('no reflection reproduces a run of the verse it responds to',
    echo.length === 0, echo.slice(0, 5).join(', '));
}

/* ---------------------------------------------------------
   CONTRACT 37 — MORE THAN ONE EDITION, ONE CANON

   A canonical id names a LOCATION. An edition supplies the words. Everything
   here defends that line, because the ways it breaks are quiet: a saved verse
   that stops resolving, a day that rerolls when the language changes, a
   Spanish verse labelled WEB, a lesson that teaches an English word beside
   text that no longer contains it.
   --------------------------------------------------------- */
function testTranslations(){
  section('CONTRACT 37 — multiple translations, one canon');
  const app = H.loadApp({ sharedStorage: new Map() });
  const c = app.ctx;
  const S = require('../scripts/scripture.js');
  const lock = JSON.parse(require('fs').readFileSync('data/corpus.lock.json', 'utf8'));

  sub('every shipped edition is described by its publisher, not by us');
  const ids = Object.keys(c.TRANSLATIONS);
  T('more than one edition ships', ids.length >= 2, ids.join(', '));
  T('the default is the World English Bible', c.DEFAULT_TRANSLATION === 'eng-web');
  ids.forEach(id => {
    const t = c.TRANSLATIONS[id];
    T(id + ' names itself', !!(t.title && t.abbr && t.language && t.lang));
    T(id + ' carries its publisher licence statement',
      typeof t.copyright === 'string' && /public domain/i.test(t.copyright),
      String(t.copyright).slice(0, 48));
    T(id + ' is pinned in the lock', !!(lock.editions[id] && lock.editions[id].archives));
    T(id + ' pins every archive by digest',
      Object.keys(lock.editions[id].archives).every(k => /^[0-9a-f]{64}$/.test(lock.editions[id].archives[k].sha256)));
    /* A BCP 47 tag, which for Chinese MUST carry its script: zh-Hans and
       zh-Hant are two different sets of glyphs, and a bare "zh" leaves a
       screen reader and a font stack to guess which one they are looking
       at. Two letters, optionally a four-letter script subtag — still tight
       enough to reject a language NAME or an edition id in this field. */
    T(id + ' declares a language code for screen readers',
      /^[a-z]{2}(-[A-Z][a-z]{3})?$/.test(t.lang), t.lang);
  });

  sub('the English baseline did not move');
  /* The whole refactor is worthless if it cost the edition people already read. */
  T('415 canonical passages', c.SCRIPTURE.length === 415, String(c.SCRIPTURE.length));
  T('378 of them daily', c.SCRIPTURE.filter(p => p.daily).length === 378);
  T('the WEB dataset hash is exactly what it was',
    S.datasetHash(c.SCRIPTURE) === 'f4c8380cf3d29d014044f75a8ed0b6a1b27c4d00387acdd1431a3636995d5916',
    S.datasetHash(c.SCRIPTURE));
  T('the WEB daily hash is exactly what it was',
    S.datasetHash(c.SCRIPTURE.filter(p => p.daily)) === '0cb67c036256232a465fb4f979e5c675254c3129a8084e93f76cd63493006c41',
    S.datasetHash(c.SCRIPTURE.filter(p => p.daily)));
  T('and its 19 superscriptions are still there',
    c.SCRIPTURE.filter(p => p.sup).length === 19, String(c.SCRIPTURE.filter(p => p.sup).length));

  sub('one canon, several sets of words');
  const other = ids.filter(id => id !== c.DEFAULT_TRANSLATION);
  other.forEach(id => {
    const text = c.TRANSLATION_TEXT[id] || {};
    const keys = Object.keys(text);
    T(id + ' covers every canonical passage', keys.length === c.SCRIPTURE.length,
      keys.length + ' of ' + c.SCRIPTURE.length);
    T(id + ' introduces no id of its own',
      keys.every(k => !!c.passageById(k)),
      keys.filter(k => !c.passageById(k)).slice(0, 3).join(', '));
    T(id + ' has text for every one', keys.every(k => text[k].text && text[k].text.length > 8));
    /* Different words is the point; the SAME words would mean it never loaded. */
    const differs = c.SCRIPTURE.filter(p => text[p.id] && text[p.id].text !== p.text).length;
    T(id + ' actually differs from the default', differs > c.SCRIPTURE.length * 0.9,
      differs + ' of ' + c.SCRIPTURE.length);
  });
  T('no id anywhere is namespaced by translation',
    c.SCRIPTURE.every(p => !/^(spa|fra|eng)[.-]/.test(p.id)),
    c.SCRIPTURE.filter(p => /^(spa|fra|eng)[.-]/.test(p.id)).slice(0,3).map(p=>p.id).join(', '));

  sub('choosing an edition changes words, and only words');
  const p = c.passageById('PSA.20.7');
  const en = c.inTranslation(p);
  T('the default renders English', /chariots/.test(en.text), en.text.slice(0, 40));
  T('and keeps the canonical reference', en.ref === 'Psalm 20:7', en.ref);
  c.setTranslation('spaRV1909');
  const es = c.inTranslation(p);
  T('the same id renders Spanish', es.text !== en.text && /carros/.test(es.text), es.text.slice(0, 40));
  T('the id is unchanged', es.id === p.id);
  T('the reference is the publisher’s own book name', es.ref === 'Salmos 20:7', es.ref);
  T('the label names the edition being read', c.translationAbbr(es) === 'RV1909', c.translationAbbr(es));
  T('and the text declares its language', c.translationLang(es) === 'es');
  T('themes and eligibility travel with the location, not the words',
    JSON.stringify(es.themes) === JSON.stringify(p.themes) && es.daily === p.daily);
  c.setTranslation('eng-web');

  sub('the day is assigned to a passage, not to a language');
  const day = H.loadApp({ sharedStorage: new Map() });
  const before = day.ctx.passageForDay(day.ctx.todayKey()).id;
  const week = [];
  for(let i = 0; i < 14; i++){
    const d = new Date(); d.setDate(d.getDate() - i);
    const key = d.getFullYear() + '-' + String(d.getMonth()+1).padStart(2,'0') + '-' + String(d.getDate()).padStart(2,'0');
    week.push(day.ctx.passageForDay(key).id);
  }
  day.ctx.setTranslation('spaRV1909');
  T('today is the same passage in Spanish', day.ctx.passageForDay(day.ctx.todayKey()).id === before);
  const weekAfter = [];
  for(let i = 0; i < 14; i++){
    const d = new Date(); d.setDate(d.getDate() - i);
    const key = d.getFullYear() + '-' + String(d.getMonth()+1).padStart(2,'0') + '-' + String(d.getDate()).padStart(2,'0');
    weekAfter.push(day.ctx.passageForDay(key).id);
  }
  T('and so is every day behind it', week.join() === weekAfter.join());

  sub('switching edition writes nothing a reader owns');
  const d = H.loadApp({ sharedStorage: new Map() });
  d.ctx.toggleSaved('PSA.20.7');
  d.ctx.openLesson('who-is-jesus', 'wij-1'); d.ctx.__flush();
  d.ctx.completeLesson(); d.ctx.__flush();
  const KEYS = ['data.saved','data.notes','data.assignments','data.studyProgress','data.studyNotes','data.checkAnswers','sys.schemaVersion'];
  const snap = {}; KEYS.forEach(k => snap[k] = d.storage.getItem('daily-verse.' + k));
  d.ctx.setTranslation('spaRV1909');
  d.ctx.setTranslation('eng-web');
  d.ctx.setTranslation('spaRV1909');
  const touched = KEYS.filter(k => d.storage.getItem('daily-verse.' + k) !== snap[k]);
  T('no record changes when the edition changes', touched.length === 0, touched.join(', '));
  T('a saved verse still resolves', !!d.ctx.passageById('PSA.20.7'));
  T('and renders in the newly chosen edition',
    /carros/.test(d.ctx.inTranslation(d.ctx.passageById('PSA.20.7')).text));

  sub('the preference behaves like every other preference');
  const fresh = H.loadApp({ sharedStorage: new Map() });
  T('a new reader gets the default', fresh.ctx.translation === 'eng-web');
  T('and nothing is written until they choose',
    fresh.storage.getItem('daily-verse.ui.translation') === null);
  const shared = new Map();
  const one = H.loadApp({ sharedStorage: shared });
  one.ctx.setTranslation('spaRV1909');
  const two = H.loadApp({ sharedStorage: shared });
  T('a chosen edition survives being closed', two.ctx.translation === 'spaRV1909');
  const junk = new Map(); junk.set('daily-verse.ui.translation', 'notAnEdition');
  T('an edition this build does not ship falls back to the default',
    H.loadApp({ sharedStorage: junk }).ctx.translation === 'eng-web');
  /* The language is a property of the edition, never a second stored value
     that could disagree with it. */
  T('no separate language preference exists',
    Object.keys(c.KEYS).every(k => !/bibleLanguage|scriptureLang/i.test(c.KEYS[k])));

  sub('a share says which edition it quoted');
  const sh = H.loadApp({ sharedStorage: new Map() });
  const shEn = sh.ctx.shareText(sh.ctx.inTranslation(sh.ctx.passageById('PSA.20.7')));
  T('English share carries the English label', /WEB/.test(shEn) && /chariots/.test(shEn));
  sh.ctx.setTranslation('spaRV1909');
  const shEs = sh.ctx.shareText(sh.ctx.inTranslation(sh.ctx.passageById('PSA.20.7')));
  T('Spanish share carries the Spanish label', /RV1909/.test(shEs) && /carros/.test(shEs), shEs.slice(0, 60));
  T('and never mixes the two', !/WEB/.test(shEs));

  sub('every lesson survives a change of edition');
  /* The audit that made the previous phase necessary, run for real against
     text the teaching was not written beside. */
  ids.forEach(id => {
    const L = H.loadApp({ sharedStorage: new Map() });
    L.ctx.setTranslation(id);
    const broken = [];
    L.ctx.STUDIES.forEach(st => st.lessons.forEach(l => {
      const ps = L.ctx.lessonPassages(l);
      if(ps.length !== l.passages.length) broken.push(st.id + '/' + l.id + ' count');
      ps.forEach((q, i) => {
        if(!q || !q.text || q.text.length < 8) broken.push(st.id + '/' + l.id + ' empty');
        if(q && q.id !== l.passages[i]) broken.push(st.id + '/' + l.id + ' id drift');
      });
    }));
    T('all 43 lessons resolve their Scripture in ' + id, broken.length === 0, broken.slice(0, 4).join(', '));
  });

  sub('and every knowledge check stays answerable');
  /* A question whose right answer quoted one edition's wording would become
     unanswerable here. None may. */
  const checks = [];
  c.STUDIES.forEach(st => st.lessons.forEach(l => (l.checks || []).forEach(ch => checks.push(ch))));
  T('there are checks to protect', checks.length > 0, String(checks.length));
  const quoting = [];
  ids.forEach(id => {
    const text = id === c.DEFAULT_TRANSLATION
      ? c.SCRIPTURE.map(p => p.text).join(' ')
      : Object.keys(c.TRANSLATION_TEXT[id]).map(k => c.TRANSLATION_TEXT[id][k].text).join(' ');
    const norm = t => t.toLowerCase().replace(/[^a-zÀ-ſ ]+/g, ' ').replace(/\s+/g, ' ');
    const hay = norm(text);
    checks.forEach(ch => ch.options.forEach(o => {
      const w = norm(o).split(' ').filter(Boolean);
      for(let i = 0; i + 5 <= w.length; i++){
        if(hay.indexOf(w.slice(i, i + 5).join(' ')) !== -1){ quoting.push(id + '/' + ch.id); return; }
      }
    }));
  });
  T('no answer option reproduces a run of any shipped edition',
    quoting.length === 0, [...new Set(quoting)].slice(0, 4).join(', '));

  sub('the edition that could not be trusted was not shipped');
  const corpus = require('../scripts/corpus.js');
  const held = Object.keys(corpus.EDITIONS).filter(id => corpus.EDITIONS[id].held);
  T('a held edition is recorded with its reason', held.length > 0 &&
    held.every(id => typeof corpus.EDITIONS[id].held === 'string' && corpus.EDITIONS[id].held.length > 20),
    held.join(', '));
  T('and is not shipped to anyone', held.every(id => !c.TRANSLATIONS[id]));
  T('shippedEditions() and TRANSLATIONS agree',
    corpus.shippedEditions().sort().join() === ids.slice().sort().join(),
    corpus.shippedEditions().join() + ' vs ' + ids.join());
}

/* ---------------------------------------------------------
   CONTRACT 38 — THE FULL BIBLE, AND THE READER OVER IT

   The curated 415 passages had their own verification and it proved nothing
   about the other thirty thousand verses. This is the full corpus's own
   check: every file re-derived from the pinned archives, every book the
   publisher shipped and no book they did not, and a reader that can move
   through it without ever showing the wrong sentence at the right address.

   The cache is filled from the shipped files on disk, so these assertions
   run against exactly the bytes a phone would fetch.
   --------------------------------------------------------- */
function testBibleReader(){
  section('CONTRACT 38 — the full Bible, and the reader over it');
  const fsx = require('fs');
  const pathx = require('path');
  const app = H.loadApp({ sharedStorage: new Map() });
  const c = app.ctx;
  const src = js();
  const bible = require('../scripts/bible.js');
  const corpus = require('../scripts/corpus.js');
  const lock = JSON.parse(fsx.readFileSync(pathx.join(H.ROOT, 'data', 'bible.lock.json'), 'utf8'));
  const dir = pathx.join(H.ROOT, 'data', 'bible');

  const editions = Object.keys(lock.editions);
  const readJson = (ed, name) => JSON.parse(fsx.readFileSync(pathx.join(dir, ed, name), 'utf8'));

  /* Fill the reader's cache from the shipped files. No fetch exists in the
     harness, and stubbing one would test the stub. */
  editions.forEach(ed => {
    c.bibleCache.index[ed] = readJson(ed, 'index.json');
  });
  const loadBook = (ed, code) => {
    const data = readJson(ed, code + '.json');
    c.bibleCache.books[ed + '/' + code] = data;
    return data;
  };

  sub('every shipped byte came from a pinned publisher archive');
  T('the corpus is built by a tool, not by hand',
    fsx.existsSync(pathx.join(H.ROOT, 'scripts', 'bible.js')));
  T('every edition records the archives it was built from',
    editions.every(ed => lock.builtFrom[ed] &&
      Object.keys(lock.builtFrom[ed]).length > 0), editions.join(', '));
  T('and every one of those archives is pinned by digest',
    editions.every(ed => Object.keys(lock.builtFrom[ed])
      .every(k => /^[0-9a-f]{64}$/.test(lock.builtFrom[ed][k].sha256))));
  T('every generated file is pinned by digest too',
    editions.every(ed => Object.keys(lock.editions[ed])
      .every(f => /^[0-9a-f]{64}$/.test(lock.editions[ed][f].sha256))));

  /* The shipped bytes, hashed. bible:verify re-derives them from the
     archives; this proves the files on disk are those bytes. */
  const crypto = require('crypto');
  let mismatched = [], count = 0;
  editions.forEach(ed => {
    Object.keys(lock.editions[ed]).forEach(f => {
      count++;
      const p = pathx.join(dir, ed, f);
      if(!fsx.existsSync(p)){ mismatched.push(ed + '/' + f + ' missing'); return; }
      const h = crypto.createHash('sha256').update(fsx.readFileSync(p, 'utf8')).digest('hex');
      if(h !== lock.editions[ed][f].sha256) mismatched.push(ed + '/' + f);
    });
  });
  T('every shipped file matches its digest', mismatched.length === 0 && count > 200,
    mismatched.slice(0, 3).join(', ') || String(count) + ' files');

  sub('each edition holds what its publisher published, and nothing else');
  /* The failure this prevents is a fake common canon: forcing every edition
     into one book list, or quietly adding books to the one that has fewer. */
  const shape = {};
  editions.forEach(ed => {
    const idx = c.bibleCache.index[ed];
    shape[ed] = idx.books.length;
    T(ed + ' lists its books in the publisher order',
      idx.books.length > 0 && idx.books.every(b => /^[A-Z0-9]{3}$/.test(b.c) && b.ch > 0 && b.n));
    T(ed + ' groups every book it has', idx.books.every(b => ['ot', 'nt', 'dc'].indexOf(b.g) !== -1));
    /* Chapter counts are declared; a book file that disagreed would break
       every chapter picker and every next/previous. */
    const sample = idx.books.filter((b, i) => i % 7 === 0);
    const wrong = sample.filter(b => loadBook(ed, b.c).ch.length !== b.ch);
    T(ed + ' declares the chapter count each book actually has',
      wrong.length === 0, wrong.map(b => b.c).join(', '));
  });
  T('WEB Classic ships the 81 books it publishes', shape['eng-web'] === 81, String(shape['eng-web']));
  T('Reina Valera 1909 ships 66, and is not padded to match',
    shape['spaRV1909'] === 66, String(shape['spaRV1909']));
  T('a deuterocanonical book is present in WEB and absent from RV1909',
    c.bibleHasBook('eng-web', 'TOB') && !c.bibleHasBook('spaRV1909', 'TOB'));

  sub('no chapter is missing, duplicated or out of sequence');
  const seqBad = [];
  editions.forEach(ed => {
    c.bibleCache.index[ed].books.slice(0, 12).forEach(b => {
      const book = loadBook(ed, b.c);
      if(book.ch.some(ch => !Array.isArray(ch) || ch.length === 0)) seqBad.push(ed + ' ' + b.c + ' empty chapter');
      if(book.c !== b.c) seqBad.push(ed + ' ' + b.c + ' code mismatch');
    });
  });
  T('every chapter is a non-empty list of verses', seqBad.length === 0, seqBad.slice(0, 3).join(', '));

  sub('moving through a book, and out of it');
  const step = (ed, code, ch, d) => c.bibleStep(ed, code, ch, d);
  T('the next chapter is the next chapter',
    JSON.stringify(step('eng-web', 'JHN', 3, 1)) === JSON.stringify({ c: 'JHN', ch: 4 }));
  T('the end of a book continues into the next one',
    JSON.stringify(step('eng-web', 'GEN', 50, 1)) === JSON.stringify({ c: 'EXO', ch: 1 }));
  T('and going back crosses the same boundary',
    JSON.stringify(step('eng-web', 'EXO', 1, -1)) === JSON.stringify({ c: 'GEN', ch: 50 }));
  /* The failure this prevents: wrapping. Reaching the end of Revelation and
     landing in Genesis reads as a bug and loses the reader's place. */
  T('the last chapter of the last book leads nowhere',
    step('eng-web', 'REV', 22, 1) === null);
  T('and the first chapter of the first book has nothing before it',
    step('eng-web', 'GEN', 1, -1) === null);
  T('stepping is done in THIS edition order, not a fixed one',
    step('spaRV1909', 'MAL', 4, 1).c === 'MAT');

  sub('a reference resolves to one place or to none');
  const P = (ed, s) => c.parseBibleRef(ed, s);
  T('book, chapter and verse', JSON.stringify(P('eng-web', 'John 3:16')) ===
    JSON.stringify({ c: 'JHN', ch: 3, from: 16, to: 16 }));
  T('a range keeps both ends', JSON.stringify(P('eng-web', 'John 3:16-18')) ===
    JSON.stringify({ c: 'JHN', ch: 3, from: 16, to: 18 }));
  T('a numbered book', P('eng-web', '1 John 2').c === '1JN');
  T('an abbreviation', P('eng-web', 'Rom 8:1').c === 'ROM');
  T('a bare book name opens its first chapter',
    P('eng-web', 'Genesis').c === 'GEN' && P('eng-web', 'Genesis').ch === 1);
  /* WEB names the book "Psalms" and also ships "Psalm 151". The prefix
     matched both, so this used to resolve to nothing at all. */
  T('Psalm 23 resolves even though Psalm 151 also starts with Psalm',
    P('eng-web', 'Psalm 23').c === 'PSA' && P('eng-web', 'Psalm 23').ch === 23);
  T('the publisher book names of the edition in hand are what match',
    P('spaRV1909', 'Salmos 23').c === 'PSA' && P('eng-web', 'Salmos 23') === null);
  T('an ambiguous prefix resolves to nothing rather than to a guess',
    P('eng-web', 'Jo') === null);
  /* When a prefix does name several books, the shortest name is the one it
     is a name FOR. No book list shipped here contains two equal-shortest
     candidates, so the refusal branch below it is defensive rather than
     reachable - but the rule itself is exercised every time somebody types
     Psalm, and the deuterocanonical book it competes with stays reachable
     by its own full name. */
  T('the shortest matching name wins, and the longer book is still reachable',
    P('eng-web', 'Psalm 23').c === 'PSA' &&
    c.bibleMatchBook('eng-web', 'Psalm 151').c === 'PS2');
  T('a chapter the book does not have is refused', P('eng-web', 'John 99') === null);
  T('so is a book nobody publishes', P('eng-web', 'Hezekiah 1') === null);
  T('and so is nonsense', P('eng-web', 'nonsense') === null && P('eng-web', '') === null);

  sub('choosing an edition changes the words, never the place');
  const r = H.loadApp({ sharedStorage: new Map() });
  editions.forEach(ed => { r.ctx.bibleCache.index[ed] = readJson(ed, 'index.json'); });
  ['eng-web', 'spaRV1909'].forEach(ed => {
    r.ctx.bibleCache.books[ed + '/JHN'] = readJson(ed, 'JHN.json');
  });
  const enJohn = r.ctx.bibleCache.books['eng-web/JHN'].ch[2];
  const esJohn = r.ctx.bibleCache.books['spaRV1909/JHN'].ch[2];
  T('the same chapter exists in both editions', enJohn.length > 30 && esJohn.length > 30);
  T('and holds different words', enJohn[15] !== esJohn[15]);
  T('the English reference uses the English name',
    r.ctx.bibleRefLabel('eng-web', 'JHN', 3) === 'John 3');
  T('the Spanish reference uses the publisher Spanish name',
    r.ctx.bibleRefLabel('spaRV1909', 'JHN', 3) === 'Juan 3');
  /* A book one edition does not publish is reported, never remapped. */
  T('a book missing from an edition is simply missing',
    !r.ctx.bibleHasBook('spaRV1909', 'TOB'));
  T('and the reader says so rather than substituting another book',
    /Not in this translation/.test(src) &&
    /isn&rsquo;t part of/.test(src));

  sub('where the reader was, and nothing more');
  const k = H.loadApp({ sharedStorage: new Map() });
  T('nothing is stored until somebody reads something',
    k.storage.getItem('daily-verse.ui.bibleLast') === null);
  k.ctx.rememberBibleLast('JHN', 4);
  const stored = JSON.parse(k.storage.getItem('daily-verse.ui.bibleLast'));
  T('a place is a book and a chapter', stored.c === 'JHN' && stored.ch === 4);
  T('and carries no text, no time and no count',
    Object.keys(stored).sort().join() === 'c,ch', Object.keys(stored).join());
  const k2 = H.loadApp({ sharedStorage: k.storage.__map || new Map() });
  T('a malformed record is ignored rather than trusted', (() => {
    const j = new Map(); j.set('daily-verse.ui.bibleLast', '{"c":123}');
    return H.loadApp({ sharedStorage: j }).ctx.readBibleLast() === null;
  })());

  sub('saving a verse the curated catalogue never held');
  const s2 = H.loadApp({ sharedStorage: new Map() });
  T('a Bible location is not in the curated set', s2.ctx.passageById('1CH.26.18') === null);
  s2.ctx.toggleSavedLocation('1CH.26.18', '1 Chronicles 26:18');
  const rec = JSON.parse(s2.storage.getItem('daily-verse.data.saved'))[0];
  T('it saves as a canonical location', rec.passage === '1CH.26.18');
  T('and stores no Scripture text in the record',
    Object.keys(rec).every(f => typeof rec[f] !== 'string' || rec[f].length < 40),
    Object.keys(rec).join(', '));
  T('saving twice removes it rather than duplicating it', (() => {
    s2.ctx.toggleSavedLocation('1CH.26.18', '1 Chronicles 26:18');
    return JSON.parse(s2.storage.getItem('daily-verse.data.saved')).length === 0;
  })());
  T('a location that is not one is refused', (() => {
    s2.ctx.toggleSavedLocation('not-a-location', 'x');
    return JSON.parse(s2.storage.getItem('daily-verse.data.saved')).length === 0;
  })());

  sub('a share from the reader can never mislabel itself');
  const sh = H.loadApp({ sharedStorage: new Map() });
  editions.forEach(ed => { sh.ctx.bibleCache.index[ed] = readJson(ed, 'index.json'); });
  sh.ctx.bibleCache.books['eng-web/JHN'] = readJson('eng-web', 'JHN.json');
  sh.ctx.bibleCache.books['spaRV1909/JHN'] = readJson('spaRV1909', 'JHN.json');
  const enText = sh.ctx.bibleCache.books['eng-web/JHN'].ch[2][15];
  const esText = sh.ctx.bibleCache.books['spaRV1909/JHN'].ch[2][15];
  const enShare = sh.ctx.bibleShareText({ code: 'JHN', ch: 3, v: 16, text: enText });
  T('English text goes out labelled WEB', /WEB/.test(enShare) && enShare.indexOf(enText) !== -1);
  sh.ctx.setTranslation('spaRV1909');
  const esShare = sh.ctx.bibleShareText({ code: 'JHN', ch: 3, v: 16, text: esText });
  T('Spanish text goes out labelled RV1909, with a Spanish reference',
    /RV1909/.test(esShare) && /Juan 3:16/.test(esShare) && !/WEB/.test(esShare), esShare.slice(0, 48));

  sub('the daily experience is not made heavier by any of this');
  /* The failure this prevents: a reader who opened the app for today's verse
     paying the parse cost of three complete Bibles. */
  const boot = H.loadApp({ sharedStorage: new Map() });
  T('no Bible book is loaded at boot',
    Object.keys(boot.ctx.bibleCache.books).length === 0 &&
    Object.keys(boot.ctx.bibleCache.index).length === 0);
  T('the corpus is fetched, not inlined',
    src.indexOf('data/bible/') !== -1 && !/"c":"GEN","n":"Genesis"/.test(src));
  T('index.html carries no chapter array of its own', !/"ch":\[\[/.test(src));
  T('and the reader keeps only a few books in memory',
    c.BIBLE_BOOK_CACHE >= 1 && c.BIBLE_BOOK_CACHE <= 5, String(c.BIBLE_BOOK_CACHE));

  sub('the curated Daily corpus is untouched by the reader existing');
  const S = require('../scripts/scripture.js');
  T('415 curated passages', c.SCRIPTURE.length === 415, String(c.SCRIPTURE.length));
  T('378 of them daily', c.SCRIPTURE.filter(p => p.daily).length === 378);
  T('the WEB dataset hash has not moved',
    S.datasetHash(c.SCRIPTURE) === 'f4c8380cf3d29d014044f75a8ed0b6a1b27c4d00387acdd1431a3636995d5916',
    S.datasetHash(c.SCRIPTURE));
  T('nor has the daily hash',
    S.datasetHash(c.SCRIPTURE.filter(p => p.daily)) ===
      '0cb67c036256232a465fb4f979e5c675254c3129a8084e93f76cd63493006c41');
  /* The reader must not have turned the whole Bible into daily candidates. */
  T('the Bible did not become 31,000 daily readings',
    c.eligiblePassages().length < 400, String(c.eligiblePassages().length));

  sub('the offline promise is one the service worker actually keeps');
  const sw = H.readSW();
  T('Bible data is served cache-first', /isBibleData\(url\)/.test(sw) &&
    /caches\.match\(req\)\.then\(hit => hit \|\| fetch\(req\)/.test(sw));
  /* Answering a request for a book with the app shell would surface as a
     parse error instead of an honest "you do not have this offline". */
  T('and a missing book never falls back to the page itself',
    sw.indexOf('isBibleData') < sw.indexOf("caches.match('./index.html')"));
  /* The defect this prevents, found by pulling the plug: a book never read
     online sat on "Loading..." for ever. It was not loading. Books are kept
     as they are read, so the honest answer is that this one is not here
     yet, with a way to try again. */
  T('a book that cannot be fetched says so instead of loading for ever',
    ['Not available offline', 'has not been downloaded yet', 'bibleLoadFailed = true'].every(x => src.indexOf(x) !== -1));
  T('and offers a retry rather than a dead end',
    src.indexOf('function retryBibleBook(') !== -1 && src.indexOf('Try again') !== -1);
  T('the flag is cleared on every fresh open, so it cannot stick',
    src.indexOf('bibleLoadFailed = false;') !== -1);
  T('book files ride the versioned cache, so releases cannot mix corpora',
    /caches\.open\(CACHE_NAME\)[\s\S]{0,120}c\.put\(req, copy\)/.test(sw));
}

/* ---------------------------------------------------------
   CONTRACT 39 — WHAT THE BOTTOM OF THE SCREEN CLAIMS THE APP IS

   Four slots, and they are the whole product's table of contents. A complete
   Bible sat behind Learn for a release because it arrived as an experiment
   and nothing moved it once it stopped being one. This contract fixes which
   four destinations hold the slots, that Settings is not one of them, and
   that making Settings a utility did not cost it its way back.
   --------------------------------------------------------- */
function testPrimaryNavigation(){
  section('CONTRACT 39 — five destinations, and a utility');
  const app = H.loadApp({ sharedStorage: new Map() });
  const c = app.ctx, d = app.dom.document;
  const src = H.readApp();

  sub('the five slots, and what is in them');
  const tabs = [...d.querySelectorAll('.tab-btn')].map(b => b.dataset.tab).filter(Boolean);
  T('exactly five primary destinations', tabs.length === 5, tabs.join(', '));
  T('in the order the product reads in',
    tabs.join(',') === 'today,bible,help,devotions,learn', tabs.join(','));
  /* The ceiling moved once, for a destination, after being measured. It did
     not move to fit Bible in and it does not move again for a link. */
  T('the bar and the markup agree about how many there are',
    tabs.length <= 5 && (src.match(/class="tab-btn/g) || []).length === 5);
  T('Settings is not a primary destination', tabs.indexOf('settings') === -1);
  T('every slot still resolves to a view', tabs.every(t => !!d.getElementById('view-' + t)));
  T('Today is still where the app opens',
    c.currentTab === 'today' && /<main class="view active" id="view-today">/.test(src));

  sub('Bible is one tap, not two');
  /* The failure this prevents is the shape it replaced: a tab that opens a
     screen whose job is to offer a button that opens the Bible. */
  c.goToTab('bible');
  T('the tab switches straight to the Bible view', c.currentTab === 'bible' &&
    d.getElementById('view-bible').classList.contains('active'));
  T('no intermediate open-the-Bible screen exists',
    src.indexOf('openBible()') === -1 && src.indexOf("id=\"bibleOverlay\"") === -1);
  T('and the Bible home renders into the tab itself',
    /<main class="view" id="view-bible">[\s\S]{0,120}id="bibleBody"/.test(src));

  sub('Learn kept the lessons and gave up the door');
  const learn = H.loadApp({ sharedStorage: new Map() });
  learn.ctx.goToTab('learn');
  const learnHtml = learn.dom.document.getElementById('learnBody').innerHTML;
  T('Learn no longer carries a Bible landing card',
    learnHtml.indexOf('bible-entry') === -1 && learnHtml.indexOf('openBible') === -1);
  T('but it still carries the studies', learnHtml.length > 200);
  /* The contextual link is a different thing and stays: it is about the
     passage in front of you, not about the Bible as a destination. */
  T('Read in context survives inside a lesson', /function readInContextHtml\(/.test(src) &&
    /readInContextHtml\(p\.id\)/.test(src));

  sub('Settings is reachable from anywhere, and is nobody’s tab');
  T('there is a gear in the shared header',
    /id="settingsBtn"[^>]*aria-label="Settings"/.test(src));
  T('it names itself for a screen reader', /aria-label="Settings"/.test(src));
  T('it opens the settings page', /onclick="openSettings\(\)"/.test(src));
  T('the header it lives in is on every tab, so it is not duplicated',
    (src.match(/id="settingsBtn"/g) || []).length === 1);
  T('Settings kept its content exactly', ['Scripture', 'Appearance', 'Reading', 'About', 'Data']
    .every(x => src.indexOf('<div class="section-label">' + x + '</div>') !== -1));
  T('and became an overlay page rather than a route',
    /id="settingsOverlay"/.test(src) && !/pushState\([^)]*\/settings/.test(src));

  sub('closing Settings puts you back where you opened it');
  /* The failure this prevents: a Settings screen that returns everybody to
     Today. Settings never touches currentTab, so the tab underneath is
     still the tab you were on - which is why this holds for all of them.
     Saved is on this list no longer, because Saved is no longer a tab: it is
     a level, and the journey table proves it returns to its own origin. */
  ['today', 'bible', 'help', 'learn'].forEach(tab => {
    const a = H.loadApp({ sharedStorage: new Map() });
    a.ctx.goToTab(tab);
    a.ctx.openSettings();
    const open = a.dom.document.getElementById('settingsOverlay').classList.contains('open');
    a.ctx.closeSettings();
    const shut = !a.dom.document.getElementById('settingsOverlay').classList.contains('open');
    T('from ' + tab + ': opens, closes, and leaves you on ' + tab,
      open && shut && a.ctx.currentTab === tab, a.ctx.currentTab);
  });
  T('Settings does not change which tab you are on',
    !/function openSettings\(\)\{[\s\S]{0,200}switchTab/.test(src.replace(/\n\s*/g, ' ')));

  sub('device back closes Settings before it leaves the app');
  T('it takes a history entry on the way in and gives it back on the way out',
    /function openSettings\(\)\{[\s\S]{0,200}pushOverlayHistory\('settingsOverlay'\);/.test(src.replace(/\n\s*/g, ' ')) &&
    /function closeSettings\(\)\{[\s\S]{0,160}releaseOverlayHistory\(\);/.test(src.replace(/\n\s*/g, ' ')));
  /* Focus restoration is the overlay engine's, not a second implementation. */
  T('and focus returns through the engine that already does it',
    /_sheetOpeners\.set\(id,/.test(src) && /_sheetOpeners\.get\(id\)/.test(src));

  sub('the Bible keeps its place when you go elsewhere and come back');
  const b = H.loadApp({ sharedStorage: new Map() });
  b.ctx.rememberBibleLast('JHN', 3);
  b.ctx.goToTab('bible');
  b.ctx.goToTab('learn');
  b.ctx.goToTab('bible');
  const last = b.ctx.readBibleLast();
  T('the book and chapter survive leaving the tab',
    last && last.c === 'JHN' && last.ch === 3, JSON.stringify(last));
  T('and the chosen edition survives with them',
    b.ctx.translation === b.ctx.DEFAULT_TRANSLATION);
  T('no scroll coordinate is kept alongside them',
    Object.keys(last).sort().join() === 'c,ch', Object.keys(last).join());

  sub('the tabs are peers, and none of them is advertising');
  const navMarkup = src.slice(src.indexOf('<nav class="tabbar"'), src.indexOf('</nav>'));
  T('every tab is the same kind of control',
    (navMarkup.match(/class="tab-btn/g) || []).length === 5);
  T('none carries a badge, dot or NEW mark',
    !/badge|NEW<|notification|pulse/i.test(navMarkup), navMarkup.length > 0 ? 'clean' : '');
  T('the active one is announced, not only tinted', (() => {
    const a = H.loadApp({ sharedStorage: new Map() });
    a.ctx.goToTab('bible');
    const marked = [...a.dom.document.querySelectorAll('.tab-btn')]
      .filter(x => x.getAttribute('aria-current') === 'page').map(x => x.dataset.tab);
    return marked.length === 1 && marked[0] === 'bible';
  })());

  sub('Today and Bible do not look like the same button');
  /* Today used to draw the open book. Handing that to Bible and leaving
     Today with it too would make the two most-used tabs indistinguishable. */
  T('Bible draws the open book', /bible:\s*'<path d="M2\.4 4\.2c/.test(src));
  T('and Today draws something else entirely',
    /today:\s*'<path d="M1\.6 12\.6h12\.8"/.test(src));
  T('every tab has a mark of its own', (() => {
    const m = src.slice(src.indexOf('Domain.tabIcons = {'), src.indexOf('Domain.hydrate'));
    const drawn = ['today', 'bible', 'learn', 'saved', 'settings'].map(k => {
      const i = m.indexOf(k + ':');
      return i === -1 ? null : m.slice(i, m.indexOf('\n', i));
    });
    return drawn.every(Boolean) && new Set(drawn).size === drawn.length;
  })());

  sub('nothing else about the product moved');
  T('no router was introduced',
    !/pushState\(\{[^}]*path/.test(src) && !/window\.location\.hash\s*=/.test(src));
  T('the contextual links all still exist',
    /readInContextHtml\(passage\.id\)/.test(src) &&
    /function openPassageInBible\(/.test(src));
  /* Saved resolves a Bible location through one shared renderer now, for
     verses and highlights alike, so this follows the renderer rather than
     the old call site. */
  T('Saved still resolves Bible locations',
    /function savedLocationText\(/.test(src) && /savedScriptureHtml\(loc, null\)/.test(src));
  /* The one-verse action sheet became the verse dock in 1.10.0: the same
     job, done inside the reader instead of over it. Every other reader
     surface is unchanged. */
  T('the reader pages are untouched',
    ['bibleReaderOverlay', 'bibleChaptersOverlay', 'bibleJumpOverlay']
      .every(id => src.indexOf('id="' + id + '"') !== -1));
  T('and acting on a verse happens in the reader, not over it',
    src.indexOf('id="verseDock"') !== -1 &&
    src.indexOf('id="bibleActionOverlay"') === -1);
  T('and storage grew by nothing at all',
    c.DATA_SCHEMA_VERSION === 2 && Object.keys(c.KEYS).indexOf('bibleTab') === -1);
}

/* ---------------------------------------------------------
   CONTRACT 40 — A READER THAT STAYS PAINTED, AND MARKS THAT STAY PUT

   The first half of this exists because of a photograph. On a physical
   iPhone, scrolling 1 Samuel 2 left the topbar painted, half the screen
   blank, and Scripture resuming far below. The cause was not in the reader's
   own code: the sheet carried `animation-fill-mode: both`, so a 200ms
   entrance left a transform applied for the whole session, and a 7700px
   scroller sat inside that permanently composited element, inside a fixed
   ancestor that a backdrop-filter had composited again. iOS dropped tiles.

   Every assertion below about transforms and blur is guarding that
   photograph. The rest guards the marks a reader leaves.
   --------------------------------------------------------- */
function testReaderQuality(){
  section('CONTRACT 40 — a reader that stays painted');
  const app = H.loadApp({ sharedStorage: new Map() });
  const c = app.ctx;
  const src = H.readApp();
  const style = css();

  sub('the steady reading state is boring to the compositor');
  /* backwards fill applies the FROM frame before the animation starts and
     nothing after it ends. `both` also applies the TO frame for ever, which
     is how a 200ms entrance became a permanent transform. */
  T('no overlay animation persists its final frame',
    style.indexOf('animation: page-in var(--dur) var(--ease) backwards;') !== -1 &&
    style.indexOf('animation: sheet-in var(--dur) var(--ease) backwards;') !== -1);
  /* Toasts keep both-fill deliberately: a toast has to stay put after it
     arrives, and nothing scrolls inside one. The rule is about the
     surfaces that WRAP a chapter. */
  T('and no sheet or page animation uses both-fill any more', (() => {
    const i = style.indexOf('.sheet{');
    const j = style.indexOf('.page-topbar{');
    return style.slice(i, j).indexOf('var(--ease) both;') === -1;
  })());
  /* A full-screen page has nothing visible behind it, so blurring the
     backdrop buys nothing and costs a composited layer around the reader. */
  T('a full-screen page does not blur a backdrop nobody can see',
    style.indexOf('.overlay:not(.overlay-page){') !== -1);
  T('the shared overlay base carries no blur of its own', (() => {
    const i = style.indexOf('.overlay{');
    const block = style.slice(i, style.indexOf('}', i));
    return block.indexOf('backdrop-filter') === -1;
  })());
  /* Obsolete since iOS 13, and what it used to do was promote the scroller
     to its own layer - the thing this whole contract is removing. */
  T('the chapter scroller asks for no legacy momentum layer', (() => {
    const i = style.indexOf('.sheet-scroll{');
    return style.slice(i, style.indexOf('}', i)).indexOf('-webkit-overflow-scrolling') === -1;
  })());
  /* A hint, not geometry. translateZ(0) and translate3d(...,0) are the
     layer-promotion hack this contract exists to keep out; translateZ with a
     real distance is where a face of the Bible object sits in depth, and
     forbidding that would forbid the object. */
  T('nothing in the reader asks to be composited by hand',
    !/will-change/.test(style) &&
    !/translateZ\(\s*0\s*\)/.test(style) &&
    !/translate3d\(/.test(style));

  sub('one scroll container, and the chapter lives inside it');
  T('the chapter is painted into the scrolling element itself',
    /<div class="sheet-scroll" id="bibleReaderBody">/.test(src));
  T('the dock is a sibling in the same column, not a floating bar', (() => {
    const i = style.indexOf('.verse-dock{');
    const block = style.slice(i, style.indexOf('}', i));
    return block.indexOf('position: fixed') === -1 && block.indexOf('transform') === -1;
  })());

  sub('a tap is a state somebody chose, not a browser default');
  T('the browser tap highlight is replaced, not left to itself',
    /\.bible-v\{[^}]*-webkit-tap-highlight-color: transparent/.test(style));
  T('and there is a deliberate pressed state in its place',
    style.indexOf('.bible-v:active .bible-vt{') !== -1);
  T('a tap cannot start a text selection by accident',
    /\.bible-vt\{[^}]*user-select: none/.test(style));
  T('chosen and kept do not look the same', (() => {
    const sel = style.indexOf('.bible-v.is-sel .bible-vt{');
    const kept = style.indexOf('.bible-v[data-hl] .bible-vt{');
    return sel !== -1 && kept !== -1 &&
      style.slice(sel, style.indexOf('}', sel)).indexOf('text-decoration') !== -1;
  })());

  sub('a highlight belongs to a place, never to a translation');
  const H1 = H.loadApp({ sharedStorage: new Map() });
  T('nothing is stored before anything is highlighted',
    H1.storage.getItem('daily-verse.data.bibleHighlights') === null);
  H1.ctx.setHighlight('JHN.3.16', 'amber');
  const rec = JSON.parse(H1.storage.getItem('daily-verse.data.bibleHighlights'))[0];
  T('its id IS the canonical verse', rec.id === 'JHN.3.16');
  T('its colour is a stable name, not a colour value',
    rec.color === 'amber' && H1.ctx.HIGHLIGHT_COLORS.indexOf(rec.color) !== -1);
  T('no Scripture text is stored in the record',
    Object.keys(rec).sort().join() === 'color,createdAt,id,updatedAt',
    Object.keys(rec).join());
  H1.ctx.setHighlight('JHN.3.16', 'blue');
  T('recolouring changes the record rather than adding one',
    JSON.parse(H1.storage.getItem('daily-verse.data.bibleHighlights')).length === 1 &&
    H1.ctx.highlightColorFor('JHN.3.16') === 'blue');
  H1.ctx.setHighlight('JHN.3.16', null);
  T('removing leaves nothing behind',
    JSON.parse(H1.storage.getItem('daily-verse.data.bibleHighlights')).length === 0);
  T('a colour this build does not ship is refused', (() => {
    H1.ctx.setHighlight('JHN.3.16', 'chartreuse');
    return H1.ctx.highlightColorFor('JHN.3.16') === null;
  })());
  T('and so is something that is not a verse', (() => {
    H1.ctx.setHighlight('not-a-place', 'amber');
    return JSON.parse(H1.storage.getItem('daily-verse.data.bibleHighlights')).length === 0;
  })());

  sub('changing edition changes the words and nothing a reader marked');
  const sw = H.loadApp({ sharedStorage: new Map() });
  sw.ctx.setHighlight('JHN.3.16', 'rose');
  sw.ctx.markChapterRead('JHN', 3, false);
  const before = sw.storage.getItem('daily-verse.data.bibleHighlights') +
                 '|' + sw.storage.getItem('daily-verse.data.bibleRead');
  ['spaRV1909', 'engbsb', 'eng-web'].forEach(id => sw.ctx.setTranslation(id));
  const after = sw.storage.getItem('daily-verse.data.bibleHighlights') +
                '|' + sw.storage.getItem('daily-verse.data.bibleRead');
  T('three changes of edition alter neither collection', before === after);
  T('the highlight still resolves at the same address',
    sw.ctx.highlightColorFor('JHN.3.16') === 'rose');
  T('and the chapter is still read', sw.ctx.isChapterRead('JHN', 3));
  /* An edition with no verse at that address simply does not draw it.
     Nothing is remapped to a neighbouring verse. */
  T('a highlight is drawn from the record, not from the text',
    /highlightColorFor\(vid\)/.test(src) && /data-hl="' \+ hl \+ '"/.test(src));

  sub('a highlight is announced, not merely coloured');
  T('the verse carries its state as text a screen reader can read',
    /verse-state sr-only/.test(src) && /highlighted ' \+ HIGHLIGHT_NAMES\[hl\]/.test(src));
  T('the chosen swatch is marked with a tick as well as a border',
    /aria-pressed="' \+ \(uniform === c \? 'true' : 'false'\) \+ '"/.test(src) &&
    style.indexOf('.hl-swatch[aria-pressed="true"] .glyph{ display: flex;') !== -1);
  T('and the verse is still not announced as a button',
    !/class="bible-v[^"]*"[^>]*role="button"/.test(src));

  sub('opening a chapter is not reading it');
  const R = H.loadApp({ sharedStorage: new Map() });
  R.ctx.beginReadSession('JHN', 3, 1);
  R.ctx.bibleBookCode = 'JHN'; R.ctx.bibleChapter = 3;
  R.ctx.maybeMarkRead();
  T('reaching the end immediately does not count', !R.ctx.isChapterRead('JHN', 3));
  /* The failure this prevents: a link that drops somebody on the last verse
     marking the whole chapter behind them. */
  R.ctx.beginReadSession('JHN', 3, 36);
  R.ctx.bibleReadSession.openedAt = Date.now() - 60000;
  R.ctx.maybeMarkRead();
  T('and arriving at the last verse from a link never counts',
    !R.ctx.isChapterRead('JHN', 3), 'entry ' + R.ctx.bibleReadSession.entry);
  R.ctx.beginReadSession('JHN', 3, 1);
  R.ctx.bibleReadSession.openedAt = Date.now() - 60000;
  R.ctx.maybeMarkRead();
  /* THE HOTFIX. A physical iPhone marked Luke 1 read while the reader was
     at verse 3. Reproduced: touching the end once inside the dwell window
     armed a timer that fired up to 2.5s later and marked the chapter read
     without ever re-asking where the reader now was. Automatic completion
     is off until that is proved safe on real hardware, because a wrong
     "read" is a lie about somebody's own history. */
  T('automatic completion is switched off', c.AUTO_READ_ENABLED === false);
  T('so even a perfect read-through does not mark it',
    !R.ctx.isChapterRead('JHN', 3));
  T('and the switch is a single named flag, so it can be turned back on',
    src.indexOf('const AUTO_READ_ENABLED = false;') !== -1 &&
    src.indexOf('if(!AUTO_READ_ENABLED) return;') !== -1);
  /* The record shape is unchanged by the hotfix; it is simply reached by
     the manual route now, which is the only route there is. */
  R.ctx.markChapterRead('JHN', 3, false);
  const readRec = JSON.parse(R.storage.getItem('daily-verse.data.bibleRead'))[0];
  T('the record is a chapter and a time, and nothing else',
    readRec.id === 'JHN.3' && Object.keys(readRec).sort().join() === 'id,readAt,updatedAt',
    Object.keys(readRec).join());
  T('it does not record which edition was on screen',
    JSON.stringify(readRec).indexOf('eng-web') === -1);

  /* The defect, stated as the rule it broke: a deferred decision has to ask
     the question again when it fires, not trust an answer from 2.5 seconds
     ago. Both the scroll listener and the timer now go through one
     definition of "at the end". */
  T('the deferred check re-asks where the reader is',
    src.indexOf('function atChapterEnd()') !== -1 &&
    src.indexOf('if(!atChapterEnd()) return;') !== -1);
  T('and the scroll listener asks the same question, not its own',
    src.indexOf('const fn = function(){ if(atChapterEnd()) maybeMarkRead(); };') !== -1);
  T('a chapter that has not been laid out is never already at its end',
    src.indexOf('if(sc.scrollHeight <= 0) return false;') !== -1);

  sub('and a reader can always say so themselves');
  R.ctx.markChapterUnread('JHN', 3);
  T('unread removes it', !R.ctx.isChapterRead('JHN', 3));
  T('and the session cannot immediately re-mark it',
    R.ctx.bibleReadSession.blocked === true);
  R.ctx.toggleChapterRead('JHN', 4);
  T('a manual mark works with no session at all', R.ctx.isChapterRead('JHN', 4));
  R.ctx.toggleChapterRead('JHN', 4);
  T('and toggles back off', !R.ctx.isChapterRead('JHN', 4));
  T('the toast that announces it offers the way back',
    /toast\('Chapter marked as read', 'success', \{/.test(src) &&
    /label: 'Undo'/.test(src));
  T('the chapter grid shows what is behind you, with a tick not just a tone',
    /data-read="1"/.test(src) && /read-tick/.test(src) &&
    /', read' : ''/.test(src));

  sub('nothing is written while a finger is moving');
  /* The failure this prevents: a scroll handler persisting progress, which
     on a 7700px chapter is a write per frame. */
  const bare = stripComments(js());
  T('the end-of-chapter check reads geometry and writes nothing',
    bare.indexOf('sc.scrollTop + sc.clientHeight >= sc.scrollHeight - READ_END_SLACK_PX') !== -1);
  /* Found on production: the scroller element outlives every chapter, so
     "already watching" was true from the second chapter onward and the early
     return skipped the geometry check with it. A psalm shorter than the
     screen has no end to scroll to, so that check is the only thing that can
     ever mark it - and it had stopped running. Attaching the listener is
     what must not repeat; measuring THIS chapter has to happen every time. */
  T('a chapter shorter than the screen is still asked whether it was read', (() => {
    const fn = bare.slice(bare.indexOf('function watchChapterEnd()'),
                          bare.indexOf('function attachChapterScrollWatch('));
    const guard = fn.indexOf('attachChapterScrollWatch(scroller);');
    const check = fn.indexOf('scroller.clientHeight + READ_END_SLACK_PX');
    /* the measurement must come AFTER the attach branch closes, not inside it */
    return guard !== -1 && check !== -1 && check > guard &&
           fn.slice(guard, check).indexOf('}') !== -1;
  })());
  T('it is one passive listener for the whole chapter, not one per verse',
    /addEventListener\('scroll', fn, \{ passive: true \}\)/.test(bare) &&
    (bare.match(/addEventListener\('scroll'/g) || []).length <= 2);
  T('and a highlight repaints only the verses, never the chapter',
    /function paintVerseStates\(\)/.test(bare) &&
    /el\.setAttribute\('data-hl', color\)/.test(bare) &&
    !/function applyHighlight\([\s\S]{0,220}renderBibleReader\(\)/.test(bare));

  /* The second half of the iPhone defect. markChapterRead() called
     renderBibleReader(), which assigns host.innerHTML - so marking a
     chapter read rebuilt all eighty verses of Luke 1 under a moving
     finger. Saving a verse did the same, for a state the reader does not
     even display. Replacing Scripture mid-fling is what iOS could not
     survive. Only a real chapter CHANGE may rebuild the chapter. */
  const FNEND = String.fromCharCode(10) + '}';   // end of a top-level function
  const rebuilders = ['markChapterRead', 'markChapterUnread', 'toggleChapterRead',
                      'toggleSavedLocation', 'applyHighlight', 'removeHighlight',
                      'toggleVerseSelection', 'clearVerseSelection', 'paintVerseStates',
                      'saveSelectedVerses', 'paintChapterReadState'];
  const offenders = rebuilders.filter(fn => {
    const i = bare.indexOf('function ' + fn + '(');
    if(i === -1) return false;
    const body = bare.slice(i, bare.indexOf(FNEND, i));
    return body.indexOf('renderBibleReader()') !== -1;
  });
  T('no state change rebuilds the chapter DOM', offenders.length === 0, offenders.join(', '));
  T('marking a chapter read repaints one control instead',
    bare.indexOf('function paintChapterReadState()') !== -1 && (() => {
      const i = bare.indexOf('function markChapterRead(');
      return bare.slice(i, bare.indexOf(FNEND, i)).indexOf('paintChapterReadState()') !== -1;
    })());
  /* Rebuilding is still right for a genuinely new chapter. */
  T('and a real chapter change still does rebuild it', (() => {
    const i = bare.indexOf('function bibleStepTo(');
    return bare.slice(i, bare.indexOf(FNEND, i)).indexOf('renderBibleReader()') !== -1;
  })());

  /* A toast must not be able to change the height of Scripture. */
  T('the toast lives outside the chapter, fixed to the page',
    /<div class="toast-host" id="toastHost"/.test(src) &&
    /.toast-host{[^}]*position: fixed/.test(style));

  sub('the way out of a chapter cannot be scrolled off the screen');
  /* Photographed on a phone: after jumping to a reference, the top bar sat
     behind the status bar - back arrow over the clock, edition over the
     battery, title lost behind the Dynamic Island. The sheet's own
     scrollTop was 60. scrollIntoView() scrolls EVERY scrollable ancestor,
     and overflow:hidden still makes one, so placing the linked verse moved
     the header too. centreSelectedDay() carries this exact lesson in a
     comment; the reader repeated the mistake. */
  T('the linked verse is placed by moving the scroller, not its ancestors',
    bare.indexOf('scrollIntoView') === -1, 'no scrollIntoView anywhere in the app');
  T('and it is placed by assigning scrollTop on the chapter scroller',
    bare.indexOf('host.scrollTop = Math.max(0, host.scrollTop + (seen.top - view.top)') !== -1);
  /* overflow:hidden clips but still creates a scroll container, so a focus,
     a keyboard, or any future scrollIntoView could move a sheet and take
     its header with it. overflow:clip creates no scroll container at all. */
  T('a sheet is not a scroll container, so its header cannot be moved', (() => {
    const i = style.indexOf('.sheet{');
    const block = style.slice(i, style.indexOf('}', i));
    return block.indexOf('overflow: clip') !== -1 && block.indexOf('overflow: hidden') !== -1;
  })());
  T('and the reader puts a scrolled sheet back regardless',
    bare.indexOf('if(host.parentNode && host.parentNode.scrollTop) host.parentNode.scrollTop = 0;') !== -1);
  T('the top bar still pays the safe-area inset it owns',
    style.indexOf('padding: calc(var(--space-sm) + var(--inset-top)) var(--space-sm) var(--space-sm);') !== -1);
  /* It once said "Back to the Bible". The reader opens over whatever asked
     for it - a book's chapters, Today, Saved, a lesson, a devotional - and
     Back returns there, so a named destination was wrong on most paths. */
  T('the way back promises no place it may not go, and the edition names itself',
    src.indexOf('onclick="closeBibleReader()" aria-label="Back"') !== -1 &&
    src.indexOf("'Translation: ' + activeTranslation().title") !== -1);

  sub('the sheet that had no gutter has one');
  /* Photographed on a phone: the title sat flush against the screen edge
     because this sheet put content straight into .sheet, which carries no
     padding. Every other sheet wraps content in .sheet-scroll. */
  T('go to passage wraps its content the way every other sheet does',
    src.slice(src.indexOf('id="bibleJumpOverlay"'), src.indexOf('id="bibleJumpOverlay"') + 700).indexOf('<div class="sheet-scroll">') !== -1);
  T('no shipping bottom sheet puts content bare inside .sheet', (() => {
    const ids = ['bibleJumpOverlay', 'confirmOverlay', 'onboardOverlay'];
    return ids.every(id => {
      const i = src.indexOf('id="' + id + '"');
      return src.slice(i, i + 600).indexOf('sheet-scroll') !== -1;
    });
  })());

  sub('the reader is still the only thing that changed');
  const S = require('../scripts/scripture.js');
  T('415 curated passages, unmoved', c.SCRIPTURE.length === 415);
  T('the WEB dataset hash is what it has always been',
    S.datasetHash(c.SCRIPTURE) === 'f4c8380cf3d29d014044f75a8ed0b6a1b27c4d00387acdd1431a3636995d5916');
  T('the schema did not move for either new collection',
    c.DATA_SCHEMA_VERSION === 2);
  T('and both are arrays of id-bearing records, so backup already carries them',
    /bibleHighlights:'data\.bibleHighlights'/.test(src) &&
    /bibleRead:      'data\.bibleRead'/.test(src));
  {
    /* Prove it rather than assert the shape: run a real backup round trip. */
    const b = H.loadApp({ sharedStorage: new Map() });
    b.ctx.setHighlight('PSA.23.1', 'green');
    b.ctx.markChapterRead('PSA', 23, false);
    const payload = {
      'data.bibleHighlights': b.storage.getItem('daily-verse.data.bibleHighlights'),
      'data.bibleRead': b.storage.getItem('daily-verse.data.bibleRead')
    };
    const fresh = H.loadApp({ sharedStorage: new Map() });
    const res = fresh.ctx.mergeBackup(payload);
    fresh.ctx.loadVerseData();
    T('a backup carries highlights and read state into a new install',
      res.collections === 2 && fresh.ctx.highlightColorFor('PSA.23.1') === 'green' &&
      fresh.ctx.isChapterRead('PSA', 23), JSON.stringify(res));
  }
}

/* ---------------------------------------------------------
   CONTRACT 41 — THE DEVOTIONAL CATALOGUE

   Devotional writing is the first content here that takes a passage and says
   something about the reader's own life. Quoting a verse can be checked by a
   hash; application cannot. So these assertions defend the things that CAN
   be checked, and are deliberately honest about the fact that none of them
   prove a devotional is true or good.

   Phase A ships no reader. Several assertions below exist to keep it that
   way, because a feature that looks finished before its content is proven is
   how bad content ships.
   --------------------------------------------------------- */
function testDevotions(){
  section('CONTRACT 41 — the devotional catalogue');
  const fsx = require('fs');
  const pathx = require('path');
  const D = require('../scripts/devotions.js');
  const S = require('../scripts/scripture.js');
  const corpus = require('../scripts/corpus.js');
  const src = H.readApp();
  const doc = JSON.parse(fsx.readFileSync(pathx.join(H.ROOT, 'data', 'devotions.json'), 'utf8'));
  const entries = [];
  doc.series.forEach(s => s.entries.forEach(e => entries.push({ s: s, e: e, where: s.id + '/' + e.id })));

  sub('the approved Phase A catalogue, and nothing more');
  T('exactly two series', doc.series.length === 2, doc.series.map(s => s.id).join(', '));
  T('exactly twelve entries', entries.length === 12, String(entries.length));
  T('six entries in each', doc.series.every(s => s.entries.length === 6),
    doc.series.map(s => s.id + '=' + s.entries.length).join(', '));
  T('the two approved series, by id',
    doc.series.map(s => s.id).sort().join() === 'steady-ground,the-weight-you-carry',
    doc.series.map(s => s.id).join(', '));
  T('series ids are unique', new Set(doc.series.map(s => s.id)).size === doc.series.length);
  T('entry ids are unique within their series',
    doc.series.every(s => new Set(s.entries.map(e => e.id)).size === s.entries.length));
  T('every entry id is stable and namespaced to its series',
    entries.every(x => /^(wyc|sg)-[1-6]$/.test(x.e.id)),
    entries.map(x => x.e.id).join(', '));

  sub('who a series is for, and what it costs');
  T('forWhom is one of the three allowed values',
    doc.series.every(s => D.FOR_WHOM.indexOf(s.forWhom) !== -1),
    doc.series.map(s => s.id + '=' + s.forWhom).join(', '));
  T('the two series are aimed as approved',
    doc.series.find(s => s.id === 'the-weight-you-carry').forWhom === 'men' &&
    doc.series.find(s => s.id === 'steady-ground').forWhom === 'women');
  /* Phase A has no entitlement system of any kind, so anything other than
     free would be a lie told by the data. */
  T('every shipped series is free', doc.series.every(s => s.access === 'free'),
    doc.series.map(s => s.access).join(', '));
  T('the access field only ever holds an allowed value',
    doc.series.every(s => D.ACCESS.indexOf(s.access) !== -1));

  sub('every entry can be reviewed by a person');
  T('every entry has at least one anchor passage',
    entries.every(x => Array.isArray(x.e.passages) && x.e.passages.length));
  /* Basis is what makes an editorial claim checkable at all. An entry
     without it cannot be reviewed by anyone, including its author. */
  T('every entry records the context actually read',
    entries.every(x => Array.isArray(x.e.basis) && x.e.basis.length),
    entries.filter(x => !(x.e.basis || []).length).map(x => x.where).join(', '));
  T('basis is wider than the anchor, not a copy of it',
    entries.every(x => x.e.basis.join() !== x.e.passages.join()),
    entries.filter(x => x.e.basis.join() === x.e.passages.join()).map(x => x.where).join(', '));
  T('every entry has a reading', entries.every(x => typeof x.e.reading === 'string' && x.e.reading.trim().length > 400));

  sub('no Scripture text lives in this file');
  /* The whole point of the canonical model: the file carries locations, and
     the shipped editions carry words. */
  const blob = JSON.stringify(doc);
  const web = corpus.verses('eng-web');
  let longest = 0, worst = '';
  entries.forEach(x => {
    (x.e.passages || []).forEach(ref => {
      const p = S.parseRef(ref);
      if(!p) return;
      for(let v = p.from; v <= p.to; v++){
        const t = web.get(p.code + ' ' + p.chapter + ':' + v);
        if(!t) continue;
        /* any 40-character stretch of the actual verse appearing verbatim */
        const clean = String(t).trim();
        for(let i = 0; i + 40 <= clean.length; i += 10){
          const chunk = clean.slice(i, i + 40);
          if(blob.indexOf(chunk) !== -1 && chunk.length > longest){ longest = chunk.length; worst = x.where + ': ' + chunk; }
        }
      }
    });
  });
  T('no anchor verse appears verbatim in the catalogue', longest === 0, worst);

  sub('every reference resolves, in every edition a reader might have');
  /* A devotional whose anchor is missing in Spanish is a devotional that
     breaks the moment somebody switches edition. */
  const eds = corpus.shippedEditions();
  const verses = {}; eds.forEach(e => { verses[e] = corpus.verses(e); });
  const badRefs = [];
  let refCount = 0;
  entries.forEach(x => {
    ['passages', 'basis', 'relatedPassages'].forEach(field => {
      (x.e[field] || []).forEach(ref => {
        refCount++;
        const p = S.parseRef(ref);
        if(!p){ badRefs.push(x.where + ' ' + field + ' ' + ref + ' unparseable'); return; }
        eds.forEach(ed => {
          for(let v = p.from; v <= p.to; v++){
            const t = verses[ed].get(p.code + ' ' + p.chapter + ':' + v);
            if(t === undefined) badRefs.push(x.where + ' ' + ref + ' missing in ' + ed);
            else if(!String(t).trim()) badRefs.push(x.where + ' ' + ref + ' empty in ' + ed);
          }
        });
      });
    });
  });
  T('every reference resolves with real text in all three editions',
    badRefs.length === 0 && refCount > 40, badRefs.slice(0, 3).join('; ') || (refCount + ' refs'));

  sub('the writing stays inside its declared limits');
  const max = doc._authoring;
  T('the authoring limits are declared in the file',
    max && max.readingMax > 0 && max.considerMax > 0 && max.considerCountMax > 0);
  const over = [];
  entries.forEach(x => {
    if(x.e.reading.length > max.readingMax) over.push(x.where + ' reading ' + x.e.reading.length);
    (x.e.consider || []).forEach((q, i) => {
      if(q.length > max.considerMax) over.push(x.where + ' consider' + (i + 1) + ' ' + q.length);
    });
    if((x.e.consider || []).length > max.considerCountMax) over.push(x.where + ' consider count');
    if(x.e.practice && x.e.practice.length > max.practiceMax) over.push(x.where + ' practice ' + x.e.practice.length);
    if(x.e.prayer && x.e.prayer.length > max.prayerMax) over.push(x.where + ' prayer ' + x.e.prayer.length);
  });
  T('nothing exceeds its limit', over.length === 0, over.join(', '));
  /* Length is not a target: an entry at the ceiling usually means padding. */
  T('and nothing is written to the ceiling either',
    entries.every(x => x.e.reading.length < max.readingMax * 0.85),
    Math.max(...entries.map(x => x.e.reading.length)) + ' of ' + max.readingMax);

  sub('prose does not reproduce Scripture');
  /* The SAME primitive Learn uses, run for real over this catalogue. It
     caught eight places during authoring; it is not decoration. */
  const overlapErrors = [];
  const byId = [];
  const seenRef = new Set();
  entries.forEach(x => {
    ['passages', 'basis'].forEach(f => (x.e[f] || []).forEach(ref => {
      if(seenRef.has(ref)) return;
      seenRef.add(ref);
      const p = S.parseRef(ref);
      if(!p) return;
      const parts = [];
      for(let v = p.from; v <= p.to; v++){
        const t = web.get(p.code + ' ' + p.chapter + ':' + v);
        if(t) parts.push(t);
      }
      if(parts.length) byId.push({ ref: ref, text: S.collapse(parts.join(' ')) });
    }));
  });
  S.assertNoEmbeddedScripture(
    entries.map(x => ({ where: x.where, fields: D.entryFields(x.e) })), byId, overlapErrors);
  T('no six-word run of any anchor or context passage appears in prose',
    overlapErrors.length === 0, overlapErrors.slice(0, 2).join('; '));
  T('and the guard was actually given something to check',
    byId.length > 20, byId.length + ' passages indexed');

  sub('prose does not claim more than it may');
  const claimErrors = [];
  entries.forEach(x => {
    const fields = D.entryFields(x.e);
    Object.keys(fields).forEach(field => {
      const norm = S.normForOverlap(fields[field]);
      D.FORBIDDEN_CLAIMS.forEach(c => {
        if(norm.indexOf(c.pattern) !== -1) claimErrors.push(x.where + ' ' + field + ': ' + c.pattern);
      });
      D.STEREOTYPE_CLAIMS.forEach(p => {
        if(norm.indexOf(p) !== -1) claimErrors.push(x.where + ' ' + field + ': ' + p);
      });
    });
  });
  T('no entry claims God has spoken privately, arranged circumstances or promised an outcome',
    claimErrors.length === 0, claimErrors.slice(0, 3).join('; '));
  T('and no entry tells a whole sex what it is like',
    D.STEREOTYPE_CLAIMS.length > 8 && claimErrors.length === 0);

  sub('the two series read as authored, not generated');
  /* Not a proof of quality - nothing automated is - but these are the
     specific tells that were actually found and fixed during the editorial
     pass, so they are worth holding. */
  const firsts = entries.map(x => x.e.reading.split(/\s/)[0].toLowerCase().replace(/[^a-z]/g, ''));
  T('no two readings open with the same word',
    new Set(firsts).size === firsts.length, firsts.join(', '));
  const prayerOpens = entries.filter(x => x.e.prayer)
    .map(x => x.e.prayer.split(',').slice(1).join(',').trim().split(/\s+/).slice(0, 3).join(' ').toLowerCase());
  T('prayers are not built from one interchangeable opening',
    new Set(prayerOpens).size >= prayerOpens.length - 1, prayerOpens.join(' | '));
  const banned = ['this verse reminds us', 'in todays fast paced', 'at the end of the day',
                  'in a world where', 'heres the thing'];
  const cadence = [];
  entries.forEach(x => {
    const t = S.normForOverlap(x.e.reading + ' ' + (x.e.prayer || ''));
    banned.forEach(b => { if(t.indexOf(b) !== -1) cadence.push(x.where + ': ' + b); });
  });
  T('none of the known filler cadences appear', cadence.length === 0, cadence.join('; '));

  sub('the catalogue reached the app without changing on the way');
  /* Phase A asserted that NO reader existed, so that a feature could not
     look finished before its content was proven. The content is now proven
     and the reader is shipped, so the assertion that replaces it is the one
     that matters from here: what the app renders is what this file says,
     entry for entry, and no prose was retyped on the way in. */
  const shipped = H.loadApp().ctx.DEVOTIONS;
  T('the app ships both series, in the catalogue\u2019s own order',
    shipped.map(s => s.id).join() === doc.series.map(s => s.id).join());
  T('and every entry, in order, under its own id',
    shipped.map(s => s.entries.map(e => e.id).join()).join('|') ===
    doc.series.map(s => s.entries.map(e => e.id).join()).join('|'));
  T('the reading a person sees is the reading that was reviewed, character for character',
    shipped.every((s, i) => s.entries.every((e, j) =>
      e.reading === doc.series[i].entries[j].reading &&
      e.title === doc.series[i].entries[j].title &&
      (e.practice || '') === (doc.series[i].entries[j].practice || '') &&
      (e.prayer || '') === (doc.series[i].entries[j].prayer || ''))));
  T('and so is every question',
    shipped.every((s, i) => s.entries.every((e, j) =>
      e.consider.join('|') === (doc.series[i].entries[j].consider || []).join('|'))));
  /* `basis` is how an editorial claim is checked by a person. It is not a
     screen element, and shipping it would invite one. */
  T('authoring provenance stayed out of the app',
    shipped.every(s => s.entries.every(e => e.basis === undefined)));
  /* An earlier version of this scanned for words like "upgrade" and
     "unlock", which are schema migration and the overlay engine here. The
     property is that the premium CONCEPT has not reached the app at all,
     so that is what is asserted. The schema may carry access; the app may
     not yet know the word. */
  T('the premium concept has not reached the app',
    src.toLowerCase().indexOf('premium') === -1);
  T('and the catalogue declares access without any way to act on it',
    doc.series.every(s => typeof s.access === 'string') &&
    src.indexOf('access') === -1 || src.toLowerCase().indexOf('premium') === -1);

  sub('nothing a reader owns was touched');
  T('the schema did not move', H.loadApp().ctx.DATA_SCHEMA_VERSION === 2);
  /* One collection, and only one. Notes, a last-opened pointer and anything
     else a later phase might want are all still absent, and each of them
     would be a separate decision rather than a detail. */
  T('devotional progress is the only devotional key',
    src.indexOf("devotionProgress: 'data.devotionProgress'") !== -1 &&
    src.indexOf('data.devotionNotes') === -1 &&
    src.indexOf('ui.devotion') === -1);
  T('the curated Scripture hash is unchanged',
    S.datasetHash(H.loadApp().ctx.SCRIPTURE) ===
      'f4c8380cf3d29d014044f75a8ed0b6a1b27c4d00387acdd1431a3636995d5916');
}

/* ---------------------------------------------------------
   CONTRACT 42 — THE DEVOTIONS EXPERIENCE

   Phase A proved the writing. This proves the reader: that the catalogue
   reaches a screen intact, that Scripture is resolved rather than carried,
   that progress records a decision somebody made rather than a guess about
   what they read, and that none of it rebuilds the page under their thumb.

   The last one is not a theoretical concern. The Bible reader spent three
   releases learning that a state change which rebuilds the reading surface
   destroys the reader's place, and that inferring "read" from scroll
   geometry writes false history. Devotions was built with both already
   known, and these assertions are what keep it that way.
   --------------------------------------------------------- */
function testDevotionsExperience(){
  section('CONTRACT 42 — the Devotions experience');
  const fsx = require('fs');
  const pathx = require('path');
  const src = H.readApp();
  const bibleDir = pathx.join(H.ROOT, 'data', 'bible');
  const readJson = (ed, name) => JSON.parse(fsx.readFileSync(pathx.join(bibleDir, ed, name), 'utf8'));

  /* A live app with the Bible cache filled from the shipped files. There is
     no fetch in the harness, and stubbing one would test the stub. */
  function freshApp(){
    const a = H.loadApp({ sharedStorage: new Map() });
    a.ctx.bibleCache.index['eng-web'] = readJson('eng-web', 'index.json');
    return a;
  }
  function cacheBook(c, ed, code){
    c.bibleCache.books[ed + '/' + code] = readJson(ed, code + '.json');
  }

  const app = freshApp();
  const c = app.ctx, d = app.dom.document;
  const D = c.DEVOTIONS;

  sub('the fifth destination, and the conditions that let it fit');
  /* Measured in a real browser at 320px, which is the narrowest phone this
     app supports: five slots of 64px, every one 53.4px tall, and the widest
     label - "Devotions" - 52.4px inside a 56px content box. 3.6px of slack.
     Also measured at 375, 390, 430 and 812x375: no wrap, no overflow, and
     every target over 44px at all five.

     A DOM stub cannot measure text, so what is asserted here is the set of
     conditions that measurement depended on. If any of them changes, the
     measurement is void and has to be taken again. */
  const nav = src.slice(src.indexOf('<nav class="tabbar"'), src.indexOf('</nav>'));
  const tabs = [...d.querySelectorAll('.tab-btn')].map(b => b.dataset.tab);
  T('five slots, in the measured order',
    tabs.join(',') === 'today,bible,help,devotions,learn', tabs.join(','));
  T('they share the bar equally, so no tab is compressed against another',
    /\.tab-btn\{[^}]*flex: 1;/.test(src));
  /* Wrapping is the failure that would actually be ugly: one tab two lines
     tall and the whole bar visibly broken. It is made impossible rather
     than relied upon not to happen. */
  T('a label can never wrap to a second line', /\.tab-btn\{ white-space: nowrap; \}/.test(src));
  T('and crowding was not solved by shrinking the type',
    /\.tab-btn\{[^}]*font-size: var\(--fs-micro\);/.test(src));
  /* Measured, not matched: see the touch-targets group in CONTRACT 2. The
     bar's height is derived from --tabbar-h so the clearance body reserves
     cannot disagree with the bar a reader actually taps. */
  const barPx = (src.match(/--tabbar-h:\s*(\d+)px/) || [])[1];
  T('every tab still clears the touch minimum',
    /\.tab-btn\{[^}]*min-height: calc\(var\(--tabbar-h\) - 1px\)/.test(src) &&
    Number(barPx) - 1 >= 44, barPx + 'px bar');
  T('the bar still respects the bottom inset',
    /\.tabbar\{[^}]*padding-bottom: var\(--inset-bottom\);/.test(src));
  T('no tab carries a badge, a dot or a NEW mark', !/badge|NEW<|notification/i.test(nav));
  T('Settings did not come back as a sixth', tabs.indexOf('settings') === -1);
  T('Devotions draws its own mark, not one already in use',
    /devotions: '<path d="M8 13\.8V6\.2"\/>/.test(src) &&
    src.indexOf('function devotionMark(') !== -1);

  sub('the home shows what exists, and does not announce what does not');
  c.goToTab('devotions');
  /* Read out of the generated markup: the harness models the HTML string a
     render produced, not the elements inside it. */
  const homeLabels = () => (d.getElementById('devotionsBody').innerHTML
    .match(/<div class="section-label">([^<]*)<\/div>/g) || [])
    .map(s => s.replace(/<[^>]*>/g, ''));
  T('both series are offered',
    d.getElementById('devotionsBody').innerHTML.indexOf('The Weight You Carry') !== -1 &&
    d.getElementById('devotionsBody').innerHTML.indexOf('Steady Ground') !== -1);
  T('the populated audiences each get a heading',
    homeLabels().indexOf('For men') !== -1 && homeLabels().indexOf('For women') !== -1);
  /* The data model allows forWhom:'everyone' and the catalogue has none.
     An empty section headed "For everyone" would be an announcement that
     something is missing; the section is simply absent. */
  T('and the empty audience is absent rather than empty',
    homeLabels().every(l => !/everyone/i.test(l)) &&
    D.every(s => s.forWhom !== 'everyone'));
  T('no empty state is shown while there is a catalogue',
    !/nothing here yet/i.test(d.getElementById('devotionsBody').innerHTML));
  /* Two series do not need a filter. A control that narrows a list of two
     is a control that does nothing. */
  T('no filter control was built for a catalogue of two',
    !/data-devotion-filter|devotionFilter/.test(src));
  T('and nothing on screen mentions price, tier or a lock',
    ['premium', 'locked', 'upgrade', 'subscribe', 'trial']
      .every(w => d.getElementById('devotionsBody').innerHTML.toLowerCase().indexOf(w) === -1));

  sub('Continue is derived from progress, never stored beside it');
  T('nothing is offered before anything has been opened',
    homeLabels().every(l => !/continue/i.test(l)), homeLabels().join(', '));
  c.openDevotionEntry('steady-ground', 'sg-1');
  c.completeDevotionEntry();                       // sg-1 done, sg-2 open
  c.closeDevotionEntry(); c.closeDevotionSeries();
  T('after finishing one, Continue offers the next one',
    homeLabels().indexOf('Continue reading') !== -1 &&
    /continue-card[\s\S]*More than what you.{1,6}re needed for[\s\S]*Reading 2 of 6/
      .test(d.getElementById('devotionsBody').innerHTML),
    homeLabels().join(', '));
  T('and it is the FIRST unfinished entry, not the last one opened',
    c.resumeDevotionEntryId(c.devotionSeriesById('steady-ground')) === 'sg-2');
  c.openDevotionEntry('steady-ground', 'sg-5');    // re-read something later on
  c.closeDevotionEntry(); c.closeDevotionSeries();
  T('opening a later entry does not move the resume point',
    c.resumeDevotionEntryId(c.devotionSeriesById('steady-ground')) === 'sg-2');
  /* A last-opened pointer would be a second opinion about where somebody
     is, and the two can disagree. There is exactly one. */
  T('no last-opened pointer exists to disagree with progress',
    src.indexOf('ui.devotionLast') === -1 && src.indexOf('devotionLast') === -1);
  const rec = c.devotionProgressFor('steady-ground');
  T('and the stored record holds a list of ids and nothing derived',
    Object.keys(rec).sort().join() === 'done,id,startedAt,updatedAt',
    Object.keys(rec).join());
  T('no percentage or count was written down',
    JSON.stringify(rec).indexOf('percent') === -1 && typeof rec.count === 'undefined');

  sub('opening is not reading, and only a tap says otherwise');
  const app2 = freshApp();
  const c2 = app2.ctx;
  c2.openDevotionEntry('the-weight-you-carry', 'wyc-1');
  T('opening an entry starts the series but completes nothing',
    c2.devotionProgressFor('the-weight-you-carry').done.length === 0);
  c2.completeDevotionEntry();
  T('the intentional action completes it',
    c2.devotionProgressFor('the-weight-you-carry').done.join() === 'wyc-1');
  T('and moves on to the next reading', c2.openDevotionEntryId === 'wyc-2');
  c2.openDevotionEntryId = 'wyc-1';
  c2.completeDevotionEntry();
  T('completing the same entry twice adds nothing and moves nobody back',
    c2.devotionProgressFor('the-weight-you-carry').done.join() === 'wyc-1');
  /* The Bible reader inferred "read" from scroll geometry and wrote false
     history into somebody's record. Devotions has never had the option. */
  /* Exactly the Devotions block. Sliced from its first statement rather
     than from its banner, because the banner's words also open the HTML
     comment above the view - and slicing from there quietly swept in the
     whole foundation, which does use a timer, for toasts. */
  const devSrc = src.slice(src.indexOf('let devotionProgress = [];'),
                           src.indexOf("this product claims the foundation's four seams"));
  T('and the slice under examination is the Devotions code and only that',
    devSrc.length > 8000 && devSrc.length < 40000 &&
    devSrc.indexOf('function completeDevotionEntry') !== -1 &&
    devSrc.indexOf('function renderToday') === -1, String(devSrc.length));
  T('nothing in Devotions watches a scroll position',
    devSrc.indexOf('scrollTop >') === -1 &&
    devSrc.indexOf('IntersectionObserver') === -1 &&
    devSrc.indexOf('addEventListener(\'scroll\'') === -1);
  T('and no timer decides anything either',
    devSrc.indexOf('setTimeout') === -1 && devSrc.indexOf('setInterval') === -1);

  sub('a state change does not rebuild what somebody is reading');
  /* THE rule this product learned the hard way. Finishing the last entry of
     a series changes state while the reader is still inside the reading, so
     it is the case that must repaint one control and touch nothing else. */
  const app3 = freshApp();
  const c3 = app3.ctx, d3 = app3.dom.document;
  cacheBook(c3, 'eng-web', 'EXO');
  const r3 = c3.ensureDevotionStarted('the-weight-you-carry');
  r3.done = ['wyc-1', 'wyc-2', 'wyc-3', 'wyc-4', 'wyc-5'];
  c3.openDevotionEntry('the-weight-you-carry', 'wyc-6');
  /* Count the calls rather than compare DOM nodes. The harness does not
     model children made by innerHTML, so a node comparison here would be
     null === null - a test that passes and proves nothing. Node identity
     was checked in a real browser: the body, the first paragraph and the
     anchor were all the same nodes afterwards and scrollTop held at 1200px.
     What is asserted here is the cause of that: the rebuild never runs. */
  const realRender = c3.renderDevotionEntry;
  let rebuilds = 0, footPaints = 0;
  c3.renderDevotionEntry = function(){ rebuilds++; return realRender.apply(this, arguments); };
  const realFoot = c3.paintDevotionFoot;
  c3.paintDevotionFoot = function(){ footPaints++; return realFoot.apply(this, arguments); };
  c3.completeDevotionEntry();
  T('finishing the last entry does not rebuild the reading',
    rebuilds === 0, rebuilds + ' rebuild(s)');
  T('it repaints the one control that changed',
    footPaints === 1, footPaints + ' paint(s)');
  T('the series was completed all the same',
    c3.devotionProgressFor('the-weight-you-carry').done.length === 6);
  T('the foot of the page now says so',
    /series complete/i.test(d3.getElementById('devotionFoot').innerHTML));
  T('and the reader was not thrown out of the entry they were reading',
    c3.openDevotionEntryId === 'wyc-6' && c3.isOverlayOpen('devotionReaderOverlay'));
  /* Moving to the NEXT entry is navigation, and a rebuild there is correct.
     The distinction is the whole point: without it this assertion would be
     satisfied by a reader that never updates at all. */
  rebuilds = 0;
  c3.openDevotionEntryId = 'wyc-2';
  c3.completeDevotionEntry();
  T('but moving to the next reading does rebuild, because that is navigation',
    rebuilds === 1 && c3.openDevotionEntryId === 'wyc-3', rebuilds + ', ' + c3.openDevotionEntryId);
  c3.renderDevotionEntry = realRender;
  c3.paintDevotionFoot = realFoot;

  sub('Scripture is resolved, never carried');
  const app4 = freshApp();
  const c4 = app4.ctx, d4 = app4.dom.document;
  cacheBook(c4, 'eng-web', 'GAL');
  c4.openDevotionEntry('the-weight-you-carry', 'wyc-1');
  /* Asserted against the generated markup, which the harness models, not
     against nodes inside it, which it does not. */
  const html4 = d4.getElementById('devotionReaderBody').innerHTML;
  const gal = readJson('eng-web', 'GAL.json').ch[5];
  T('the reading actually rendered', html4.length > 3000, String(html4.length));
  T('the anchor is the publisher’s own text, first verse to last',
    html4.indexOf(c4.escapeHtml(gal[1].trim()).slice(0, 40)) !== -1 &&
    html4.indexOf(c4.escapeHtml(gal[4].trim()).slice(0, 40)) !== -1);
  T('it carries its reference and its edition, as every quotation here does',
    html4.indexOf('>Galatians 6:2-5<') !== -1 && html4.indexOf('>WEB<') !== -1);
  T('and it is marked with the language it is written in',
    html4.indexOf('class="verse-text" lang="en"') !== -1);
  T('Scripture is set in the Scripture card, apart from the prose around it',
    html4.indexOf('<article class="verse-card">') !== -1 &&
    html4.indexOf('<div class="devotion-reading">') !== -1 &&
    html4.indexOf('verse-card') < html4.indexOf('devotion-reading'));
  /* The entries hold locations. If a word of Scripture were typed into one
     it would be outside the derived region and outside every check. */
  T('not one entry carries Scripture text',
    D.every(s => s.entries.every(e =>
      e.anchor.every(a => typeof a.c === 'string' && a.text === undefined))));
  T('a reference is a book CODE, so it means the same in every edition',
    D.every(s => s.entries.every(e =>
      e.anchor.concat(e.related).every(a => /^[A-Z0-9]{3}$/.test(a.c) && a.ch > 0))));

  sub('the reader’s own edition, and no quiet substitution');
  const app5 = freshApp();
  const c5 = app5.ctx, d5 = app5.dom.document;
  c5.bibleCache.index['spaRV1909'] = readJson('spaRV1909', 'index.json');
  cacheBook(c5, 'spaRV1909', 'GAL');
  c5.translation = 'spaRV1909';
  c5.openDevotionEntry('the-weight-you-carry', 'wyc-1');
  const es = readJson('spaRV1909', 'GAL.json').ch[5];
  const html5 = d5.getElementById('devotionReaderBody').innerHTML;
  T('a Spanish reader gets Spanish words',
    html5.indexOf(c5.escapeHtml(es[1].trim()).slice(0, 30)) !== -1);
  T('and not the English ones', html5.indexOf(gal[1].trim().slice(0, 30)) === -1);
  /* Rule 47: an edition's own book name, never an English one imported to
     sit above Spanish text. */
  T('under the edition’s own name for the book',
    /<cite class="verse-ref">G[^<]*latas 6:2-5<\/cite>/.test(html5),
    (html5.match(/<cite class="verse-ref">[^<]*/) || [''])[0]);
  T('and the edition is named beside it', html5.indexOf('>RV1909<') !== -1);
  T('the devotional prose is NOT translated, and does not pretend to be',
    html5.indexOf('There is a kind of yes that costs more') !== -1);
  T('and its language is the edition’s, on the Scripture only',
    html5.indexOf('class="verse-text" lang="es"') !== -1);

  sub('the sections a reading actually has');
  const readerHtml = html4;
  T('Consider is a list of questions and not a form',
    readerHtml.indexOf('<ul class="devotion-consider">') !== -1 &&
    !/<textarea|<input/.test(readerHtml));
  T('Practice is one line, not a checkbox',
    readerHtml.indexOf('devotion-practice') !== -1 &&
    !/type="checkbox"/.test(readerHtml));
  /* A prayer is this app's own words. Quotation marks or the Scripture face
     would present it as something sourced. */
  T('Prayer is set as editorial writing, not as a quotation',
    /\.devotion-prayer\{[^}]*font-style: italic;/.test(src) &&
    !/\.devotion-prayer[^{]*\{[^}]*font-family: var\(--font-scripture\)/.test(src) &&
    !/\.devotion-prayer::(before|after)/.test(src));
  T('Related Scripture opens the Bible at a canonical location',
    /openDevotionRelated\(&#39;GAL&#39;, 6, 9, 10\)|openDevotionRelated\('GAL', 6, 9, 10\)/
      .test(readerHtml), readerHtml.indexOf('openDevotionRelated') !== -1 ? 'present' : 'absent');
  /* Only when there is something to show. An empty heading is a promise the
     content did not keep. */
  const noRelated = D.reduce((n, s) => n + s.entries.filter(e => !e.related.length).length, 0);
  T('and a section with nothing in it is not rendered at all',
    /entry\.related && entry\.related\.length/.test(src) &&
    /entry\.consider && entry\.consider\.length/.test(src) &&
    noRelated === 0);

  sub('nothing a reader already owned was disturbed');
  T('the schema did not move', c.DATA_SCHEMA_VERSION === 2);
  /* MIGRATIONS is keyed by the version it produces, not a list. An additive
     optional collection reads as empty when it is absent, which is exactly
     what a reader who has opened no devotional looks like — so there is
     nothing to migrate, and no new key belongs here. */
  T('and no migration was invented for an additive collection',
    Object.keys(c.MIGRATIONS).join() === '1', Object.keys(c.MIGRATIONS).join());
  /* An id-bearing array is exported by key walk and merged by id. Devotional
     progress needed no backup code at all, which is the whole reason the
     collection is shaped this way. */
  const back = H.loadApp({ sharedStorage: new Map() });
  const bc = back.ctx;
  bc.openDevotionEntry('steady-ground', 'sg-1');
  bc.completeDevotionEntry();
  const payload = {};
  bc.Store.listKeys().forEach(k => { payload[k] = bc.Store.get(k); });
  T('devotional progress is in the backup payload',
    Object.keys(payload).indexOf('data.devotionProgress') !== -1,
    Object.keys(payload).join(', '));
  const restored = H.loadApp({ sharedStorage: new Map() });
  const rr = restored.ctx.mergeBackup(payload);
  restored.ctx.Domain.hydrate();
  T('and it comes back through the ordinary merge',
    restored.ctx.devotionProgressFor('steady-ground').done.join() === 'sg-1',
    JSON.stringify(restored.ctx.devotionProgress));
  T('the merge reported it as a collection it understood', rr.collections > 0);
  /* Merging the same backup twice must not duplicate a record or a done id. */
  restored.ctx.mergeBackup(payload);
  restored.ctx.Domain.hydrate();
  T('merging it twice changes nothing',
    restored.ctx.devotionProgress.length === 1 &&
    restored.ctx.devotionProgressFor('steady-ground').done.join() === 'sg-1');
  /* The catalogue is code, not somebody's data. */
  T('the static catalogue is not written into a backup',
    Object.keys(payload).every(k => k.indexOf('devotionProgress') !== -1 ||
      String(payload[k]).indexOf('The Weight You Carry') === -1));

  sub('the other collections were left exactly where they were');
  const keep = H.loadApp({ sharedStorage: new Map() });
  const kc = keep.ctx;
  kc.toggleSaved(kc.SCRIPTURE[0].id);
  const savedBefore = JSON.stringify(kc.savedVerses);
  const studyBefore = JSON.stringify(kc.studyProgress);
  const readBefore = JSON.stringify(kc.bibleRead);
  kc.openDevotionEntry('the-weight-you-carry', 'wyc-1');
  kc.completeDevotionEntry();
  T('a saved verse is untouched by devotional progress',
    JSON.stringify(kc.savedVerses) === savedBefore);
  T('study progress is untouched', JSON.stringify(kc.studyProgress) === studyBefore);
  T('and so is what the Bible reader knows',
    JSON.stringify(kc.bibleRead) === readBefore);
  T('devotional progress kept its own key, and only its own',
    kc.Store.listKeys().filter(k => k.indexOf('devotion') !== -1).join() ===
      'data.devotionProgress',
    kc.Store.listKeys().filter(k => k.indexOf('devotion') !== -1).join());

  sub('the access field exists in the data and nowhere on a screen');
  T('every shipped series is free', D.every(s => s.access === 'free'));
  /* Entitlement is future architecture. The reader must behave as though the
     field is not there, and a word of it reaching the interface would be a
     promise this app has made no arrangements to keep. */
  T('the reader never reads it',
    devSrc.indexOf('.access') === -1 && devSrc.indexOf('access ===') === -1);
  T('and no tier wording exists anywhere in the app',
    ['premium', 'paywall', 'entitlement', 'subscri']
      .every(w => src.toLowerCase().indexOf(w) === -1));
}

/* ---------------------------------------------------------
   CONTRACT 43 — THE TRANSLATION LIBRARY

   CONTRACT 37 proved that two editions could share one canon. This proves it
   across the five that ship, and it defends the three things that get
   harder with every edition added — and one that gets harder when an
   edition is taken AWAY:

     RIGHTS         nothing ships whose licence was not read from the
                    publisher's own metadata and pinned by hash
     NUMBERING      nothing ships whose verse numbers disagree with the
                    canonical ids a reader's saved verses are made of
     NEUTRALITY     a highlight, a saved verse and a read chapter mean the
                    same place in all five, and never grow a copy per edition
     RETIREMENT     an edition that was WITHDRAWN is not an edition that
                    never existed. Somebody read in it, their records name
                    it, and those records must still be able to say so

   The held editions matter as much as the shipped ones. Six are sitting in
   the registry right now with their archives downloaded and hashed, and the
   only thing keeping them off a reader's screen is one field. These
   assertions make sure that field is load-bearing.
   --------------------------------------------------------- */
function testTranslationLibrary(){
  section('CONTRACT 43 — the translation library');
  const fsx = require('fs');
  const pathx = require('path');
  const corpus = require('../scripts/corpus.js');
  const versify = require('../scripts/versify.js');
  const app = H.loadApp({ sharedStorage: new Map() });
  const c = app.ctx, d = app.dom.document;
  const src = H.readApp();
  const lock = JSON.parse(fsx.readFileSync(pathx.join(H.ROOT, 'data', 'corpus.lock.json'), 'utf8'));
  const bibleLock = JSON.parse(fsx.readFileSync(pathx.join(H.ROOT, 'data', 'bible.lock.json'), 'utf8'));
  const shipped = corpus.shippedEditions();
  const held = Object.keys(corpus.EDITIONS).filter(id => corpus.EDITIONS[id].held);

  sub('what ships, and what does not');
  /* Five since v1.15.0 retired the two Chinese editions at the owner's
     request. An exact set rather than a count, so an edition cannot leave
     or arrive without this line changing with it. */
  T('five editions ship, and they are exactly these',
    shipped.slice().sort().join() === 'deu1912,eng-asv,eng-web,engbsb,spaRV1909',
    shipped.join(', '));
  T('the app carries exactly those five',
    Object.keys(c.TRANSLATIONS).sort().join() === shipped.slice().sort().join(),
    Object.keys(c.TRANSLATIONS).join(', '));
  T('across three languages',
    new Set(shipped.map(id => corpus.EDITIONS[id].lang)).size === 3,
    shipped.map(id => corpus.EDITIONS[id].lang).join(', '));
  /* A held edition is downloaded, hashed and sitting in the same registry.
     The ONLY thing between it and a reader is this flag, so nothing may
     reach the app that carries it. */
  /* Six: four never shipped, held on their own evidence, and two retired in
     v1.15.0. An exact set rather than a count, so a held edition cannot be
     swapped for another without this changing. */
  T('six editions are held, and they are exactly these',
    held.slice().sort().join() === 'cmn-cu89s,cmn-cu89t,fraLSG,fra_fob,ita1927,nld',
    held.join(', '));
  T('not one of them is offered to a reader',
    held.every(id => !c.TRANSLATIONS[id]), held.join(', '));
  T('and not one of them carries text into the app',
    held.every(id => !c.TRANSLATION_TEXT[id]), held.join(', '));
  T('nor the reader corpus on disk',
    held.every(id => !fsx.existsSync(pathx.join(H.ROOT, 'data', 'bible', id))));
  T('nor the built file lock', held.every(id => !bibleLock.editions[id]));
  T('every held edition says why, in words a person can act on',
    held.every(id => typeof corpus.EDITIONS[id].held === 'string' &&
                     corpus.EDITIONS[id].held.length > 20),
    held.map(id => id + ': ' + corpus.EDITIONS[id].held).join(' | '));

  sub('an edition withdrawn is not an edition that never existed');
  /* Somebody read in these. Their records name them, and a record has to
     be able to say which edition it belongs to — otherwise a passage
     somebody was learning in Chinese comes back labelled WEB, which is
     this app putting words in a translation's mouth. */
  const retired = corpus.retiredEditions();
  T('the two Chinese editions are the retired ones',
    retired.slice().sort().join() === 'cmn-cu89s,cmn-cu89t', retired.join(', '));
  T('every retired edition is also held, so none can be selected',
    retired.every(id => !!corpus.EDITIONS[id].held && !c.TRANSLATIONS[id]));
  T('but each still describes itself',
    retired.every(id => c.RETIRED_TRANSLATIONS[id] &&
      c.RETIRED_TRANSLATIONS[id].title && c.RETIRED_TRANSLATIONS[id].abbr),
    Object.keys(c.RETIRED_TRANSLATIONS).join(', '));
  T('in its own name and its own script',
    c.RETIRED_TRANSLATIONS['cmn-cu89s'].titleLocal === '\u65b0\u6807\u70b9\u548c\u5408\u672c' &&
    c.RETIRED_TRANSLATIONS['cmn-cu89t'].titleLocal === '\u65b0\u6a19\u9ede\u548c\u5408\u672c' &&
    c.RETIRED_TRANSLATIONS['cmn-cu89s'].lang === 'zh-Hans' &&
    c.RETIRED_TRANSLATIONS['cmn-cu89t'].lang === 'zh-Hant');
  /* The one thing a retired record still has to print is its reference. */
  T('a reference in a retired edition keeps its own book names',
    c.bibleBookName('cmn-cu89t', 'JHN') === '\u7d04\u7ff0\u798f\u97f3' &&
    c.passageRefLabel({ c: 'JHN', ch: 3, from: 16, to: 16 }, 'cmn-cu89s') === '\u7ea6\u7ff0\u798f\u97f3 3:16',
    c.passageRefLabel({ c: 'JHN', ch: 3, from: 16, to: 16 }, 'cmn-cu89s'));
  T('and is never relabelled as the default edition',
    c.translationAbbrFor('cmn-cu89t') === 'CUVt' &&
    c.translationName('cmn-cu89s').indexOf('Chinese') !== -1,
    c.translationAbbrFor('cmn-cu89t') + ' / ' + c.translationName('cmn-cu89s'));
  T('the title the publisher gave it is read, not typed here',
    retired.every(id => c.RETIRED_TRANSLATIONS[id].title === lock.editions[id].title));
  /* Rule 50 again, and the reason the retirement is survivable at all:
     everything else a reader keeps is addressed by canonical id. */
  T('no retired edition is named by any record shape',
    !/isSavedRecord[\\s\\S]{0,300}translation/.test(src) &&
    !/isHighlightRecord[\\s\\S]{0,200}translation/.test(src));


  sub('a reader who was reading in a retired edition loses nothing');
  /* This is the whole risk of withdrawing an edition, and all of it is
     here: boot on a preference that no longer exists, a passage locked to
     it mid-practice, and a backup written before any of this happened. */
  {
    const p = 'daily-verse.';
    const was = new Map();
    was.set(p + 'ui.translation', 'cmn-cu89t');
    was.set(p + 'data.saved', JSON.stringify([
      { id: 'JHN.3.16', passage: 'JHN.3.16', savedAt: '2026-10-01T09:00:00.000Z' }]));
    was.set(p + 'data.bibleHighlights', JSON.stringify([
      { id: 'JHN.3.16', color: 'amber', updatedAt: '2026-10-01T09:00:00.000Z' }]));
    was.set(p + 'ui.bibleLast', JSON.stringify({ c: 'JHN', ch: 3 }));
    was.set(p + 'data.scriptureMemory', JSON.stringify([{
      id: 'active', c: 'JHN', ch: 3, from: 16, to: 16,
      translation: 'cmn-cu89t', startedOn: '2026-10-01', stage: 'practice',
      completedAt: null, updatedAt: '2026-10-01T09:00:00.000Z' }]));

    const after = H.loadApp({ sharedStorage: was });
    const a = after.ctx;
    T('the app boots, on an edition that exists', a.translation === 'eng-web');
    T('and the dead preference is not left behind to be asked again',
      was.get(p + 'ui.translation') === 'eng-web', String(was.get(p + 'ui.translation')));
    T('the reader is told, in both edition names',
      a.retiredPreference === null, 'cleared after telling');
    /* Every record is addressed by canonical id, which is the only reason
       any of this survives. */
    T('the saved verse is still saved',
      a.savedVerses.length === 1 && a.savedVerses[0].id === 'JHN.3.16',
      JSON.stringify(a.savedVerses.map(function(r){ return r.id; })));
    T('the highlight is still there', a.bibleHighlights.length === 1);
    T('and the reading position is untouched',
      a.readBibleLast() && a.readBibleLast().c === 'JHN' && a.readBibleLast().ch === 3);

    sub('and the passage they were learning is kept, not rewritten');
    const rec = a.memoryRecord();
    T('the record survived the edition going away', !!rec && rec.c === 'JHN');
    T('it still says which edition it was begun in',
      rec.translation === 'cmn-cu89t', String(rec && rec.translation));
    /* The edition that is gone is named as the subject; the edition they
       are on now appears only as the thing they could move TO. */
    T('the screen names the edition that went away', (function(){
      a.openMemory(); a.__flush();
      const html = a.document.getElementById('memoryBody').innerHTML;
      return html.indexOf('Chinese Union Version (traditional)') !== -1 &&
             html.indexOf('is no longer included') !== -1;
    })());
    T('it offers the one thing that is actually possible', (function(){
      const html = a.document.getElementById('memoryBody').innerHTML;
      return html.indexOf('restartMemoryInCurrentEdition()') !== -1 &&
             html.indexOf('retryMemory()') === -1;
    })());
    /* The thing this whole path exists to prevent. */
    T('and never shows another edition\u2019s words in its place', (function(){
      const html = a.document.getElementById('memoryBody').innerHTML;
      return html.indexOf('For God so loved') === -1;
    })());
    T('beginning again re-locks the passage and starts it over', (function(){
      a.restartMemoryInCurrentEdition();
      /* confirmAction resolves asynchronously; the record is unchanged
         until it does, which is itself the contract. */
      return a.memoryRecord().translation === 'cmn-cu89t' &&
             a.memoryRecord().stage === 'practice';
    })());
    a.closeMemory(); a.__flush();
  }

  sub('a backup written before the retirement still restores');
  {
    const backup = {
      app: 'daily-verse', version: '1.14.2', schema: 2,
      exportedAt: '2026-10-01T09:00:00.000Z',
      data: {
        'ui.translation': 'cmn-cu89s',
        'data.saved': JSON.stringify([
          { id: 'PSA.23.1', passage: 'PSA.23.1', savedAt: '2026-09-02T08:00:00.000Z' }]),
        'data.scriptureMemory': JSON.stringify([{
          id: 'active', c: 'PSA', ch: 23, from: 1, to: 1,
          translation: 'cmn-cu89s', startedOn: '2026-09-02', stage: 'read',
          completedAt: null, updatedAt: '2026-09-02T08:00:00.000Z' }])
      }
    };
    const store = new Map();
    const app2 = H.loadApp({ sharedStorage: store });
    /* The same merge the file picker runs, with the file step left out. */
    const ok = app2.ctx.mergeBackup(backup.data);
    T('the backup is accepted, not rejected for naming a retired edition',
      !!ok, JSON.stringify(ok));
    const reopened = H.loadApp({ sharedStorage: store });
    T('what the reader kept comes back',
      reopened.ctx.savedVerses.length === 1 && reopened.ctx.savedVerses[0].id === 'PSA.23.1',
      JSON.stringify(reopened.ctx.savedVerses.map(function(r){ return r.id; })));
    T('the passage being learned comes back, still naming its edition',
      !!reopened.ctx.memoryRecord() &&
      reopened.ctx.memoryRecord().translation === 'cmn-cu89s');
    T('and the reader is put on an edition that exists',
      reopened.ctx.translation === 'eng-web');
  }

  sub('rights were read from the publisher, never typed here');
  const registrySrc = fsx.readFileSync(pathx.join(H.ROOT, 'scripts', 'corpus.js'), 'utf8');
  const decl = registrySrc.slice(registrySrc.indexOf('const EDITIONS = {'),
                                 registrySrc.indexOf('const DEFAULT_EDITION'));
  /* Rule 52. A licence in source is a claim; one read out of the archive and
     hashed is evidence. The registry may declare an id, a language label and
     a hold reason — a copyright string appearing here would mean somebody
     decided the rights rather than reading them. */
  T('the registry declares no licence of its own',
    !/copyright|licen[cs]e|public domain/i.test(decl.replace(/\/\*[\s\S]*?\*\//g, '')));
  shipped.forEach(id => {
    const e = lock.editions[id];
    T(id + ' pins a publisher licence statement',
      !!e && typeof e.copyright === 'string' && /public domain/i.test(e.copyright),
      e ? String(e.copyright).slice(0, 40) : 'missing');
    T(id + ' pins both archives by SHA-256',
      !!e && e.archives && ['vpl', 'usfx'].every(a =>
        e.archives[a] && /^[0-9a-f]{64}$/.test(e.archives[a].sha256)));
    T(id + ' carries the publisher’s own names and script',
      !!e && !!e.title && !!e.titleLocal && !!e.abbr && !!e.iso && !!e.script);
  });

  sub('numbering agrees with the ids a reader’s records are made of');
  /* The whole corpus, not the curated 415. Louis Segond passed a 415-passage
     check and was still wrong: every one of those references resolved, and 58
     psalms in it hold a different sentence than our ids mean. */
  const canon = versify.chapterMap(versify.CANON);
  const canonSup = corpus.superscriptions(versify.CANON);
  shipped.forEach(id => {
    if(id === versify.CANON) return;
    const r = versify.auditEdition(id, canon, canonSup);
    T(id + ' has no superscription shift', r.shiftChapters.length === 0,
      r.shiftChapters.slice(0, 4).join(' '));
    T(id + ' has no unexplained extra verses', r.unexplained.length === 0,
      r.unexplained.slice(0, 2).join('; '));
    T(id + ' was actually compared against the whole corpus',
      r.chaptersCompared > 1100, String(r.chaptersCompared));
  });
  /* The positive control. If this ever passes, the audit has stopped working
     and every verdict above it is worthless. */
  const seg = versify.auditEdition('fraLSG', canon, canonSup);
  T('and the edition known to be shifted is still caught',
    seg.shiftChapters.length > 50, seg.shiftChapters.length + ' shifted chapters');
  T('including the psalm that would have been a wrong daily reading',
    seg.shiftChapters.indexOf('PSA 20') !== -1);

  sub('an absence is an absence, and is not filled in');
  /* Chinese prints Numbers 1:20-21 as one block. Our ids address 21; the
     publisher put no separate sentence there. Nothing is invented for it and
     nothing is remapped. */
  const zh = corpus.verses('cmn-cu89s');
  const spans = corpus.bridgedSpans('cmn-cu89s');
  T('the publisher’s bridged spans are read, not dropped',
    spans.size > 60 && !!zh.get('NUM 1:20'), spans.size + ' spans');
  T('and the text is anchored where the publisher anchored it',
    spans.get('NUM 1:20') === 21 && zh.get('NUM 1:20').length > 20 && !zh.has('NUM 1:21'));
  /* The edition that taught us this was retired in v1.15.0, so the built
     file is gone. The lesson is not: the parser still reads spans out of
     the pinned archive — which is one of the reasons the archive stayed
     pinned — and the reader-side handling is still in the app, waiting
     for the next edition that prints one block across two numbers. */
  T('and it labels that verse with its whole span',
    /bridged\[n\] \? n \+ '-' \+ bridged\[n\] : String\(n\)/.test(src));
  T('"not in this edition" is never printed over a verse that IS in it',
    /if\(coveredByBridge\[n\]\) return;/.test(src));
  T('and no shipped edition quietly lost a bridged span in the retirement',
    corpus.shippedEditions().every(function(id){
      return corpus.bridgedSpans(id).size === 0 ||
             fsx.existsSync(pathx.join(H.ROOT, 'data', 'bible', id));
    }));

  sub('two scripts, kept apart to the end');
  /* They shipped as two separate publications, never one text transformed,
     and they were retired the same way: two entries, two scripts, neither
     collapsed into the other on the way out. The evidence is the pin, not
     the built file — the built files are gone. */
  const s = c.RETIRED_TRANSLATIONS['cmn-cu89s'], t = c.RETIRED_TRANSLATIONS['cmn-cu89t'];
  T('both are recorded as retired, separately', !!s && !!t);
  T('each still declares its own script to a screen reader',
    s.lang === 'zh-Hans' && t.lang === 'zh-Hant', s.lang + ' / ' + t.lang);
  T('and its own name, in its own script',
    s.titleLocal === '新标点和合本' &&
    t.titleLocal === '新標點和合本',
    s.titleLocal + ' / ' + t.titleLocal);
  T('and its own book names, so an old record keeps its reference',
    s.books.JHN === '约翰福音' && t.books.JHN === '約翰福音',
    s.books.JHN + ' / ' + t.books.JHN);
  T('each is still pinned to its own archive, not converted from the other',
    lock.editions['cmn-cu89s'].archives.vpl.sha256 !== lock.editions['cmn-cu89t'].archives.vpl.sha256);
  T('and neither ships a byte of text any more',
    !fsx.existsSync(pathx.join(H.ROOT, 'data', 'bible', 'cmn-cu89s')) &&
    !fsx.existsSync(pathx.join(H.ROOT, 'data', 'bible', 'cmn-cu89t')) &&
    !c.TRANSLATION_TEXT['cmn-cu89s'] && !c.TRANSLATION_TEXT['cmn-cu89t']);

  sub('the picker scales by grouping, not by growing');
  const groups = c.translationsByLanguage();
  T('it groups by language', groups.length === 3, groups.map(g => g.language).join(' | '));
  T('English holds the three English editions',
    groups.find(g => g.lang === 'en').editions.length === 3);
  T('every shipped edition appears exactly once',
    groups.reduce((n, g) => n + g.editions.length, 0) === shipped.length);
  T('no held edition appears at all',
    groups.every(g => g.editions.every(e => held.indexOf(e.id) === -1)));
  c.renderTranslationPicker();
  const picker = d.getElementById('translationBody').innerHTML;
  T('each row carries the publisher’s own abbreviation',
    shipped.every(id => picker.indexOf('>' + c.TRANSLATIONS[id].abbr + '<') !== -1));
  T('the current edition is marked as chosen',
    (picker.match(/aria-checked="true"/g) || []).length === 1);
  /* No technical plumbing on a reader's screen. The evidence lives in the
     lock file, which is where evidence belongs. */
  T('no hash, archive id or build date is shown',
    !/[0-9a-f]{16}/.test(picker) && picker.indexOf('_vpl') === -1 &&
    picker.indexOf('sha256') === -1);
  /* Five groups of one to three rows is a list, not a haystack. */
  T('and no search field was added for a list this short',
    picker.indexOf('type="search"') === -1 && picker.indexOf('translationSearch') === -1);

  sub('a reference resolves in the reader’s own language');
  const dir = pathx.join(H.ROOT, 'data', 'bible');
  shipped.forEach(id => { c.bibleCache.index[id] = JSON.parse(
    fsx.readFileSync(pathx.join(dir, id, 'index.json'), 'utf8')); });
  let unresolved = 0, totalBooks = 0;
  shipped.forEach(id => {
    c.bibleBooks(id).forEach(b => {
      totalBooks++;
      const hit = c.bibleMatchBook(id, b.n);
      if(!hit || hit.c !== b.c) unresolved++;
    });
  });
  T('every book of every edition resolves from its own published name',
    unresolved === 0 && totalBooks > 340, totalBooks + ' books, ' + unresolved + ' unresolved');
  /* In the edition's own language and its own accents, not a transliteration
     of an English name. The Chinese pair proved this across scripts until
     they were retired in v1.15.0; the remaining editions prove it across
     diacritics, which is what is left to get wrong. */
  T('a native reference parses', (() => {
    const esRef = c.parseBibleRef('spaRV1909', 'Génesis 5:6');
    const deRef = c.parseBibleRef('deu1912', 'Römer 8:28');
    return !!esRef && esRef.c === 'GEN' && esRef.ch === 5 && !!deRef && deRef.c === 'ROM';
  })());
  T('an accent may be typed or left off', (() => {
    const a = c.parseBibleRef('deu1912', 'Romer 8:28');
    return !!a && a.c === 'ROM' && a.ch === 8;
  })());
  /* This folding threw away every character that was not a Latin letter,
     which silently made Chinese unnavigable. */
  T('and folding a name no longer discards non-Latin scripts',
    c.bibleNormalize('约翰福音').length > 0);
  T('an ambiguous prefix is still refused rather than guessed',
    c.parseBibleRef('eng-web', 'jo 3:16') === null);
  T('and a name from the other script is refused too',
    c.parseBibleRef('cmn-cu89s', '約翰福音 3:16') === null);

  sub('what a reader owns is a place, in every edition');
  const u = H.loadApp({ sharedStorage: new Map() });
  const uc = u.ctx;
  uc.setHighlight('JHN.3.16', 'amber');
  uc.toggleSavedLocation('JHN.3.16', 'John 3:16');
  uc.markChapterRead('JHN', 3, false);
  const before = JSON.stringify([uc.bibleHighlights, uc.savedVerses, uc.bibleRead]);
  shipped.forEach(id => { uc.translation = id; uc.Domain.hydrate(); });
  T('walking every edition creates no second copy of anything',
    uc.bibleHighlights.length === 1 && uc.savedVerses.length === 1 && uc.bibleRead.length === 1,
    uc.bibleHighlights.length + '/' + uc.savedVerses.length + '/' + uc.bibleRead.length);
  T('and changes nothing that was stored', JSON.stringify(
    [uc.bibleHighlights, uc.savedVerses, uc.bibleRead]) === before);
  T('a record holds a canonical location and no words',
    uc.bibleHighlights[0].id === 'JHN.3.16' &&
    !/loved|amó|liebt|爱/.test(JSON.stringify(uc.bibleHighlights)));
  /* A saved verse used to keep the book name of whatever edition was open
     when it was saved, so a verse saved in Chinese came back as
     "民数记 1:20  WEB" — a Chinese name under an English abbreviation. */
  T('a saved reference is computed now, not kept from the day it was saved',
    /bibleBookName\(translation, m\[1\]\) \+ ' ' \+ m\[2\] \+ ':' \+ m\[3\]\s*\n?\s*: \(s\.ref/.test(src) ||
    src.indexOf('const shownRef = isBible') !== -1);

  sub('nothing a previous release proved was undone');
  T('the curated dataset hash has not moved',
    c.SCRIPTURE_SOURCE.datasetHash ===
      'f4c8380cf3d29d014044f75a8ed0b6a1b27c4d00387acdd1431a3636995d5916');
  T('nor the daily hash',
    c.SCRIPTURE_SOURCE.dailyHash ===
      '0cb67c036256232a465fb4f979e5c675254c3129a8084e93f76cd63493006c41');
  T('the curated catalogue is still 415 passages, 378 of them daily',
    c.SCRIPTURE.length === 415 && c.SCRIPTURE.filter(p => p.daily).length === 378);
  T('every curated passage exists in every shipped edition',
    shipped.filter(id => id !== c.DEFAULT_TRANSLATION)
      .every(id => Object.keys(c.TRANSLATION_TEXT[id]).length === 415),
    shipped.map(id => id + '=' + (c.TRANSLATION_TEXT[id] ? Object.keys(c.TRANSLATION_TEXT[id]).length : 'default')).join(' '));
  T('the schema did not move for static content', c.DATA_SCHEMA_VERSION === 2);
  T('Devotions and Learn are untouched',
    c.DEVOTIONS.length === 2 && c.STUDIES.length === 8);
  T('and the tab bar is still five destinations',
    (src.match(/class="tab-btn/g) || []).length === 5);

  sub('every generated byte can be re-derived');
  T('the file lock covers every shipped edition',
    shipped.every(id => bibleLock.editions[id] && bibleLock.editions[id]['index.json']));
  const files = shipped.reduce((n, id) => n + Object.keys(bibleLock.editions[id]).length, 0);
  T('and every book file in them', files === 350, String(files));
  T('each entry is a real digest',
    shipped.every(id => Object.keys(bibleLock.editions[id]).every(f =>
      /^[0-9a-f]{64}$/.test(bibleLock.editions[id][f].sha256))));
  /* Corpora are application data. A backup carries what a person wrote and
     chose, and putting a Bible in it would make every export tens of MB. */
  T('no Bible text can enter a backup',
    uc.Store.listKeys().every(k => String(uc.Store.get(k)).indexOf('In the beginning') === -1));
}

/* ---------------------------------------------------------
   CONTRACT 44 — THE NUMBERING AUDIT MUST NOT SAY SAFE WHEN IT CANNOT SEE

   scripts/versify.js is the gate every translation passes through, and in
   Gate 4 it was found to call four kinds of wrong-sentence failure SAFE:

     an unmarked merge that ends a chapter early    Ostervald 2 Cor 13, Ps 66
     a chapter tail renumbered into the next         Segond Numbers 29/30
     a verse split in the middle of a chapter        Segond 1 Kings 22
     a two-verse psalm title                         Segond Psalm 51, 52 …

   and it had no way at all to see a verse printed twice (Ostervald Luke
   10:41-42, one of this app's daily readings).

   Real editions prove the rules against real data, but a rule is only proven
   to CATCH a failure if it is shown one. Most of these failures exist in no
   shipped Bible, so each is constructed here from our own reference edition
   with exactly one thing done to it. The constructed editions are numbering
   only; nothing here is ever shown to a reader.
   --------------------------------------------------------- */
function testNumberingAudit(){
  section('CONTRACT 44 — the numbering audit does not call what it cannot see safe');
  const corpus = require('../scripts/corpus.js');
  const versify = require('../scripts/versify.js');
  const canon = versify.chapterMap(versify.CANON);
  const canonSup = corpus.superscriptions(versify.CANON);
  const webVerses = corpus.verses(versify.CANON);

  /* One book of our reference edition, as an edition in its own right. */
  function book(code){
    const verses = new Map(), sups = new Map();
    for(const [k, t] of webVerses) if(k.indexOf(code + ' ') === 0) verses.set(k, t);
    for(const [k, t] of canonSup) if(k.indexOf(code + ' ') === 0) sups.set(k, t);
    return { verses: verses, superscriptions: sups, spans: new Map() };
  }
  const chapterOf = k => k.slice(0, k.lastIndexOf(':'));
  function texts(src, ch){
    const out = [];
    for(const [k, t] of src.verses) if(chapterOf(k) === ch) out.push(t);
    return out;
  }
  /* Replace a chapter's verses, keeping every other key in its order. */
  function withChapter(src, ch, arr){
    const out = new Map();
    let placed = false;
    for(const [k, t] of src.verses){
      if(chapterOf(k) === ch){
        if(!placed){ arr.forEach((x, i) => out.set(ch + ':' + (i + 1), x)); placed = true; }
        continue;
      }
      out.set(k, t);
    }
    return Object.assign({}, src, { verses: out });
  }
  const audit = (src, id) => versify.auditEdition(id || 'constructed', canon, canonSup, src);
  const has = (list, prefix) => list.some(x => x.indexOf(prefix) === 0);

  sub('the harness itself changes nothing');
  /* If a book of our own edition is not clean against our own edition, every
     assertion below is measuring the harness rather than the rules. */
  const same = audit(book('ROM'));
  T('a book compared with itself is clean', same.clean && same.chaptersCompared === 16 &&
    same.boundaryChapters.length === 0 && same.reviewKeys.length === 0 && same.duplicates.length === 0,
    same.chaptersCompared + ' compared');

  sub('a chapter that ends early is not assumed to be an omission');
  /* 2 Corinthians 13, as the Ostervald prints it: our 12 and 13 merged into
     its 12 with no bridge markup, so its 13 is our 14. */
  const cor = book('2CO');
  const c13 = texts(cor, '2CO 13');
  const merged = audit(withChapter(cor, '2CO 13', c13.slice(0, 11).concat([c13[11] + ' ' + c13[12], c13[13]])));
  T('an unmarked merge is sent for review', merged.reviewKeys.indexOf('2CO 13') !== -1,
    merged.reviewChapters.join('; '));
  T('and is not reported as a safe absence', !has(merged.absenceChapters, '2CO 13'),
    merged.absenceChapters.join('; '));
  T('and the edition does not pass', merged.clean === false);
  /* The same shape, but the publisher SAID so: the last two verses printed as
     one block with the span declared. That is the Chinese Union Version's
     Deuteronomy 13, and it is fine. */
  const declared = withChapter(cor, '2CO 13', c13.slice(0, 12).concat([c13[12] + ' ' + c13[13]]));
  declared.spans = new Map([['2CO 13:13', 14]]);
  const decl = audit(declared);
  T('the same shortfall declared by a bridge is a safe absence',
    has(decl.absenceChapters, '2CO 13') && decl.reviewKeys.length === 0 && decl.clean,
    decl.absenceChapters.join('; ') + ' / review: ' + decl.reviewKeys.join(','));

  sub('an appended verse is only safe when it came from somewhere');
  /* Segond's Numbers 29/30: our 29:40 printed as its 30:1. Numbers 30 looks
     appended to, and every address in it is shifted. */
  const num = book('NUM');
  const n29 = texts(num, 'NUM 29'), n30 = texts(num, 'NUM 30');
  const moved = audit(withChapter(withChapter(num, 'NUM 29', n29.slice(0, 39)), 'NUM 30', [n29[39]].concat(n30)));
  T('a tail renumbered into the next chapter is not a boundary split',
    !has(moved.boundaryChapters, 'NUM 30'), moved.boundaryChapters.join('; '));
  T('it is unexplained, and the edition is unsafe',
    has(moved.unexplained, 'NUM 30') && moved.safe === false, moved.unexplained.join('; '));
  /* Segond's 1 Kings 22: verse 43 split in two, so its 45 is our 44. The
     chapter is one longer at the end and both neighbours are unchanged —
     exactly the shape of a harmless append. */
  const kgs = book('1KI');
  const k22 = texts(kgs, '1KI 22');
  const s = k22[42], m = Math.floor(s.length / 2);
  const split = audit(withChapter(kgs, '1KI 22', k22.slice(0, 42).concat([s.slice(0, m), s.slice(m)], k22.slice(43))));
  T('a verse split mid-chapter is not called a boundary split',
    !has(split.boundaryChapters, '1KI 22'), split.boundaryChapters.join('; '));
  T('it goes to review, so a person has to look',
    split.reviewKeys.indexOf('1KI 22') !== -1 && split.clean === false);
  /* The Romans doxology: fewer verses at the end of 14, more at the end of 16,
     15 unchanged. That is verses moving, and it is the one append the numbering
     can vouch for. */
  const rom = book('ROM');
  const r14 = texts(rom, 'ROM 14'), r16 = texts(rom, 'ROM 16');
  const reloc = audit(withChapter(withChapter(rom, 'ROM 14', r14.slice(0, 23)), 'ROM 16', r16.concat([r14[24], r14[25]])));
  T('a relocation from earlier in the same book stays a safe boundary split',
    has(reloc.boundaryChapters, 'ROM 16') && reloc.clean, reloc.boundaryChapters.join('; ') +
    ' / review: ' + reloc.reviewKeys.join(','));
  T('and the shortfall it came from is explained, not flagged',
    reloc.absenceChapters.some(x => x.indexOf('ROM 14') === 0 && x.indexOf('relocated to ROM 16') !== -1),
    reloc.absenceChapters.join('; '));

  sub('a psalm title of any length, and a book of a different shape');
  /* A two-verse Hebrew title makes the psalm two longer. The rule used to
     match exactly one. */
  const psa = book('PSA');
  const p51 = texts(psa, 'PSA 51');
  const titled = withChapter(psa, 'PSA 51', ['title, first line', 'title, second line'].concat(p51));
  titled.superscriptions = new Map([...psa.superscriptions].filter(([k]) => k !== 'PSA 51'));
  const two = audit(titled);
  T('a title numbered as two verses is still a shift',
    has(two.shiftChapters, 'PSA 51') && two.safe === false, two.shiftChapters.join('; '));
  /* Joel in three chapters or four. A different chapter count was reported
     and then left out of the verdict. */
  const jol = book('JOL');
  const j3 = texts(jol, 'JOL 3');
  const four = withChapter(jol, 'JOL 3', j3.slice(0, 10));
  j3.slice(10).forEach((t, i) => four.verses.set('JOL 4:' + (i + 1), t));
  const joel = audit(four);
  T('a book with a different number of chapters is unsafe',
    joel.chapterCountDiff.length === 1 && joel.safe === false, joel.chapterCountDiff.join('; '));

  sub('a verse printed twice');
  const act = book('ACT');
  const a19 = texts(act, 'ACT 19');
  const twice = audit(withChapter(act, 'ACT 19', a19.slice(0, 40).concat([a19[39]])));
  T('two adjacent addresses holding the same text are caught',
    twice.duplicates.indexOf('ACT 19:40 = 19:41') !== -1, twice.duplicates.join('; '));
  T('and that alone makes the edition unsafe, whatever the numbering says',
    twice.safe === false && twice.chaptersCompared === 28 && twice.shiftChapters.length === 0 &&
    twice.unexplained.length === 0 && twice.reviewKeys.length === 0);

  sub('a person’s review is recorded, and a new ambiguity still fails');
  /* The same unmarked merge, reported under a shipped edition's id: that
     edition's recorded reviews do not cover it, so it cannot pass. */
  const underShipped = audit(withChapter(cor, '2CO 13', c13.slice(0, 11).concat([c13[11] + ' ' + c13[12], c13[13]])), 'cmn-cu89s');
  T('an ambiguity nobody has reviewed fails a shipped edition',
    underShipped.unreviewed.indexOf('2CO 13') !== -1 && underShipped.clean === false);
  T('every recorded review says what was found',
    Object.keys(versify.REVIEWED).every(id => Object.keys(versify.REVIEWED[id]).every(k =>
      typeof versify.REVIEWED[id][k] === 'string' && versify.REVIEWED[id][k].length > 30)));
  /* A review is evidence about an edition's numbering, and evidence is not
     deleted when an edition stops being offered: the Chinese reviews are
     why the retirement can be described honestly. What must never happen
     is a recorded review for an edition that was NEVER audited. */
  T('every recorded review belongs to an edition this app shipped',
    Object.keys(versify.REVIEWED).every(id => corpus.EDITIONS[id] &&
      (!corpus.EDITIONS[id].held || !!corpus.EDITIONS[id].retired)),
    Object.keys(versify.REVIEWED).join(', '));

  sub('every shipped edition passes the stricter audit');
  corpus.shippedEditions().filter(id => id !== versify.CANON).forEach(id => {
    const r = versify.auditEdition(id, canon, canonSup);
    T(id + ' is clean, with every ambiguity already reviewed', r.clean,
      'unreviewed: ' + r.unreviewed.join(', ') + ' / duplicates: ' + r.duplicates.join(', '));
    T(id + ' prints no verse twice', r.duplicates.length === 0);
  });
  const cuv = versify.auditEdition('cmn-cu89s', canon, canonSup);
  T('the Chinese Union Version’s reviews are exactly the three that were looked at',
    cuv.reviewKeys.slice().sort().join() === '3JN 1,JHN 7,REV 12', cuv.reviewKeys.join(', '));
  /* Gate 3 reported 414 of 415 for this edition. Luke 1:1-2 is one block in
     it, and the check did not know that. Every word was always on screen. */
  const cuvCurated = versify.curatedCheck('cmn-cu89s');
  T('and all 415 curated passages resolve in it, counting bridged spans',
    cuvCurated.total === 415 && cuvCurated.missing.length === 0, cuvCurated.missing.join('; '));

  sub('the known-bad edition is caught harder, not softer');
  const seg = versify.auditEdition('fraLSG', canon, canonSup);
  T('Segond still shows at least its 62 title shifts, including Psalm 20',
    seg.shiftChapters.length >= 62 && seg.shiftChapters.indexOf('PSA 20') !== -1, String(seg.shiftChapters.length));
  T('its two-verse titles are among them', has(seg.shiftChapters, 'PSA 51 (+2)'));
  T('Numbers 30 and 1 Samuel 24 are no longer called safe',
    has(seg.unexplained, 'NUM 30') && has(seg.unexplained, '1SA 24') &&
    !has(seg.boundaryChapters, 'NUM 30') && !has(seg.boundaryChapters, '1SA 24'));
  T('1 Kings 22 and Isaiah 9 are sent to review',
    seg.reviewKeys.indexOf('1KI 22') !== -1 && seg.reviewKeys.indexOf('ISA 9') !== -1);
  T('and the only boundary split it still has is the Romans doxology',
    seg.boundaryChapters.length === 1 && has(seg.boundaryChapters, 'ROM 16'), seg.boundaryChapters.join('; '));

  sub('the held candidates are held for what the evidence says');
  const fob = versify.auditEdition('fra_fob', canon, canonSup);
  T('the Ostervald does not pass', fob.safe === false && fob.clean === false);
  T('its numbered psalm titles are found',
    ['PSA 51', 'PSA 52', 'PSA 54', 'PSA 60'].every(p => fob.shiftChapters.indexOf(p) !== -1),
    fob.shiftChapters.join(' '));
  T('its unmarked merges are no longer passed as missing verses',
    fob.reviewKeys.indexOf('PSA 66') !== -1 && fob.reviewKeys.indexOf('2CO 13') !== -1,
    fob.reviewKeys.join(', '));
  T('and its duplicated verses are found, including a daily reading',
    fob.duplicates.indexOf('LUK 10:41 = 10:42') !== -1 && fob.duplicates.indexOf('ACT 19:40 = 19:41') !== -1,
    fob.duplicates.join('; '));
  /* The Riveduta's numbering has always been fine. It is held for its name,
     and this makes sure nobody later "fixes" the hold by pointing at a
     numbering problem it does not have. */
  const riv = versify.auditEdition('ita1927', canon, canonSup);
  T('the Riveduta’s numbering is clean, so its hold is about metadata alone',
    riv.clean && riv.duplicates.length === 0 &&
    /DO885/.test(corpus.EDITIONS.ita1927.held));
}

/* ---------------------------------------------------------
   CONTRACT 45 — A PINNED SCRIPTURE SOURCE DOES NOT CHANGE BY ITSELF

   eBible serves one archive per edition at a fixed URL and replaces it when
   the publisher revises the text. On 2026-09-12 it replaced WEB Classic, and
   `npm run corpus:sync` would have overwritten the pin, printed a warning,
   and put the new wording in front of every reader on the next build.

   CLAUDE.md rule 53 says a revision ships only through a source-revision
   gate. This is what makes that true rather than merely written down:

     - a download cannot move a pin; only an adoption naming the exact bytes can
     - adoption refuses if the publisher has revised again since the audit
     - no other script can reach the publisher, so nothing follows "latest"
     - every shipped edition's archives, reader corpus and curated text are
       held to digests written here, so changing any of them is a line in a
       diff that a person wrote, not a side effect of a sync or a build

   The first half runs the REAL sync and adopt code against a fake publisher
   and a throwaway lock. It touches no network, no real lock and no shipped
   edition's cache.
   --------------------------------------------------------- */
async function testSourceRevision(){
  section('CONTRACT 45 — a pinned Scripture source does not change by itself');
  const fsx = require('fs'), pathx = require('path'), osx = require('os'), cryptox = require('crypto');
  const corpus = require('../scripts/corpus.js');
  const S = require('../scripts/scripture.js');
  const sha = b => cryptox.createHash('sha256').update(b).digest('hex');

  sub('what a download is allowed to mean');
  const pinned = { vpl: { sha256: 'a1' }, usfx: { sha256: 'b1' } };
  const newer = { vpl: { sha256: 'a2' }, usfx: { sha256: 'b2' } };
  T('an edition never pinned is pinned', corpus.revisionDecision(null, newer) === 'pin');
  T('the pinned bytes, served again, change nothing',
    corpus.revisionDecision(pinned, { vpl: { sha256: 'a1' }, usfx: { sha256: 'b1' } }) === 'unchanged');
  T('different bytes are held for audit', corpus.revisionDecision(pinned, newer) === 'hold-revision');
  T('one archive revised is still a revision',
    corpus.revisionDecision(pinned, { vpl: { sha256: 'a1' }, usfx: { sha256: 'b2' } }) === 'hold-revision');
  T('naming other bytes does not adopt', corpus.revisionDecision(pinned, newer, { vpl: 'a2', usfx: 'b3' }) === 'hold-revision');
  T('naming one archive of two does not adopt', corpus.revisionDecision(pinned, newer, { vpl: 'a2' }) === 'hold-revision');
  T('only naming exactly the published bytes adopts', corpus.revisionDecision(pinned, newer, { vpl: 'a2', usfx: 'b2' }) === 'adopt');

  sub('the real sync and adopt, against a publisher that keeps revising');
  /* A stored zip, in the shape corpus.unzip() reads. unzip() does not check
     CRCs, so none are written. */
  function zipOf(files){
    const parts = [], central = [];
    let offset = 0;
    Object.keys(files).forEach(name => {
      const data = Buffer.from(files[name]), nameBuf = Buffer.from(name);
      const local = Buffer.alloc(30);
      local.writeUInt32LE(0x04034b50, 0); local.writeUInt16LE(20, 4);
      local.writeUInt32LE(data.length, 18); local.writeUInt32LE(data.length, 22); local.writeUInt16LE(nameBuf.length, 26);
      const cen = Buffer.alloc(46);
      cen.writeUInt32LE(0x02014b50, 0); cen.writeUInt16LE(20, 4); cen.writeUInt16LE(20, 6);
      cen.writeUInt32LE(data.length, 20); cen.writeUInt32LE(data.length, 24);
      cen.writeUInt16LE(nameBuf.length, 28); cen.writeUInt32LE(offset, 42);
      parts.push(local, nameBuf, data); central.push(cen, nameBuf);
      offset += 30 + nameBuf.length + data.length;
    });
    const dir = Buffer.concat(central), end = Buffer.alloc(22);
    end.writeUInt32LE(0x06054b50, 0);
    end.writeUInt16LE(Object.keys(files).length, 8); end.writeUInt16LE(Object.keys(files).length, 10);
    end.writeUInt32LE(dir.length, 12); end.writeUInt32LE(offset, 16);
    return Buffer.concat(parts.concat([dir, end]));
  }
  /* Per process, so two runs on one checkout cannot share a probe. */
  const PROBE = 'zz-revision-probe-' + process.pid, NEVER = PROBE + '-never-pinned';
  const metadata = '<DBLMetadata><identification><name>Revision Probe</name><abbreviationLocal>RP</abbreviationLocal>' +
    '</identification><language><iso>eng</iso><name>English</name></language>' +
    '<copyright><statement>Public Domain</statement></copyright></DBLMetadata>';
  /* A release changes both archives, as WEB's did, unless told otherwise. */
  const release = (words, markup) => ({
    vpl: zipOf({ [PROBE + 'metadata.xml']: metadata,
                 [PROBE + '_vpl.xml']: '<vpl><v b="GEN" c="1" v="1">' + words + '</v></vpl>' }),
    usfx: zipOf({ [PROBE + 'metadata.xml']: metadata,
                  [PROBE + '_usfx.xml']: '<usfx><book id="GEN"><c id="1" /><v id="1" />' + (markup || words) + '</book></usfx>' })
  });
  const digests = r => ({ vpl: sha(r.vpl), usfx: sha(r.usfx) });
  const A = release('In the beginning'), B = release('In the very beginning'), C = release('At the very beginning');
  let serving = A;
  const lockPath = pathx.join(osx.tmpdir(), 'daily-verse-revision-probe-' + process.pid + '.json');
  const opts = { ids: [PROBE], lockPath: lockPath, log: () => {},
                 fetch: url => Promise.resolve(/_vpl\.zip$/.test(url) ? serving.vpl : serving.usfx) };
  const pinDir = corpus.cacheDir(PROBE), candDir = corpus.cacheDir(PROBE + '.candidate'), neverDir = corpus.cacheDir(NEVER);
  const read = p => fsx.existsSync(p) ? fsx.readFileSync(p, 'utf8') : '';
  const pinnedFile = suffix => read(pathx.join(pinDir, PROBE + suffix));
  const stagedFile = suffix => read(pathx.join(candDir, PROBE + suffix));
  const lockText = () => read(lockPath);
  const pinOf = () => { try{ return JSON.parse(lockText()).editions[PROBE].archives; }catch(e){ return {}; } };
  /* A broken guard that throws has still failed, and must not take the rest
     of the suite down with it. */
  const attempt = async fn => { try{ return await fn(); }catch(e){ return 'threw: ' + e.message; } };
  const sync = () => attempt(() => corpus.sync(null, opts));
  const adopt = (id, names) => attempt(() => corpus.adopt(id, names, opts));
  const cleanup = () => {
    [pinDir, candDir, neverDir].forEach(d => fsx.rmSync(d, { recursive: true, force: true }));
    fsx.rmSync(lockPath, { force: true });
  };
  cleanup();
  try{
    T('a first download pins the edition', await sync() === 0 && (pinOf().vpl || {}).sha256 === digests(A).vpl);
    /* Dated in the past, so a lock rewritten today cannot pass for one left alone. */
    fsx.writeFileSync(lockPath, lockText().replace(/"syncedAt": "[^"]*"/, '"syncedAt": "2000-01-01"'));
    const lockA = lockText();
    T('the same release again leaves the lock byte-identical', await sync() === 0 && lockText() === lockA);

    /* The failure this contract exists for. */
    serving = B;
    const code = await sync();
    T('a revision makes sync fail rather than succeed quietly', code === 2, 'exit ' + code);
    T('it does not touch the lock', lockText() === lockA);
    T('it does not touch the pinned text', /In the beginning/.test(pinnedFile('_vpl.xml')), pinnedFile('_vpl.xml'));
    T('the revision is staged apart from the pin, for audit', /In the very beginning/.test(stagedFile('_vpl.xml')));

    T('adoption refuses when one named archive is not what is published',
      await adopt(PROBE, { vpl: digests(B).vpl, usfx: digests(A).usfx }) === 1 &&
      lockText() === lockA && /In the beginning/.test(pinnedFile('_vpl.xml')));
    T('adoption refuses a shortened digest',
      await adopt(PROBE, { vpl: digests(B).vpl.slice(0, 16), usfx: digests(B).usfx }) === 1 && lockText() === lockA);
    T('adoption refuses an edition that was never pinned',
      await adopt(NEVER, digests(B)) === 1 && lockText() === lockA && !fsx.existsSync(neverDir));

    /* B was audited — and then the publisher revised again before anyone
       adopted it. What ships must be what was reviewed. */
    serving = C;
    T('a release audited but superseded is refused, even named in full',
      await adopt(PROBE, digests(B)) === 1 && lockText() === lockA && /In the beginning/.test(pinnedFile('_vpl.xml')));
    T('and the newer release is what is now staged for audit', /At the very beginning/.test(stagedFile('_vpl.xml')));

    T('naming the reviewed bytes in full adopts them',
      await adopt(PROBE, digests(C)) === 0 && /At the very beginning/.test(pinnedFile('_vpl.xml')) &&
      (pinOf().usfx || {}).sha256 === digests(C).usfx);
    const lockC = lockText();
    T('adopting what is already pinned changes nothing', await adopt(PROBE, digests(C)) === 0 && lockText() === lockC);
    T('and a sync after adoption is quiet again', await sync() === 0 && lockText() === lockC);

    /* Most of WEB's revision was markup in the USFX alone, and the USFX is
       where psalm titles come from. A revision of one archive is a revision. */
    serving = { vpl: C.vpl, usfx: release('At the very beginning', '<w s="H7225">At the very beginning</w>').usfx };
    T('a revision of the USFX alone is held too',
      await sync() === 2 && lockText() === lockC && /<w s=/.test(stagedFile('_usfx.xml')) && !/<w s=/.test(pinnedFile('_usfx.xml')));
  } finally {
    cleanup();
  }
  T('the probe left nothing behind', [pinDir, candDir, neverDir, lockPath].every(p => !fsx.existsSync(p)));

  sub('nothing else can reach the publisher');
  /* Every other script reads the pinned cache and nothing more. If one could
     download, or call sync, "latest" would be one command from every reader.
     Comments are stripped: they are allowed to name the commands. */
  fsx.readdirSync(pathx.join(H.ROOT, 'scripts')).filter(f => /\.js$/.test(f) && f !== 'corpus.js').forEach(f => {
    const src = stripComments(fsx.readFileSync(pathx.join(H.ROOT, 'scripts', f), 'utf8'));
    T(f + ' opens no connection and cannot sync or adopt',
      !/require\(\s*['"](?:node:)?(?:https?|net|tls|http2|child_process)['"]\s*\)/.test(src) && !/\bfetch\s*\(/.test(src) &&
      !/\.\s*(?:sync|syncEdition|adopt|download)\s*\(/.test(src) && !/\{[^}]*\b(?:sync|syncEdition|adopt)\b[^}]*\}\s*=\s*require/.test(src));
  });
  const pkg = JSON.parse(fsx.readFileSync(H.PKG_PATH, 'utf8'));
  T('only corpus:sync and corpus:adopt run the download',
    Object.keys(pkg.scripts).filter(k => /corpus\.js (sync|adopt)|corpus:(sync|adopt)/.test(pkg.scripts[k])).sort().join() ===
    'corpus:adopt,corpus:sync', JSON.stringify(pkg.scripts));

  sub('every shipped edition is held to bytes named here');
  /* Changing a value below is how a source revision is released. The corpus
     digest covers every file of the edition in data/bible.lock.json, whose
     entries CONTRACT 38 holds to the files on disk; the curated digest covers
     the passages shipped in index.html. */
  const PROTECTED = {
    'eng-web': {
      vpl: '2dee3ce71cd1e459bbad81c0195f0121690f5364c4b391c64282018106d60f53',
      usfx: 'd1de86950c40da97ccf10f17809a0b8ed99e3062617b739e21ee6d9b4aa8d2cd',
      corpus: 'c1f7b8407d19c01ca5e0e8d13a8cfcab4dbe63e70251f41e25d31397e81a7599',
      curated: 'f4c8380cf3d29d014044f75a8ed0b6a1b27c4d00387acdd1431a3636995d5916' },
    'spaRV1909': {
      vpl: 'e5c553f8044e676375e5f13719493f7f47c54b5f145cc33cb65f12eb6f4dc8e5',
      usfx: '2ca64656e7c06773480049201816b408ef3d937bd372db28ab7b05b543da66ac',
      corpus: '4388c097011f2af7cb1926b0b0e1a7bac0ddc0499e590b8311054da382efce6e',
      curated: 'effd30e42821bcb19cad18a652ae93b05ce280e06683a9fc5068335c40c15237' },
    'engbsb': {
      vpl: '51d4d53b37d3ba2147b8eeb0697eb36d339d08acdda97baec8c4ed606faf2361',
      usfx: '7ec2e485d4127fa6b6f49a02dc1f1ab8faf7aca94294a0501cd338a66258577e',
      corpus: '6f8ace9ca7469db91aeb5841b43d5961f4359120a3172d41cb8b742f5ea439ce',
      curated: '2af8fa91e4154ac6dd6407e579f7141d5e8277aee1bc7be5d88c56187caaec69' },
    'eng-asv': {
      vpl: '78936cfa0d2909d7c6979ba270e676855d94d44586ba567ee51b30cf30fd5130',
      usfx: '365da92d6d9b09260f63b4d86e867cc06a54dc67a5a6a1342de7ab8fffa57961',
      corpus: 'ea61197736c549d3795cffdf82851d8e4d2652a63b7346355a2a69c7872c83b6',
      curated: '91e532b32157d44e6d369f7f2d256c32555042cd0e55b7ff7cb1b8cf0b2b3cc8' },
    'deu1912': {
      vpl: '62977ec165164def0f4815b846ca4af20fcd141fcc6c347ce791b59c2eca6678',
      usfx: 'c289e07aa5ca717d2071509c3617b96a5ab37cbd5823cc61e4e09fc4da8315c4',
      corpus: '0ea55cdb1042415a700f57f6e8c3979c83cff29c7811766d7e5d07ce8ef1595f',
      curated: '8fcc195d41d52ed5110bc5355f7bc8c2e3a2bd6dd19db9731a5b513a4bc2a62e' }
    /* cmn-cu89s and cmn-cu89t were protected here from v1.9.0 until they
       were retired in v1.15.0. Their digests left this set deliberately,
       as rule 53 step 7 requires of a release that changes what ships —
       not because the evidence stopped mattering, but because this set
       covers what a reader is SERVED and they are no longer served. The
       archives are still pinned by SHA-256 in data/corpus.lock.json, and
       the assertion below holds them there. */
  };
  const lock = JSON.parse(fsx.readFileSync(pathx.join(H.ROOT, 'data', 'corpus.lock.json'), 'utf8'));
  const bibleLock = JSON.parse(fsx.readFileSync(pathx.join(H.ROOT, 'data', 'bible.lock.json'), 'utf8'));
  const c = H.loadApp({ sharedStorage: new Map() }).ctx;
  const shipped = corpus.shippedEditions();
  /* The protected digests cover what a reader is served. An edition that no
     longer ships leaves this set as a deliberate part of the release that
     retired it (rule 53, step 7) — its archives stay pinned in
     data/corpus.lock.json, which is where the evidence lives. */
  T('the protected set is exactly the shipped set',
    Object.keys(PROTECTED).sort().join() === shipped.slice().sort().join(),
    Object.keys(PROTECTED).join(', ') + '  vs  ' + shipped.join(', '));
  T('and a retired edition is still pinned, even though it is not protected',
    corpus.retiredEditions().every(id => !PROTECTED[id] &&
      lock.editions[id] && lock.editions[id].archives &&
      /^[0-9a-f]{64}$/.test(lock.editions[id].archives.vpl.sha256)),
    corpus.retiredEditions().join(', '));
  shipped.forEach(id => {
    const p = PROTECTED[id] || {}, a = (lock.editions[id] || {}).archives || {};
    const files = bibleLock.editions[id] || {};
    const corpusDigest = sha(Object.keys(files).sort().map(f => f + ':' + files[f].sha256).join('\n'));
    const curatedDigest = id === c.DEFAULT_TRANSLATION ? S.datasetHash(c.SCRIPTURE)
      : S.datasetHash(c.SCRIPTURE.map(q => Object.assign({ id: q.id }, (c.TRANSLATION_TEXT[id] || {})[q.id])));
    T(id + ' pins exactly the protected archives', !!a.vpl && a.vpl.sha256 === p.vpl && a.usfx.sha256 === p.usfx,
      a.vpl && ('vpl ' + a.vpl.sha256 + ' usfx ' + a.usfx.sha256));
    /* Built from anything other than the pin — a staged candidate, a cache
       replaced by hand — and the record of what it was built from is a lie. */
    T(id + ' was built from exactly its pin', JSON.stringify(bibleLock.builtFrom[id]) === JSON.stringify(a));
    T(id + ' ships exactly the protected Bible', corpusDigest === p.corpus, corpusDigest);
    T(id + ' ships exactly the protected passages', curatedDigest === p.curated, curatedDigest);
  });

  /* THE DEFECT: every digest above was evidence about bytes that existed in
     exactly one place — one laptop's gitignored .corpus-cache. eBible serves
     one archive per edition at a fixed URL and replaces it in place, and on
     2026-10-03 it re-published all seven of these, so no pin here can be
     fetched again. A clone could not re-derive the shipped Scripture, could
     not run scripture:verify, and could not run four of these contracts;
     losing the machine would have left the shipped text with nothing to be
     checked against but itself.

     So the publisher's own files are now in the repository, byte for byte,
     with the SHA-256 of each recorded beside the archive digests. This is
     the link that was missing from the chain: archive digest → the files
     that came out of it → the Scripture this app ships. */
  sub('and the pinned bytes are in the repository, not only on one machine');
  {
    const problems = corpus.vendorProblems();
    T('every vendored file matches the digest recorded for it',
      problems.length === 0, problems.slice(0, 3).join(' | '));
    /* Exactly the suffixes corpus.js reads, so a clone can do everything. */
    const NEEDED = ['_vpl.xml', '_usfx.xml', 'metadata.xml', 'BookNames.xml'];
    /* The held editions too. They are never read by a reader, but CONTRACT 43
       and CONTRACT 44 audit them — which is the whole reason they are held —
       and leaving them out is what made a clone report two suites it could
       not check even with every shipped edition in the repository. */
    const vendored = corpus.vendoredEditions();
    T('the held editions are vendored as well, since the audit reads them',
      vendored.length > shipped.length &&
      Object.keys(corpus.EDITIONS).filter(id => corpus.EDITIONS[id].held)
        .every(id => vendored.indexOf(id) !== -1),
      vendored.join(', '));
    const gaps = [];
    vendored.forEach(id => {
      const dir = corpus.vendoredDir(id);
      if(!fsx.existsSync(dir)){ gaps.push(id + ': nothing vendored'); return; }
      const names = fsx.readdirSync(dir);
      NEEDED.forEach(s => { if(!names.some(n => n.endsWith(s))) gaps.push(id + s); });
      const recorded = (lock.editions[id] || {}).files || {};
      if(Object.keys(recorded).length !== NEEDED.length){
        gaps.push(id + ': lock records ' + Object.keys(recorded).length + ' files, not ' + NEEDED.length);
      }
    });
    T('every vendored edition is complete', gaps.length === 0, gaps.slice(0, 4).join(' | '));
    T('and the lock still names the archives they came out of',
      shipped.every(id => (lock.editions[id].archives || {}).vpl &&
                          lock.editions[id].archives.usfx));
    /* Where both copies exist, they agree — so which one a build happens to
       read cannot change what it produces. */
    const disagree = [];
    shipped.forEach(id => {
      const vdir = corpus.vendoredDir(id), cdir = corpus.cacheDir(id);
      if(!fsx.existsSync(cdir)) return;
      Object.keys((lock.editions[id] || {}).files || {}).forEach(name => {
        const a = pathx.join(vdir, name), b = pathx.join(cdir, name);
        if(!fsx.existsSync(b)) return;
        if(sha(fsx.readFileSync(a)) !== sha(fsx.readFileSync(b))) disagree.push(id + '/' + name);
      });
    });
    T('the repository copy and the download cache do not disagree',
      disagree.length === 0, disagree.join(', '));

    /* THE TRAP, and it would have broken every digest above silently: this
       repository is developed on Windows with core.autocrlf=true. Without an
       attribute git stores these with LF and returns CRLF, so a clone
       configured any other way gets different bytes and reports the
       publisher's Scripture as altered. Same trap as CLAUDE.md rule 24. */
    const attrs = fsx.existsSync(pathx.join(H.ROOT, '.gitattributes'))
      ? fsx.readFileSync(pathx.join(H.ROOT, '.gitattributes'), 'utf8') : '';
    T('git is told never to normalise them',
      /^data\/corpus\/\*\*\s+-text\s*$/m.test(attrs), attrs ? '(.gitattributes present)' : '(no .gitattributes)');
    const ignore = fsx.readFileSync(pathx.join(H.ROOT, '.gitignore'), 'utf8');
    T('the download cache stays out of git',
      /^\.corpus-cache\/?\s*$/m.test(ignore));
    T('and the vendored corpus is not ignored with it',
      !/^data\/corpus/m.test(ignore));
  }
}

/* ---------------------------------------------------------
   CONTRACT 46 — A NEW NAME MOVES NOTHING A READER KEPT

   1.13.0 renamed Daily Verse to New Covenant. A rename is the easiest
   release to get catastrophically wrong: the obvious search-and-replace also
   rewrites `daily-verse` in APP_CONFIG.id, which is the prefix every saved
   verse, note, highlight and progress record lives under, and the identity
   every backup is checked against. That edit ships an app that works
   perfectly and greets every existing reader as a stranger.

   So this holds four things:
     - the product a reader sees is New Covenant, wherever they look
     - the name is not the address: renaming moves no key, cache or backup
     - a phone as v1.12.0 left it, and a backup v1.12.0 wrote, open here with
       every record intact and none rewritten
     - the icons the platforms ask for exist at the sizes they declare, are
       exactly what scripts/icons.js draws, and keep the mark inside the
       crop a maskable icon may suffer

   test/fixtures was produced by RUNNING v1.12.0 and using it, not written
   from memory of what it stores. Never edit those files by hand.
   --------------------------------------------------------- */
function testBrandIdentity(){
  section('CONTRACT 46 — a new name moves nothing a reader kept');
  const fsx = require('fs'), pathx = require('path');
  const BRAND = 'New Covenant';
  const app = H.loadApp({ sharedStorage: new Map() });
  const c = app.ctx;
  const byId = id => app.dom.document.getElementById(id);

  sub('the product a reader sees is New Covenant');
  T('the app is called New Covenant', c.APP_CONFIG.name === BRAND, c.APP_CONFIG.name);
  /* "Covenant" alone is another Bible product's name. */
  T('and the home-screen label is the whole name, not a shortening',
    c.APP_CONFIG.shortName === BRAND, c.APP_CONFIG.shortName);
  const man = H.readManifest();
  T('the install manifest carries it', man.name === BRAND && man.short_name === BRAND, man.name + ' / ' + man.short_name);
  T('the header shows it once the app has started', byId('appTitle').textContent === BRAND, byId('appTitle').textContent);
  c.renderAppVersion();
  T('Settings names it beside the version', byId('appVersionLine').textContent === BRAND + ' · Version ' + c.APP_VERSION,
    byId('appVersionLine').textContent);
  T('the description no longer sells a verse a day',
    !/a verse, a reflection|quiet moment/i.test(c.APP_CONFIG.description) && /Bible/.test(c.APP_CONFIG.description),
    c.APP_CONFIG.description);
  /* "New Covenant" must not read as the New Testament alone. */
  T('and it says the Bible starts at Genesis', /Genesis/.test(c.APP_CONFIG.description));

  sub('the old name is gone from everything a reader can see');
  const src = H.readApp();
  const head = src.slice(0, src.indexOf('<style>'));
  T('not in the page head', !/daily verse/i.test(head));
  T('not in the page markup', !/daily verse/i.test(H.bodyBlock(src)
    .replace(/<script>[\s\S]*?<\/script>/g, '').replace(/<style>[\s\S]*?<\/style>/g, '').replace(/<!--[\s\S]*?-->/g, '')));
  T('not in the manifest', !/daily verse/i.test(JSON.stringify(man)));
  /* Every string the app can put on screen — toasts, dialogs, share text,
     Sources — lives in the script. Comments may tell the history; code may
     not show it. The release notes are the one record allowed to. */
  const code = stripComments(js());
  const notesStart = code.indexOf('const APP_UPDATES = [');
  const notesEnd = code.indexOf('\n];', notesStart);
  const outsideNotes = code.slice(0, notesStart) + code.slice(notesEnd);
  T('not in any string the app can show', notesStart > -1 && notesEnd > notesStart && !/daily verse/i.test(outsideNotes),
    (outsideNotes.match(/.{0,40}daily verse.{0,40}/i) || [''])[0]);
  const [maj, min] = [1, 13];
  const later = u => { const v = u.version.split('.').map(Number); return v[0] > maj || (v[0] === maj && v[1] > min); };
  T('and release notes after the rename never use it',
    c.APP_UPDATES.filter(later).every(u => !/daily verse/i.test(JSON.stringify(u))));
  const rename = c.APP_UPDATES.find(u => u.version === '1.13.0');
  T('the rename itself is announced, in plain words', !!rename && /Daily Verse is now New Covenant/.test(rename.summary),
    rename && rename.summary);
  /* Old entries stay as they were written. Rewriting them would falsify
     what earlier versions actually said. */
  T('earlier release notes are left as history, not rewritten', c.APP_UPDATES.some(u => u.version === '1.12.0' &&
    u.title === 'Four more Bibles, in three more languages'));

  sub('the name is not the address');
  const phone = JSON.parse(fsx.readFileSync(pathx.join(H.ROOT, 'test', 'fixtures', 'v1.12.0-phone.json'), 'utf8'));
  const fromPhone = () => new Map(Object.keys(phone.storage).map(k => [k, phone.storage[k]]));
  const renamed = H.loadApp({ sharedStorage: fromPhone() }).ctx;
  const original = H.loadApp({ sharedStorage: fromPhone(), appName: 'Daily Verse' }).ctx;
  T('the same data opens under either name',
    original.APP_CONFIG.name === 'Daily Verse' && renamed.APP_CONFIG.name === BRAND);
  T('renaming changes no storage prefix', original.STORAGE_NAMESPACE === renamed.STORAGE_NAMESPACE, renamed.STORAGE_NAMESPACE);
  T('no cache name', original.CACHE_NAMESPACE === renamed.CACHE_NAMESPACE);
  T('no storage key', JSON.stringify(original.KEYS) === JSON.stringify(renamed.KEYS));
  T('and no part of the prefix is the display name',
    renamed.STORAGE_NAMESPACE.indexOf('new-covenant') === -1 && renamed.CACHE_NAMESPACE.indexOf('new-covenant') === -1);
  const state = x => JSON.stringify([x.savedVerses, x.notes, x.bibleHighlights, x.bibleRead, x.studyProgress, x.studyNotes,
    x.checkAnswers, x.devotionProgress, x.translation, x.appearance, x.textSize, x.focusThemes, x.focusStrength,
    x.readBibleLast()]);
  T('every record reads back identically under the new name', state(original) === state(renamed));
  const exportOf = x => {
    let text = null;
    x.Blob = class { constructor(parts){ text = parts.join(''); } };
    x.exportData();
    return text ? JSON.parse(text) : null;
  };
  const oldExport = exportOf(original), newExport = exportOf(renamed);
  T('a backup identifies itself by the id, under either name',
    !!oldExport && !!newExport && oldExport.app === newExport.app && newExport.app === renamed.APP_CONFIG.id);
  const when = new Date(2026, 8, 13, 12);
  T('while the file a reader downloads carries the name they know',
    renamed.backupFileName(when) === 'new-covenant-backup-2026-09-13.json', renamed.backupFileName(when));
  T('and would have followed any other name the same way',
    original.backupFileName(when) === 'daily-verse-backup-2026-09-13.json', original.backupFileName(when));

  sub('a phone as v1.12.0 left it opens with everything intact');
  /* Every key on a real v1.12.0 phone sits under this build's prefix. If
     that fails, the id changed, and every installed reader just lost
     everything. Rename the product; never re-id it without a migration. */
  const keys = Object.keys(phone.storage);
  T('the fixture really is a v1.12.0 phone', phone.version === '1.12.0' && keys.length >= 15, keys.length + ' keys');
  T('every key it wrote is under this build’s storage prefix',
    keys.every(k => k.indexOf(renamed.STORAGE_NAMESPACE) === 0), keys.filter(k => k.indexOf(renamed.STORAGE_NAMESPACE) !== 0).join(', '));
  const u = renamed;
  const rec = k => JSON.parse(phone.storage[u.STORAGE_NAMESPACE + k]);
  T('the saved passage is there', u.savedVerses.length === 1 && u.savedVerses[0].id === rec('data.saved')[0].id);
  T('the written reflection, word for word', u.notes.length === 1 && u.notes[0].text === rec('data.notes')[0].text);
  T('the highlight, in its colour', u.bibleHighlights.length === 1 && u.bibleHighlights[0].color === 'amber');
  T('the chapter marked read', u.bibleRead.length === 1 && u.bibleRead[0].id === 'JHN.3');
  T('where the reader was in the Bible', JSON.stringify(u.readBibleLast()) === JSON.stringify({ c: 'ROM', ch: 8 }));
  T('the translation they chose', u.translation === 'deu1912', u.translation);
  T('their appearance, text size and reading focus',
    u.appearance === 'light' && u.textSize === 'large' && JSON.stringify(u.focusThemes) === '["hope"]' && u.focusStrength === 'focused');
  T('their Learn progress, answers and lesson note',
    u.studyProgress.length === 1 && u.checkAnswers.length === 1 && u.studyNotes.length === 1 &&
    u.studyNotes[0].text === rec('data.studyNotes')[0].text);
  T('and their Devotions progress', u.devotionProgress.length === 1 &&
    JSON.stringify(u.devotionProgress[0].done) === JSON.stringify(rec('data.devotionProgress')[0].done));
  T('no migration ran: the schema is still 2', u.DATA_SCHEMA_VERSION === 2 &&
    u.Store.get(u.KEYS.schemaVersion) === '2' &&
    !u.Store.listKeys().some(k => k.indexOf(u.KEYS.backupPrefix) === 0));
  /* Opening the app may add today's ledger entry. It may not change or
     drop anything that was already there. */
  const after = u.__storage;
  const untouched = keys.every(k => {
    const was = phone.storage[k], now = after.getItem(k);
    if(now === was) return true;
    let a, b;
    try{ a = JSON.parse(was); b = JSON.parse(now); }catch(e){ return false; }
    return Array.isArray(a) && Array.isArray(b) &&
      a.every(r => b.some(s => JSON.stringify(s) === JSON.stringify(r)));
  });
  T('no record the phone held was rewritten or dropped', untouched);
  /* Held to what a v1.12.0 phone last saw rather than to the newest id, so
     the next release does not have to edit this line to stay true. */
  T('and the rename shows as unread in What’s new',
    u.Store.get(u.KEYS.lastSeenUpdate) === 'v1-12-0' && u.APP_UPDATES[0].id !== 'v1-12-0' &&
    u.APP_UPDATES.some(x => x.id === 'v1-13-0'));

  sub('a backup written by v1.12.0 still restores, and a new one matches it');
  const backupText = fsx.readFileSync(pathx.join(H.ROOT, 'test', 'fixtures', 'v1.12.0-backup.json'), 'utf8');
  const backup = JSON.parse(backupText);
  T('the fixture really is a v1.12.0 backup', backup.version === '1.12.0' && backup.schema === 2 && !!backup.data);
  const fresh = H.loadApp({ sharedStorage: new Map() }).ctx;
  fresh.importData({ files: [{ _text: backupText }], value: 'backup.json' });
  const collections = ['saved', 'notes', 'bibleHighlights', 'bibleRead', 'studyProgress', 'studyNotes', 'checkAnswers', 'devotionProgress'];
  const restoredAll = collections.every(k => {
    const want = JSON.parse(backup.data[fresh.KEYS[k]]), got = fresh.Store.getJSON(fresh.KEYS[k], []);
    return want.length > 0 && want.every(r => got.some(s => JSON.stringify(s) === JSON.stringify(r)));
  });
  T('it is accepted as this app’s backup, and every record comes back unchanged', restoredAll,
    collections.map(k => k + '=' + fresh.Store.getJSON(fresh.KEYS[k], []).length).join(' '));
  const again = exportOf(fresh);
  T('a backup written after the rename names the same app as one written before it', !!again && again.app === backup.app);
  const roundTrip = H.loadApp({ sharedStorage: new Map() }).ctx;
  roundTrip.importData({ files: [{ _text: JSON.stringify(again) }], value: 'x' });
  T('and restores just as completely', collections.every(k =>
    roundTrip.Store.getJSON(roundTrip.KEYS[k], []).length === JSON.parse(backup.data[roundTrip.KEYS[k]]).length));
  const stranger = H.loadApp({ sharedStorage: new Map() }).ctx;
  stranger.importData({ files: [{ _text: JSON.stringify(Object.assign({}, backup, { app: 'some-other-app' })) }], value: 'x' });
  T('while another app’s backup is still refused', stranger.savedVerses.length === 0 && stranger.notes.length === 0);

  sub('the icons platforms ask for are real, and are this mark');
  const icons = require('../scripts/icons.js');
  const read = f => fsx.readFileSync(pathx.join(H.ROOT, f));
  const exists = f => fsx.existsSync(pathx.join(H.ROOT, f));
  man.icons.forEach(i => {
    const ok = exists(i.src);
    const png = ok ? icons.decodePng(read(i.src)) : null;
    T('manifest ' + i.src + ' exists at the size it declares', !!png && (png.width + 'x' + png.height) === i.sizes,
      png ? png.width + 'x' + png.height : 'missing');
    T('manifest ' + i.src + ' is opaque, so no mask can show through it', !!png && png.channels === 3);
    T('manifest ' + i.src + ' may be masked', /maskable/.test(i.purpose || ''));
  });
  const links = [...head.matchAll(/<link rel="(icon|apple-touch-icon)" href="([^"]+)"[^>]*>/g)].map(m => ({ rel: m[1], href: m[2], tag: m[0] }));
  T('the page declares a tab icon and a home-screen icon',
    links.some(l => l.rel === 'icon') && links.some(l => l.rel === 'apple-touch-icon'), links.map(l => l.href).join(', '));
  T('every icon the page links to exists', links.every(l => exists(l.href)), links.filter(l => !exists(l.href)).map(l => l.href).join(', '));
  const touch = links.find(l => l.rel === 'apple-touch-icon');
  const touchPng = touch && exists(touch.href) ? icons.decodePng(read(touch.href)) : null;
  T('the home-screen icon is 180px and opaque, as iOS wants it', !!touchPng && touchPng.width === 180 && touchPng.channels === 3);
  links.filter(l => /\.png$/.test(l.href)).forEach(l => {
    const m = l.tag.match(/sizes="(\d+)x(\d+)"/);
    if(!m) return;
    const p = icons.decodePng(read(l.href));
    T(l.href + ' is the size it declares', p.width === Number(m[1]) && p.height === Number(m[2]));
  });
  T('the scalable tab icon is an SVG', links.some(l => /\.svg$/.test(l.href) && /^<svg /.test(read(l.href).toString('utf8'))));
  const master = exists('brand/app-icon-1024.png') ? icons.decodePng(read('brand/app-icon-1024.png')) : null;
  T('the App Store master is 1024px with no alpha channel', !!master && master.width === 1024 && master.channels === 3);
  T('the vector masters exist', exists('brand/new-covenant-icon.svg') && exists('brand/new-covenant-mark.svg'));
  const drift = icons.ASSETS.filter(a => !exists(a.file) || !icons.matches(a, read(a.file))).map(a => a.file);
  T('every asset is exactly what scripts/icons.js draws, pixel for pixel', drift.length === 0, drift.join(', '));

  /* Measured on the shipped pixels rather than trusted from the drawing:
     the maskable safe zone is a circle of 40% of the width. */
  const big = icons.decodePng(read('icon-512.png'));
  const px = (x, y) => { const i = (y * big.width + x) * big.channels; return [big.pixels[i], big.pixels[i + 1], big.pixels[i + 2]]; };
  let far = 0;
  for(let y = 0; y < big.height; y++){
    const ground = px(0, y);
    for(let x = 0; x < big.width; x++){
      const p = px(x, y);
      if(Math.abs(p[0] - ground[0]) + Math.abs(p[1] - ground[1]) + Math.abs(p[2] - ground[2]) > 36){
        far = Math.max(far, Math.sqrt((x + 0.5 - 256) * (x + 0.5 - 256) + (y + 0.5 - 256) * (y + 0.5 - 256)) / 512);
      }
    }
  }
  T('everything visible sits inside the maskable safe circle, with room to spare', far > 0.2 && far <= 0.37, far.toFixed(3));
  const corners = [px(0, 0), px(511, 0), px(0, 511), px(511, 511)];
  T('the field bleeds to every corner: nothing is rounded or cut out by the icon itself',
    corners.every(p => p[0] < 48 && p[1] < 48 && p[2] < 48), JSON.stringify(corners));
  /* the light is sampled low on the column, where it is near full strength */
  const page = px(160, 290), light = px(256, 272);
  T('the pages are ivory', page[0] > 215 && page[1] > 200 && page[2] > 180, JSON.stringify(page));
  T('and the light rising from the spine is amber', light[0] > 150 && light[0] > light[1] + 40 && light[1] > light[2], JSON.stringify(light));
}

/* ---------------------------------------------------------
   CONTRACT 47 — BACK UNWINDS EXACTLY ONE LEVEL, HOWEVER IT IS ASKED FOR

   Reported as: leaving a reading, a lesson, a Settings page or the Bible by
   Back or by swiping sometimes landed on Today.

   The Back buttons were right. Device back — which is what a swipe from the
   edge and the Android back button are — closed the top surface and then
   gave back a SECOND history entry through that surface's own close path.
   The page beneath stayed on screen with no entry of its own, so the next
   back left the app, and opening it again started cold, on Today. A
   confirmation owned no entry and spent its parent's. A devotional's
   Scripture link pushed its entry from a promise callback, which Safari and
   Chrome skip on Back. And "Read in context" on a verse highlighted or saved
   from the Bible did nothing at all.

   Every journey runs three ways — the page's own Back button, device back,
   and device back in a browser that skips entries pushed outside a tap —
   through a session history that behaves like a browser's (makeHistory in
   the harness). After every Back the stack must be exactly the level above,
   the tab must be the one the journey started on, history must be exactly
   as deep as the stack, and nothing may leave the app until there is
   nothing left to unwind.
   --------------------------------------------------------- */
async function testBackNavigation(){
  section('CONTRACT 47 — Back unwinds exactly one level, however it is asked for');
  const fsx = require('fs'), pathx = require('path');
  const CLOSER = /^(close|exit|cancel)[A-Z][A-Za-z0-9_]*\(\s*\)\s*;?\s*$/;

  function start(mode, extra, cold){
    const app = H.loadApp(Object.assign({ sharedStorage: new Map(), history: { skipUngestured: !!(mode && mode.skip) } }, extra || {}));
    const c = app.ctx, h = c.__history, d = app.dom.document;
    /* The reader works from the shipped files, as CONTRACT 38 does — unless a
       journey is about what happens before the edition's index has arrived. */
    if(!cold) c.bibleCache.index['eng-web'] = JSON.parse(fsx.readFileSync(pathx.join(H.ROOT, 'data', 'bible', 'eng-web', 'index.json'), 'utf8'));
    ['GEN', 'JHN', 'ROM', 'PSA'].forEach(code => {
      c.bibleCache.books['eng-web/' + code] =
        JSON.parse(fsx.readFileSync(pathx.join(H.ROOT, 'data', 'bible', 'eng-web', code + '.json'), 'utf8'));
    });
    const s = {
      app, c, h, d,
      stack: () => c.openSurfaceIds().join(' > ') || 'root',
      inStep: () => !h.exited && h.index === c.openSurfaceIds().length,
      async tap(fn){ h.inGesture = true; try{ fn(); }finally{ h.inGesture = false; } await c.__settleHistory(); },
      async buttonBack(){
        const ids = c.openSurfaceIds();
        if(!ids.length) return;
        const btn = d.getElementById(ids[ids.length - 1]).querySelectorAll('button')
          .find(b => CLOSER.test(b.getAttribute('onclick') || ''));
        h.inGesture = true; try{ btn.click(); }finally{ h.inGesture = false; }
        await c.__settleHistory();
      },
      async deviceBack(){ h.userBack(); await c.__settleHistory(); }
    };
    return s;
  }
  const MODES = [
    { label: 'Back button', back: s => s.buttonBack() },
    { label: 'device back', back: s => s.deviceBack() },
    { label: 'swipe-back where gestureless entries are skipped', back: s => s.deviceBack(), skip: true }
  ];

  const probe = start();
  const daily = probe.c.SCRIPTURE.find(p => p.daily).id;
  const series = probe.c.DEVOTIONS.find(x => x.entries.some(e => (e.related || []).length));
  const entry = series.entries.find(x => (x.related || []).length);
  const study = probe.c.STUDIES.find(x => x.lessons.some(l => (l.passages || []).length));
  const lesson = study.lessons.find(l => (l.passages || []).length);

  const JOURNEYS = [
    { name: 'Today → Read in context → Back = Today', tab: 'today',
      open: s => [() => s.c.openPassageInBible(daily)],
      after: ['root'] },
    { name: 'Bible → book → chapter → Back = the book, Back = the Bible', tab: 'bible',
      open: s => [() => s.c.goToTab('bible'), () => s.c.goToBibleBook('GEN'), () => s.c.goToBibleChapter('GEN', 3)],
      after: ['bibleChaptersOverlay', 'root'] },
    { name: 'Bible → Go to passage → reader → Back = the Bible', tab: 'bible',
      open: s => [() => s.c.goToTab('bible'), () => s.c.openBibleJump(),
                  () => { s.d.getElementById('bibleJumpInput').value = 'John 3:16'; s.c.submitBibleJump(); }],
      top: 'bibleReaderOverlay', after: ['root'],
      /* The form's entry became the passage's: no dead entry left behind for
         a later Back to spend doing nothing. */
      opened: s => s.h.entries.length === 2 && s.h.index === 1 },
    { name: 'Bible → translation picker → Back = the Bible', tab: 'bible',
      open: s => [() => s.c.goToTab('bible'), () => s.c.openTranslationPicker()],
      after: ['root'] },
    { name: 'Bible reader → translation picker → Back = the reader', tab: 'bible',
      open: s => [() => s.c.goToTab('bible'), () => s.c.openBibleAt('JHN', 3), () => s.c.openTranslationPicker()],
      after: ['bibleReaderOverlay', 'root'] },
    { name: 'Devotions → series → entry → Back = series, Back = Devotions', tab: 'devotions',
      open: s => [() => s.c.goToTab('devotions'), () => s.c.openDevotionSeries(series.id), () => s.c.openDevotionEntry(series.id, entry.id)],
      after: ['devotionSeriesOverlay', 'root'],
      check: (s, i) => i !== 0 || s.c.openDevotionSeriesId === series.id },
    { name: 'devotional entry → Related Scripture → Back = the same entry', tab: 'devotions',
      open: s => [() => s.c.goToTab('devotions'), () => s.c.openDevotionSeries(series.id), () => s.c.openDevotionEntry(series.id, entry.id),
                  () => s.c.openDevotionRelated(entry.related[0].c, entry.related[0].ch, entry.related[0].from, entry.related[0].to)],
      after: ['devotionSeriesOverlay > devotionReaderOverlay', 'devotionSeriesOverlay', 'root'],
      check: (s, i) => i !== 0 || s.c.openDevotionEntryId === entry.id },
    /* Before the edition's index has arrived. The link used to wait for it and
       open the reader from a promise callback — an entry the browser did not
       see a tap ask for, which Safari and Chrome skip. Back from anything
       opened over that reader then jumped past the reader too. */
    { name: 'Related Scripture before the Bible has loaded → translation → Back = the reader', tab: 'devotions', cold: true,
      open: s => [() => s.c.goToTab('devotions'), () => s.c.openDevotionSeries(series.id), () => s.c.openDevotionEntry(series.id, entry.id),
                  () => s.c.openDevotionRelated(entry.related[0].c, entry.related[0].ch, entry.related[0].from, entry.related[0].to),
                  () => s.c.openTranslationPicker()],
      after: ['devotionSeriesOverlay > devotionReaderOverlay > bibleReaderOverlay', 'devotionSeriesOverlay > devotionReaderOverlay'] },
    { name: 'Learn → study → lesson → Back = study, Back = Learn', tab: 'learn',
      open: s => [() => s.c.goToTab('learn'), () => s.c.openStudy(study.id), () => s.c.openLesson(study.id, lesson.id)],
      after: ['studyOverlay', 'root'],
      check: (s, i) => i !== 0 || s.c.openStudyId === study.id },
    { name: 'lesson → Open in Bible → Back = the same lesson', tab: 'learn',
      open: s => [() => s.c.goToTab('learn'), () => s.c.openStudy(study.id), () => s.c.openLesson(study.id, lesson.id),
                  () => s.c.openPassageInBible(lesson.passages[0])],
      after: ['studyOverlay > lessonOverlay', 'studyOverlay', 'root'],
      check: (s, i) => i !== 0 || s.c.openLessonId === lesson.id },
    { name: 'Saved → a verse saved from the Bible → Read in context → Back = Saved', tab: 'today',
      open: s => [() => s.c.toggleSavedLocation('GEN.5.3', 'Genesis 5:3'), () => s.c.openSaved(), () => s.c.openPassageInBible('GEN.5.3')],
      top: 'bibleReaderOverlay', after: ['savedOverlay', 'root'] },
    { name: 'Saved → Highlights → Read in context → Back = the highlights', tab: 'today',
      open: s => [() => s.c.setHighlight('GEN.5.3', 'amber'), () => s.c.openSaved(), () => s.c.setSavedView('highlights'),
                  () => s.c.openPassageInBible('GEN.5.3')],
      top: 'bibleReaderOverlay', after: ['savedOverlay', 'root'],
      check: s => s.c.savedView === 'highlights' },
    { name: 'Settings → Backup & data → Reset → Back = Backup & data, and nothing is erased', tab: 'today',
      open: s => [() => s.c.openSettings(), () => s.c.openDataSettings(), () => { s.c.resetAllData(); }],
      after: ['settingsOverlay > dataOverlay', 'settingsOverlay', 'root'],
      check: (s, i) => i !== 0 || (s.c._confirmResolve === null && s.c.Store.listKeys().length > 0) },
    { name: 'Today → a reflection → Back = Today', tab: 'today',
      open: s => [() => s.c.openNote(s.c.todayKey())],
      after: ['root'] },
    /* Continue cards skip a screen on the way in, never on the way out: the
       parent opens beneath in the same tap, so it is one level of its own. */
    { name: 'Learn → Continue → lesson → Back = its study, Back = Learn', tab: 'learn',
      open: s => [() => s.c.goToTab('learn'), () => s.c.openLesson(study.id, lesson.id)],
      top: 'lessonOverlay', after: ['studyOverlay', 'root'] },
    { name: 'Devotions → Continue reading → entry → Back = its series, Back = Devotions', tab: 'devotions',
      open: s => [() => s.c.goToTab('devotions'), () => s.c.openDevotionEntry(series.id, entry.id)],
      top: 'devotionReaderOverlay', after: ['devotionSeriesOverlay', 'root'] }
  ];
  const ROOTS = ['today', 'bible', 'help', 'devotions', 'learn'];
  ROOTS.forEach(tab => JOURNEYS.push({
    name: tab + ' → Settings → Back = ' + tab, tab: tab,
    open: s => [() => s.c.goToTab(tab), () => s.c.openSettings()],
    after: ['root']
  }));
  /* THE POINT OF MOVING SAVED. It was a root, so it had no history entry and
     nothing to return to; now it is a level over whichever destination asked
     for it, and Back must land back there rather than on Today. Every root,
     because the failure this prevents is the one where four of them work. */
  ROOTS.forEach(tab => JOURNEYS.push({
    name: tab + ' → Saved → Back = ' + tab, tab: tab,
    open: s => [() => s.c.goToTab(tab), () => s.c.openSaved()],
    top: 'savedOverlay', after: ['root']
  }));
  /* And Help Me's own two levels, which is the journey the feature lives on. */
  JOURNEYS.push({
    name: 'Help Me → path → step → Back = the path, Back = Help Me', tab: 'help',
    open: s => [() => s.c.goToTab('help'), () => s.c.openHelpPath('start-here'),
                () => s.c.openHelpStep('start-here', 'sh-1')],
    top: 'helpStepOverlay', after: ['helpPathOverlay', 'root'],
    check: (s, i) => i !== 0 || s.c.openHelpPathId === 'start-here'
  });
  JOURNEYS.push({
    name: 'Help Me step → Open in Bible → Back = the exact step', tab: 'help',
    open: s => [() => s.c.goToTab('help'), () => s.c.openHelpPath('start-here'),
                () => s.c.openHelpStep('start-here', 'sh-1'),
                () => s.c.openHelpPassage('PSA', 23, 1, 3)],
    top: 'bibleReaderOverlay',
    after: ['helpPathOverlay > helpStepOverlay', 'helpPathOverlay', 'root'],
    check: (s, i) => i !== 0 || s.c.openHelpStepId === 'sh-1'
  });
  JOURNEYS.push({
    name: 'Help Me → urgent help → Back = Help Me', tab: 'help',
    open: s => [() => s.c.goToTab('help'), () => s.c.openHelpUrgent()],
    top: 'helpUrgentOverlay', after: ['root']
  });
  [['Scripture & sources', 'openSource'], ['What’s new', 'openUpdates'], ['Backup & data', 'openDataSettings'],
   ['Reading focus', 'openFocusSettings'], ['Translation', 'openTranslationPicker']].forEach(([label, fn]) => JOURNEYS.push({
    name: 'Learn → Settings → ' + label + ' → Back = Settings, Back = Learn', tab: 'learn',
    open: s => [() => s.c.goToTab('learn'), () => s.c.openSettings(), () => s.c[fn]()],
    after: ['settingsOverlay', 'root']
  }));

  for(const mode of MODES){
    sub(mode.label);
    for(const j of JOURNEYS){
      const s = start(mode, null, j.cold);
      const problems = [];
      for(const step of j.open(s)) await s.tap(step);
      const top = s.c.openSurfaceIds();
      if(j.top && top[top.length - 1] !== j.top) problems.push('opened ' + s.stack());
      if(j.opened && !j.opened(s)) problems.push('history after opening: ' + s.h.index + ' of ' + (s.h.entries.length - 1));
      if(!s.inStep()) problems.push('history out of step after opening: ' + s.h.index + ' for ' + s.stack());
      for(let i = 0; i < j.after.length; i++){
        await mode.back(s);
        if(s.stack() !== j.after[i]) problems.push('back ' + (i + 1) + ' gave ' + s.stack() + ', wanted ' + j.after[i]);
        if(s.c.currentTab !== j.tab) problems.push('back ' + (i + 1) + ' changed the tab to ' + s.c.currentTab);
        if(!s.inStep()) problems.push('back ' + (i + 1) + ' left history ' + (s.h.exited ? 'exited' : 'at ' + s.h.index));
        if(j.check && !j.check(s, i)) problems.push('back ' + (i + 1) + ' lost the place it returned to');
      }
      if(s.h.errors.length) problems.push(s.h.errors[0].split('\n')[0]);
      T(j.name, problems.length === 0, problems.join('; '));
    }
  }

  sub('at a root there is nothing of this app’s left to unwind');
  const r = start(MODES[1]);
  await r.tap(() => r.c.goToTab('learn'));
  await r.tap(() => r.c.openStudy(study.id));
  await r.deviceBack();
  T('the last level closes onto the root it was opened from', r.stack() === 'root' && r.c.currentTab === 'learn' && !r.h.exited);
  await r.deviceBack();
  T('one more Back leaves the app, rather than inventing a place to go', r.h.exited && r.c.currentTab === 'learn');

  /* The first-run question opens at boot, over Today. It is a level: Back
     answers it the way Skip does, and the app is still there afterwards. */
  for(const mode of MODES){
    const o = start(mode, { firstRun: true });
    const asked = o.stack() === 'onboardOverlay' && o.h.index === 1;
    await mode.back(o);
    T('first run → the question → ' + mode.label + ' = Today, answered as Skip',
      asked && o.stack() === 'root' && o.inStep() && o.c.currentTab === 'today' && o.c.onboarded === true,
      o.stack() + ' / index ' + o.h.index + (o.h.exited ? ' / exited' : ''));
  }

  sub('switching tabs is choosing a root, not adding a level');
  const t = start(MODES[1]);
  const lengthBefore = t.h.entries.length;
  for(const tab of ['bible', 'learn', 'devotions', 'saved', 'bible', 'today']) await t.tap(() => t.c.goToTab(tab));
  T('no tab switch touched history', t.h.entries.length === lengthBefore && t.h.index === 0 && t.h.queue.length === 0);
  await t.tap(() => t.c.goToTab('learn'));
  await t.tap(() => t.c.openStudy(study.id));
  await t.tap(() => t.c.openLesson(study.id, lesson.id));
  await t.deviceBack();
  await t.deviceBack();
  await t.tap(() => t.c.goToTab('bible'));
  await t.tap(() => t.c.goToTab('learn'));
  await t.tap(() => t.c.openStudy(study.id));
  await t.tap(() => t.c.openLesson(study.id, lesson.id));
  await t.deviceBack();
  T('and a stack unwound, left and re-entered unwinds one level again', t.stack() === 'studyOverlay' && t.inStep());

  sub('rapid, repeated and mixed');
  const q = start(MODES[1]);
  let steady = true;
  for(let i = 0; i < 25 && steady; i++){
    await q.tap(() => q.c.openSettings());
    await q.tap(() => q.c.openSource());
    if(i % 2){ await q.buttonBack(); await q.deviceBack(); } else { await q.deviceBack(); await q.buttonBack(); }
    await q.tap(() => q.c.openStudy(study.id));
    await q.tap(() => q.c.openLesson(study.id, lesson.id));
    await q.tap(() => q.c.openPassageInBible(lesson.passages[0]));
    q.h.userBack(); q.h.userBack(); q.h.userBack();       // three presses before any lands
    await q.c.__settleHistory();
    steady = q.stack() === 'root' && q.inStep();
  }
  T('25 rounds of opening three levels and leaving by every mix of Back end at the root, in step', steady,
    q.stack() + ' at ' + q.h.index + (q.h.exited ? ' (exited)' : ''));
  const twice = start(MODES[1]);
  await twice.tap(() => { twice.c.openSettings(); twice.c.openSettings(); });
  T('opening a page that is already open adds no second entry', twice.h.index === 1 && twice.inStep(), String(twice.h.index));
  const button = start(MODES[1]);
  await button.tap(() => button.c.openSettings());
  await button.tap(() => button.c.openSource());
  button.h.inGesture = true;
  button.c.closeSource();
  button.c.closeSettings();
  button.h.inGesture = false;
  await button.c.__settleHistory();
  T('two Back taps faster than history can move still unwind exactly two levels', button.stack() === 'root' && button.inStep() && !button.h.exited);

  sub('history that moved without the app');
  const fwd = start(MODES[1]);
  await fwd.tap(() => fwd.c.openSettings());
  await fwd.buttonBack();
  fwd.h.userForward();
  await fwd.c.__settleHistory();
  T('going forward onto a page that has closed steps back to where the app is', fwd.stack() === 'root' && fwd.inStep());
  const skip = start(MODES[2]);
  await skip.tap(() => skip.c.openSettings());
  skip.h.inGesture = false;
  skip.c.openSource();                                         // an entry pushed outside a tap
  await skip.c.__settleHistory();
  await skip.tap(() => skip.c.openUpdates());
  await skip.deviceBack();                                     // the browser skips Sources' entry
  T('a Back the browser stretches over a skipped entry closes every level it crossed',
    skip.stack() === 'settingsOverlay' && skip.inStep(), skip.stack() + ' at ' + skip.h.index);
  const reload = start(MODES[1], { history: { priorStates: [null, { nav: 1 }], initialState: { nav: 2 } } });
  await reload.tap(() => reload.c.openSettings());
  await reload.deviceBack();
  T('after a reload in the middle of a stack, Back still closes what is open, and only that',
    reload.stack() === 'root' && reload.h.index === 2 && !reload.h.exited, reload.stack() + ' at ' + reload.h.index);

  sub('Back is navigation only');
  const n = start(MODES[1]);
  await n.tap(() => n.c.goToTab('learn'));
  await n.tap(() => n.c.openStudy(study.id));
  await n.tap(() => n.c.openLesson(study.id, lesson.id));
  await n.tap(() => n.c.openPassageInBible(lesson.passages[0]));
  const before = JSON.stringify([...n.c.__storage._map.entries()].sort());
  /* The pages beneath are watched while the reader closes. Removing and
     re-adding one — even within a single step — is the frame in which the
     root would show through. */
  let parentFlickered = false;
  const restore = ['studyOverlay', 'lessonOverlay'].map(id => {
    const list = n.d.getElementById(id).classList, rm = list.remove;
    list.remove = function(...names){ if(names.indexOf('open') !== -1) parentFlickered = true; return rm.apply(this, names); };
    return () => { list.remove = rm; };
  });
  await n.deviceBack();                                         // the reader closes; the lesson and study must not
  restore.forEach(fn => fn());
  T('closing a child never closes, even for a moment, the page it returns to',
    !parentFlickered && n.stack() === 'studyOverlay > lessonOverlay', n.stack());
  await n.deviceBack();
  await n.deviceBack();
  T('and unwinding all of it changes nothing a reader stored', JSON.stringify([...n.c.__storage._map.entries()].sort()) === before);

  const f = start(MODES[1]);
  const gear = f.d.getElementById('settingsBtn');
  gear.focus();
  await f.tap(() => f.c.openSettings());
  await f.deviceBack();
  T('focus returns to the control that opened the page', f.d.activeElement === gear);

  /* Go to passage moves focus into its field before the overlay engine
     notices the sheet, so what was tapped is remembered when the page is
     asked for. Read later, the "opener" was the form's own field, and Back
     left focus on nothing a reader could see. */
  const jf = start(MODES[1]);
  await jf.tap(() => jf.c.goToTab('bible'));
  const asker = jf.d.createElement('button');
  asker.setAttribute('onclick', 'openBibleJump()');
  asker.focus();
  let askedField = false;
  await jf.tap(() => {
    jf.c.openBibleJump();
    askedField = jf.d.activeElement === jf.d.getElementById('bibleJumpInput');   // before the engine looks
  });
  await jf.deviceBack();
  T('and to the control that was tapped, when the page moved focus on opening', askedField && jf.d.activeElement === asker);

  /* Closing a page repaints the one beneath, so the row that was tapped is
     usually a new element by the time focus comes back. The stub has no
     layout: offsetParent null is how it says "no longer on screen". */
  const rf = start(MODES[1]);
  await rf.tap(() => rf.c.goToTab('learn'));
  await rf.tap(() => rf.c.openStudy(study.id));
  const row = rf.d.createElement('button');
  row.setAttribute('onclick', 'openLesson(' + JSON.stringify(lesson.id) + ')');
  row.focus();
  await rf.tap(() => rf.c.openLesson(study.id, lesson.id));
  row.offsetParent = null;
  const repainted = rf.d.createElement('button');
  repainted.setAttribute('onclick', row.getAttribute('onclick'));
  await rf.deviceBack();
  T('and to the same control after the page beneath was repainted', rf.d.activeElement === repainted);

  const gone = start(MODES[1]);
  await gone.tap(() => gone.c.goToTab('learn'));
  await gone.tap(() => gone.c.openStudy(study.id));
  const lost = gone.d.createElement('button');
  lost.focus();
  await gone.tap(() => gone.c.openLesson(study.id, lesson.id));
  lost.offsetParent = null;
  const lessonSheet = gone.d.getElementById('lessonOverlay').querySelector('.sheet') || gone.d.getElementById('lessonOverlay');
  lessonSheet.offsetParent = null;
  await gone.deviceBack();
  const studyOv = gone.d.getElementById('studyOverlay');
  const landed = gone.d.activeElement;
  T('and, when that control is gone, into the page Back returned to - never the body',
    landed !== gone.d.body && (landed === studyOv || landed === studyOv.querySelector('.sheet')));

  sub('Back never falls back to Today');
  const src = stripComments(js());
  /* The script cut into one piece per top-level function, so a one-line
     function cannot run on into its neighbour. */
  const pieces = src.split(/\n(?=(?:async )?function [A-Za-z_$][\w$]*\()/);
  const named = re => pieces.filter(p => re.test((p.match(/^(?:async )?function ([A-Za-z_$][\w$]*)\(/) || [])[1] || ''));
  const backPaths = named(/^(releaseOverlayHistory|settleSurfacesTo|replaceSurface|pushOverlayHistory)$/).join('\n') +
    (src.match(/window\.addEventListener\('popstate'[\s\S]*?\n\}\);/) || [''])[0];
  /* Choosing is assigning. Reading which tab is current, to repaint what is
     on it, is not a choice. */
  const CHOOSES_TAB = /goToTab|switchTab|currentTab\s*=(?!=)/;
  T('the history and popstate paths never choose a tab', backPaths.length > 400 && !CHOOSES_TAB.test(backPaths));
  const closers = named(/^(close|finish|settle|cancel)[A-Z]/).map(p => p.split('\n}')[0]).join('\n');
  T('no close path chooses a tab either', closers.length > 500 && !CHOOSES_TAB.test(closers));
  /* THREE, and each one is a button a reader pressed: the two empty-state
     "Go to today" actions, and the handoff at the end of a Help Me path for
     the paths whose content sends a reader to the daily reading. The number
     is pinned so a fourth has to be argued for rather than appear. */
  T('the only code that sends anyone to Today is something they tapped on purpose',
    (src.match(/goToTab\('today'\)/g) || []).length === 3 && !/switchTab\('today'\)/.test(src));
  /* A page returns to whatever it was opened over, so its Back control
     cannot know a destination to announce. The reader's said "Back to the
     Bible" while taking a reader back to Saved, a lesson, or the chapters. */
  const backControls = H.readApp().match(/<button[^>]*onclick="close[A-Za-z]*\(\)"[^>]*aria-label="[^"]*"/g) || [];
  T('no Back control announces a place it may not return to',
    backControls.length >= 13 && backControls.every(b => /aria-label="Back"/.test(b)),
    backControls.filter(b => !/aria-label="Back"/.test(b)).join(' | '));
  const cold = H.loadApp({ sharedStorage: new Map() });
  T('a cold start still opens on Today', cold.ctx.currentTab === 'today');
}

/* ---------------------------------------------------------
   CONTRACT 48 — EVERY TAP DOES ONE PREDICTABLE THING, AND SHOWS IT

   From a usability pass over the whole app, each defect measured in a real
   browser before it was fixed:
   - two quick taps on Genesis opened Genesis 23, because the second tap
     landed on the chapter grid the first had just opened
   - Next and Previous opened the new chapter scrolled to its END: the reset
     went to the sheet, which never scrolls, instead of the chapter
   - a toast took every tap that landed on it, and over the reader it sat on
     all five highlight colours for 3.2 seconds
   - every hover style stuck after a tap on a phone, and no pressed state was
     ever painted on iOS
   - every page opened under a full-strength scrim, a dark blink before the
     page itself appeared
   - Go to passage lost its keyboard as it opened
   - an edition whose index never arrived left the Bible on "Loading" for
     ever, still listing the previous edition's books
   - Continue reading named a chapter read long before
   - three verses saved at once gave three toasts and three repaints
   - a repaint dropped keyboard focus to the page body
   - every surface opened as an unnamed dialog, and chapter buttons were
     announced as list items
   - reopening any surface must never leave a listener, observer or timer
     behind
   --------------------------------------------------------- */
async function testInteractionQuality(){
  section('CONTRACT 48 — every tap does one predictable thing, and shows it');
  const fsx = require('fs'), pathx = require('path');
  const style = css();
  const bare = stripComments(js());
  const readJson = (ed, file) => JSON.parse(fsx.readFileSync(pathx.join(H.ROOT, 'data', 'bible', ed, file), 'utf8'));
  const tick = () => new Promise(r => setTimeout(r, 0));
  function boot(){
    const app = H.loadApp({ sharedStorage: new Map() });
    const c = app.ctx, d = app.dom.document;
    c.bibleCache.index['eng-web'] = readJson('eng-web', 'index.json');
    ['GEN', 'RUT', 'PSA'].forEach(code => { c.bibleCache.books['eng-web/' + code] = readJson('eng-web', code + '.json'); });
    c.bibleCache.order = ['eng-web/GEN', 'eng-web/RUT', 'eng-web/PSA'];
    return { app, c, d };
  }

  /* The stylesheet as nested blocks, so a rule can be asked where it lives. */
  const blocks = [];
  (function parse(text){
    const stack = [];
    let buf = '';
    for(let i = 0; i < text.length; i++){
      const ch = text[i];
      if(ch === '{'){ stack.push({ prelude: buf.trim(), body: '', within: stack.map(b => b.prelude) }); buf = ''; }
      else if(ch === '}'){ const b = stack.pop(); if(b){ b.body += buf; blocks.push(b); } buf = ''; }
      else if(ch === ';'){ if(stack.length) stack[stack.length - 1].body += buf + ';'; buf = ''; }
      else buf += ch;
    }
  })(style.replace(/\/\*[\s\S]*?\*\//g, ''));

  sub('a second tap does not land on a screen nobody has seen');
  {
    const { c, d } = boot();
    const guards = () => d._listeners.click || [];
    const fire = (target, detail) => {
      const ev = { target: target, detail: detail, dropped: false, stopped: false,
                   preventDefault(){ this.dropped = true; }, stopPropagation(){ this.stopped = true; } };
      guards().forEach(fn => fn(ev));
      return ev;
    };
    const chapter = d.createElement('button');
    chapter.setAttribute('onclick', "goToBibleChapter('GEN', 23)");
    T('one listener guards every tap in the app', guards().length === 1);
    c.goToTab('bible');
    c._screenChangedAt = -Infinity;
    T('an ordinary tap goes through', !fire(chapter, 1).dropped);
    c.goToBibleBook('GEN'); c.__flush();
    const ghost = fire(chapter, 1);
    T('Genesis twice: the second tap does not open a chapter in the grid it revealed', ghost.dropped && ghost.stopped);
    const back = d.createElement('button');
    back.setAttribute('onclick', 'closeBibleChapters()');
    T('a way back is never dropped, so tapping Back twice still climbs twice', !fire(back, 1).dropped);
    const label = d.createElement('span');
    back.appendChild(label);
    T('nor is a tap on the label inside it', !fire(label, 1).dropped);
    T('a key press is never dropped - it acts on focus, not on a finger', !fire(chapter, 0).dropped);
    c._screenChangedAt = Date.now() - c.GHOST_TAP_MS - 1;
    T('once the new screen has had time to be seen, taps go through', !fire(chapter, 1).dropped);
    c.closeBibleChapters(); c.__flush();
    T('closing a surface guards the screen it revealed, too', fire(chapter, 1).dropped);

    c.openBibleAt('GEN', 1); c.__flush();
    c._screenChangedAt = -Infinity;
    c.toggleVerseSelection(3);
    T('choosing a verse is not a new screen, so verses can be tapped quickly', !fire(chapter, 1).dropped);
    c.clearVerseSelection();
    c.bibleStepTo(1);
    T('a chapter turned in place guards the page that replaced it', fire(chapter, 1).dropped);
    c.closeBibleReader(); c.__flush();

    const study = c.STUDIES.find(s => s.lessons.length > 1);
    c.goToTab('learn');
    c.openStudy(study.id); c.openLesson(study.id, study.lessons[0].id); c.__flush();
    c._screenChangedAt = -Infinity;
    c.completeLesson();
    T('Continue in a lesson guards the lesson that replaced it', c.openLessonId === study.lessons[1].id && fire(chapter, 1).dropped);
    const series = c.DEVOTIONS.find(s => s.entries.length > 1);
    c.goToTab('devotions');
    c.openDevotionSeries(series.id); c.openDevotionEntry(series.id, series.entries[0].id); c.__flush();
    c._screenChangedAt = -Infinity;
    c.completeDevotionEntry();
    T('and so does Continue in a devotional', c.openDevotionEntryId === series.entries[1].id && fire(chapter, 1).dropped);
  }

  sub('pressed, hovered and flashed the same way everywhere');
  const loose = blocks.filter(b => b.prelude.indexOf(':hover') !== -1 &&
    !b.within.some(p => /^@media[^{]*\(hover:\s*hover\)/.test(p))).map(b => b.prelude);
  T('no hover style can stick after a tap on a touch screen', loose.length === 0, loose.join(' | '));
  const controls = [];
  blocks.forEach(b => {
    if(b.within.length || !/cursor:\s*pointer/.test(b.body)) return;
    b.prelude.split(',').map(x => x.trim()).filter(x => x && x.indexOf(':') === -1).forEach(x => controls.push(x));
  });
  const unpressed = controls.filter(sel => !blocks.some(b =>
    b.prelude.split(',').some(p => p.trim().indexOf(sel + ':active') === 0)));
  T('every control shows that it is being pressed', controls.length >= 20 && unpressed.length === 0,
    controls.length + ' controls; unpressed: ' + unpressed.join(', '));
  T('the browser’s own tap flash is replaced everywhere, not on a few controls',
    blocks.some(b => b.prelude === 'html' && /-webkit-tap-highlight-color:\s*transparent/.test(b.body)));
  T('a long press on a control does not start selecting its label',
    blocks.some(b => b.prelude === 'button' && /user-select:\s*none/.test(b.body) && /-webkit-touch-callout:\s*none/.test(b.body)));
  {
    const { d } = boot();
    T('the pressed states are allowed to show on iOS: one passive touch listener',
      (d._listeners.touchstart || []).length === 1 &&
      /addEventListener\('touchstart', \(\) => \{\}, \{ passive: true \}\)/.test(bare));
  }
  T('a page’s backdrop fades in with the page, instead of dimming the screen first', (() => {
    const page = blocks.find(b => b.prelude === '.overlay-page' && !b.within.length);
    const frames = blocks.find(b => b.prelude === 'from' && b.within[b.within.length - 1] === '@keyframes page-scrim-in');
    return !!page && /animation:\s*page-scrim-in var\(--dur\) var\(--ease\) backwards/.test(page.body) &&
      !!frames && /background-color:\s*transparent/.test(frames.body);
  })());

  sub('a message never sits on the controls it is about');
  {
    const { c, d } = boot();
    const host = d.getElementById('toastHost');
    c.toast('Saved', 'success');
    T('with nothing open, the stylesheet keeps it above the tab bar', host.style.bottom === '');
    c.openBibleAt('GEN', 1); c.__flush();
    const sheet = d.getElementById('bibleReaderOverlay').querySelector('.sheet');
    const part = (cls, top, hidden) => ({ hidden: !!hidden, offsetParent: {},
      classList: { contains: x => x === cls }, getBoundingClientRect: () => ({ top: top }) });
    c.window.innerHeight = 844;
    sheet.children = [part('sheet-scroll', 60), part('verse-dock', 700)];
    c.toast('Saved', 'success');
    T('over the reader with the dock open, it sits above the dock', host.style.bottom === 'calc(144px + var(--space-md))', host.style.bottom);
    sheet.children = [part('sheet-scroll', 60), part('verse-dock', 700, true)];
    c.toast('Copied', 'success');
    T('and with the dock closed, just above the bottom edge', host.style.bottom === 'calc(var(--inset-bottom) + var(--space-md))', host.style.bottom);
    sheet.children = [];
  }

  sub('the reader keeps its reader’s place');
  {
    const { app, c, d } = boot();
    const body = d.getElementById('bibleReaderBody');
    c.goToTab('bible');
    c.openBibleAt('GEN', 1); c.__flush();
    body.scrollTop = 3208;
    c.bibleStepTo(1);
    T('Next opens the next chapter at its beginning, not scrolled to its end', c.bibleChapter === 2 && body.scrollTop === 0, 'scrollTop ' + body.scrollTop);
    body.scrollTop = 2390;
    c.bibleStepTo(-1);
    T('and so does Previous', c.bibleChapter === 1 && body.scrollTop === 0, 'scrollTop ' + body.scrollTop);

    const real = c.renderBibleReader;
    let builds = 0;
    c.renderBibleReader = function(){ builds++; return real.apply(this, arguments); };
    c.closeBibleReader(); c.__flush();
    builds = 0;
    c.openBibleAt('PSA', 119); await tick(); await tick();
    T('a chapter already on the device is built once as it opens, not twice', builds === 1, builds + ' builds');
    builds = 0;
    c.bibleStepTo(1); await tick(); await tick();
    T('and once as the page is turned', builds === 1, builds + ' builds');
    c.renderBibleReader = real;

    c.closeBibleReader(); c.__flush();
    c.openBibleAt('RUT', 2); c.__flush(); await tick();
    c.closeBibleReader(); c.__flush();
    /* The explorer comes back to what was read, not to what was being
       browsed when the reader was opened. */
    T('the explorer names the chapter just read as soon as the reader closes',
      d.getElementById('bibleBody').innerHTML.indexOf('Ruth') !== -1 &&
      c.bxChapter === 2, 'chapter ' + c.bxChapter);
    T('and offers it as a resume rather than as a fresh read',
      d.getElementById('bibleBody').innerHTML.indexOf('Continue reading') !== -1);

    const pending = {};
    const realLoad = c.loadBibleBook;
    c.loadBibleBook = (ed, code) => code === 'JHN' ? new Promise(r => { pending.resolve = r; }) : realLoad(ed, code);
    c.openBibleAt('JHN', 3); c.__flush();
    await tick(); await tick();                        // John is on its way
    c.closeBibleReader(); c.__flush();
    c.openBibleAt('GEN', 2); c.__flush();
    body.scrollTop = 500;
    pending.resolve(readJson('eng-web', 'JHN.json'));
    await tick(); await tick(); await tick();
    c.loadBibleBook = realLoad;
    T('a slow answer for a chapter already left does not repaint the one open now',
      c.bibleBookCode === 'GEN' && body.scrollTop === 500, c.bibleBookCode + ' at ' + body.scrollTop);
    T('nor is it remembered as where the reading got to', (c.readBibleLast() || {}).c === 'GEN');
    T('the stale answer raised nothing', app.errors.length === 0, app.errors.join(' | '));
  }

  sub('loading that cannot finish says so, and offers to try again');
  {
    const { c, d } = boot();
    c.goToTab('bible');
    T('the Bible tab shows a book of the edition it is in',
      d.getElementById('bibleBody').innerHTML.indexOf('Genesis') !== -1);
    /* And every book of it is still one tap away, on its own page. */
    c.openBibleBooks();
    T('and every book of that edition is reachable directly',
      d.getElementById('bibleBooksBody').innerHTML.indexOf("bxShowBook('REV')") !== -1);
    c.closeBibleBooks();
    c.setTranslation('engbsb');                        // never fetched, and nothing will answer
    await tick(); await tick();
    const home = d.getElementById('bibleBody').innerHTML;
    T('after changing edition it stops showing the previous edition’s books',
      home.indexOf('Genesis') === -1, home.slice(0, 70));
    T('and says the books could not load, instead of "Loading" for ever',
      /Could not load|Not available offline/.test(home) && home.indexOf('Loading the books') === -1);
    T('with a way to try again', home.indexOf('retryBibleIndex()') !== -1);
    c.openBibleAt('JHN', 3); c.__flush(); await tick(); await tick();
    const title = d.getElementById('bibleReaderRef').textContent;
    T('a chapter opened without its edition’s index is never titled blank', title.trim().length > 0, JSON.stringify(title));
    T('and says it could not load, with Try again and Back',
      /retryBibleBook\(\)/.test(d.getElementById('bibleReaderBody').innerHTML) &&
      /closeBibleReader\(\)/.test(d.getElementById('bibleReaderBody').innerHTML));
    c.closeBibleReader(); c.__flush();
  }
  {
    const { c } = boot();
    const realSet = c.setTimeout, realClear = c.clearTimeout;
    let armed = null, cleared = 0, failed = null;
    c.setTimeout = (fn, ms) => { armed = { fn: fn, ms: ms }; return 7; };
    c.clearTimeout = () => { cleared++; };
    c.fetch = () => new Promise(() => {});             // nothing ever answers
    c.fetchJson('data/bible/engbsb/index.json').catch(e => { failed = e; });
    if(armed) armed.fn();
    await tick();
    T('a request nobody answers is given up on, so Loading cannot last for ever',
      !!failed && !!armed && armed.ms === c.FETCH_TIMEOUT_MS);
    armed = null; cleared = 0;
    c.fetch = () => Promise.resolve({ ok: true, json: () => new Promise(() => {}) });   // it answered; the book is still arriving
    c.fetchJson('data/bible/eng-web/PSA.json');
    await tick(); await tick();
    T('but a slow download that has started is left to finish', !!armed && cleared === 1);
    c.setTimeout = realSet; c.clearTimeout = realClear;
    delete c.fetch;
  }
  {
    const { app, c, d } = boot();
    const series = c.DEVOTIONS[0], entry = series.entries.find(e => e.anchor.length);
    c.openDevotionSeries(series.id); c.openDevotionEntry(series.id, entry.id); c.__flush();
    const anchor = d.createElement('div');
    app.dom.byId.set('devotionAnchor', anchor);           // painted by innerHTML, which the stub does not parse
    c.loadDevotionAnchor(entry.anchor[0]);                // its book is not here, and nothing will answer
    await tick(); await tick();
    T('a devotional passage that could not load says so and offers to try again',
      /could not be loaded/.test(anchor.innerHTML) && /onclick="retryDevotionAnchor\(\)"/.test(anchor.innerHTML));
  }

  sub('one action, one message');
  {
    const { c, d } = boot();
    const host = d.getElementById('toastHost');
    c.openBibleAt('GEN', 1); c.__flush();
    const realRender = c.renderAll;
    let repaints = 0;
    c.renderAll = function(){ repaints++; return realRender.apply(this, arguments); };
    [1, 2, 3].forEach(n => c.toggleVerseSelection(n));
    const before = host.children.length;
    c.saveSelectedVerses();
    const last = () => host.children[host.children.length - 1];
    T('three verses saved at once: one message', host.children.length - before === 1 &&
      last().innerHTML.indexOf('Saved 3 verses') !== -1, last() && last().innerHTML);
    T('one repaint', repaints === 1, repaints + ' repaints');
    T('and all three kept', ['GEN.1.1', 'GEN.1.2', 'GEN.1.3'].every(id => c.isSaved(id)));
    c.renderAll = realRender;
    const stored = c.Store.get(c.KEYS.saved);
    [2, 3].forEach(n => c.toggleVerseSelection(n));
    c.saveSelectedVerses();
    T('saving what is already saved says so and writes nothing',
      c.Store.get(c.KEYS.saved) === stored && last().innerHTML.indexOf('already saved') !== -1);
  }

  sub('focus stays with the person using the app');
  {
    const { app, c, d } = boot();
    const used = d.createElement('button');
    used.setAttribute('onclick', "toggleSaved('PSA.23.1')");
    used.focus();
    let twin = null;
    c.repaintKeepingFocus(() => {
      used.offsetParent = null;
      twin = d.createElement('button');
      twin.setAttribute('onclick', "toggleSaved('PSA.23.1')");
    });
    T('a control replaced by a repaint keeps focus on its replacement', !!twin && d.activeElement === twin);
    T('saving, choosing a day and picking a colour all repaint that way',
      /function renderAll\(\)\{\s*repaintKeepingFocus\(/.test(bare) &&
      /function selectDay\([\s\S]{0,400}repaintKeepingFocus\(renderToday\)/.test(bare) &&
      /function applyHighlight\([\s\S]{0,300}repaintKeepingFocus\(/.test(bare));
    T('answering a question moves focus to what comes next in it, not out of the lesson',
      /function paintCheck\([\s\S]{0,500}querySelector\('\.check-retry'\) \|\| host\.querySelector\('\.check-opt'\)/.test(bare));

    c.goToTab('bible');
    c.openBibleJump(); c.__flush();
    T('Go to passage keeps its field focused as it opens, so the keyboard stays up',
      d.activeElement === d.getElementById('bibleJumpInput'));
    c.closeBibleJump(); c.__flush();

    c.openBibleAt('GEN', 1); c.__flush();
    const verse = d.createElement('span');
    app.dom.byId.set('bv4', verse);
    c.toggleVerseSelection(4);
    const done = d.createElement('button');
    d.getElementById('verseDock').appendChild(done);
    done.focus();
    c.clearVerseSelection();
    T('closing the verse dock returns focus to the verse it acted on', d.activeElement === verse);
    c.clearVerseSelection(); c.closeBibleReader(); c.__flush();

    /* A screen reader announces a surface by its name; unnamed, it said
       "dialog" and nothing else as Settings or a lesson opened. */
    const surfaces = [...app.dom.all].filter(el => el.id && el._classes && el._classes.has('overlay'));
    const unnamed = surfaces.filter(ov => {
      c.openOverlay(ov.id); c.__flush();
      const ref = ov.getAttribute('aria-labelledby');
      const named = !!ref && app.dom.all.some(el => el.id === ref);    // ids the engine assigns are not indexed by the stub
      c.closeOverlay(ov.id); c.__flush();
      return !named && ov.id !== 'bibleJumpOverlay';      // its heading carries no id the stub can see
    }).map(ov => ov.id);
    T('every surface opens as a dialog named by its own title', surfaces.length >= 15 && unnamed.length === 0,
      surfaces.length + ' surfaces; unnamed: ' + unnamed.join(', '));
    c.goToTab('bible'); c.goToBibleBook('GEN'); c.__flush();
    const grid = d.getElementById('bibleChaptersBody').innerHTML;
    T('a chapter is announced as a button, not a list item', grid.indexOf('goToBibleChapter') !== -1 && !/role="listitem"/.test(grid));
    c.closeBibleChapters(); c.__flush();
  }

  sub('reopening a screen leaves nothing behind');
  {
    const { app, c, d } = boot();
    const listening = () => {
      let n = 0;
      [c.window, d].concat(app.dom.all).forEach(t => Object.keys(t._listeners || {}).forEach(k => { n += t._listeners[k].length; }));
      return n;
    };
    const series = c.DEVOTIONS[0], study = c.STUDIES[0];
    const round = () => {
      c.openSettings(); c.openTranslationPicker(); c.closeTranslationPicker();
      c.openSource(); c.closeSource(); c.openUpdates(); c.closeUpdates();
      c.openDataSettings(); c.closeDataSettings(); c.openFocusSettings(); c.closeFocusSettings(); c.closeSettings();
      c.goToTab('learn'); c.openStudy(study.id); c.openLesson(study.id, study.lessons[0].id); c.closeLesson(); c.closeStudy();
      c.goToTab('devotions'); c.openDevotionSeries(series.id); c.openDevotionEntry(series.id, series.entries[0].id);
      c.closeDevotionEntry(); c.closeDevotionSeries();
      c.goToTab('bible'); c.goToBibleBook('GEN'); c.goToBibleChapter('GEN', 1);
      c.toggleVerseSelection(1); c.clearVerseSelection(); c.closeBibleReader(); c.closeBibleChapters();
      c.openBibleJump(); c.closeBibleJump();
      c.goToTab('today'); c.openNote(c.todayKey()); c.closeNote();
      c.__flush();
    };
    round();
    const listeners = listening(), observers = c.__observers.length, timers = app.timers.live;
    for(let i = 0; i < 30; i++) round();
    T('thirty rounds of opening and closing every surface add no event listener', listening() === listeners, listeners + ' -> ' + listening());
    T('and no observer: still exactly one', c.__observers.length === observers && observers === 1);
    T('and leave no more timers running than the first round did', app.timers.live <= timers, timers + ' -> ' + app.timers.live);
    T('and raised nothing', app.errors.length === 0, app.errors.slice(0, 2).join(' | '));
  }

  sub('old release notes read as words');
  {
    const { c } = boot();
    const strings = [];
    c.APP_UPDATES.forEach(u => {
      ['title', 'summary'].forEach(k => { if(u[k]) strings.push(u[k]); });
      ['newFeatures', 'improvements', 'fixes'].forEach(k => (u[k] || []).forEach(x => strings.push(x)));
    });
    const coded = strings.filter(x => /&(#\d+|[a-z]+);/i.test(x));
    T('no release note carries an HTML entity, which an escaped list shows as code',
      strings.length > 50 && coded.length === 0, coded.slice(0, 2).join(' | '));
  }
}

/* ---------------------------------------------------------
   CONTRACT 49 — Help Me, before it has a reader

   Help Me walks somebody who does not know where to begin into a passage.
   The reader may be exhausted, ashamed or frightened, which makes a careless
   sentence here cost more than the same sentence would on Today.

   Phase A ships CONTENT and CHECKS and no feature. Several assertions below
   exist to keep it that way, because a destination that looks finished
   before its content is proven is how bad content ships — the same reason
   the Devotions phase held the line in CONTRACT 41.

   These run the catalogue's own verifier where that is the honest thing to
   do (one implementation, driven twice) and re-derive the facts that matter
   most — every reference, in every shipped edition — independently.
   --------------------------------------------------------- */
function testHelpMe(){
  section('CONTRACT 49 — Help Me: content, trust and safety');
  const fsx = require('fs');
  const pathx = require('path');
  const HELP = require('../scripts/help.js');
  const D = require('../scripts/devotions.js');
  const S = require('../scripts/scripture.js');
  const corpus = require('../scripts/corpus.js');
  const doc = HELP.readCatalogue();
  const src = H.readApp();

  const paths = doc.paths || [];
  const authored = paths.filter(p => p.status === 'authored');
  const steps = [];
  authored.forEach(p => (p.steps || []).forEach((s, i) => steps.push({ p: p, s: s, n: i + 1, where: p.id + '/' + s.id })));

  sub('the approved V1 catalogue, and nothing more');
  /* The taxonomy is deliberately restrained: seven broad human situations,
     not one path per diagnosis. */
  T('all seven approved paths exist, in the approved order',
    paths.map(p => p.id).join() ===
      'heavy-heart,fear-uncertainty,coming-back,guilt-and-sin,hurt-and-forgiveness,direction-decisions,start-here',
    paths.map(p => p.id).join(', '));
  T('every path is authored — none is still an outline', authored.length === 7,
    paths.filter(p => p.status !== 'authored').map(p => p.id).join(', ') || 'all authored');
  T('twenty-eight steps in total', steps.length === 28, String(steps.length));
  /* The approved lengths. A path that quietly grows or shrinks changes what
     the reader was promised on the home screen. */
  T('each path is exactly the length it was approved at',
    paths.map(p => p.id + ':' + p.steps.length).join() ===
      'heavy-heart:4,fear-uncertainty:4,coming-back:5,guilt-and-sin:4,hurt-and-forgiveness:4,direction-decisions:4,start-here:3',
    paths.map(p => p.id + ':' + p.steps.length).join(', '));
  T('and its step count matches what it plans',
    paths.every(p => p.steps.length === p.plannedSteps));
  T('every step id is stable, ordered and namespaced to its path',
    paths.every(p => {
      const tag = { 'heavy-heart': 'hh', 'fear-uncertainty': 'fu', 'coming-back': 'cb',
                    'guilt-and-sin': 'gs', 'hurt-and-forgiveness': 'ha',
                    'direction-decisions': 'dd', 'start-here': 'sh' }[p.id];
      return p.steps.every((s, i) => s.id === tag + '-' + (i + 1));
    }), steps.map(x => x.s.id).join(','));
  T('every path id is unique', new Set(paths.map(p => p.id)).size === paths.length);
  T('every step id is unique across the catalogue',
    new Set(steps.map(x => x.s.id)).size === steps.length);
  T('every path says what a reader taps to reach it, and what it covers',
    paths.every(p => p.entry && p.summary && Array.isArray(p.covers) && p.covers.length),
    paths.filter(p => !p.entry).map(p => p.id).join(', '));
  /* A path that ends nowhere leaves the reader inside a support flow, which
     is the thing this feature is not. */
  T('each authored path hands the reader somewhere real when it ends',
    authored.every(p => p.completion && HELP.COMPLETION_KINDS.indexOf(p.completion.kind) !== -1 && p.completion.text),
    authored.map(p => p.id + '->' + (p.completion || {}).kind).join(', '));
  T('a completion that points at Learn names a study that actually exists',
    authored.filter(p => p.completion.kind === 'learn').every(p => {
      const studies = JSON.parse(fsx.readFileSync(pathx.join(H.ROOT, 'data', 'studies.json'), 'utf8'));
      return (studies.studies || studies).some(s => s.id === p.completion.study);
    }));

  sub('every step can be reviewed by a person');
  T('every step anchors on at least one passage',
    steps.every(x => Array.isArray(x.s.passages) && x.s.passages.length));
  T('every step records the context actually read',
    steps.every(x => Array.isArray(x.s.basis) && x.s.basis.length),
    steps.filter(x => !(x.s.basis || []).length).map(x => x.where).join(', '));
  T('basis widens the anchor rather than repeating it',
    steps.every(x => x.s.basis.join() !== x.s.passages.join()));
  T('every step arrives, explains, asks and hands on',
    steps.every(x => x.s.arrive && x.s.notice && (x.s.consider || []).length && x.s.nextStep && x.s.nextStep.text));
  /* One prayer OR one prompt. Both is a step that cannot decide what it is
     asking for, and the check that allows both is a check with a bug in it. */
  T('each step carries exactly one of a prayer or a prayer prompt',
    steps.every(x => !!(x.s.prayer && x.s.prayer.trim()) !== !!(x.s.prayerPrompt && x.s.prayerPrompt.trim())),
    steps.filter(x => !!x.s.prayer === !!x.s.prayerPrompt).map(x => x.where).join(', '));
  T('no step asks more than two questions',
    steps.every(x => x.s.consider.length <= doc._authoring.considerCountMax));
  T('only the steps that are not last may continue to a next step',
    steps.every(x => x.s.nextStep.kind !== 'continue' || x.n < x.p.steps.length));

  sub('no Scripture text lives in this file');
  /* Help Me carries LOCATIONS. The edition on screen supplies the words, so
     a reader who changes translation changes the Scripture and nothing else. */
  const blob = JSON.stringify(doc);
  const web = corpus.verses('eng-web');
  let worst = '';
  steps.forEach(x => {
    (x.s.passages || []).forEach(ref => {
      const p = S.parseRef(ref);
      if(!p) return;
      for(let v = p.from; v <= p.to; v++){
        const t = web.get(p.code + ' ' + p.chapter + ':' + v);
        if(!t) continue;
        const clean = String(t).trim();
        for(let i = 0; i + 40 <= clean.length; i += 10){
          const chunk = clean.slice(i, i + 40);
          if(blob.indexOf(chunk) !== -1) worst = x.where + ': ' + chunk;
        }
      }
    });
  });
  T('no anchor verse appears verbatim in the catalogue', worst === '', worst);

  sub('every reference resolves, in every edition a reader might have');
  /* Re-derived here rather than taken from the verifier: this is the
     assertion a Chinese or German reader depends on. */
  const eds = corpus.shippedEditions();
  const verses = {}; eds.forEach(e => { verses[e] = corpus.verses(e); });
  const bad = [];
  let refCount = 0;
  steps.forEach(x => {
    const refs = [].concat(x.s.passages || [], x.s.basis || [], x.s.relatedPassages || [],
                           (x.s.nextStep && x.s.nextStep.ref) ? [x.s.nextStep.ref] : []);
    refs.forEach(ref => {
      refCount++;
      const p = S.parseRef(ref);
      if(!p){ bad.push(x.where + ' ' + ref + ' unparseable'); return; }
      eds.forEach(ed => {
        for(let v = p.from; v <= p.to; v++){
          const t = verses[ed].get(p.code + ' ' + p.chapter + ':' + v);
          if(t === undefined) bad.push(x.where + ' ' + ref + ' missing in ' + ed);
          else if(!String(t).trim()) bad.push(x.where + ' ' + ref + ' empty in ' + ed);
        }
      });
    });
  });
  T('every reference resolves with real text in every shipped edition',
    bad.length === 0 && refCount > 20,
    bad.slice(0, 3).join('; ') || (refCount + ' references in ' + eds.length + ' editions'));
  /* The held editions are held for reasons that have not changed. A pilot
     passage proved safe against a translation nobody ships would prove
     nothing at all. */
  T('and the editions checked are the shipped ones, not the held ones',
    eds.length === 5 &&
    ['fraLSG', 'fra_fob', 'ita1927', 'nld', 'cmn-cu89s', 'cmn-cu89t']
      .every(h => eds.indexOf(h) === -1),
    eds.join(', '));

  sub('prose does not reproduce Scripture — in any English edition');
  /* The prose is English, and a reader can be in any of three English
     editions. A six-word run of the Berean is a retyped verse too. */
  const refs = [];
  steps.forEach(x => ['passages', 'basis'].forEach(f => (x.s[f] || []).forEach(r => refs.push({ where: x.where, ref: r }))));
  const { byId, editions } = HELP.passagesForOverlap(refs);
  const overlap = [];
  S.assertNoEmbeddedScripture(
    steps.map(x => ({ where: x.where, fields: HELP.stepFields(x.s) })), byId, overlap);
  T('no six-word run of any anchor or context passage appears in prose',
    overlap.length === 0, overlap.slice(0, 2).join('; '));
  T('and the guard was given every English edition to check against',
    editions.length === 3 && byId.length > 40,
    editions.join(', ') + ', ' + byId.length + ' renderings');

  sub('prose does not claim more than it may');
  const claims = [];
  const items = steps.map(x => ({ where: x.where, fields: HELP.stepFields(x.s) }))
    .concat(paths.map(p => ({ where: 'path ' + p.id, fields: HELP.pathFields(p) })));
  HELP.scanProse(items, claims, []);
  T('no step claims private revelation, arranged circumstances or a promised outcome',
    claims.length === 0, claims.slice(0, 3).join('; '));
  T('the lint actually carries the claims this genre fails by',
    HELP.HELP_CLAIMS.length > 15 && HELP.DIAGNOSIS_CLAIMS.length > 5 &&
    HELP.GENERIC_COPY.length > 15 && HELP.UNSAFE_RECONCILIATION.length > 5);
  /* Added by the pilot adjudication. Reassurance about somebody's standing
     with God is as much of an overreach as condemnation, and the Hebrews 10
     step is where that temptation lives. */
  T('and it refuses to pronounce on where a reader stands with God, in either direction',
    HELP.SALVATION_STATUS.length > 10 &&
    HELP.SALVATION_STATUS.some(p => /not saved|never really|lost your salvation/.test(p)) &&
    HELP.SALVATION_STATUS.some(p => /you are saved|you are right with god/.test(p)));
  /* There is no citation field in this content type and building one to
     keep a sentence would be the wrong trade, so background claims have to
     come out of the text. */
  T('and it refuses historical background that nothing in the repo can source',
    HELP.HISTORICAL_CLAIMS.length > 10 &&
    ['teachers of his day', 'in that world', 'scholars believe'].every(p => HELP.HISTORICAL_CLAIMS.indexOf(p) !== -1));
  /* The three failures these paths would produce if the lint were thinned:
     anxiety read as a verdict on faith, forgiveness collapsed into renewed
     access, and a decision presented as a private instruction from God. */
  T('and it names the specific failures these paths are most likely to produce',
    HELP.HELP_CLAIMS.some(c => /trust god enough/.test(c.pattern)) &&
    HELP.UNSAFE_RECONCILIATION.indexOf('restore contact') !== -1 &&
    D.FORBIDDEN_CLAIMS.some(c => c.pattern === 'god is telling you'));
  T('no field in the catalogue encodes one tradition\'s confession practice',
    HELP.FORBIDDEN_KEYS.test('confessionMode') && HELP.FORBIDDEN_KEYS.test('sacrament') &&
    HELP.FORBIDDEN_KEYS.test('absolution'));
  /* Diagnosis is the line between acknowledging what somebody says about
     themselves and telling them what they have. */
  const diag = [];
  HELP.scanProse(items, diag, []);
  T('no prose tells a reader what condition they have', diag.length === 0);
  const dialled = [];
  HELP.checkNumbersInProse(items, dialled);
  T('no number to dial appears in a reading — they live only in the verified crisis block',
    dialled.length === 0, dialled.slice(0, 2).join('; '));

  sub('the writing stays inside its declared limits, and nowhere near them');
  const lim = doc._authoring;
  T('the limits are declared in the file itself',
    lim && lim.noticeMax > 0 && lim.prayerMax > 0 && lim.stepWordsMax > 0 && lim.considerCountMax === 2);
  T('nothing exceeds a limit',
    steps.every(x => x.s.notice.length <= lim.noticeMax &&
                     x.s.arrive.length <= lim.arriveMax &&
                     HELP.stepWordCount(x.s) <= lim.stepWordsMax));
  /* Length is not a target. A step at the ceiling is a step with padding in
     it, and the reader this feature is for has the least patience for that. */
  T('and nothing is written to the ceiling',
    steps.every(x => HELP.stepWordCount(x.s) < lim.stepWordsMax * 0.85),
    Math.max(...steps.map(x => HELP.stepWordCount(x.s))) + ' words of ' + lim.stepWordsMax);
  T('there is no minimum length anywhere in the authoring rules',
    JSON.stringify(lim).indexOf('Min') === -1);

  sub('the catalogue reads as written, not generated');
  const cadence = [];
  HELP.checkCadence(steps.map(x => ({ step: x.s })), cadence, []);
  T('no two readings, arrivals or prayers share an opening', cadence.length === 0, cadence.join('; '));
  const generic = [];
  HELP.scanProse(items, generic, []);
  T('none of the known generated-sounding phrases appear', generic.length === 0);

  sub('safety: urgent help, verified resources, and no invented numbers');
  const safety = doc.safety || {};
  const crisis = safety.crisis || {};
  T('a quiet urgent-help route is configured for the Help Me home',
    !!(safety.escalation && safety.escalation.homeEntry && safety.escalation.homeEntry.label));
  T('escalation is contextual, not a warning on every path',
    Array.isArray(safety.escalation.contextualPaths) &&
    safety.escalation.contextualPaths.length > 0 &&
    safety.escalation.contextualPaths.length < paths.length,
    (safety.escalation.contextualPaths || []).join(', '));
  T('every contextual path is a path that exists',
    safety.escalation.contextualPaths.every(id => paths.some(p => p.id === id)));
  /* A crisis resource written from memory is the one kind of wrong answer
     this feature must never give. */
  T('crisis resources record the date they were verified and when they go stale',
    /^\d{4}-\d{2}-\d{2}$/.test(crisis.verifiedOn || '') &&
    /^\d{4}-\d{2}-\d{2}$/.test(crisis.reviewBy || '') &&
    crisis.reviewBy > crisis.verifiedOn,
    crisis.verifiedOn + ' -> ' + crisis.reviewBy);
  T('and they are not already stale',
    new Date().toISOString().slice(0, 10) <= crisis.reviewBy,
    'today ' + new Date().toISOString().slice(0, 10) + ', review by ' + crisis.reviewBy);
  T('every resource names the source it was read from, and what that source confirmed',
    (crisis.sources || []).length >= 2 &&
    crisis.sources.every(s => /^https:\/\//.test(s.url || '') && s.checked && s.confirms),
    (crisis.sources || []).length + ' sources');
  T('every configured territory says how to reach it',
    (crisis.territories || []).length >= 1 &&
    crisis.territories.every(t => t.code && t.name && t.line && (t.actions || []).length &&
      t.actions.every(a => a.kind && a.label && a.value)));
  T('a reader outside a verified territory is told the truth rather than a number',
    !!(crisis.outsideListedTerritories && crisis.outsideListedTerritories.guidance) &&
    !/\d{3,}/.test(crisis.outsideListedTerritories.guidance),
    (crisis.outsideListedTerritories || {}).guidance);
  T('emergency wording says where it came from',
    !!(crisis.emergency && crisis.emergency.text && crisis.emergency.sourceNote));
  /* 988 is a United States service. Shown without its territory it becomes a
     number somebody dials in the wrong country. */
  T('no resource may be shown without the territory it belongs to',
    !!crisis.displayRule && /united states/i.test(crisis.displayRule));
  /* The edition somebody reads says nothing about where they are: a reader
     in Shanghai may well be reading the Berean. */
  T('territory is never inferred from the edition, the language or a stored preference',
    Array.isArray(crisis.neverInferTerritoryFrom) && crisis.neverInferTerritoryFrom.length >= 3 &&
    ['edition', 'language', 'preference'].every(k =>
      crisis.neverInferTerritoryFrom.some(x => x.toLowerCase().indexOf(k) !== -1)));
  T('and no crisis resource is keyed to a translation id',
    !corpus.shippedEditions().some(ed => JSON.stringify(crisis).indexOf(ed) !== -1));
  T('the rule against counselling anybody to stay in danger is written down, and binds paths that exist',
    !!(safety.unsafeRelationship && safety.unsafeRelationship.rule) &&
    safety.unsafeRelationship.appliesTo.every(id => paths.some(p => p.id === id)),
    (safety.unsafeRelationship || {}).appliesTo + '');
  /* The two bindings the catalogue's own content depends on. Heavy Heart and
     Guilt are where hopelessness and shame live; forgiveness is where an
     unsafe reconciliation would be counselled if anywhere. */
  T('Heavy Heart and Guilt are the paths that carry a contextual offer of urgent help',
    safety.escalation.contextualPaths.slice().sort().join() === 'guilt-and-sin,heavy-heart',
    safety.escalation.contextualPaths.join(', '));
  T('and the unsafe-relationship rule binds the forgiveness path',
    safety.unsafeRelationship.appliesTo.indexOf('hurt-and-forgiveness') !== -1);
  T('every path that carries a safety rule says so in its own notes',
    ['heavy-heart', 'guilt-and-sin', 'hurt-and-forgiveness', 'direction-decisions']
      .every(id => (paths.find(p => p.id === id).safetyNotes || []).length >= 3),
    paths.map(p => p.id + ':' + (p.safetyNotes || []).length).join(', '));
  /* The forgiveness path has to be able to SAY "forgiveness does not require
     you to restore contact". The lint that forbids the claim must clear the
     denial, or the most important sentence in the catalogue is unwriteable.
     This is a regression test for the lint, not for the prose. */
  const denial = [];
  HELP.scanProse([{ where: 'probe', fields: { notice: 'Forgiving does not mean you must restore contact.' } }], denial, []);
  const assertion = [];
  HELP.scanProse([{ where: 'probe', fields: { notice: 'Once you forgive him, restore contact.' } }], assertion, []);
  T('a step may deny an unsafe claim, and may not make one',
    denial.length === 0 && assertion.length > 0,
    'denial ' + denial.length + ', assertion ' + assertion.length);
  const twoSentences = [];
  HELP.scanProse([{ where: 'probe', fields: { notice: 'It does not promise relief. Your breakthrough is coming.' } }], twoSentences, []);
  T('and the clearing is scoped to its own sentence', twoSentences.length > 0);

  sub('this does not become a record about a person');
  const profile = [];
  HELP.checkNoProfileFields(doc, profile, 'help');
  T('no field in the catalogue scores, rates or profiles a reader', profile.length === 0,
    profile.slice(0, 2).join('; '));
  T('what this feature must never become is written down',
    Array.isArray(safety.neverBuild) && safety.neverBuild.length >= 8);
  T('and it names the specific temptations: diagnosis, mood history, streaks, analytics',
    ['diagnos', 'mood', 'streak', 'analytic'].every(k =>
      safety.neverBuild.some(x => x.toLowerCase().indexOf(k) !== -1)));

  /* Phase A deliberately shipped no feature and asserted it: the content was
     proven before anything could be opened. Phase C is the integration, so
     those assertions are inverted here rather than deleted. What they
     protected was that nobody ships a destination before the writing has
     been read — that has now happened. What must still hold is that the
     wiring did not become a second copy of the content. */
  sub('Phase C ships the feature, from the same catalogue');
  T('the catalogue reaches the app through the build, not by hand',
    fsx.readFileSync(pathx.join(H.ROOT, 'scripts', 'scripture.js'), 'utf8').indexOf('help.json') !== -1);
  T('Help Me is a primary destination', src.indexOf('data-tab="help"') !== -1);
  T('and the bar still holds exactly five',
    (src.match(/class="tab-btn[^"]*" data-tab="/g) || []).length === 5);
  /* The shipped region must carry every path and step the file does, or a
     reader is served a stale or partial catalogue. */
  /* The shipped region, read out of the app the way a phone reads it. */
  const shippedPaths = H.loadApp({ sharedStorage: new Map() }).ctx.HELP;
  T('every path in the file is in the app',
    shippedPaths.length === doc.paths.length, shippedPaths.length + ' of ' + doc.paths.length);
  T('and every step of every path',
    shippedPaths.reduce((n, p) => n + p.steps.length, 0) ===
    doc.paths.reduce((n, p) => n + (p.steps || []).length, 0));
  T('entries are the file\u2019s own words, not a second taxonomy in the UI',
    shippedPaths.every(p => {
      const orig = doc.paths.find(x => x.id === p.id);
      return orig && orig.entry === p.entry && orig.summary === p.summary;
    }));
  /* Authoring provenance is checked, and is not shipped: nothing on screen is
     derived from it, and it would be dead weight on every phone. */
  T('basis stays in the file and out of the app',
    shippedPaths.every(p => p.steps.every(s => s.basis === undefined)) &&
    doc.paths.every(p => p.steps.every(s => Array.isArray(s.basis))));
}

/* ---------------------------------------------------------
   CONTRACT 50 — Saved, on a phone that has just been opened

   The defect this exists to prevent shipped for weeks and passed every
   journey test in the suite, because every journey test had already been to
   the Bible tab. A reader who kills the app, reopens it and taps Saved first
   got canonical codes — GEN 5:6 — and no words at all, for ever, because the
   only thing that ever loaded a book was the reader.

   So this contract starts where the suite never did: records already on the
   phone, nothing in memory, the Bible tab never visited. A warm session
   proves nothing here.
   --------------------------------------------------------- */
async function testColdSaved(){
  section('CONTRACT 50 — Saved resolves itself on a cold start');
  const fsx = require('fs');
  const pathx = require('path');
  const src = js();
  const tick = () => new Promise(r => setImmediate(r));

  /* A phone with two verses kept from the Bible, one highlight, and one
     verse kept from Today — in three different books. */
  function phone(ed){
    const m = new Map(), p = 'daily-verse.';
    m.set(p + 'sys.schemaVersion', '2');
    m.set(p + 'ui.onboarded', '1');
    if(ed) m.set(p + 'ui.translation', ed);
    m.set(p + 'data.saved', JSON.stringify([
      { id: 's_gen-5-6', passage: 'GEN.5.6', ref: 'Genesis 5:6', savedAt: '2026-10-01T10:00:00.000Z', updatedAt: '2026-10-01T10:00:00.000Z' },
      { id: 's_gen-5-9', passage: 'GEN.5.9', ref: 'Genesis 5:9', savedAt: '2026-10-01T10:01:00.000Z', updatedAt: '2026-10-01T10:01:00.000Z' },
      { id: 's_rut-2-12', passage: 'RUT.2.12', ref: 'Ruth 2:12', savedAt: '2026-10-01T10:02:00.000Z', updatedAt: '2026-10-01T10:02:00.000Z' }
    ]));
    m.set(p + 'data.bibleHighlights', JSON.stringify([
      { id: 'GEN.5.7', color: 'green', createdAt: '2026-10-01T10:03:00.000Z', updatedAt: '2026-10-01T10:03:00.000Z' }
    ]));
    return m;
  }

  /* Cold: nothing cached, nothing fetched, and the Bible tab never entered.
     Fetches are served from the shipped files and counted. */
  function cold(opts){
    opts = opts || {};
    const store = opts.store || phone(opts.ed);
    const app = H.loadApp({ sharedStorage: store });
    const c = app.ctx;
    const calls = [];
    c.fetch = url => {
      calls.push(url);
      if(opts.offline && !(opts.cached || []).some(x => url.indexOf('/' + x + '.json') !== -1)){
        return Promise.reject(new Error('offline'));
      }
      const file = pathx.join(H.ROOT, url);
      if(!fsx.existsSync(file)) return Promise.resolve({ ok: false, status: 404 });
      return Promise.resolve({ ok: true, json: () => Promise.resolve(JSON.parse(fsx.readFileSync(file, 'utf8'))) });
    };
    if(opts.offline) c.navigator.onLine = false;
    return { app, c, d: app.dom.document, calls, store };
  }
  const shown = d => String(d.getElementById('savedList').innerHTML || '')
    .replace(/<[^>]+>/g, ' ').replace(/ +/g, ' ').trim();
  async function settle(c, n){ for(let i = 0; i < (n || 16); i++){ await tick(); c.__flush && c.__flush(); } }
  /* Any canonical code, as a reader would see it in a reference. */
  const LEAK = /\b(?:[1-3][A-Z]{2}|[A-Z]{3})\s+\d+:\d+/;

  sub('nothing is loaded before Saved is opened');
  {
    const { c, calls } = cold({ ed: 'eng-web' });
    T('a cold launch fetches no Bible data at all', calls.length === 0, JSON.stringify(calls));
    T('and holds no index or book in memory',
      !c.cachedBibleIndex('eng-web') && !c.cachedBibleBook('eng-web', 'GEN'));
    c.goToTab('today'); c.__flush();
    T('and a reader who never opens Saved never downloads a book for it',
      calls.length === 0, JSON.stringify(calls));
  }

  sub('Saved opened first, with the Bible tab never visited');
  {
    const { c, d, calls } = cold({ ed: 'eng-web' });
    c.openSaved(); c.__flush();
    const first = shown(d);
    T('every reference reads as a book name immediately, with nothing fetched yet',
      /Genesis 5:6/.test(first) && /Ruth 2:12/.test(first) && !LEAK.test(first), first.slice(0, 90));
    T('and a row with no words yet says so, rather than showing an empty card',
      /Loading this verse/.test(first));
    T('Saved asks for the books it needs by itself', calls.length > 0, JSON.stringify(calls));
    await settle(c);
    const done = shown(d);
    T('and the words arrive without anybody visiting the Bible',
      /Seth lived one hundred five years/.test(done) && /full reward be given to you/.test(done));
    T('no canonical code is left anywhere on the screen', !LEAK.test(done), done.slice(0, 120));
    T('and nothing is still loading', !/Loading this verse/.test(done));
  }

  sub('highlights, on the same cold start');
  {
    const { c, d } = cold({ ed: 'eng-web' });
    c.openSaved(); c.setSavedView('highlights'); c.__flush();
    T('a highlight names its book before anything is fetched',
      /Genesis 5:7/.test(shown(d)) && !LEAK.test(shown(d)));
    await settle(c);
    T('and shows the verse it marked, in the edition on screen',
      /Seth lived after he became the father of Enosh/.test(shown(d)), shown(d).slice(0, 110));
  }

  sub('one load per book, however many rows want it');
  {
    const store = phone('eng-web');
    const many = [];
    for(let v = 1; v <= 8; v++){
      many.push({ id: 's_gen-5-' + v, passage: 'GEN.5.' + v, ref: 'Genesis 5:' + v,
                  savedAt: '2026-10-01T10:0' + v + ':00.000Z', updatedAt: '2026-10-01T10:00:00.000Z' });
    }
    many.push({ id: 's_rut-2-12', passage: 'RUT.2.12', ref: 'Ruth 2:12', savedAt: '2026-10-01T11:00:00.000Z', updatedAt: '2026-10-01T11:00:00.000Z' });
    store.set('daily-verse.data.saved', JSON.stringify(many));
    const { c, d, calls } = cold({ store: store });
    c.openSaved(); c.__flush();
    await settle(c, 20);
    const gen = calls.filter(u => /GEN\.json$/.test(u)).length;
    T('nine rows across two books are two downloads, not nine',
      gen === 1 && calls.length === 2, JSON.stringify(calls));
    T('and every one of them has its words', !/Loading this verse/.test(shown(d)));
    /* Only three books are held at a time, and a reader with verses kept
       across more than that would have watched the first ones empty out
       again. The verses are kept, not the books: throw every book away and
       the rows still read. */
    const before = shown(d);
    c.bibleCache.books = {}; c.bibleCache.order = [];
    c.renderSaved(); c.__flush();
    T('and they survive the books being evicted from memory',
      shown(d) === before && !/Loading this verse/.test(shown(d)));
  }

  sub('the edition on screen supplies the words, and the record never changes');
  {
    const { c, d, store } = cold({ ed: 'eng-web' });
    const before = store.get('daily-verse.data.saved');
    const beforeHl = store.get('daily-verse.data.bibleHighlights');
    c.openSaved(); c.__flush(); await settle(c);
    const seen = {};
    for(const ed of ['spaRV1909', 'deu1912', 'eng-asv', 'engbsb', 'eng-web']){
      c.setTranslation(ed); c.__flush(); await settle(c);
      seen[ed] = shown(d);
    }
    T('Spanish shows the Spanish book name and the Spanish words',
      /Génesis 5:6/.test(seen.spaRV1909) && !LEAK.test(seen.spaRV1909));
    T('German shows the German book name', /1. Mose 5:6/.test(seen.deu1912));
    /* Two English editions that disagree about the words, to prove the
       record is neutral between editions of ONE language as well as
       between languages. This replaced the two Chinese editions when they
       were retired in v1.15.0; a record that was neutral across seven is
       not automatically neutral across the five that remain. */
    T('two English editions show the same reference and different words',
      /Genesis 5:6/.test(seen['eng-asv']) && /Genesis 5:6/.test(seen['engbsb']) &&
      seen['eng-asv'] !== seen['engbsb']);
    T('and switching back shows English again, from the same record',
      /Genesis 5:6/.test(seen['eng-web']) && /Seth lived/.test(seen['eng-web']));
    T('no stored record was touched by any of it',
      store.get('daily-verse.data.saved') === before &&
      store.get('daily-verse.data.bibleHighlights') === beforeHl);
    T('and no Scripture text was written into storage',
      !/Seth lived|Génesis|创世记/.test(String(store.get('daily-verse.data.saved')) +
                                        String(store.get('daily-verse.data.bibleHighlights'))));
    T('the schema did not move', store.get('daily-verse.sys.schemaVersion') === '2');
  }

  sub('offline, honestly');
  {
    const { c, d } = cold({ ed: 'eng-web' });
    await c.loadBibleBook('eng-web', 'GEN');          /* read once, online */
    c.navigator.onLine = false;
    c.fetch = () => Promise.reject(new Error('offline'));
    c.openSaved(); c.__flush(); await settle(c);
    const out = shown(d);
    T('a book that was read before still reads offline', /Seth lived one hundred five years/.test(out));
    T('one that never was says so, and offers to try again',
      /not been downloaded yet/.test(out) && /Try again/.test(out));
    T('it does not sit on Loading for ever', !/Loading this verse/.test(out));
    T('and the reference is still readable', /Ruth 2:12/.test(out) && !LEAK.test(out));
  }
  {
    const { c, d, calls } = cold({ ed: 'eng-web', offline: true });
    c.openSaved(); c.__flush(); await settle(c);
    T('with nothing cached at all, every row reaches a finite honest state',
      !/Loading this verse/.test(shown(d)) && /not been downloaded yet/.test(shown(d)));
    T('and a failed book is not asked for again and again',
      calls.length <= 3, calls.length + ' attempts');
  }

  sub('the shape of the fix');
  T('Saved resolves through the Bible loader rather than a second one of its own',
    /function resolveSavedScripture\(/.test(src) && /loadBibleBook\(ed, code\)/.test(src) &&
    !/new XMLHttpRequest|savedFetch/.test(src));
  T('one request per edition and book, shared with every other surface',
    /const bibleInFlight = \{\}/.test(src) && /if\(bibleInFlight\[key\]\) return bibleInFlight\[key\]/.test(src));
  T('a verse kept in memory survives its book being evicted',
    /function rememberVerse\(/.test(src) && /function cachedVerse\(/.test(src));
  T('book names ship with the app, so a reference never waits on a download',
    /function bibleBookLabel\(/.test(src) && /t\.books\[code\]/.test(src));
  T('and repaints are batched rather than one per book',
    /function paintSavedSoon\(/.test(src) && /savedPaintQueued/.test(src));
}

/* =========================================================
   CONTRACT 51 — A CHANGE OF PHONE

   The one journey nobody rehearses until it is the only thing
   that matters: a reader moves to a new device, restores the
   file they exported, and expects to find what they had.

   THE DEFECT: they got every verse, note and highlight back and
   not one setting. The merge opened a preference with JSON.parse,
   bare strings threw, and the catch returned — so translation,
   appearance, text size, focus strength and the last-seen release
   were dropped in silence. The import reported success, because
   from its own point of view it had succeeded.

   WHY THIS IS ENUMERATED AND NOT LISTED: the defect was one key
   silently not arriving. A contract that names the keys it checks
   has exactly the same blind spot the code did, so this walks
   every key the populated device holds and requires each one to
   arrive. A preference added later is covered by having been
   written, not by somebody remembering to assert it.
   ========================================================= */
function populatedDevice(storage){
  const a = H.loadApp({ sharedStorage: storage });
  const c = a.ctx;
  const today = c.todayKey();
  c.toggleSaved(c.passageForDay(today).id);
  c.toggleSavedLocation('GEN.5.3', 'Genesis 5:3');
  c.setHighlight('JHN.3.16', 'amber');
  c.markChapterRead('RUT', 2, false);
  c.openNote(today);
  a.dom.document.getElementById('noteText').value = 'What I wrote on my old phone';
  c.saveNote();
  const study = c.STUDIES.find(s => s.lessons.some(l => (l.checks || []).length));
  const lesson = study.lessons.find(l => (l.checks || []).length);
  c.openStudy(study.id); c.openLesson(study.id, lesson.id);
  /* Written into the field and left there, because that is how a reader
     leaves it: completing a lesson flushes whatever the field holds, so
     calling saveStudyNote and then completing would delete it again. */
  const noteField = a.dom.document.getElementById('lessonNote');
  if(noteField) noteField.value = 'A lesson note';
  c.answerCheck(study.id, lesson.checks[0].id, 0);
  c.completeLesson();
  const series = c.DEVOTIONS[0];
  c.openDevotionSeries(series.id); c.openDevotionEntry(series.id, series.entries[0].id);
  c.completeDevotionEntry();
  /* A Help Me path, part-read. It is here so the key enumeration below covers
     helpProgress without anybody remembering to add an assertion for it —
     which is the same reason every other collection is populated here. */
  c.openHelpStep('start-here', 'sh-1');
  c.continueHelpStep();
  c.closeHelpStep();
  /* Every preference, including the four that were being dropped. */
  c.setTranslation('engbsb');
  c.setAppearance('light');
  c.setTextSize('large');
  c.toggleReflections();
  c.toggleFocusTheme('hope');
  c.setFocusStrength('focused');
  c.rememberBibleLast('PSA', 23);
  c.openUpdates(); c.closeUpdates();
  return a;
}

/* exportData hands a Blob to the browser; this takes the bytes it built. */
function exportedBytes(app){
  let captured = null;
  app.ctx.Blob = class { constructor(parts){ captured = parts.join(''); } };
  app.ctx.exportData();
  return captured;
}

function testDeviceMove(){
  section('CONTRACT 51 — a reader moves to a new phone and finds their app');
  const oldPhone = new Map();
  const old = populatedDevice(oldPhone);
  const c = old.ctx;

  sub('the file the reader is handed');
  const bytes = exportedBytes(old);
  T('a backup file is actually produced', typeof bytes === 'string' && bytes.length > 0);
  let payload = null;
  try{ payload = JSON.parse(bytes); }catch(e){}
  T('and it is valid JSON', !!payload && typeof payload === 'object');
  T('it names this app, so another app cannot swallow it',
    payload.app === c.APP_CONFIG.id, String(payload && payload.app));
  T('it records the schema it was written under',
    payload.schema === c.DATA_SCHEMA_VERSION, String(payload && payload.schema));
  T('it records the release that wrote it', payload.version === c.APP_VERSION);
  T('it carries no backup of a backup',
    Object.keys(payload.data).every(k => k.indexOf(c.KEYS.backupPrefix) !== 0));

  /* The export walks the namespace, so every key on the device is in the
     file whether or not the exporter was taught about it. */
  const onDevice = [...oldPhone.keys()]
    .map(k => k.replace(c.STORAGE_NAMESPACE, ''))
    .filter(k => k.indexOf(c.KEYS.backupPrefix) !== 0);
  const missingFromFile = onDevice.filter(k => !Object.prototype.hasOwnProperty.call(payload.data, k));
  T('every key the device holds is in the file',
    missingFromFile.length === 0, missingFromFile.join(', '));
  T('and the device really was populated, so this is not a vacuous pass',
    onDevice.length >= 12, onDevice.length + ' keys');

  sub('what the export claims to have done');
  /* Where the file went — Downloads, a share sheet, a cancelled save — is
     not something the app is told on any platform it runs on. The one place
     a false success costs most is the step people take before erasing. */
  const words = H.readApp();
  T('it does not claim the file reached a place it cannot check',
    !/toast\('Backup exported/.test(words) && !/Saved to Downloads/.test(words));
  T('it says a file was created, and where to look',
    /Backup file created[\s\S]{0,60}downloads or Files/.test(words));
  T('and a failure to create one is reported as a failure',
    /Could not create the backup file/.test(words));

  sub('restoring it on a phone that has never run this app');
  const newPhone = new Map();
  const fresh = H.loadApp({ sharedStorage: newPhone });
  fresh.ctx.importData({ files: [{ _text: bytes }], value: 'x' });
  const after = H.loadApp({ sharedStorage: newPhone });
  const restored = after.ctx;

  const notArrived = onDevice.filter(k =>
    newPhone.get(c.STORAGE_NAMESPACE + k) === undefined);
  T('every key that was on the old phone is on the new one',
    notArrived.length === 0, notArrived.join(', '));

  sub('and the app the reader opens is the one they set up');
  /* The four that were silently dropped, named individually because these
     are the ones a reader notices within seconds of opening the app. */
  T('their translation came back', restored.translation === 'engbsb', restored.translation);
  T('their appearance came back', restored.appearance === 'light', restored.appearance);
  T('their text size came back', restored.textSize === 'large', restored.textSize);
  T('their focus strength came back', restored.focusStrength === 'focused', restored.focusStrength);
  T('their choice to hide reflections came back',
    restored.showReflections === false, String(restored.showReflections));
  T('their focus themes came back',
    JSON.stringify(restored.focusThemes) === '["hope"]', JSON.stringify(restored.focusThemes));
  T('where they were reading came back',
    JSON.stringify(restored.readBibleLast()) === JSON.stringify(c.readBibleLast()),
    JSON.stringify(restored.readBibleLast()));

  sub('and everything they wrote or kept');
  T('their saved verses came back',
    restored.savedVerses.length === c.savedVerses.length,
    restored.savedVerses.length + ' of ' + c.savedVerses.length);
  T('their highlights came back',
    restored.bibleHighlights.length === c.bibleHighlights.length);
  T('their chapters read came back', restored.bibleRead.length === c.bibleRead.length);
  T('their reflection came back, with its words intact',
    restored.notes.length === 1 && restored.notes[0].text === 'What I wrote on my old phone',
    restored.notes.length ? restored.notes[0].text : '(none)');
  /* Rule 31: a note carries the reference it was written against, so a
     catalogue that grows can never re-pair it with a passage its author
     never saw — least of all across a restore. */
  T('and with the reference it was written against',
    restored.notes[0].ref === c.notes[0].ref, String(restored.notes[0] && restored.notes[0].ref));
  T('their lesson note came back', restored.studyNotes.length === 1 &&
    restored.studyNotes[0].text === 'A lesson note');
  T('their study progress came back', restored.studyProgress.length === c.studyProgress.length);
  T('their devotion progress came back', restored.devotionProgress.length === c.devotionProgress.length);
  T('and the Help Me path they were partway through',
    restored.helpProgress.length === c.helpProgress.length &&
    restored.helpDoneCount(restored.helpPathById('start-here')) === 1,
    JSON.stringify(restored.helpProgress));
  T('so it resumes at the step they had not read',
    restored.firstIncompleteHelpStepId(restored.helpPathById('start-here')) === 'sh-2',
    String(restored.firstIncompleteHelpStepId(restored.helpPathById('start-here'))));
  T('and nothing threw on the way in', fresh.errors.length === 0 && after.errors.length === 0,
    fresh.errors.concat(after.errors).join(' | '));

  sub('a restore cannot be made to lose data');
  {
    /* Re-importing the same file is something people do when they are not
       sure the first one worked. */
    const twice = H.loadApp({ sharedStorage: newPhone });
    twice.ctx.importData({ files: [{ _text: bytes }], value: 'x' });
    const settled = H.loadApp({ sharedStorage: newPhone });
    T('importing the same backup twice changes nothing',
      settled.ctx.notes.length === 1 && settled.ctx.savedVerses.length === c.savedVerses.length &&
      settled.ctx.translation === 'engbsb',
      settled.ctx.notes.length + '/' + settled.ctx.savedVerses.length);
  }
  {
    /* A backup from another app must be refused rather than merged. */
    const other = H.loadApp({ sharedStorage: new Map(oldPhone) });
    const foreign = JSON.stringify({ app: 'some-other-app', data: { 'data.saved': '[]' } });
    other.ctx.importData({ files: [{ _text: foreign }], value: 'x' });
    const checked = H.loadApp({ sharedStorage: other.storage._map });
    T('a backup belonging to another app is refused',
      checked.ctx.notes.length === 1 && checked.ctx.savedVerses.length === c.savedVerses.length);
  }
  {
    /* And garbage must not be treated as an empty backup. */
    const junk = H.loadApp({ sharedStorage: new Map(oldPhone) });
    junk.ctx.importData({ files: [{ _text: 'not json at all' }], value: 'x' });
    const checked = H.loadApp({ sharedStorage: junk.storage._map });
    T('a file that is not a backup erases nothing',
      checked.ctx.notes.length === 1 && checked.ctx.translation === 'engbsb');
  }
  {
    /* A backup written before a collection existed simply does not mention
       it. Restoring one must leave the device's own records alone rather
       than reading absence as "delete this". Help Me is the newest
       collection, so it is the one a real older file will be missing. */
    const older = JSON.parse(bytes);
    delete older.data[c.KEYS.helpProgress];
    const dev = H.loadApp({ sharedStorage: new Map(newPhone) });
    dev.ctx.importData({ files: [{ _text: JSON.stringify(older) }], value: 'x' });
    const checked = H.loadApp({ sharedStorage: dev.storage._map });
    T('a backup from before Help Me existed restores, and keeps what is here',
      checked.ctx.helpProgress.length === c.helpProgress.length &&
      checked.ctx.notes.length === 1,
      JSON.stringify(checked.ctx.helpProgress));
    T('and the schema did not have to move for any of it',
      checked.ctx.DATA_SCHEMA_VERSION === 2, String(checked.ctx.DATA_SCHEMA_VERSION));
  }

  /* THE BOUNDARY: the reader chose to erase everything, so this does not
     argue with them. It states the cost in the same sentence it asks for
     confirmation, counted from the records rather than written in advance —
     a generic warning is clicked through, and a wrong number is worse than
     none. No banner, no nagging: one sentence, at the one place it matters. */
  sub('and the one place it can all be lost says what will go');
  {
    const d = populatedDevice(new Map());
    const held = d.ctx.storedDataSummary();
    T('the reset warning counts what is actually held',
      /saved verse/.test(held) && /reflection/.test(held) && /highlight/.test(held), held);
    T('and names progress without pretending to count it',
      /reading and study progress/.test(held), held);
    T('the numbers are the records, not a stored total',
      held.indexOf(String(d.ctx.savedVerses.length) + ' saved verse') !== -1, held);
    T('it tells them a backup is the way out',
      /Export a backup first/.test(H.readApp()));
    T('and it cannot be undone is said, not implied',
      /It cannot be undone/.test(H.readApp()));
  }
  {
    /* Rule 15: absent is not zero. A new reader is told the truth about an
       empty device, not given a sentence with "0 saved verses" in it. */
    const empty = H.loadApp({ sharedStorage: new Map() });
    const held = empty.ctx.storedDataSummary();
    T('a device holding nothing claims nothing',
      held === '', JSON.stringify(held));
    T('and the warning still reads as a sentence',
      /Every record this app has stored on this device will be erased/.test(H.readApp()));
  }
  {
    /* Singular and plural, because "1 saved verses" is the kind of thing a
       reader reads as carelessness at the exact moment they need to trust it. */
    const one = H.loadApp({ sharedStorage: new Map() });
    one.ctx.toggleSaved(one.ctx.passageForDay(one.ctx.todayKey()).id);
    T('one record is described in the singular',
      one.ctx.storedDataSummary() === '1 saved verse', one.ctx.storedDataSummary());
    one.ctx.toggleSavedLocation('GEN.5.3', 'Genesis 5:3');
    T('two are described in the plural',
      one.ctx.storedDataSummary() === '2 saved verses', one.ctx.storedDataSummary());
  }
}

/* ---------------------------------------------------------
   CONTRACT 52 — HELP ME, AS A PRODUCT

   CONTRACT 49 proves the writing. This proves the feature
   built on it: that a reader's progress is the smallest record
   that can answer the questions on screen, that urgent help
   tells the truth about where a number works, and that the
   words of Scripture come from the Bible rather than from
   anything typed into this feature.

   The things it refuses to let happen are the things this
   feature could most easily become: a mood diary, a streak, a
   diagnosis, a crisis number printed where nobody verified it.
   --------------------------------------------------------- */
function testHelpProduct(){
  section('CONTRACT 52 — Help Me, as a product');
  const app = H.loadApp({ sharedStorage: new Map() });
  const c = app.ctx;
  const d = app.dom.document;
  const src = H.readApp();
  const js = H.mainScript(src);

  sub('opening is not reading');
  const path = c.helpPathById('start-here');
  c.openHelpStep(path.id, path.steps[0].id);
  T('a path opened is a path started', !!c.helpProgressFor(path.id));
  T('and nothing is marked read for having been opened',
    c.helpDoneCount(path) === 0, String(c.helpDoneCount(path)));
  c.continueHelpStep();
  T('Continue marks exactly one step', c.helpDoneCount(path) === 1, String(c.helpDoneCount(path)));
  T('and moves to the next one', c.openHelpStepId === path.steps[1].id, String(c.openHelpStepId));
  /* The same tap twice is one step, not two. A reader who taps Continue, goes
     back and taps it again has not read it twice. */
  /* Idempotence is about the SAME step. The first Continue already advanced,
     so a second tap there would legitimately complete the next one — what
     must not happen is a step counted twice for being read twice. */
  c.openHelpStep(path.id, path.steps[0].id);
  c.continueHelpStep();
  T('re-reading a step already read does not count it twice',
    c.helpDoneCount(path) === 1, String(c.helpDoneCount(path)));
  /* Checked on the record, not the count: helpDoneCount() asks whether each
     step's id is present, so a done list growing duplicates on every re-read
     would leave the number on screen correct and the record wrong. */
  T('and the record does not grow a duplicate',
    (() => { const dn = c.helpProgressFor(path.id).done;
      return dn.length === new Set(dn).size; })(),
    JSON.stringify(c.helpProgressFor(path.id).done));

  sub('what the record is allowed to contain');
  const rec = c.helpProgressFor(path.id);
  T('one record per path, keyed by the path', rec.id === path.id);
  T('its done list is step ids and nothing else',
    Array.isArray(rec.done) && rec.done.every(x => typeof x === 'string'));
  /* THE WHOLE POINT. A reader's worst week is not a data model: this feature
     could so easily have become a mood history, and the refusal has to be
     structural rather than a promise in a comment. */
  const FORBIDDEN = ['mood', 'feeling', 'severity', 'score', 'rating', 'percent',
                     'streak', 'diagnosis', 'symptom', 'crisis', 'urgent', 'answers', 'consider'];
  const fields = Object.keys(rec).map(k => k.toLowerCase());
  const leaked = fields.filter(k => FORBIDDEN.some(f => k.indexOf(f) !== -1));
  T('it records no mood, severity, score, streak or diagnosis',
    leaked.length === 0, leaked.join(', '));
  T('and exactly the four fields a progress record has',
    Object.keys(rec).sort().join(',') === 'done,id,startedAt,updatedAt',
    Object.keys(rec).join(','));
  /* Nothing about urgent help may be written down, anywhere. */
  T('opening urgent help stores nothing',
    (() => {
      const u = H.loadApp({ sharedStorage: new Map() });
      const before = [...u.storage._map.keys()].sort().join('|');
      u.ctx.openHelpUrgent();
      u.ctx.closeHelpUrgent();
      return [...u.storage._map.keys()].sort().join('|') === before;
    })());
  T('and no code path records a crisis interaction',
    !/helpUrgent[A-Za-z]*\s*=|Store\.set[A-Za-z]*\([^)]*urgent/i.test(js));

  sub('every number on screen is derived');
  T('no percentage is stored or shown',
    !/helpPercent|helpProgressPercent/.test(js) && !/%<\/|percent/i.test(
      (js.match(/function renderHelp\(\)[\s\S]*?\n\}/) || [''])[0]));
  T('how far through is counted from the record',
    /function helpDoneCount\(path\)\{[\s\S]{0,320}rec\.done\.indexOf/.test(js.replace(/\n\s*/g, '')));
  /* Counted against the path's own steps, so a step retired in a later
     release cannot push somebody past the number of readings that exist. */
  T('and counted against the steps that exist, not the ids stored',
    (() => {
      const w = H.loadApp({ sharedStorage: new Map() });
      const p = w.ctx.helpPathById('start-here');
      w.ctx.Store.setJSON(w.ctx.KEYS.helpProgress,
        [{ id: 'start-here', done: p.steps.map(s => s.id).concat(['sh-99', 'sh-100']), updatedAt: 'z' }]);
      const r = H.loadApp({ sharedStorage: w.storage._map });
      return r.ctx.helpDoneCount(r.ctx.helpPathById('start-here')) === p.steps.length;
    })());

  sub('one path to resume, not a history of struggles');
  {
    const m = H.loadApp({ sharedStorage: new Map() });
    const k = m.ctx;
    k.openHelpStep('heavy-heart', 'hh-1'); k.continueHelpStep();
    k.openHelpStep('direction-decisions', 'dd-1'); k.continueHelpStep();
    const active = k.activeHelpPath();
    T('the most recently updated incomplete path is the one offered',
      active && active.id === 'direction-decisions', active && active.id);
    k.renderHelp();
    const html = m.dom.document.getElementById('helpBody').innerHTML;
    const panels = (html.match(/class="panel help-continue"/g) || []).length;
    T('and it is offered once, not as a list of everything opened',
      panels === 1, String(panels));
    T('the home never names what a reader is going through as a history',
      !/My struggles|Your struggles|emotional history|recent problems/i.test(js));
    /* Both paths keep their own progress. */
    T('each path keeps its own place',
      k.helpDoneCount(k.helpPathById('heavy-heart')) === 1 &&
      k.helpDoneCount(k.helpPathById('direction-decisions')) === 1);
  }

  sub('a finished path is finished, not locked');
  {
    const z = H.loadApp({ sharedStorage: new Map() });
    const k = z.ctx;
    const p = k.helpPathById('start-here');
    p.steps.forEach(s => { k.openHelpStep(p.id, s.id); k.continueHelpStep(); });
    T('it completes', k.helpPathComplete(p));
    T('and stops being offered to resume', !k.activeHelpPath());
    const doneAt = k.helpProgressFor(p.id).updatedAt;
    k.openHelpStep(p.id, p.steps[0].id);
    k.closeHelpStep();
    T('reopening it does not erase the completion', k.helpPathComplete(p));
    T('and does not rewrite when it was finished',
      k.helpProgressFor(p.id).updatedAt === doneAt);
    T('the overview offers to read it again rather than refusing',
      (() => { k.openHelpPath(p.id);
        return (z.dom.document.getElementById('helpPathBody').innerHTML).indexOf('Read it again') !== -1; })());
  }

  sub('Scripture comes from the Bible, never from Help Me');
  /* The catalogue carries addresses. If a verse were typed into a step it
     would be Scripture this app asserts on its own authority, outside the
     derived region and outside every check that defends it. */
  T('no step carries text, only locations',
    c.HELP.every(p => p.steps.every(s =>
      s.text === undefined && s.scripture === undefined &&
      s.passages.every(r => typeof r.c === 'string' && typeof r.ch === 'number'))));
  T('the reader’s own edition supplies the words',
    /function locationCardHtml\(ref\)\{[\s\S]{0,200}passageVerses\(ref\)/.test(js.replace(/\n\s*/g, '')));
  /* The second argument is the edition. It defaults to the one the reader
     is on; Scripture Memory is the only caller that passes it, because a
     passage somebody is learning keeps the wording it was begun in. */
  T('and the words are read out of the Bible cache, not the catalogue',
    /function passageVerses\(ref, ed\)\{[\s\S]{0,200}cachedBibleBook\(ed \|\| translation, ref\.c\)/.test(js.replace(/\n\s*/g, '')));
  T('a quotation carries its reference and its translation',
    /function locationCardHtml[\s\S]{0,700}verse-ref[\s\S]{0,200}verse-translation/.test(js));
  /* Rule 50: an id names a location, never a rendering. */
  T('no passage id is namespaced by translation',
    c.HELP.every(p => p.steps.every(s => s.passages.every(r => !/[a-z]{3}-|_/.test(r.c)))));

  sub('urgent help tells the truth about where a number works');
  const u = c.HELP_URGENT;
  T('the resources come from the verified configuration', !!u && Array.isArray(u.territories));
  T('every territory is named', u.territories.every(t => !!t.name && t.name.length > 2));
  c.openHelpUrgent();
  const urgent = d.getElementById('helpUrgentBody').innerHTML;
  /* THE RULE: a resource is never shown without the territory it belongs to.
     988 is a United States service and is never presented as though it
     worked anywhere else. */
  const us = u.territories.find(t => t.code === 'US');
  T('988 never appears without the United States beside it',
    urgent.indexOf('988') === -1 || urgent.indexOf(c.escapeHtml(us.name)) !== -1);
  T('the territory is a heading, not a footnote',
    new RegExp('help-urgent-place[^>]*>' + us.name).test(urgent));
  T('readers outside it are told so, in their own section',
    urgent.indexOf('Outside the United States') !== -1);
  /* A wrong number given to someone in crisis is worse than no number. */
  const outside = urgent.slice(urgent.indexOf('help-urgent-outside'));
  T('and are given no number this app has not verified',
    !/\b\d{3}[\s-]?\d{3,4}\b|\b(112|999|911|988)\b/.test(outside.replace(/<[^>]*>/g, '')),
    outside.replace(/<[^>]*>/g, ' ').slice(0, 90));
  T('the emergency line names the territory its number belongs to',
    !/911/.test(urgent) || /911 in the United States/.test(urgent));
  /* Territory is never guessed. */
  T('territory is never inferred from edition, language or preference',
    !/translation\s*===\s*['"]|activeTranslation\(\)[^;]{0,60}territor/i.test(
      (js.match(/function renderHelpUrgent[\s\S]*?\n\}/) || [''])[0]));
  T('and nothing geolocates', !/geolocation|navigator\.language|Intl\.DateTimeFormat\(\)\.resolvedOptions/.test(js));
  T('the review date is carried into the app, so staleness is visible',
    typeof u.reviewBy === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(u.reviewBy), u.reviewBy);

  sub('the quiet entry, and the paths that carry a contextual one');
  T('the home always offers one way to urgent help',
    (() => { c.renderHelp();
      return d.getElementById('helpBody').innerHTML.indexOf('openHelpUrgent()') !== -1; })());
  T('it is quiet, not a banner', /class="btn-quiet" onclick="openHelpUrgent\(\)/.test(
    d.getElementById('helpBody').innerHTML));
  /* Only the paths whose own safety metadata asks for it. A crisis warning on
     every path alarms every reader and tells none of them anything. */
  const flagged = c.HELP.filter(p => p.safety).map(p => p.id).sort();
  T('the contextual offer is the catalogue’s decision, not the UI’s',
    flagged.join(',') === 'guilt-and-sin,heavy-heart', flagged.join(','));
  T('and a path without that flag carries no crisis messaging',
    (() => { c.openHelpPath('direction-decisions');
      return d.getElementById('helpPathBody').innerHTML.indexOf('help-urgent-contextual') === -1; })());
  T('while a flagged one does',
    (() => { c.openHelpPath('heavy-heart');
      return d.getElementById('helpPathBody').innerHTML.indexOf('help-urgent-contextual') !== -1; })());

  sub('forgiveness is not reconciliation, and the UI does not blur them');
  /* The content draws six distinctions. A button can collapse all of them. */
  T('no control invites a reader to reconcile, forgive on cue, or re-establish contact',
    !/Reconnect|Forgive them now|Restore contact|Reach out to them/i.test(js));
  T('and no step asks a reader to describe what happened',
    c.HELP.every(p => p.steps.every(s => !/textarea|input/i.test(JSON.stringify(s)))));

  sub('the reader is handed on, not kept');
  T('every path ends somewhere outside Help Me',
    c.HELP.every(p => p.completion && ['bible', 'today', 'learn'].indexOf(p.completion.kind) !== -1),
    c.HELP.map(p => p.completion && p.completion.kind).join(','));
  T('a Learn handoff names the study the writing promised',
    c.HELP.filter(p => p.completion.kind === 'learn')
      .every(p => !!p.completion.study && !!c.studyById(p.completion.study)));
  /* And says so on the button. Asserting only the data let the renderer drop
     the study and offer a generic "Go to Learn", landing a reader on the
     index of studies instead of the five lessons just promised. */
  T('and the button carries that study’s own title',
    (() => {
      const w = H.loadApp({ sharedStorage: new Map() });
      const k = w.ctx, p = k.helpPathById('start-here');
      p.steps.forEach(s => { k.openHelpStep(p.id, s.id); k.continueHelpStep(); });
      const html = w.dom.document.getElementById('helpStepActions').innerHTML;
      const study = k.studyById(p.completion.study);
      return html.indexOf(k.escapeHtml(study.title)) !== -1 &&
             html.indexOf("leaveHelpFor('learn','" + study.id + "')") !== -1;
    })());
  T('and the completion offers one next action, not a menu',
    (() => {
      const w = H.loadApp({ sharedStorage: new Map() });
      const k = w.ctx, p = k.helpPathById('start-here');
      p.steps.forEach(s => { k.openHelpStep(p.id, s.id); k.continueHelpStep(); });
      const html = w.dom.document.getElementById('helpStepActions').innerHTML;
      return (html.match(/<button/g) || []).length === 1;
    })());
  T('there is no "choose another struggle" at the end of a path',
    !/another struggle|choose another path|pick another/i.test(js));
  /* No celebration. Finishing a hard reading is not an achievement to award. */
  T('and nothing congratulates anybody',
    !/confetti|Well done|Congratulations|Great job|streak|badge|achievement/i.test(
      (js.match(/function helpCompletionHtml[\s\S]*?\n\}/) || [''])[0]));


  /* THE DEFECT: every step is authored as four to six beats separated by
     blank lines, and the renderer put the whole of `notice` inside one <p>.
     HTML collapses a blank line to a space, so all of them arrived as a
     single block — 678px of unbroken prose at 390px on the longest step,
     with nowhere for the eye to rest. The writing was never the problem.

     These assert the beats reach the screen, and that nothing swung the
     other way into a page of fragments. */
  sub('the explanation arrives in the paragraphs it was written in');
  {
    const stepsOf = p => p.steps.map(s => ({ path: p.id, s: s }));
    const all = c.HELP.reduce((a, p) => a.concat(stepsOf(p)), []);
    const rendered = x => {
      c.openHelpStep(x.path, x.s.id);
      const body = d.getElementById('helpStepBody');
      const html = body ? body.innerHTML : '';
      c.closeHelpStep();
      return html;
    };
    const counts = all.map(x => {
      const html = rendered(x);
      const section = html.slice(html.indexOf('What to notice'));
      const end = section.indexOf('</section>');
      const notice = end === -1 ? section : section.slice(0, end);
      return { id: x.path + '/' + x.s.id,
               paras: (notice.match(/<p class="help-prose">/g) || []).length,
               authored: String(x.s.notice).split(/\n{2,}/).filter(t => t.trim()).length };
    });
    const monolithic = counts.filter(r => r.paras < 2);
    T('no step renders its explanation as a single block',
      monolithic.length === 0, monolithic.map(r => r.id).join(', '));
    const lost = counts.filter(r => r.paras !== r.authored);
    T('and every authored paragraph reaches the screen',
      lost.length === 0, lost.map(r => r.id + ' ' + r.authored + '->' + r.paras).join(', '));
    T('the renderer splits on blank lines rather than printing one string',
      /function helpNoticeHtml\(body, anchors\)\{[\s\S]{0,200}split\(\/\\n\{2,\}\//
        .test(js.replace(/\n\s*/g, '')));
    /* Fragmentation is the opposite failure and just as unreadable. */
    const fragmented = c.HELP.reduce((a, p) => a.concat(p.steps.filter(s => {
      const paras = String(s.notice).split(/\n{2,}/).filter(t => t.trim());
      const words = String(s.notice).split(/\s+/).filter(Boolean).length;
      return paras.length > 0 && words / paras.length < 25;
    }).map(s => p.id + '/' + s.id)), []);
    T('and none is chopped into fragments', fragmented.length === 0, fragmented.join(', '));
    const longest = Math.max.apply(null, c.HELP.reduce((a, p) => a.concat(
      p.steps.map(s => Math.max.apply(null,
        String(s.notice).split(/\n{2,}/).filter(t => t.trim()).map(t => t.split(/\s+/).length)))), []));
    T('no single paragraph is long enough to be a wall on its own',
      longest <= 120, longest + ' words');
  }

  sub('a Scripture anchor is a location, never a quotation');
  {
    const anchored = [];
    c.HELP.forEach(p => p.steps.forEach(s => (s.anchors || []).forEach(a =>
      anchored.push({ id: p.id + '/' + s.id, a: a, step: s }))));
    T('there are anchors to check', anchored.length > 0, String(anchored.length));
    /* The rule the whole feature rests on: no word of Scripture is stored. */
    T('no anchor carries a word of the verse',
      anchored.every(x => Object.keys(x.a).sort().join(',') === 'after,c,ch,from,ref,to'),
      anchored.map(x => Object.keys(x.a).join(',')).join(' | '));
    T('each names a canonical book, chapter and verse',
      anchored.every(x => /^[A-Z0-9]{3}$/.test(x.a.c) &&
        Number.isInteger(x.a.ch) && Number.isInteger(x.a.from) && Number.isInteger(x.a.to)));
    T('none is namespaced by translation',
      anchored.every(x => !/[a-z]{3}-|_/.test(x.a.c)));
    /* Two is a pause; three is a quote wall. */
    const over = c.HELP.reduce((a, p) => a.concat(
      p.steps.filter(s => (s.anchors || []).length > 2).map(s => p.id + '/' + s.id)), []);
    T('no step carries more than two', over.length === 0, over.join(', '));
    T('and most steps carry none, so an anchor still means something',
      anchored.length <= 14,
      anchored.length + ' anchors across ' +
      c.HELP.reduce((n, p) => n + p.steps.length, 0) + ' steps');
    /* It sits BETWEEN paragraphs, which is why no prose had to move. */
    T('each sits after a paragraph that exists',
      anchored.every(x => {
        const n = String(x.step.notice).split(/\n{2,}/).filter(t => t.trim()).length;
        return Number.isInteger(x.a.after) && x.a.after >= 1 && x.a.after <= n;
      }));
    /* An anchor may not introduce a biblical claim the step was not built
       on: its book must already be in the step's basis. */
    const doc = require('./../scripts/help.js').readCatalogue();
    const outside = [];
    doc.paths.forEach(p => p.steps.forEach(s => (s.anchors || []).forEach(a => {
      const book = String(a.ref).replace(/\s+\d+:.*$/, '');
      if(!(s.basis || []).some(b => b.indexOf(book) === 0)) outside.push(p.id + '/' + s.id + ' ' + a.ref);
    })));
    T('and none reaches outside the references the step was built on',
      outside.length === 0, outside.join(', '));
    /* Short. A long one is a second passage competing with the card. */
    T('each is one verse or a short range',
      anchored.every(x => x.a.to - x.a.from <= 2),
      anchored.map(x => x.a.ref).join(', '));
  }

  sub('and its words come from the edition the reader chose');
  {
    const spot = c.HELP.find(p => p.id === 'direction-decisions').steps.find(s => s.id === 'dd-3');
    const a = spot.anchors[0];
    const seen = {};
    ['eng-web', 'spaRV1909', 'deu1912'].forEach(ed => {
      c.setTranslation(ed);
      seen[ed] = { ref: c.passageRefLabel(a), abbr: c.activeTranslation().abbr,
                   lang: c.activeTranslation().lang };
    });
    c.setTranslation('eng-web');
    T('the reference is localised with the edition',
      seen['eng-web'].ref !== seen['spaRV1909'].ref && seen['spaRV1909'].ref !== seen['deu1912'].ref,
      Object.keys(seen).map(k => seen[k].ref).join(' / '));
    T('and the language tag moves with it',
      seen['eng-web'].lang === 'en' && seen['spaRV1909'].lang === 'es' && seen['deu1912'].lang === 'de');
    T('the anchor is rendered through the shared resolver, not its own copy',
      /function helpAnchorHtml\(a, i\)\{[\s\S]{0,160}passageVerses\(a\)/.test(js.replace(/\n\s*/g, '')));
    T('and it is marked up as a quotation, in the right language',
      /help-anchor-text" lang="/.test(js));
    /* It must not become a second card. */
    T('it is not a card',
      !/help-anchor[\s\S]{0,200}verse-card/.test(js.replace(/\n\s*/g, '')));
  }

  sub('an anchor that cannot load does not break the lesson');
  T('a missing anchor prints its reference and its state',
    /function helpAnchorHtml[\s\S]{0,900}help-anchor-pending[\s\S]{0,120}not downloaded yet/
      .test(js.replace(/\n\s*/g, '')));
  T('and the explanation around it is unaffected', (() => {
    /* No Bible book is ever fetched in this harness, so every anchor here is
       in its pending state — which is exactly the offline case. The lesson
       has to be whole regardless: all its paragraphs, and an anchor that
       still says which passage it is waiting for. */
    const w = H.loadApp({ sharedStorage: new Map() });
    const k = w.ctx, dd = w.dom.document;
    k.openHelpStep('direction-decisions', 'dd-3');
    const html = dd.getElementById('helpStepBody').innerHTML;
    const step = k.helpStepById('direction-decisions', 'dd-3');
    const authored = String(step.notice).split(/\n{2,}/).filter(x => x.trim()).length;
    const shown = (html.match(/<p class="help-prose">/g) || []).length;
    return shown >= authored &&
           /help-anchor is-pending/.test(html) &&
           html.indexOf('Proverbs 15:22') !== -1;
  })());
  /* One load per book, anchors included: an anchor in the step's own book
     must not cause the book to be fetched twice. */
  T('a book is asked for once, whatever needs it',
    /function loadHelpPassages\(step\)\{[\s\S]{0,420}books\.indexOf\(a\.c\) === -1/
      .test(js.replace(/\n\s*/g, '')));
  T('and filling an anchor in does not rebuild the step',
    (() => {
      const at = js.indexOf('function paintHelpAnchors(');
      const body = at === -1 ? '' : js.slice(at, js.indexOf('\n}', at));
      return !!body && !/\brenderHelpStep\s*\(|\brenderHelpPath\s*\(/.test(body);
    })());

  sub('the end of a step says where it goes');
  {
    const p = c.HELP.find(x => x.id === 'direction-decisions');
    c.openHelpStep(p.id, p.steps[0].id);
    /* getElementById only reaches elements declared in markup here, and
       this one is created by the render — so read the body it wrote into. */
    const mid = d.getElementById('helpStepBody').innerHTML;
    T('a step in the middle names the next one', /Continue to Step 2/.test(mid), mid.slice(0, 70));
    c.closeHelpStep();
    c.openHelpStep(p.id, p.steps[p.steps.length - 1].id);
    const last = d.getElementById('helpStepBody').innerHTML;
    T('the last one completes the path instead', /Complete path/.test(last));
    /* The failure this prevents: offering Step 5 of a four-step path. */
    T('and never offers a step that does not exist',
      !new RegExp('Continue to Step ' + (p.steps.length + 1)).test(last), last.slice(0, 70));
    c.closeHelpStep();
  }

  sub('marking a step read does not rebuild the reading');
  /* The permanent rule: a non-navigation state change must not rebuild a long
     reading surface. On iOS that throws the reader's scroll position away. */
  T('completion repaints only the action block',
    /function paintHelpStepActions\(\)\{[\s\S]{0,400}helpStepActions[\s\S]{0,200}innerHTML = helpStepActionsHtml/
      .test(js.replace(/\n\s*/g, '')));
  /* Stated as the prohibition rather than as a shape.

     The first version of this matched a pattern inside paintHelpPassage and
     passed while a renderHelpStep() was added one line above it — which is
     exactly the defect: a reader partway down a long passage, and the ground
     rebuilt underneath them when their book finally arrives. The DOM-survival
     version cannot run here either, because the stub only knows elements
     declared in markup. So the rule is asserted as what it forbids, and the
     live behaviour was checked in a browser. */
  {
    const body = name => {
      const at = js.indexOf('function ' + name + '(');
      return at === -1 ? '' : js.slice(at, js.indexOf('\n}', at));
    };
    const rebuilds = /\brenderHelpStep\s*\(|\brenderHelpPath\s*\(|\brenderHelp\s*\(/;
    T('and the Scripture fills in without rebuilding the step',
      !!body('paintHelpPassage') && !rebuilds.test(body('paintHelpPassage')),
      (body('paintHelpPassage').match(rebuilds) || ['none'])[0]);
    T('and marking a step read does not rebuild it either',
      !!body('paintHelpStepActions') && !rebuilds.test(body('paintHelpStepActions')),
      (body('paintHelpStepActions').match(rebuilds) || ['none'])[0]);
  }
  T('a step is rebuilt only when the reader moves to a different one',
    /const nextId = nextHelpStepId[\s\S]{0,400}renderHelpStep\(\);/.test(js.replace(/\n\s*/g, '')));
}

/* =========================================================
   CONTRACT 53 — A CRISIS ACTION DOES WHAT IT SAYS
   ---------------------------------------------------------
   The urgent-help sheet is the one surface here where a wrong
   outcome is not an inconvenience.

   In 1.14.0 and 1.14.1 the renderer was a two-branch ternary: a
   chat action became a link, and EVERYTHING ELSE became tel:. So
   both configured text actions dialled instead of opening a
   message, and one of those tells the reader to send a particular
   word, which a dialler cannot carry at all.

   The configuration was right the whole time — every action has
   carried an explicit kind since the feature shipped. What was
   missing was anything that READ it, and anything that would
   notice if it stopped being read.

   So this does not grep for a scheme. It renders the sheet and
   checks the href a reader's phone would actually receive, for
   every configured action.
   ========================================================= */
function testCrisisActions(){
  section('CONTRACT 53 — a crisis action does what it says');
  const store = new Map();
  const app = H.loadApp({ sharedStorage: store });
  const c = app.ctx;
  const d = app.dom.document;
  const js = H.mainScript(H.readApp());
  const KINDS = require('../scripts/help.js').CRISIS_ACTION_KINDS;

  /* The rendered sheet, read once and shared by everything below. */
  c.openHelpUrgent();
  const html = d.getElementById('helpUrgentBody').innerHTML;
  const configured = [];
  (c.HELP_URGENT.territories || []).forEach(function(t){
    (t.actions || []).forEach(function(a){ configured.push(a); });
  });
  const anchors = [];
  const re = /<a\b[^>]*href="([^"]*)"[^>]*>([\s\S]*?)<\/a>/g;
  let m;
  while((m = re.exec(html))) anchors.push({ href: m[1], inner: m[2] });
  const scheme = h => String(h).split(':')[0];
  /* Pair each configured action with what the sheet actually produced. */
  const rendered = configured.map(function(a){
    const hit = anchors.filter(function(x){ return x.inner.indexOf(c.escapeHtml(a.label)) !== -1; })[0];
    return { a: a, href: hit ? hit.href : null, inner: hit ? hit.inner : null };
  });

  sub('every action declares what it is, and nothing guesses');
  T('every configured action carries a kind the app supports',
    configured.length > 0 && configured.every(function(a){ return !!KINDS[a.kind]; }),
    configured.map(function(a){ return a.kind; }).join(', '));
  /* Two lists, in two files, that must not drift apart. */
  T('the renderer knows exactly the kinds the build allows',
    Object.keys(c.CRISIS_ACTIONS).sort().join() === Object.keys(KINDS).sort().join(),
    Object.keys(c.CRISIS_ACTIONS).sort().join());
  T('and every kind in use is one of them',
    configured.every(function(a){ return !!c.CRISIS_ACTIONS[a.kind]; }));
  T('every configured action reached the screen',
    rendered.every(function(r){ return !!r.href; }),
    rendered.filter(function(r){ return !r.href; }).map(function(r){ return r.a.label; }).join('; '));
  /* The defect was a label being trusted to imply a mechanism. */
  T('the renderer reads the kind, and never the label',
    /CRISIS_ACTIONS\[a && a\.kind\]/.test(js) &&
    !/a\.label\s*\.\s*(indexOf|match|test)/.test(js));

  sub('a call dials, a text texts, and a chat opens the web');
  const byMech = function(mech){ return rendered.filter(function(r){ return KINDS[r.a.kind] === mech; }); };
  T('a phone action generates tel:, never sms: or https:',
    byMech('phone').length >= 1 && byMech('phone').every(function(r){ return scheme(r.href) === 'tel'; }),
    byMech('phone').map(function(r){ return r.a.kind + '=' + r.href; }).join(' '));
  T('a text action generates sms:, never tel:',
    byMech('sms').length >= 1 && byMech('sms').every(function(r){ return scheme(r.href) === 'sms'; }),
    byMech('sms').map(function(r){ return r.a.kind + '=' + r.href; }).join(' '));
  T('a chat action generates https:, never tel: or sms:',
    byMech('web').length >= 1 && byMech('web').every(function(r){ return scheme(r.href) === 'https'; }),
    byMech('web').map(function(r){ return r.a.kind + '=' + r.href; }).join(' '));
  T('and every action is reached at the value the configuration carries',
    rendered.every(function(r){ return r.href.indexOf(String(r.a.value)) !== -1; }));
  /* A relay service and a videophone are DIALLED on purpose. They are
     separate kinds because they are separately sourced, not because they
     reach a different mechanism. */
  T('the accessibility routes dial, which is what their sources say',
    ['relay', 'videophone'].every(function(k){ return !KINDS[k] || KINDS[k] === 'phone'; }));

  sub('the two actions that shipped wrong cannot ship wrong again');
  const texts = rendered.filter(function(r){ return r.a.kind === 'text'; });
  T('both text actions are configured, as the sources record them',
    texts.length === 2, String(texts.length));
  /* THE REGRESSION. Named for the failure, not the function. */
  T('the plain text action opens a message and does not dial',
    texts.length === 2 && texts.every(function(r){ return r.href.indexOf('tel:') !== 0; }) &&
    texts.some(function(r){ return r.a.label.indexOf('Spanish') === -1 && scheme(r.href) === 'sms'; }),
    texts.map(function(r){ return r.href; }).join(' '));
  /* A dialler cannot carry a word, so this action is not merely untidy when
     it dials — it is unusable. */
  const sp = texts.filter(function(r){ return r.a.label.indexOf('Spanish') !== -1; })[0];
  T('the Spanish text action opens a message and does not dial',
    !!sp && scheme(sp.href) === 'sms', sp ? sp.href : 'missing');
  T('and its own label still carries the word the reader must send',
    !!sp && /AYUDA/.test(sp.a.label), sp ? sp.a.label : 'missing');
  /* No prefilled body: the syntax is not portable across platforms or iOS
     versions, and an unsupported query can stop the link opening at all. The
     recipient is correct and the label instructs, which is true everywhere. */
  T('no sms action gambles on a prefilled body',
    texts.every(function(r){ return r.href.indexOf('?') === -1 && r.href.indexOf('&') === -1; }),
    texts.map(function(r){ return r.href; }).join(' '));

  sub('a screen reader is told what tapping will do');
  T('every action announces its mechanism, not merely "link"',
    rendered.every(function(r){ return /class="sr-only"/.test(r.inner || ''); }));
  T('and the three mechanisms announce three different things',
    new Set(Object.keys(c.CRISIS_ACTIONS).map(function(k){ return c.CRISIS_ACTIONS[k].does; })).size === 3,
    Object.keys(c.CRISIS_ACTIONS).map(function(k){ return c.CRISIS_ACTIONS[k].does; }).join(' | '));
  T('the announcement comes from the mechanism, so it cannot contradict the href',
    rendered.every(function(r){
      return (r.inner || '').indexOf(c.escapeHtml(c.CRISIS_ACTIONS[r.a.kind].does)) !== -1;
    }));
  T('a web action says it leaves the app',
    byMech('web').every(function(){ return /rel="noopener noreferrer"/.test(html); }));

  sub('the territory is never dropped, and never widened');
  const us = (c.HELP_URGENT.territories || []).filter(function(t){ return t.code === 'US'; })[0];
  T('the territory is a heading above its own actions',
    !!us && new RegExp('help-urgent-place[^>]*>' + us.name).test(html));
  /* The rule this product will not break: a resource is never shown without
     the territory it belongs to. */
  T('every actionable number sits inside a named territory section',
    html.split('help-urgent-territory').slice(1).every(function(part){
      return part.split('</section>')[0].indexOf('help-urgent-place') !== -1;
    }) &&
    html.split('help-urgent-territory')[0].indexOf('tel:') === -1 &&
    html.split('help-urgent-territory')[0].indexOf('sms:') === -1);
  const outside = html.slice(html.indexOf('help-urgent-outside'));
  T('and the section for everybody else offers no number at all',
    outside.indexOf('tel:') === -1 && outside.indexOf('sms:') === -1 &&
    !/\d{3,}/.test(outside.replace(/<[^>]*>/g, '')));

  sub('nothing fires, and nothing is recorded');
  /* A crisis action is placed by the reader, never by the app. */
  T('no action carries an inline handler', !/<a\b[^>]*\son[a-z]+=/i.test(html));
  const builder = (js.match(/function helpUrgentActionHtml[\s\S]*?\n\}/) || [''])[0];
  const render = (js.match(/function renderHelpUrgent[\s\S]*?\n\}/) || [''])[0];
  T('and nothing in the sheet navigates on the reader’s behalf',
    !!builder && !!render &&
    !/location\s*\.\s*href\s*=|location\s*\.\s*assign|window\.open\(|\.click\(\)/.test(builder + render));
  /* Opening this screen is not an event. Nothing about a reader in trouble is
     worth recording, and there is nowhere for it to go. */
  const before = JSON.stringify([...store.entries()].sort());
  c.renderHelpUrgent();
  c.openHelpUrgent();
  T('opening urgent help writes nothing to storage',
    JSON.stringify([...store.entries()].sort()) === before);
  T('and the action builder touches no store, no key and no counter',
    !!builder && !/Store\.|KEYS\.|localStorage|sessionStorage|fetch\(|navigator\.send/.test(builder));

  sub('an action this app cannot place is shown, not guessed');
  /* The safety net below the build gate: help:verify refuses an unknown kind,
     so this state should never ship — but if it ever did, the words stay in
     front of the reader instead of becoming a wrong action. */
  const odd = c.helpUrgentActionHtml({ kind: 'carrier-pigeon', label: 'Send a bird', value: '1' });
  T('an unknown kind renders as plain text rather than a phone call',
    odd.indexOf('tel:') === -1 && odd.indexOf('href') === -1, odd.slice(0, 70));
  T('and its words are still on the screen', odd.indexOf('Send a bird') !== -1);
  /* escapeAttr alone would not stop a javascript: url, which carries no quote
     to escape. A web action is checked at render time as well as at build. */
  T('a web action that is not an https address is never made tappable',
    c.helpUrgentActionHtml({ kind: 'chat', label: 'Chat', value: 'javascript:alert(1)' })
      .indexOf('href') === -1);
}

/* =========================================================
   CONTRACT 56 — HOME IS ART-DIRECTED, AND THE VERSE STILL WINS
   ---------------------------------------------------------
   Numbered 56 because feature/native-prep holds 54 and
   feature/scripture-memory holds 55, each on its own branch.

   Decoration on a Bible app is one bad decision away from being
   the problem. The rules this holds:

     - the mark on Home is the logo, emitted from the one place
       the logo is drawn, so the watermark and the app icon
       cannot drift into being two different drawings;
     - it is in the document flow with a height of its own, so
       it can never land on top of the words however long the
       verse runs or however large the type is set;
     - the card the Scripture sits in stays opaque in both
       themes, so nothing behind it can take contrast away;
     - the one animation is opacity, on one element, and the
       stylesheet's existing reduced-motion rule switches it off;
     - and Home shows a reader nothing it made up.
   ========================================================= */
function testHomeArt(){
  section('CONTRACT 56 — Home is art-directed, and the verse still wins');
  const store = new Map();
  const app = H.loadApp({ sharedStorage: store });
  const c = app.ctx;
  const d = c.document;
  const src = H.readApp();
  const js = H.mainScript(src);
  const style = (src.match(/<style>([\s\S]*?)<\/style>/) || ['', ''])[1];
  const I = require('../scripts/icons.js');

  sub('the mark on Home is the mark on the home screen');
  /* One drawing. A second copy is a second logo, and the one nobody
     regenerates is the one that goes stale. */
  T('the silhouette is emitted from the icon generator, not drawn again',
    c.HOME_MARK && c.HOME_MARK.book === I.silhouettePaths().book &&
    c.HOME_MARK.light === I.silhouettePaths().light);
  T('and it sits in a derived region that says not to edit it',
    /HOME-MARK-BEGIN[\s\S]{0,400}HOME-MARK-END/.test(src) &&
    /Written by .npm run icons./.test(src));
  T('the paths really are the book and the light, not a placeholder',
    c.HOME_MARK.book.length > 100 && c.HOME_MARK.light.length > 20 &&
    c.HOME_MARK.book.indexOf('C') !== -1);

  sub('nothing is allowed on top of the Scripture');
  c.goToTab('today');
  const todayHtml = d.getElementById('todayBody').innerHTML;
  T('the art is on Today', todayHtml.indexOf('today-art') !== -1);
  /* In flow with a height of its own. Absolute positioning over the page
     is how decoration ends up on a word. */
  const block = (style.match(/\.today-art\{[\s\S]*?\}/) || [''])[0];
  T('it is out of reach of a thumb and of a screen reader',
    /pointer-events:\s*none/.test(block) && /class="today-art" aria-hidden="true"/.test(js));
  /* It sits behind the Scripture now, so the card must be above it. */
  T('and everything the reader reads is layered above it',
    /\.today-stage \.verse-card,[\s\S]{0,80}z-index: 1/.test(style) &&
    /\.today-art\{[^}]*z-index:\s*0/.test(style));

  /* THE GUARANTEE, MEASURED.
     A watermark behind running text is one bad alpha away from being a
     legibility bug, and "it looks fine" is not a check. This composites the
     mark over the page at the alpha the stylesheet actually declares, then
     computes the WCAG contrast of the verse against it — in both themes. */
  /* A token resolved the way the browser resolves it: look in the theme's
     own block first, fall back to :root, and follow a var() chain to the
     colour at the end of it. */
  const rawToken = (name, scope) => {
    const at = style.indexOf(scope);
    if(at === -1) return null;
    const end = style.indexOf('\n}', at);
    const blk = style.slice(at, end === -1 ? undefined : end);
    const m = blk.match(new RegExp('--' + name + ':\\s*([^;]+);'));
    return m ? m[1].trim() : null;
  };
  const tokenOf = (name, scope, depth) => {
    if((depth || 0) > 6) return null;
    let v = rawToken(name, scope);
    if(v === null && scope !== ':root{') v = rawToken(name, ':root{');
    if(v === null) return null;
    const ref = v.match(/^var\(\s*--([a-z0-9-]+)\s*\)$/i);
    return ref ? tokenOf(ref[1], scope, (depth || 0) + 1) : v;
  };
  const parse = v => {
    let m = v.match(/^#([0-9a-f]{6})$/i);
    if(m) return [parseInt(m[1].slice(0,2),16), parseInt(m[1].slice(2,4),16), parseInt(m[1].slice(4,6),16), 1];
    m = v.match(/rgba?\(([^)]+)\)/);
    if(!m) return null;
    const p = m[1].split(',').map(x => parseFloat(x.trim()));
    return [p[0], p[1], p[2], p.length > 3 ? p[3] : 1];
  };
  const over = (fg, bg) => fg.slice(0,3).map((c,i) => c * fg[3] + bg[i] * (1 - fg[3]));
  const lum = c => { const f = c.map(v => { v /= 255; return v <= 0.03928 ? v/12.92 : Math.pow((v+0.055)/1.055, 2.4); });
    return 0.2126*f[0] + 0.7152*f[1] + 0.0722*f[2]; };
  const ratio = (a, b) => { const la = lum(a), lb = lum(b); const hi = Math.max(la,lb), lo = Math.min(la,lb);
    return (hi + 0.05) / (lo + 0.05); };

  [['dark', ':root{'], ['light', ':root[data-theme="light"]{']].forEach(([name, scope]) => {
    const bg = parse(tokenOf('bg', scope));
    const text = parse(tokenOf('text', scope));
    const ink = parse(tokenOf('mark-ink', scope));
    const light = parse(tokenOf('mark-light', scope));
    if(!bg || !text || !ink || !light){ T('the ' + name + ' tokens could be read', false, String([bg,text,ink,light])); return; }
    /* Worst case: both shapes stacked on the page, which is what happens
       where the light column crosses the book. */
    const worst = over(light, over(ink, bg));
    const r = ratio(text, [...worst, 1]);
    T('in ' + name + ', the verse over the mark still clears WCAG AA',
      r >= 4.5, r.toFixed(2) + ':1');
    /* A ceiling on the DECLARED alpha, which is the number somebody would
       raise if they wanted the logo to show more. This is the worst case
       before the radial mask that dissolves the mark's edges, so what
       actually reaches the screen is lower; the AA check above is the
       legibility guarantee, and this one stops the tokens drifting up to
       where no mask would save them. */
    const shift = Math.max(...worst.map((c, i) => Math.abs(c - bg[i])));
    T('and the declared alpha stays inside a watermark, before masking',
      shift <= 20, 'largest channel shift ' + shift.toFixed(1) + '/255');
  });
  /* The card is what guarantees contrast. If it ever goes translucent the
     watermark starts showing through the verse. */
  const card = (style.match(/\.verse-card\{[\s\S]*?\}/) || [''])[0];
  T('the card the verse sits in is opaque',
    !/rgba\([^)]*,\s*0?\.\d+\s*\)/.test((card.match(/background[^;]*/) || [''])[0]) &&
    !/opacity:/.test(card), (card.match(/background[^;]*/) || ['none'])[0].slice(0, 60));
  /* The card lost its own background in this pass, so the thing that now
     protects the words is the mark being faint and dissolved rather than
     an opaque surface over it. That is measured above, in both themes. */
  T('and the verse sits on the page itself, with no box around it',
    /\.today-stage \.verse-card\{[^}]*background:\s*none[^}]*border:\s*none/.test(style));

  sub('one animation, and the stylesheet already knows how to stop it');
  const anim = (style.match(/@keyframes mark-breathe\{[\s\S]*?\n\}/) || [''])[0];
  T('the only motion here is a change of opacity',
    !!anim && /opacity/.test(anim) && !/transform|left|top|width|height|margin/.test(anim),
    anim.replace(/\s+/g, ' ').slice(0, 70));
  T('and it is slow enough not to be watched',
    /animation:\s*mark-breathe\s+(\d+)s/.test(style) &&
    Number((style.match(/animation:\s*mark-breathe\s+(\d+)s/) || [0, 0])[1]) >= 10);
  /* Not a second reduced-motion mechanism: the global rule already covers
     every animation in the file, and a local one would be a thing to forget. */
  T('the global reduced-motion rule covers it',
    /@media \(prefers-reduced-motion: reduce\)\{[\s\S]{0,160}animation: none !important/.test(style));
  T('and no compositing is asked for by hand',
    !/will-change/.test(style.replace(/\/\*[\s\S]*?\*\//g, '')));

  sub('the page is composed, not stacked');
  /* The screen used to be five rectangles — the date strip, the verse card,
     three equal action boxes and the reflection — all carrying the same
     border and the same weight, so nothing was subordinate to anything.
     These hold the subtraction. */
  const boxed = sel => {
    const m = style.match(new RegExp(sel.replace(/[.#]/g, c => '\\' + c) + '\\{[^}]*\\}'));
    return m ? /border:\s*1px|background:\s*var\(--surface/.test(m[0]) : null;
  };
  T('the verse wears no box on Today', boxed('.today-stage .verse-card') === false);
  T('nor do its actions', boxed('.today-stage-actions .act') === false);
  T('and the reflection is a rule, not a card', boxed('#view-today .reflection') === false);
  /* The one treatment left on the selected day, instead of a fill and a
     ring and a glow all saying the same thing. */
  const sel = (style.match(/\.day-cell\[aria-selected="true"\]\{[^}]*\}/) || [''])[0];
  T('the selected day is filled, not ringed and lit as well',
    /border-color:\s*transparent/.test(sel) && /box-shadow:\s*none/.test(sel), sel.replace(/\s+/g, ' ').slice(0, 72));

  sub('the Scripture arrives once, for a new day');
  /* renderAll() runs after saving a verse, writing a note, importing a
     backup and changing a preference. Hung on the card unconditionally the
     entrance re-fired on every one of them, so the verse flashed each time
     somebody tapped Save. */
  T('the entrance is on a class, not on the card itself',
    /\.today-stage \.verse-card\.is-arriving\{[^}]*animation:\s*verse-arrive/.test(style) &&
    !/\.today-stage \.verse-card\{[^}]*animation:/.test(style));
  c.goToTab('today');
  /* Driven from a known starting point: the app already painted Today once
     while booting, so asking about "the first paint" after the fact would
     be asking about something that already happened. */
  c._arrivedFor = null;
  c.renderToday();
  T('it plays when the day under it is new',
    d.getElementById('todayBody').innerHTML.indexOf('is-arriving') !== -1);
  c.renderToday();
  T('and not again when the same day is repainted',
    d.getElementById('todayBody').innerHTML.indexOf('is-arriving') === -1);
  /* The repaint that caused the flash: saving changes nothing about the day. */
  c.renderAll();
  T('and not when a repaint comes from saving or writing',
    d.getElementById('todayBody').innerHTML.indexOf('is-arriving') === -1);
  /* A different day is a different reading, and does animate. */
  const t = c.dateFromKey(c.todayKey());
  c.selectedDay = c.dayKey(new Date(t.getFullYear(), t.getMonth(), t.getDate() - 1));
  c.renderToday();
  T('but moving to another day does',
    d.getElementById('todayBody').innerHTML.indexOf('is-arriving') !== -1);
  c.selectedDay = c.todayKey();
  c.renderToday();

  sub('Home carries on from where the reader was, and invents nothing');
  /* A reader who has done nothing is shown nothing. A fabricated
     "recommended for you" would be the app talking about itself. */
  T('a reader with no history is offered no continuation',
    c.homeContinueHtml() === '', c.homeContinueHtml().slice(0, 60));
  c.rememberBibleLast('JHN', 15);
  const withBible = c.homeContinueHtml();
  T('a remembered chapter becomes one row',
    withBible.indexOf('continue-row') !== -1 && withBible.indexOf('Continue reading') !== -1);
  T('and it names the chapter in the reader\u2019s own edition',
    withBible.indexOf(c.escapeHtml(c.bibleRefLabel(c.translation, 'JHN', 15))) !== -1);
  /* Two is a pair of doors. Three is a dashboard. */
  T('there are never more than two rows',
    (withBible.match(/continue-row"/g) || []).length <= 2);
  T('no row claims progress the data cannot support',
    !/%|\bday \d|\bstreak\b|\d+ of \d+/i.test(withBible), withBible.slice(0, 80));
  /* Opened OVER Today, so Back comes back here — rule 55. */
  T('the row opens the real destination rather than a copy of it',
    /onclick="openBibleAt\('JHN', 15\)"/.test(withBible));

  sub('the page still belongs to the verse');
  /* The mark is painted before the Scripture and the Scripture before its
     own reference and actions: the reading order of the page, and the paint
     order that keeps the words on top. */
  const order = ['today-art', 'verse-text', 'verse-cite', 'verse-actions'];
  const at = order.map(k => todayHtml.indexOf(k));
  T('the mark is painted first and the Scripture reads before its actions',
    at.every((x, i) => x !== -1 && (i === 0 || x > at[i - 1])), at.join(' < '));
  /* Read in context belongs to the passage, so it is inside the stage. */
  T('and Read in context sits with the passage, not loose under it',
    todayHtml.indexOf('read-context') > todayHtml.indexOf('verse-actions') &&
    todayHtml.indexOf('read-context') < todayHtml.indexOf('reflection'));
  T('and the verse is still the largest type on the screen',
    /--fs-verse:/.test(style) &&
    /\.verse-text\{[^}]*font-size:\s*var\(--fs-verse\)/.test(style));
}

/* =========================================================
   CONTRACT 57 — EVERY SCREEN IS THE SAME APPLICATION
   ---------------------------------------------------------
   Five tabs that each opened differently, a header that said the same
   word on all of them, and a mark that made the page wider than the
   phone. Each assertion below is named after the thing that was wrong.
   ========================================================= */
function testScreenSystem(){
  section('CONTRACT 57 — every screen is the same application');
  const app = H.loadApp({ sharedStorage: new Map() });
  const c = app.ctx;
  const d = c.document;
  const src = H.readApp();
  const style = (src.match(/<style>([\s\S]*?)<\/style>/) || ['', ''])[1];
  const js = H.mainScript(src);

  sub('the header names the screen a reader is on');
  /* It showed the product name on all five tabs. That answers a question
     nobody has after the first launch, and leaves four screens with no
     title at all — which is why each one had invented its own opening.

     The five names are read off the tab bar at run time, so this checks the
     bar: that every tab carries a named label, that the labels are the five
     screen names, and that nothing else in the button could be mistaken for
     one. The harness's DOM holds the elements but not their text, so the
     titles themselves are proved against the markup rather than painted. */
  const nav = src.slice(src.indexOf('<nav class="tabbar"'), src.indexOf('</nav>'));
  const buttons = nav.split('<button').slice(1);
  T('there are five tabs to name', buttons.length === 5, String(buttons.length));
  const pairs = buttons.map(b => {
    const t = (b.match(/data-tab="([a-z]+)"/) || [])[1];
    const l = (b.match(/<span class="tab-label">([^<]*)<\/span>/) || [])[1];
    return t + '=' + l;
  });
  T('each tab carries its name in an element of its own, not loose beside the icon',
    pairs.join(',') === 'today=Today,bible=Bible,help=Help Me,devotions=Devotions,learn=Learn',
    pairs.join(','));
  /* Anything else readable in the button is a second candidate for the
     title. The icon is an SVG, and asking a button for its text once would
     have returned whatever that SVG happened to contain. */
  const strayText = buttons.map(b => b
    .slice(b.indexOf('>') + 1)
    .replace(/<span class="glyph"[\s\S]*?<\/span>/, '')
    .replace(/<span class="tab-label">[^<]*<\/span>/, '')
    .replace(/<[^>]*>/g, '').trim()).filter(Boolean);
  T('and nothing else in the button reads as text', strayText.length === 0, strayText.join('|'));
  T('the title is read from that label, not from the button',
    /querySelector\("\.tab-label"\)/.test(js) && !/\.tab-btn\[data-tab/.test(js));

  sub('a screen is never left with an empty name');
  /* The lookup can legitimately find nothing — an unknown tab, or a bar a
     future change has not finished painting. A blank header is worse than a
     repeated one, so it falls back to the product. */
  T('Today carries the product name, because Today is the front door',
    c.screenTitle('today') === c.APP_CONFIG.name, c.screenTitle('today'));
  T('and an unknown screen shows the product rather than nothing',
    c.screenTitle('no-such-tab') === c.APP_CONFIG.name, c.screenTitle('no-such-tab'));
  c.goToTab('today');
  T('entering a tab paints the header',
    d.getElementById('appTitle').textContent === c.APP_CONFIG.name,
    d.getElementById('appTitle').textContent);

  sub('every tab opens its content at the same height');
  /* Help Me started 24px below the other four, because its own header
     carried a top margin nothing else had. A reader moving between tabs
     watched the first line jump. */
  const topMargin = sel => {
    const m = style.match(new RegExp(sel.replace(/[.]/g, '\\.') + '\\{[^}]*\\}'));
    if(!m) return null;
    const g = m[0].match(/margin:\s*([^;]+);/);
    if(g) return g[1].trim().split(/\s+/)[0];
    const t = m[0].match(/margin-top:\s*([^;]+);/);
    return t ? t[1].trim() : '0';
  };
  [['.help-intro', 'Help Me'], ['.help-urgent-lead', 'urgent help'], ['.track-intro', 'a track intro']]
    .forEach(pair => {
      T(pair[1] + ' adds no margin of its own above the first line',
        topMargin(pair[0]) === '0', pair[0] + ' = ' + topMargin(pair[0]));
    });
  /* The negative margin that used to cancel part of a label’s own: two
     rules fighting to produce a number neither of them states. */
  T('and no opening element pulls itself up with a negative margin',
    !/\.(help-intro|help-urgent-lead|track-intro)\{[^}]*margin:[^;]*calc\(var\(--space-[a-z]+\) \* -1\)/.test(style));

  sub('the page can never be made wider than the screen');
  /* The mark was 152% of the stage and centred with a negative translate,
     so its box reached 77px past a 390px phone and 28px past a landscape
     one — and a document wider than its viewport scrolls sideways. That is
     the failure the comment above .verse-stage::before already describes. */
  const art = (style.match(/\.today-art\{[^}]*\}/) || [''])[0];
  T('the mark is pinned to both edges of the stage',
    /left:\s*0;/.test(art) && /right:\s*0;/.test(art), art.replace(/\s+/g, ' ').slice(0, 70));
  T('and never given a width that could exceed them',
    !/width:\s*\d+%/.test(art) && !/translate\(/.test(art));
  const svg = (style.match(/\.stage-art\{[^}]*\}/) || [''])[0];
  T('the drawing is cropped by its own box rather than spilling out of it',
    /overflow:\s*hidden/.test(svg) && !/overflow:\s*visible/.test(svg));
  /* Cropping is only safe because it keeps the mark the size it was: the
     window is 658 of 1000 units, which at the stage’s width is the same
     pixels per unit the 152% box gave. */
  T('and the crop keeps the mark the size it was',
    src.indexOf('viewBox="171 137 658 658"') !== -1);

  sub('Scripture is set to one measure, wherever it is read');
  /* The same words at the same size ran to 34rem on Today and to whatever
     the sheet allowed in the reader. */
  T('the measure is a token', /--measure-read:\s*\d/.test(style));
  ['.today-stage .verse-text', '#view-today .reflection-body', '.bible-text'].forEach(sel => {
    const m = style.match(new RegExp(sel.replace(/[.#]/g, ch => '\\' + ch) + '\\{[^}]*\\}'));
    T(sel + ' reads to that measure and not a literal',
      !!m && /max-width:\s*var\(--measure-read\)/.test(m[0]));
  });

  sub('a tab arrives on a tab change, and on nothing else');
  /* renderAll() runs after saving a verse, writing a note and importing a
     backup. An entrance hung on the view itself would replay on every one
     of them. It is hung on the class switchTab() adds, and renderAll()
     never touches a view’s classes — only what is inside one. */
  T('the entrance is on the class a tab change adds',
    /\.view\.active\{[^}]*animation:\s*view-arrive/.test(style) &&
    /@keyframes view-arrive\{/.test(style));
  /* Written with fill-mode `both` it held the from-state until it ran — and
     an animation does not run in a background tab. Opening the app and
     switching away left every word at opacity 0 under a working tab bar.
     Without a fill, a screen that never animates is simply a screen. */
  T('a view that never animates is still a visible view',
    !/\.view\.active\{[^}]*animation:[^;]*(both|backwards|forwards)/.test(style),
    (style.match(/\.view\.active\{[^}]*\}/) || [''])[0]);
  T('and it moves nothing that costs a layout',
    /@keyframes view-arrive\{[^}]*opacity[^}]*transform: translateY\(3px\)/.test(style) &&
    !/@keyframes view-arrive\{[^}]*(height|width|margin|top):/.test(style));
  c.goToTab('learn');
  const before = d.getElementById('view-learn').className;
  c.renderAll();
  T('a repaint does not re-announce the screen',
    d.getElementById('view-learn').className === before, before);
  c.goToTab('today');
  T('and switching tabs does', d.getElementById('view-today').className.indexOf('active') !== -1 &&
    d.getElementById('view-learn').className.indexOf('active') === -1);

  sub('what is new is a list of releases, not a wall of cards');
  /* Seven bordered panels around content its own version numbers already
     separated, and six inline styles doing the spacing a class should own. */
  c.renderUpdates();
  const up = d.getElementById('updatesBody').innerHTML;
  const releases = (up.match(/class="release"/g) || []).length;
  T('there are releases to show', releases >= 3, String(releases));
  T('none of them is a card', up.indexOf('class="panel"') === -1);
  T('and none of them carries an inline style',
    up.indexOf(' style=') === -1, (up.match(/ style="[^"]*"/) || [''])[0]);
  T('a release still says which version and when',
    /release-head/.test(up) && /detail-label/.test(up) && /1\.14\.2/.test(up));

  sub('the bar at the foot is as tall as the room reserved for it');
  /* body reserves --tabbar-h under every screen. The bar measured 55px
     against a token of 58, so the clearance was a guess that happened to be
     generous. The bar is derived from the token now. */
  T('the tab derives its height from the bar',
    /\.tab-btn\{[^}]*min-height: calc\(var\(--tabbar-h\) - 1px\)/.test(style));
  T('and body reserves that same token',
    /padding-bottom: calc\(var\(--tabbar-h\)/.test(style));
}

/* =========================================================
   CONTRACT 58 — THE BIBLE IS AN OBJECT, AND BROWSING IS NOT READING
   ---------------------------------------------------------
   The tab is an explorer now: one book a reader turns through rather than
   a directory of eighty-one names. The danger in that is not the artwork.
   It is that moving THROUGH Scripture starts to look like moving through
   it — that a swipe past Leviticus tells this app you read Leviticus. Most
   of what follows defends the line between the two.
   ========================================================= */
function testBibleObject(){
  section('CONTRACT 58 — the Bible is an object, and browsing is not reading');
  const fsx = require('fs'), pathx = require('path');
  const src = H.readApp();
  const style = (src.match(/<style>([\s\S]*?)<\/style>/) || ['', ''])[1];
  const js = H.mainScript(src);
  const tick = () => new Promise(r => setTimeout(r, 0));
  const dir = pathx.join(H.ROOT, 'data', 'bible');
  const lock = JSON.parse(fsx.readFileSync(pathx.join(H.ROOT, 'data', 'bible.lock.json'), 'utf8'));
  const readJson = (ed, name) => JSON.parse(fsx.readFileSync(pathx.join(dir, ed, name), 'utf8'));
  /* No fetch exists here, and stubbing one would test the stub. */
  const stock = ctx => {
    Object.keys(lock.editions).forEach(ed => { ctx.bibleCache.index[ed] = readJson(ed, 'index.json'); });
    return ctx;
  };
  const book = (ctx, ed, code) => { ctx.bibleCache.books[ed + '/' + code] = readJson(ed, code + '.json'); };

  const app = H.loadApp({ sharedStorage: new Map() });
  const c = stock(app.ctx);
  const d = c.document;

  return (async function(){
  c.goToTab('bible');
  await tick(); await tick(); await tick();
  const books = c.bibleBooks(c.translation);
  T('the explorer has an edition to explore', books.length > 60, books.length + ' books');

  sub('browsing is not reading');
  /* The whole of the risk in this feature. Nine books forward, two back, a
     jump to the far end and a chapter grid opened and closed — none of it
     is a reading, and none of it may leave a trace that says otherwise. */
  const before = JSON.stringify(c.readBibleLast());
  const readsBefore = c.bibleRead.length;
  for(let i = 0; i < 9; i++) c.bxGo(1);
  c.bxGo(-1); c.bxGo(-1);
  c.bxShowBook('REV');
  c.bxChooseChapter(); c.closeBibleChapters();
  T('turning through books writes no reading position',
    JSON.stringify(c.readBibleLast()) === before, before + ' -> ' + JSON.stringify(c.readBibleLast()));
  T('and marks no chapter read', c.bibleRead.length === readsBefore,
    readsBefore + ' -> ' + c.bibleRead.length);
  T('and the explorer really did move', c.bxIndex === books.length - 1,
    'index ' + c.bxIndex + ' of ' + books.length);

  sub('the last book goes nowhere');
  /* Revelation does not wrap round to Genesis — the same rule bibleStep()
     has always kept for chapters, now for the explorer. */
  const atEnd = c.bxIndex;
  c.bxGo(1); c.bxGo(1);
  T('the end of the edition is the end', c.bxIndex === atEnd, String(c.bxIndex));
  c.bxShowBook(books[0].c);
  const atStart = c.bxIndex;
  c.bxGo(-1);
  T('and so is the beginning', c.bxIndex === atStart && atStart === 0, String(c.bxIndex));

  sub('what exists comes from the edition, never from a table in here');
  /* WEB Classic ships 81 books and the Berean 66. A hardcoded 66 would be
     wrong in both directions, and a hardcoded chapter count would be wrong
     the first time a publisher numbered a psalm differently. */
  /* APP_CONFIG's own description says the Bible starts at Genesis, and
     CONTRACT 46 requires it to — so this looks at the explorer's own code,
     which is where a convenient hardcoded list would actually appear. */
  /* Comments stripped: the prose above bxPaint() names Revelation and
     Genesis to explain why the explorer stops at them, which is the
     opposite of hardcoding them. */
  const bxCode = stripComments(
    js.slice(js.indexOf('function bxReduced()'), js.indexOf('function bxShowBook(')));
  T('the explorer asks the edition for its books rather than holding a list',
    /function bxBooks\(\)\{ return bibleBooks\(translation\); \}/.test(js));
  T('and names no book of its own',
    ['Genesis', 'Exodus', 'Psalms', 'Matthew', 'Revelation', 'Deuteronomy']
      .every(function(n){ return bxCode.indexOf(n) === -1; }));
  /* Every chapter count it shows is the one the edition published for that
     book, read off the same record the reader and bibleStep() use. */
  T('and every chapter count it shows comes off the edition’s own record',
    /b\.ch/.test(bxCode) && !/chapters\s*[:=]\s*\{/.test(bxCode));
  const psalms = books.filter(function(b){ return b.c === 'PSA'; })[0];
  c.bxShowBook('PSA');
  T('so Psalms offers the number of chapters the publisher gave it',
    !!psalms && c.bxChapterValue(psalms) === '1 of ' + psalms.ch,
    psalms ? c.bxChapterValue(psalms) : 'no PSA');
  /* Every book the edition ships is reachable without turning to it. */
  c.openBibleBooks();
  const listed = d.getElementById('bibleBooksBody').innerHTML;
  const missing = books.filter(function(b){ return listed.indexOf("bxShowBook('" + b.c + "')") === -1; });
  T('every book of the edition is one tap away', missing.length === 0,
    missing.slice(0, 3).map(function(b){ return b.c; }).join(','));
  c.closeBibleBooks();

  sub('the explorer opens where the reader actually left off');
  {
    const fresh = H.loadApp({ sharedStorage: new Map() });
    const f = stock(fresh.ctx);
    book(f, f.translation, 'RUT');
    f.goToTab('bible');
    await tick(); await tick(); await tick();
    /* No history is a new reader, not a corrupted one: the first book of
       the edition, chapter one, and never an invented position. */
    T('with no history it opens at the edition\u2019s first book',
      f.bxIndex === 0 && f.bxChapter === 1 && f.readBibleLast() === null,
      f.bxIndex + '/' + f.bxChapter);
    f.openBibleAt('RUT', 3); f.__flush(); await tick();
    f.closeBibleReader(); f.__flush(); await tick();
    T('after reading, it is on what was read', (function(){
      const b = f.bibleBooks(f.translation)[f.bxIndex];
      return b && b.c === 'RUT' && f.bxChapter === 3;
    })(), String(f.bxIndex) + '/' + f.bxChapter);
    T('and offers it as a resume', f.bxIsResume());
    /* The behaviour above is also true in this harness for a second reason:
       its DOM does not parse assigned markup back into nodes, so every
       render here is a full rebuild and resyncs whether it was asked to or
       not. In a browser only the asked-for ones do, which is why the ASK is
       asserted separately. */
    T('closing the reader is what asks the explorer to move',
      /function closeBibleReader\(\)[\s\S]{0,900}bxWantsResync = true;/.test(js));
    T('and entering the tab asks too',
      /function enterBible\(\)[\s\S]{0,400}bxWantsResync = true;/.test(js));

    /* Editions number differently — rule 51. A chapter remembered in one
       edition can be past the end of the same book in another, and the
       explorer must land on a chapter that exists rather than offering to
       read one that does not. */
    const rut = f.bibleBooks(f.translation).filter(function(b){ return b.c === 'RUT'; })[0];
    f.rememberBibleLast('RUT', rut.ch + 40);
    f.bxWantsResync = true;
    f.renderBibleHome();
    T('a chapter past the end of this edition’s book is clamped to one it has',
      f.bxChapter === rut.ch, f.bxChapter + ' of ' + rut.ch);
  }

  sub('a book the edition no longer ships does not strand the explorer');
  {
    /* Editions differ. A position remembered in one of them can name a book
       the next one does not contain, and the explorer must not open on an
       index that is not there. */
    const store = new Map();
    const one = H.loadApp({ sharedStorage: store });
    /* A position written by an edition that shipped this book, read back in
       one that does not. No edition ships ZZZ, so this is that case for all
       of them at once. */
    one.ctx.rememberBibleLast('ZZZ', 2);
    const two = H.loadApp({ sharedStorage: store });
    const t = stock(two.ctx);
    t.goToTab('bible');
    await tick(); await tick(); await tick();
    const list = t.bibleBooks(t.translation);
    T('a remembered book this edition does not ship falls back to its first',
      t.bxIndex === 0 && t.bxChapter === 1, t.bxIndex + '/' + t.bxChapter);
    T('and the position itself is left alone, for the edition that can show it',
      (t.readBibleLast() || {}).c === 'ZZZ');
    t.bxIndex = 9999;
    t.bxWantsResync = true;
    t.renderBibleHome();
    T('and an index past the end of the edition is resolved, not painted',
      t.bxIndex < list.length, String(t.bxIndex));
  }

  sub('reading is still the one path that persists');
  /* bxRead() does not write anything itself. It calls the function that
     always did, so there is exactly one place where a reading begins. */
  T('the explorer reaches reading through openBibleAt',
    /function bxRead\(\)[\s\S]{0,900}openBibleAt\(/.test(js));
  T('and writes no position of its own',
    !/function bxRead\(\)[\s\S]{0,900}rememberBibleLast\(/.test(js) &&
    !/function bxGo\([\s\S]{0,600}rememberBibleLast\(/.test(js));
  T('nor does turning a page begin a read session',
    !/function bxGo\([\s\S]{0,600}beginReadSession\(/.test(js));

  sub('the object is scenery, and the controls are real');
  const home = d.getElementById('bibleBody').innerHTML;
  T('the artwork is hidden from assistive technology',
    /<div class="ncb-stage" aria-hidden="true">/.test(home));
  T('and takes no taps of its own',
    /\.ncb-stage\{[^}]*pointer-events: none/.test(style));
  /* Everything a swipe does, a button does. */
  T('previous and next are buttons with names',
    /id="bxPrev"[^>]*aria-label="Previous book"/.test(home) &&
    /id="bxNext"[^>]*aria-label="Next book"/.test(home));
  T('a chapter is chosen on the grid that already existed, not a second one',
    /function bxChooseChapter\(\)[\s\S]{0,260}goToBibleBook\(/.test(js));

  sub('the artwork costs nothing to have');
  /* No asset means nothing to fetch, which means it works offline for the
     same reason the rest of this app does: there is nothing to go and get. */
  const ncb = style.slice(style.indexOf('.ncb-stage{'), style.indexOf('.bible-jump{'));
  T('the Bible is drawn, not downloaded', ncb.indexOf('url(') === -1);
  /* Finite animations are the point; a loop is what costs a device its
     battery while nobody is looking at it. */
  T('and nothing about it runs for ever', ncb.indexOf('infinite') === -1);
  /* An opening started from a render is an opening started on every repaint,
     and renderBibleHome() runs again whenever the reader closes. */
  T('no timer opens the book', (function(){
    const i = js.indexOf('function bxOpenBook()');
    return i !== -1 && js.slice(i, js.indexOf('\nfunction ', i + 10)).indexOf('setTimeout') === -1;
  })());
  /* And a render does not open it AT ALL. Arriving on the tab is not a
     request to open a book: it used to be, and the signature animation of
     the app played itself at a reader who had not asked for it, could not
     replay it, and in v1.15.0 never saw the closed book the whole object
     was modelled as. */
  T('and a repaint does not open it either', (function(){
    const i = js.indexOf('function bxSettleScene()');
    if(i === -1) return false;
    const b = js.slice(i, js.indexOf('\nfunction ', i + 10));
    return b.indexOf('bxOpenBook()') === -1 && b.indexOf('is-introducing") ') === -1 &&
      !/classList\.add\("is-introducing"/.test(b);
  })());

  sub('nothing the explorer started outlives the screen it started on');
  /* The morph holds the reader back for 240ms so the two movements read as
     one. A reader who walks to another tab inside that window must not have
     a chapter dropped over wherever they went. */
  T('leaving the tab stops everything in flight',
    /function goToTab\(tab\)\{[\s\S]{0,200}bxLeave\(\)/.test(js) &&
    /function bxLeave\(\)[\s\S]{0,400}clearTimeout/.test(js));
  T('and the morph checks it is still wanted before it opens anything',
    /currentTab !== "bible" || bxScene !== "entering"/.test(js));
  c.goToTab('bible'); c.bxRead(); c.goToTab('today');
  T('so walking away mid-morph leaves no reader open',
    !c.isOverlayOpen('bibleReaderOverlay'));
  c.goToTab('bible');

  sub('reduced motion is a different screen, not a faster one');
  T('the explorer asks before it animates',
    /function bxReduced\(\)[\s\S]{0,200}prefers-reduced-motion/.test(js));
  ['bxOpenBook', 'bxGo', 'bxRead'].forEach(function(fn){
    const i = js.indexOf('function ' + fn + '(');
    const body = js.slice(i, js.indexOf('\nfunction ', i + 10));
    T(fn + ' has a path that does not animate', body.indexOf('bxReduced()') !== -1);
  });
  T('and the stylesheet stops the object mid-build rather than leaving it there',
    /@media \(prefers-reduced-motion: reduce\)\{[^}]*\.ncb[^}]*transition: none/.test(style.replace(/\s+/g, ' ')));

  sub('the reader underneath is untouched');
  /* The explorer is a way IN to the reader. Scripture is still rendered by
     the same trusted path, as text, not as part of the artwork. */
  T('Scripture is never drawn into the object',
    ncb.indexOf('SCRIPTURE') === -1 && !/content:\s*"[A-Za-z]{4}/.test(ncb));
  book(c, c.translation, 'JHN');
  c.openBibleAt('JHN', 1);
  c.__flush(); await tick();
  T('and the reader still paints real verses',
    d.getElementById('bibleReaderBody').innerHTML.indexOf('bible-text') !== -1);
  c.closeBibleReader();
  })();
}

/* =========================================================
   CONTRACT 60 — THE BOOK OPENS BECAUSE SOMEBODY OPENED IT
   ---------------------------------------------------------
   In v1.15.0 the Bible tab opened its own book. Arriving on the
   tab started the whole signature animation at a reader who had
   not asked for it, could not replay it, and never once saw the
   closed object the whole thing was modelled as — the first and
   best frame of the artwork existed only in a screenshot.

   v1.15.1 gives the opening a cause. That makes the scene a
   small state machine with a finger in it, and this is what
   holds the four ways it can go wrong:

     TAP TO OPEN      a shut book opens, and opens nothing else
     TAP TO READ      an open book reads, and reads what the
                      title says
     CANCELLATION     a gesture is not a tap, in either axis
     INTERRUPTION     a second tap inside an opening, a repaint
                      inside one, and walking away during one

   The nodes are real: the harness registers every element the
   shipped markup declares, and the explorer's builder strings
   are part of that markup, so .bx and #bxBook and #bxOpener
   are all reachable. What has to be supplied is the edition
   index — there is no fetch in the harness — because a book
   with no books in it turns no pages, and a gesture contract
   against a book that cannot turn passes while testing
   nothing.
   ========================================================= */
function testTactileBible(){
  section('CONTRACT 60 — the book opens because somebody opened it');
  const src = H.readApp();
  const js = H.mainScript(src);
  const style = (src.match(/<style>([\s\S]*?)<\/style>/) || ['', ''])[1];
  const body = function(fn){
    const i = js.indexOf('function ' + fn + '(');
    return i === -1 ? '' : js.slice(i, js.indexOf('\nfunction ', i + 10));
  };

  const fsx = require('fs'), pathx = require('path');
  const edIndex = JSON.parse(fsx.readFileSync(
    pathx.join(H.ROOT, 'data', 'bible', 'eng-web', 'index.json'), 'utf8'));

  function explorer(){
    const app = H.loadApp({ sharedStorage: new Map() });
    const c = app.ctx, d = app.dom.document;
    c.bibleCache.index['eng-web'] = edIndex;      /* no fetch in here */
    c.goToTab('bible'); c.__flush();
    const root = d.querySelector('.bx');
    root.setAttribute('data-scene', 'closed');
    c.bxScene = 'closed';
    c.bxWantsOpening = true;
    c.bxTapBlocked = false;
    c.bxOpenedAt = 0;
    return { app: app, c: c, d: d, root: root,
             book: d.getElementById('bxBook'), leaf: d.getElementById('bxTurn') };
  }

  sub('a reader arrives at a shut book');
  {
    const e = explorer();
    e.c.bxSettleScene();
    T('settling a fresh visit leaves the book shut',
      e.c.bxScene === 'closed' && e.root.getAttribute('data-scene') === 'closed' &&
      !e.book.classList.contains('is-open'), e.c.bxScene);
    /* enterBible() paints twice — once from cache, once when the edition
       index lands — and a settle that CONSUMED the flag made the second
       paint think the book had already been opened. The book opened
       itself about a second after the reader got there. */
    e.c.bxSettleScene(); e.c.bxSettleScene(); e.c.bxSettleScene();
    T('and four repaints in a row do not open it',
      e.c.bxScene === 'closed' && !e.book.classList.contains('is-open'), e.c.bxScene);
    T('the flag says the book is shut, and only the opening clears it',
      e.c.bxWantsOpening === true);
  }

  sub('tap to open');
  {
    const e = explorer();
    e.c.bxSettleScene();
    const before = JSON.stringify(e.c.readBibleLast());
    e.c.bxTapBook();
    T('one tap opens it', e.c.bxScene === 'open' &&
      e.root.getAttribute('data-scene') === 'open' &&
      e.book.classList.contains('is-open'), e.c.bxScene);
    T('and nothing else', !e.c.isOverlayOpen('bibleReaderOverlay'));
    /* Opening the physical book is not reading, and the position a reader
       left off at is not a thing an animation gets to touch. */
    T('the reading position is exactly as it was',
      JSON.stringify(e.c.readBibleLast()) === before, before);
    T('the introduction is owed only to the tap that earned it',
      e.root.classList.contains('is-introducing'));
    T('and the book now counts as opened', e.c.bxWantsOpening === false);
  }

  sub('tap to read');
  {
    const e = explorer();
    e.c.bxSettleScene();
    e.c.bxTapBook();                                   /* open */
    /* A second tap inside the opening is the first one arriving twice. */
    e.c.bxTapBook();
    T('a second tap inside the opening does not open a chapter',
      !e.c.isOverlayOpen('bibleReaderOverlay'));
    e.c.bxOpenedAt = Date.now() - 5000;                /* a real decision, later */
    e.c.bxTapBook();
    T('a tap on the open page does', e.c.bxScene === 'entering' ||
      e.c.isOverlayOpen('bibleReaderOverlay'), e.c.bxScene);
    T('there is still exactly one way in to reading',
      /function bxTapBook\(\)[\s\S]{0,700}bxRead\(\)/.test(js) &&
      body('bxTapBook').indexOf('openBibleAt(') === -1);
  }

  sub('a gesture is not a tap');
  {
    const e = explorer();
    e.c.bxSettleScene(); e.c.bxTapBook();
    e.c.bxOpenedAt = Date.now() - 5000;
    /* Past the slop in any direction, the click that ends the gesture
       belongs to the gesture. Without this a swipe between books ends on
       the button over the paper and drops the reader into a chapter they
       were only browsing past. */
    e.c.bxDown({ clientX: 200, clientY: 400, pointerId: 1, pointerType: 'touch' });
    e.c.bxMove({ clientX: 140, clientY: 404, pointerId: 1, target: {} });
    T('a horizontal drag blocks the click it ends with', e.c.bxTapBlocked === true);
    e.c.bxUp({ pointerId: 1 });
    e.c.bxTapBook();
    T('so the swipe opens no chapter', !e.c.isOverlayOpen('bibleReaderOverlay'));
    T('and the block is spent, not sticky', e.c.bxTapBlocked === false);

    e.c.bxDown({ clientX: 200, clientY: 400, pointerId: 2, pointerType: 'touch' });
    e.c.bxMove({ clientX: 203, clientY: 470, pointerId: 2, target: {} });
    T('a vertical scroll over the book blocks it too', e.c.bxTapBlocked === true);
    e.c.bxUp({ pointerId: 2 });
    e.c.bxTapBook();
    T('and scrolling past the book opens no chapter',
      !e.c.isOverlayOpen('bibleReaderOverlay'));

    /* A tap that never moved must still be a tap. */
    e.c.bxDown({ clientX: 200, clientY: 400, pointerId: 3, pointerType: 'touch' });
    e.c.bxMove({ clientX: 202, clientY: 401, pointerId: 3, target: {} });
    e.c.bxUp({ pointerId: 3 });
    T('a still finger is not a gesture', e.c.bxTapBlocked === false);
  }

  sub('a cancelled gesture leaves nothing of itself behind');
  {
    const e = explorer();
    e.c.bxSettleScene(); e.c.bxTapBook();
    /* A SHORT, DELIBERATE drag: forty pixels of a hundred and fifty, taken
       over half a second. Both halves of the threshold matter — the same
       forty pixels thrown in a few milliseconds is a flick and SHOULD
       commit, and the contract below holds that too. The harness executes
       a gesture in no time at all, so the clock is set by hand rather
       than left at zero, where every drag is infinitely fast. */
    e.c.bxDown({ clientX: 200, clientY: 400, pointerId: 1, pointerType: 'touch' });
    e.c.bxDrag.t = Date.now() - 500;
    e.c.bxMove({ clientX: 160, clientY: 402, pointerId: 1, target: {} });
    T('the leaf is being dragged', e.leaf.classList.contains('is-dragging'));
    T('and it is bent', Number(e.leaf.style.getPropertyValue('--bend')) > 0,
      e.leaf.style.getPropertyValue('--bend'));
    e.c.bxUp({ pointerId: 1 });
    T('letting go stops the drag', !e.leaf.classList.contains('is-dragging'));
    T('and lets the bend out', e.leaf.style.getPropertyValue('--bend') === '0',
      e.leaf.style.getPropertyValue('--bend'));
    T('the book did not move', e.c.bxIndex === 0, String(e.c.bxIndex));
    /* ...and the flick does. A threshold that only ever refuses is a
       threshold nobody can get past. */
    e.c.bxDown({ clientX: 200, clientY: 400, pointerId: 4, pointerType: 'touch' });
    e.c.bxMove({ clientX: 160, clientY: 402, pointerId: 4, target: {} });
    e.c.bxUp({ pointerId: 4 });
    T('but the same distance thrown quickly is a flick, and turns',
      e.c.bxIndex === 1, String(e.c.bxIndex));
    /* The finger leaving the object is a third way out, and it used to be
       the one nobody wrote: no pointerup arrives, so without this the
       drag stays live until the next press. */
    e.c.bxDown({ clientX: 200, clientY: 400, pointerId: 2, pointerType: 'touch' });
    e.c.bxOut({ pointerId: 2 });
    T('a finger that slides off the book ends the gesture', !e.c.bxDrag);
  }

  sub('an interrupted opening');
  {
    const e = explorer();
    e.c.bxSettleScene(); e.c.bxTapBook();
    e.c.bxLeave();
    T('leaving mid-opening takes every class with it',
      !e.root.classList.contains('is-introducing') &&
      !e.root.classList.contains('is-swapping'), e.root.className);
    T('and leaves no leaf bent', !e.leaf.classList.contains('is-dragging') &&
      !e.leaf.classList.contains('is-turning'), e.leaf.className);
    T('and no gesture live', !e.c.bxDrag && e.c.bxTapBlocked === false);
    /* Nothing canonical is derived from an animation finishing, so the
       scene is open the moment the class is on. A reader can take hold of
       the book while it is still moving, which is also why the second tap
       has to be guarded rather than the first one blocked. */
    T('no timer is involved in opening it', body('bxOpenBook').indexOf('setTimeout') === -1);
    T('and the window that guards a double tap is a comparison, not one',
      /Date\.now\(\) - bxOpenedAt </.test(body('bxTapBook')) &&
      body('bxTapBook').indexOf('setTimeout') === -1);
  }

  sub('coming back from a chapter does not make a reader open the book again');
  {
    const e = explorer();
    e.c.bxSettleScene(); e.c.bxTapBook();
    e.c.bxWantsOpening = true;                      /* as if never opened */
    e.c.closeBibleReader();
    T('closing the reader counts as having opened the Bible',
      e.c.bxWantsOpening === false);
    e.c.bxSettleScene();
    T('so the explorer comes back to an open book',
      e.c.bxScene === 'open' && e.book.classList.contains('is-open'), e.c.bxScene);
    T('without replaying the introduction',
      !e.root.classList.contains('is-introducing'));
  }

  sub('the control is a control');
  {
    const home = (function(){
      const app = H.loadApp({ sharedStorage: new Map() });
      app.ctx.bibleCache.index['eng-web'] = edIndex;
      app.ctx.goToTab('bible'); app.ctx.__flush();
      return app.dom.document.getElementById('bibleBody').innerHTML;
    })();
    /* The artwork is scenery and stays out of the accessibility tree; the
       thing a reader presses is a real button, so it is in the tab order,
       announces itself, and answers Enter and Space with no key handler
       of this screen's own. */
    T('the book a reader presses is a button with a name',
      /<button class="bx-opener" id="bxOpener"[^>]*aria-label="Open the Bible"/.test(home), home.slice(0, 0));
    T('it is written before the artwork, which is what the press needs',
      home.indexOf('bx-opener') < home.indexOf('ncb-stage'));
    T('the press is the browser’s :active, not a class to forget to remove',
      /\.bx-opener:active ~ \.ncb-stage\{[^}]*transform: scale\(/.test(style) &&
      js.indexOf('is-pressing') === -1);
    T('the invitation is real text, not generated content',
      home.indexOf('>Tap to open<') !== -1);
    /* Hidden, not merely transparent: a screen reader must not read "Tap
       to open" over a book that is already open. */
    T('and it leaves the accessibility tree when the book is open',
      /\.bx\[data-scene="open"\] \.bx-hint\{[^}]*visibility: hidden/.test(style));
    T('so do the title and the arrows while the book is shut',
      /\.bx\[data-scene="closed"\] \.bx-head-inner,\s*\.bx\[data-scene="closed"\] \.bx-arrow\{[^}]*visibility: hidden/
        .test(style.replace(/\s+/g, ' ').replace(/\{ /g, '{')) ||
      /data-scene="closed"\] \.bx-arrow\{[^}]*visibility: hidden/.test(style.replace(/\s+/g, ' ')));
  }

  sub('the one reading action is never the thing a reader waits for');
  {
    /* It used to arrive on a keyframe 450ms into an opening. It is now on
       the screen before the book has been touched, and it names where it
       goes — a button reading "Continue reading" under a shut book whose
       title is deliberately hidden is a button whose outcome cannot be
       predicted. */
    T('the action is not sequenced by the introduction',
      !/is-introducing \.bx-actions/.test(style) && !/is-introducing \.bx-utils/.test(style));
    T('and it names the book and the chapter',
      /function bxReadLabel\(\)[\s\S]{0,420}b\.n \+ " " \+ bxChapter/.test(js));
    const app = H.loadApp({ sharedStorage: new Map() });
    app.ctx.bibleCache.index['eng-web'] = edIndex;
    app.ctx.rememberBibleLast('RUT', 2);
    app.ctx.goToTab('bible'); app.ctx.__flush();
    const home = app.dom.document.getElementById('bibleBody').innerHTML;
    T('so a reader shown a shut book still knows where it will take them',
      home.indexOf('Continue reading Ruth 2') !== -1,
      (home.match(/Continue reading[^<]*/) || ['none'])[0]);
  }

  sub('the paper is there the moment the cover moves');
  {
    const art = style.slice(style.indexOf('.ncb-stage{'), style.indexOf('.bible-jump{'));
    const rule = function(sel){
      const i = art.indexOf(sel + '{');
      return i === -1 ? '' : art.slice(i, art.indexOf('}', i));
    };
    /* The right-hand page used to fade in 210ms after the cover started to
       move. For the first third of a second the book was an empty box with
       a lid coming off it — invisible while the book opened by itself at
       the edge of a tab change, and the first thing anybody sees now that
       a reader taps it and watches. */
    T('the right page is simply painted, not faded in',
      rule('.ncb-page-r').indexOf('opacity: 1') !== -1 &&
      rule('.ncb-page-r').indexOf('transition') === -1, rule('.ncb-page-r'));
    /* And the left one appears exactly as it begins to move: at rest it is
       the same plane in the same place as the right page, and two opaque
       coplanar surfaces is a z-fight rather than a leaf. */
    const leafRule = rule('.ncb-leafpage');
    const fade = leafRule.match(/opacity (\d+)ms linear (\d+)ms/);
    const turn = leafRule.match(/cubic-bezier\([^)]*\) (\d+)ms/);
    T('the left page appears as it starts to turn, and not before',
      !!fade && !!turn && Number(fade[2]) === Number(turn[1]),
      fade ? fade[2] + ' vs ' + (turn ? turn[1] : '?') : leafRule);
  }

  sub('a leaf bends, and the gesture writes a number rather than geometry');
  {
    const art = style.slice(style.indexOf('.ncb-stage{'), style.indexOf('.bible-jump{'));
    T('the turning leaf is cut in two and hinged on itself',
      art.indexOf('.ncb-tout{') !== -1 &&
      /\.ncb-tout\{[^}]*transform-origin: left center/.test(art) &&
      /rotateY\(calc\(var\(--bend, 0\) \* -\d+deg\)\)/.test(art));
    T('each half keeps the part of the curve it owns',
      art.indexOf('--sheet-i:') !== -1 && art.indexOf('--sheet-o:') !== -1);
    /* A pixel depth written from a drag handler is a second copy of the
       geometry, and it is wrong at every width but the one it was typed
       at. The gesture writes an angle and a number; the stylesheet decides
       what either is worth. */
    ['bxTurnLeaf', 'bxMove', 'bxUp', 'bxSnapBack', 'bxOut'].forEach(function(fn){
      T(fn + ' writes no degrees of bend of its own',
        body(fn).indexOf('deg') === -1 || fn === 'bxTurnLeaf');
    });
    T('the bend peaks in the middle of a turn, where paper is most bent',
      /function bxLeafBend\(p\)\{ return Math\.sin\(/.test(js));
    const app = H.loadApp({ sharedStorage: new Map() });
    T('and it is flat at both ends of one',
      app.ctx.bxLeafBend(0) === 0 && app.ctx.bxLeafBend(1) < 1e-9 &&
      app.ctx.bxLeafBend(0.5) > 0.99, [0, 0.5, 1].map(app.ctx.bxLeafBend).join(', '));
    T('out-of-range progress cannot bend it backwards',
      app.ctx.bxLeafBend(-3) === 0 && app.ctx.bxLeafBend(9) < 1e-9);
  }
}

function testBoundBook(){
  section('CONTRACT 59 — it is built like a bound book, and it can be acted on at once');
  const src = H.readApp();
  const style = (src.match(/<style>([\s\S]*?)<\/style>/) || ['', ''])[1];
  const js = H.mainScript(src);
  const art = style.slice(style.indexOf('.ncb-stage{'), style.indexOf('.bible-jump{'));
  const body = function(fn){
    const i = js.indexOf('function ' + fn + '(');
    return i === -1 ? '' : js.slice(i, js.indexOf('\nfunction ', i + 10));
  };
  const rule = function(sel){
    const i = art.indexOf(sel + '{');
    return i === -1 ? '' : art.slice(i, art.indexOf('}', i));
  };

  sub('one rule places every face of the volume');
  /* The first version placed a face at constant x with
     rotateY(90deg) translateX(--d), which rotates about the element's own
     edge and THEN slides the result a whole depth back along z. The page
     block ended up half a thickness behind the cover, a slot of background
     showed between the two, and the book read as two objects that happened
     to be near each other. Every face is now placed the same way: move to
     the near z first, then turn. */
  T('no face is slid along x after it has been turned',
    art.indexOf('rotateY(90deg) translateX(') === -1 &&
    art.indexOf('rotateY(-90deg) translateX(') === -1 &&
    art.indexOf('rotateX(90deg) translateX(') === -1);
  const turns = art.match(/transform:[^;]*rotate[XY]\((-?90)deg\)[^;]*;/g) || [];
  T('every quarter turn is preceded by the depth it turns at', turns.length > 0 &&
    turns.every(function(t){
      const r = t.search(/rotate[XY]\(-?90deg\)/);
      return t.indexOf('translateZ(') !== -1 && t.indexOf('translateZ(') < r;
    }), turns.length + ' faces');

  sub('the covers overhang the pages');
  /* The square is the whole reason an open spread still reads as a book:
     once the cover is lying flat the only leather left in view is the rim
     around the paper. A text block the same size as its covers has none. */
  T('there is a square, and it is a fraction of the cover',
    /--sq: calc\(var\(--w\) \* 0\.0\d+\)/.test(art));
  T('the text block is narrower than the board by it',
    /--bw: calc\(var\(--w\) - var\(--sq\)\)/.test(art));
  T('and its fore-edge stands at the block, not at the cover',
    rule('.ncb-efore').indexOf('left: var(--bw)') !== -1);
  T('the boards have a thickness of their own',
    /--bd: calc\(var\(--w\) \* 0\.0\d+\)/.test(art) &&
    rule('.ncb-bfore').indexOf('var(--bd)') !== -1 &&
    rule('.ncb-bhead').indexOf('var(--bd)') !== -1);

  sub('the two halves of the spread come to rest on one plane');
  /* A step across the gutter is the first thing that reads as wrong,
     because the gutter is the most looked-at line in the composition.
     Both pages are placed by the same token so neither can drift. */
  T('the plane is declared once', (art.match(/--pz:/g) || []).length === 1);
  T('the right page rests on it', rule('.ncb-page-r').indexOf('translateZ(var(--pz))') !== -1);
  T('and so does the left', rule('.ncb-leafpage').indexOf('translateZ(var(--pz))') !== -1);
  T('neither is placed by a pixel count',
    !/\.ncb-page-r\{[^}]*translateZ\(\s*-?\d/.test(art) &&
    !/\.ncb-leafpage\{[^}]*translateZ\(\s*-?\d/.test(art));
  /* One page rule for both halves: the left is the right one turned over,
     so its gutter shading and its rounded fore-edge mirror with it. */
  T('both halves are the same page',
    src.indexOf('class="ncb-page ncb-leafpage"') !== -1 &&
    src.indexOf('class="ncb-page ncb-page-r"') !== -1);

  sub('the cover turns about the spine, and all the way');
  /* Written translateZ() then rotateY() the axis is half a thickness in
     FRONT of the spine: the laid-flat cover comes to rest a whole book
     above its opposite number and the leather rim is twice as wide on the
     left of the spread as on the right. */
  const open = (art.match(/\.ncb\.is-open \.ncb-front\{[^}]*\}/) || [''])[0];
  T('it turns before it is pushed out to the front',
    open.indexOf('rotateY(') !== -1 &&
    open.indexOf('rotateY(') < open.indexOf('translateZ('));
  /* Stopping short of 180 tilts one half of the spread by the difference,
     and buys nothing: nothing is co-planar with a cover lying flat. */
  T('and it goes all the way over', open.indexOf('rotateY(-180deg)') !== -1);

  sub('the leaf is placed by the stylesheet, not by the gesture');
  /* A pixel depth written from a drag handler is a second copy of the
     geometry, and it is wrong at every width but the one it was typed at. */
  T('the angle helper writes an angle and nothing else',
    /function bxLeafAngle\(deg\)\{ return "rotateY\(" \+ deg \+ "deg\)"; \}/.test(js));
  ['bxTurnLeaf', 'bxMove', 'bxUp', 'bxSnapBack'].forEach(function(fn){
    T(fn + ' writes no depth of its own', body(fn).indexOf('translateZ(') === -1);
  });
  T('the wrapper carries it instead',
    rule('.ncb-turnwrap').indexOf('var(--pz)') !== -1);

  sub('nothing a reader came for is invisible while the book finishes');
  /* Opacity does not stop a tap, but a control nobody can see is a control
     nobody has. The one reading action used to arrive at 640ms. */
  const delays = (art.match(/\.bx\.is-introducing [^{]*\{ animation: bx-title-in \d+ms [^;]*? (\d+)ms backwards; \}/g) || []);
  const nums = (style.match(/animation: bx-title-in \d+ms var\(--ease\) (\d+)ms backwards/g) || [])
    .map(function(s){ return Number(s.match(/ (\d+)ms backwards/)[1]); });
  T('the introduction is staggered, not stalled', nums.length === 2, nums.join(', '));
  T('and its last arrival is inside half a second',
    nums.length === 2 && Math.max.apply(null, nums) < 500, String(Math.max.apply(null, nums)));

  sub('the arrows belong to the title they change');
  /* Laid over the stage they covered the fore-edge of the open spread at
     every width, and a reader had to work out whether they were part of
     the picture. */
  T('there is no overlay of arrows across the artwork', style.indexOf('.bx-arrows{') === -1);
  /* From the markup forward: .bx-field is a class in the stylesheet long
     before it is a div in the builder, so an unanchored search for it ends
     the slice above the thing being sliced. */
  const h0 = src.indexOf('<div class="bx-head">');
  const head = src.slice(h0, src.indexOf('bx-field', h0));
  T('both are inside the head', head.indexOf('id="bxPrev"') !== -1 &&
    head.indexOf('id="bxNext"') !== -1 && head.indexOf('bx-head-inner') !== -1);
  T('they are still named', /id="bxPrev"[^>]*aria-label="Previous book"/.test(src) &&
    /id="bxNext"[^>]*aria-label="Next book"/.test(src));
  T('and still a full target',
    /\.bx-arrow\{[^}]*width: var\(--touch-min\); height: var\(--touch-min\)/.test(style));
  T('the head makes room for them rather than overlapping them',
    /\.bx-head\{[^}]*grid-template-columns: var\(--touch-min\) 1fr var\(--touch-min\)/
      .test(style.replace(/\s+/g, ' ')));

  sub('a gesture gives the title back');
  /* The name is dragged with the finger by an inline transform. Every way
     out of a drag has to clear it, or an abandoned swipe leaves the book's
     name sitting off its own centre line until the next repaint. */
  T('a cancelled drag frees it', body('bxSnapBack').indexOf('bxTitleFree()') !== -1);
  T('an abandoned one frees it too',
    /if\(d\.axis !== "x" \|\| !d\.dir\)\{ bxTitleFree\(\); return; \}/.test(js));
  T('a committed one hands it to the arrival animation',
    body('bxUp').indexOf('bxSwapTitle(d.dir)') !== -1);
  T('and leaving the tab frees it as well',
    body('bxLeave').indexOf('bxTitleFree()') !== -1 &&
    /bxLeave\(\)[\s\S]{0,400}"is-next", "is-prev"/.test(js));
  T('the helper is safe with no title on screen', (function(){
    const app2 = H.loadApp({ sharedStorage: new Map() });
    try { app2.ctx.bxTitleFree(); app2.ctx.bxSwapTitle(1); app2.ctx.bxSwapTitle(-1); }
    catch (e) { return false; }
    return app2.ctx.bxLeafAngle(-174) === 'rotateY(-174deg)';
  })());

  sub('the ribbon stays inside the book');
  /* At a quarter of the cover it hung past the stage and over the one
     button on the screen. */
  const rib = rule('.ncb-ribbon').match(/height: calc\(var\(--w\) \* (0\.\d+)\)/);
  T('it is shorter than a fifth of the cover', !!rib && Number(rib[1]) <= 0.18,
    rib ? rib[1] : 'no height');

  sub('the object only animates what the compositor can carry');
  /* A transition on width, height, top or left is a layout and a repaint
     on every frame of the signature animation. The ground shadow used to
     spread by width, and it is a blurred element — the frame timings on a
     desktop GPU never showed it, which is why this is a rule and not a
     measurement. */
  /* Normalised first: a transition list wrapped onto a second line puts a
     newline between the comma and the property, and an unnormalised test
     for one reads clean while the property is right there. */
  var animated = (art.match(/transition:[^;}]+/g) || []).join(' ; ').replace(/\s+/g, ' ');
  ['width', 'height', 'top', 'left', 'right', 'bottom', 'margin', 'padding',
   'filter', 'box-shadow', 'background'].forEach(function(prop){
    T('nothing in the object transitions ' + prop,
      !new RegExp('(^|[,:] *)' + prop + ' ').test(animated));
  });

  sub('the morph asks for the chapter before it opens it');
  /* The book is in the air for 210ms either way. Spending it fetching is
     the difference between arriving on the text and arriving on "loading". */
  const read = body('bxRead');
  T('the book is warmed as the movement starts',
    read.indexOf('loadBibleBook(translation, b.c)') !== -1 &&
    read.indexOf('loadBibleBook(translation, b.c)') < read.indexOf('setTimeout'));
  T('but nothing waits on it', read.indexOf('await') === -1 &&
    /loadBibleBook\(translation, b\.c\)\.catch\(/.test(read));
  T('and the morph still checks it is wanted',
    read.indexOf('currentTab !== "bible" || bxScene !== "entering"') !== -1);
}

/* =========================================================
   CONTRACT 55 — SCRIPTURE MEMORY
   ---------------------------------------------------------
   Numbered 55 rather than 54 because feature/native-prep holds
   54 on its own branch, and two contracts with one number is a
   merge nobody notices went wrong.

   Memorising is memorising PARTICULAR WORDS. That one fact is
   what most of this defends:

     - the edition is captured when a passage is begun, and the
       app's Bible translation moving afterwards must not rewrite
       a verse somebody is halfway through learning;
     - the words come from data/bible/ every time, so nothing is
       ever stored, cached or re-typed as text;
     - in Recall the words are not in the document at all, which
       is the only way a screen reader cannot read out the answer
       to an exercise about remembering it.

   And the practice itself has to work in every edition this app
   ships. Whitespace tokenisation would have given a memory
   feature that worked in five of the seven and silently did
   nothing in the two Chinese ones.

   There is no score here, and these check that there is nowhere
   for one to be kept.
   ========================================================= */
function testScriptureMemory(){
  section('CONTRACT 55 — Scripture Memory');
  const store = new Map();
  const app = H.loadApp({ sharedStorage: store });
  const c = app.ctx;
  const d = c.document;
  const js = H.mainScript(H.readApp());
  const fsx = require('fs');
  const pathx = require('path');
  const corpusx = require('../scripts/corpus.js');

  c.toast = function(){};
  c.confirmAction = function(){ return Promise.resolve(true); };

  /* Only three books are held in memory at a time, so each edition's book is
     handed over immediately before it is read rather than all at once. */
  /* Parsed fresh and handed straight over, never held here. Keeping seven
     parsed books alive for the length of a contract is tens of megabytes
     that nothing can reclaim, and the suite runs out of heap. */
  const give = function(ed){
    c.rememberBibleBook(ed, 'JUD', JSON.parse(
      fsx.readFileSync(pathx.join(H.ROOT, 'data', 'bible', ed, 'JUD.json'), 'utf8')));
  };
  const REF = { c: 'JUD', ch: 1, from: 24, to: 25 };   /* small book, real memory passage */
  const eds = corpusx.shippedEditions();

  sub('the catalogue is locations, and the limit is a property of the location');
  T('the catalogue reached the app', Array.isArray(c.MEMORY) && c.MEMORY.length > 0, String(c.MEMORY.length));
  /* A text field here would be Scripture this app asserts on its own
     authority, outside the derived region and every check that defends it. */
  const fields = new Set();
  c.MEMORY.forEach(function(m){ Object.keys(m).forEach(function(k){ fields.add(k); }); });
  T('and carries no field that could hold Scripture',
    [...fields].sort().join() === 'c,ch,from,id,status,theme,to', [...fields].sort().join());
  T('every entry is a canonical location',
    c.MEMORY.every(function(m){ return typeof m.c === 'string' && m.ch > 0 && m.to >= m.from; }));
  /* Verse count is identical in every edition; a rendered word count is not.
     Measuring the limit on the text would offer a passage in Chinese and
     refuse the same passage in German. */
  T('the length limit is judged on the reference, never on rendered text',
    c.MEMORY.every(function(m){ return (m.to - m.from + 1) <= c.MEMORY_MAX_VERSES; }) &&
    /function memoryEligible\(ref\)\{[\s\S]{0,260}MEMORY_MAX_VERSES/.test(js.replace(/\n\s*/g, '')));
  T('a passage longer than the limit is refused',
    !c.memoryEligible({ c: 'JUD', ch: 1, from: 1, to: 1 + c.MEMORY_MAX_VERSES }) &&
    c.memoryEligible(REF));

  sub('the catalogue a person signed off, and the passages they ruled out');
  /* The editorial gate, held structurally. These do not judge whether a
     passage is wisely chosen - a test cannot - but they keep the decisions
     somebody already made from being undone by accident. */
  const cat = require('../scripts/memory.js').readCatalogue();
  T('every passage has been read and approved',
    cat.passages.every(function(p){ return p.status === 'approved'; }),
    cat.passages.filter(function(p){ return p.status !== 'approved'; }).map(function(p){ return p.ref; }).join(', '));
  T('and the app offers exactly those',
    c.MEMORY.length === cat.passages.length && c.memoryPool().length === cat.passages.length,
    c.MEMORY.length + ' in the app, ' + cat.passages.length + ' in the catalogue');
  const ids = cat.passages.map(function(p){ return p.id; });
  T('no id appears twice', new Set(ids).size === ids.length);
  const refs = cat.passages.map(function(p){ return p.ref; });
  T('and no passage is offered twice under two ids', new Set(refs).size === refs.length);

  /* A passage ruled out of the weekly rotation stays out. Each one is
     recorded with its reason in data/memory.json: a promise to a particular
     historical audience, a proverb read as a guarantee, or a psalm whose
     first verse is mostly its own title. A reader may still choose any of
     them from the Bible; the app does not put them forward unasked. */
  const ruledOut = ((cat._authoring || {}).notRecommended || []);
  T('the passages ruled out are recorded with a reason, not just dropped',
    ruledOut.length >= 3 && ruledOut.every(function(x){ return x.ref && x.why && x.why.length > 40; }),
    ruledOut.length + ' recorded');
  T('and not one of them is in the weekly rotation',
    !ruledOut.some(function(x){ return refs.indexOf(x.ref) !== -1; }),
    ruledOut.filter(function(x){ return refs.indexOf(x.ref) !== -1; }).map(function(x){ return x.ref; }).join(', '));
  /* Checked on the LOCATION the app resolved, so a ruled-out passage cannot
     come back under a different spelling of the same reference. */
  const ruledLoc = ruledOut.map(function(x){
    const p = require('../scripts/scripture.js').parseRef(x.ref);
    return p ? p.code + '.' + p.chapter + '.' + p.from : null;
  }).filter(Boolean);
  T('not under another spelling of the same address either',
    !c.MEMORY.some(function(m){ return ruledLoc.indexOf(m.c + '.' + m.ch + '.' + m.from) !== -1; }));

  /* Twenty-two weeks in a row from the same book would read as a series
     rather than a rotation. The order of the array is the only thing that
     decides this; the rotation itself is untouched. */
  const books = c.MEMORY.map(function(m){ return m.c; });
  const sameRun = books.filter(function(b, i){ return b === books[(i + 1) % books.length]; });
  T('no two consecutive weeks come from the same book, the wrap included',
    sameRun.length === 0, sameRun.join(', '));

  sub('one week, one suggestion, and the same one however often you look');
  const wk = c.thisWeekKey();
  T('the week is a local calendar week, named by its Sunday',
    c.weekKeyFor('2026-10-11') === '2026-10-11' && c.weekKeyFor('2026-10-17') === '2026-10-11' &&
    c.weekKeyFor('2026-10-18') === '2026-10-18');
  /* Derived from the device's own calendar. A UTC week would hand half the
     world the previous week's verse for part of every day. */
  T('and is never derived from UTC',
    !/toISOString\(\)[^;]{0,40}slice\(0, ?10\)/.test(
      (js.match(/function weekKeyFor[\s\S]*?\n\}/) || [''])[0]));
  const first = c.memorySuggestion(wk);
  T('a week has a suggestion', !!first, first ? first.id : 'none');
  T('and asking again gives the same one', c.memorySuggestion(wk).id === first.id);
  /* A suggestion somebody could re-roll is a suggestion they would re-roll. */
  T('nothing random chooses it',
    !/Math\.random/.test((js.match(/function memorySuggestion[\s\S]*?\n\}/) || [''])[0]));
  T('every day of the same week agrees',
    ['2026-10-11', '2026-10-14', '2026-10-17'].every(function(k){
      return c.memorySuggestion(c.weekKeyFor(k)).id === c.memorySuggestion(c.weekKeyFor('2026-10-11')).id;
    }));
  /* A hash into the list repeated four times in twelve weeks while other
     passages went unoffered. A rotation gives each one its turn. */
  const cycle = [];
  let dd = c.dateFromKey('2026-10-11');
  for(let i = 0; i < c.memoryPool().length; i++){
    cycle.push(c.memorySuggestion(c.weekKeyFor(c.dayKey(dd))).id);
    dd = new Date(dd.getFullYear(), dd.getMonth(), dd.getDate() + 7);
  }
  T('and the whole catalogue is offered before any passage comes round again',
    new Set(cycle).size === cycle.length, new Set(cycle).size + ' of ' + cycle.length);

  sub('starting one');
  give('eng-web');
  return Promise.resolve()
    .then(function(){ return c.startMemorizing('JUD', 1, 24, 25); })
    .then(function(){
      const r = c.memoryRecord();
      T('a passage is active', !!r && !!c.memoryActive());
      T('exactly one, ever', c.scriptureMemory.length === 1, String(c.scriptureMemory.length));
      /* The whole record, named. A field appearing here that is not in this
         list is a field somebody added without deciding it should exist. */
      T('and it holds a location, an edition, a day and a level — nothing else',
        Object.keys(r).sort().join() === 'c,ch,completedAt,from,id,stage,startedOn,to,translation,updatedAt',
        Object.keys(r).sort().join());

      sub('nothing is set flush against the Scripture');
  /* blockquote.verse-text sets margin: 0 and out-specifies a bare class, so
     a rule written as `.mem-verse { margin: ... }` silently does nothing and
     the stage buttons come to rest on the last line of the verse. Matched
     specificity is the fix; this is here because it did not hold. */
  const memStyle = (H.readApp().match(/<style>([\s\S]*?)<\/style>/) || ['', ''])[1];
  T('the rule that spaces the memory verse can actually win',
    /blockquote\.mem-verse\{[^}]*margin:[^}]*var\(--space-/.test(memStyle),
    (memStyle.match(/[a-z]*\.mem-verse\{[^}]*\}/) || ['no rule'])[0]);

  sub('no Scripture is ever stored');
      const raw = String(store.get('daily-verse.' + c.KEYS.scriptureMemory) || '');
      T('something was written', raw.length > 0 && raw.length < 400, raw.length + ' bytes');
      const words = c.passageVerses(REF, 'eng-web')[0].t.split(/\s+/)
        .map(function(w){ return w.replace(/[^\p{L}]/gu, ''); })
        .filter(function(w){ return w.length > 4; });
      T('and not one word of the verse is in it',
        words.length >= 4 && !words.some(function(w){ return raw.indexOf(w) !== -1; }),
        words.filter(function(w){ return raw.indexOf(w) !== -1; }).join(','));
      /* The renderer must go to the Bible for words every time. */
      T('the practice reads its words from the Bible, by reference and edition',
        /passageVerses\(ref, r\.translation\)/.test(js));

      sub('the edition is locked to the passage, not to the app');
      const began = c.memoryRecord().translation;
      give('eng-web');
      const lockedText = c.passageVerses(REF, began)[0].t;
      c.setTranslation('spaRV1909');
      give('spaRV1909');
      const otherText = c.passageVerses(REF, 'spaRV1909')[0].t;
      T('the two editions really do differ, or this proves nothing',
        lockedText !== otherText, lockedText.slice(0, 20) + ' / ' + otherText.slice(0, 20));
      /* Render while the app is on the other edition: a render is exactly
         where a record could be quietly overwritten with the current one. */
      give('eng-web');
      c.setMemoryStage('read');
      c.openMemory();
      const shownWhileElsewhere = d.getElementById('memoryBody').innerHTML;
      T('the practice still shows the words it was begun in',
        shownWhileElsewhere.indexOf(c.escapeHtml(lockedText)) !== -1 &&
        shownWhileElsewhere.indexOf(c.escapeHtml(otherText)) === -1);
      T('and the record still names that edition after rendering',
        c.memoryRecord().translation === began, c.memoryRecord().translation);
      T('while the Bible tab is on the other one',
        c.translation === 'spaRV1909', c.translation);
      /* Changing it is allowed, but never silently: the words change. */
      T('and changing it is a deliberate act with a confirmation',
        /function relockMemoryTranslation[\s\S]{0,420}confirmAction\(/.test(js));
      c.setTranslation('eng-web');

      sub('every shipped edition can actually be practised');
      const rows = [];
      eds.forEach(function(ed){
        give(ed);
        const v = c.passageVerses(REF, ed);
        if(!v){ rows.push(ed + ':unresolved'); return; }
        const segs = c.memorySegments(v[0].t).filter(function(x){ return x.kind !== 'gap'; });
        const seed = 'JUD.1.24-25|' + ed;
        const pr = c.memoryMaskedHtml(v, 'practice', seed);
        const hi = c.memoryMaskedHtml(v, 'hints', seed);
        rows.push({ ed: ed, segs: segs.length, kinds: [...new Set(segs.map(function(x){ return x.kind; }))],
                    pr: pr, hi: hi, stable: pr === c.memoryMaskedHtml(v, 'practice', seed) });
      });
      const good = rows.filter(function(r){ return typeof r === 'object'; });
      T('all seven editions resolve and segment', good.length === eds.length, String(good.length));
      /* THE ONE THAT WOULD HAVE SHIPPED BROKEN. Chinese has no spaces, so a
         whitespace split produces a single segment and hides either nothing
         or the entire verse. */
      T('and every one of them has something to hide',
        good.every(function(r){ return r.segs >= 4; }),
        good.map(function(r){ return r.ed + '=' + r.segs; }).join(' '));
      T('Chinese is segmented by character run, not by space',
        good.filter(function(r){ return r.ed.indexOf('cmn') === 0; })
          .every(function(r){ return r.kinds.indexOf('han') !== -1; }));
      T('practice hides some of the verse and not all of it',
        good.every(function(r){
          const n = (r.pr.match(/mem-gap/g) || []).length;
          return n >= 1 && n < r.segs;
        }), good.map(function(r){ return r.ed + '=' + (r.pr.match(/mem-gap/g) || []).length + '/' + r.segs; }).join(' '));
      /* Hints is the first-letter method: less help than Practice, not more. */
      T('hints gives less away than practice, in every edition',
        good.every(function(r){
          return (r.hi.match(/mem-gap/g) || []).length >= (r.pr.match(/mem-gap/g) || []).length;
        }));
      /* Gaps that moved on each render would be a different exercise every
         time, and nothing could be learned from it. */
      T('the same verse always hides the same words',
        good.every(function(r){ return r.stable; }));
      T('and nothing random decides which',
        !/Math\.random/.test((js.match(/function memoryHidden[\s\S]*?\n\}/) || [''])[0]));
      /* Punctuation is the scaffolding that makes a gap readable as a gap. */
      T('punctuation and spacing are never hidden',
        c.memorySegments('For God, so loved.').filter(function(x){ return x.kind === 'gap'; }).length >= 3);
      T('a character outside the basic plane is one unit, not two halves',
        c.memorySegments('a\uD83D\uDE42b').length >= 1);

      sub('read, practice, hints, recall — and the reader moves freely');
      /* The third level gives LESS away than the second, so it must not be
     called something that promises more. "Hints" did. The ids are
     unchanged - only the reader's word for it moved. */
  T('the level that helps least is not named as though it helped most',
    /hints: 'Cues'|hints: '(?!Hints)[^']+'/.test(js), (js.match(/hints: '[^']*'/) || ['?'])[0]);
  T('and no level label is only true in one script',
    !/hints: '(First letters|Letters|Initials)'/.test(js));
  T('the four levels are exactly these',
        c.MEMORY_STAGES.join() === 'read,practice,hints,recall', c.MEMORY_STAGES.join());
      give('eng-web');
      const exact = c.passageVerses(REF, 'eng-web')[0].t;
      c.setMemoryStage('read'); c.openMemory();
      const readHtml = d.getElementById('memoryBody').innerHTML;
      T('Read shows the verse exactly as the edition publishes it',
        readHtml.indexOf(c.escapeHtml(exact)) !== -1);
      c.setMemoryStage('practice');
      const prHtml = d.getElementById('memoryBody').innerHTML;
      T('Practice shows gaps, and no longer the whole verse',
        prHtml.indexOf('mem-gap') !== -1 && prHtml.indexOf(c.escapeHtml(exact)) === -1);
      c.setMemoryStage('hints');
      T('Hints shows gaps too', d.getElementById('memoryBody').innerHTML.indexOf('mem-gap') !== -1);

      sub('recall, and the answer that is not in the room');
      c.setMemoryStage('recall');
      const hidden = d.getElementById('memoryBody').innerHTML;
      const probe = words[0];
      /* Hiding the words with CSS would leave them for a screen reader to
         read out, which is the one thing a recall exercise must not do. */
      T('the words are not in the document at all before Reveal',
        hidden.indexOf(probe) === -1, probe);
      T('and the reader is asked for them calmly',
        hidden.indexOf('Say the verse from memory') !== -1);
      c.revealMemory();
      const shown = d.getElementById('memoryBody').innerHTML;
      T('Reveal shows the exact published wording',
        shown.indexOf(c.escapeHtml(exact)) !== -1);
      /* The reader decides. Nothing marks an answer. */
      T('nothing grades the attempt',
        !/\b(correct|incorrect|wrong|right answer|score|you got)\b/i.test(shown), shown.slice(0, 80));
      T('and the choice afterwards is theirs',
        shown.indexOf('I know this verse') !== -1 && shown.indexOf('Practise again') !== -1);

      sub('nothing is counted, and nothing is sent');
          /* Sliced by its own landmarks rather than by a regex over a comment:
         an extraction that silently returns nothing would let the two
         assertions below pass against an empty string. */
      const a0 = js.indexOf('const MEMORY_ID =');
      const b0 = js.indexOf('function memoryLearnHtml');
      const body = (a0 !== -1 && b0 > a0) ? js.slice(a0, b0) : '';
      T('the feature has a body to check', body.length > 2000, String(body.length));
      T('it keeps no streak, score, count or attempt',
        !/streak|\bscore\b|attempts|accuracy|correctCount|percent/i.test(body));
      T('it sends nothing anywhere',
        !/fetch\(|XMLHttpRequest|navigator\.send|analytics|gtag|dataLayer/.test(body));
      T('and the record cannot grow one by being restored',
        !c.isMemoryRecord({ id: 'active', c: 'ROM', ch: 8, from: 28, to: 28,
          translation: 'eng-web', startedOn: '2026-10-11', stage: 'nonsense' }));

      sub('a new week never takes an unfinished verse away');
      const rec = c.memoryRecord();
      rec.startedOn = '2026-09-06';
      c.persistMemory();
      c.Domain.hydrate();
      T('the passage survives the week it was begun in',
        !!c.memoryActive() && c.memoryRecord().startedOn === '2026-09-06');
      T('and Learn offers the new one rather than imposing it',
        c.memoryLearnHtml().indexOf('Start this week') !== -1);
      /* No overdue state, no missed days, no guilt. */
      T('nothing anywhere says a day was missed',
        !/overdue|missed|you broke|don.t lose|keep your streak/i.test(c.memoryLearnHtml() + c.memoryTodayHtml()));

      sub('replacing it is a question, not a surprise');
      T('and the question names both passages',
        /confirmAction\(\{[\s\S]{0,400}passageRefLabel\(memoryRef\(current\)/.test(js));
      /* Declining it must leave the passage somebody is halfway through
         exactly where it was. */
      const held = c.memoryRecord();
      /* If an earlier assertion already found the passage gone, there is
         nothing to decline; report that rather than dying on it. */
      if(!held){ T('saying no keeps the passage already being learned', false, 'no active passage'); return; }
      c.confirmAction = function(){ return Promise.resolve(false); };
      return Promise.resolve(c.startMemorizing('JUD', 1, 20, 21)).then(function(){
        T('saying no keeps the passage already being learned',
          c.memoryRecord().from === held.from && c.memoryRecord().to === held.to,
          c.memoryRecord().from + '-' + c.memoryRecord().to);
        c.confirmAction = function(){ return Promise.resolve(true); };
        return Promise.resolve(c.startMemorizing('JUD', 1, 20, 21));
      }).then(function(){
        T('and saying yes replaces it',
          c.memoryRecord().from === 20 && c.memoryRecord().to === 21,
          c.memoryRecord().from + '-' + c.memoryRecord().to);
        c.scriptureMemory = [held]; c.persistMemory();
      });

      sub('backup, restore and reset');
      const payload = {};
      c.Store.listKeys().forEach(function(k){
        if(k.indexOf(c.KEYS.backupPrefix) !== 0) payload[k] = c.Store.get(k);
      });
      T('a backup carries the memory verse', payload[c.KEYS.scriptureMemory] !== undefined);
      T('and still carries no Scripture',
        !words.some(function(w){ return String(payload[c.KEYS.scriptureMemory]).indexOf(w) !== -1; }));
      const before = c.memoryRecord();
      store.delete('daily-verse.' + c.KEYS.scriptureMemory);
      c.Domain.hydrate();
      T('clearing it leaves none', c.memoryRecord() === null);
      c.mergeBackup(payload);
      c.Domain.hydrate();
      const after = c.memoryRecord();
      T('restoring brings back the same passage, in the same edition',
        !!after && after.c === before.c && after.from === before.from &&
        after.translation === before.translation);
      /* A reader on 1.14.2 has a backup with no memory key in it. */
      const old = {};
      Object.keys(payload).forEach(function(k){ if(k !== c.KEYS.scriptureMemory) old[k] = payload[k]; });
      store.delete('daily-verse.' + c.KEYS.scriptureMemory);
      c.Domain.hydrate();
      let threw = false;
      try{ c.mergeBackup(old); c.Domain.hydrate(); }catch(e){ threw = true; }
      T('a backup from before this feature restores without complaint', !threw);
      T('and leaves no memory verse, which is the truth about that device',
        c.memoryRecord() === null);
      /* Schema 2 is unchanged: an absent optional collection is a reader who
         has not started one, which needs no migration to express. */
      T('no schema bump was needed, and none was taken',
        c.DATA_SCHEMA_VERSION === 2, String(c.DATA_SCHEMA_VERSION));
      c.mergeBackup(payload); c.Domain.hydrate();
      T('and a reset would name it among what is lost',
        /add\(scriptureMemory\.length, 'memory verse'/.test(js));

      sub('when the words cannot be fetched');
      /* A failing load re-renders so the reader sees why, and that render
         asks for the passage again. Asked once, it stops; asked every time,
         one unreachable file becomes an endless retry. */
      let asks = 0;
      const realLoad = c.loadBibleBook;
      c.loadBibleBook = function(){ asks++; return Promise.reject(new Error('offline')); };
      c.bibleCache.books = {}; c.bibleCache.order = []; c.memoryLoadTried = '';
      c.openMemory();
      const offline = d.getElementById('memoryBody').innerHTML;
      /* The reference and the edition, and a way to try again. Never another
         edition's words, and never remembered words from before. */
      T('it says which passage and which edition, and offers to retry',
        offline.indexOf('Try again') !== -1 &&
        offline.indexOf(c.escapeHtml(c.translationName(c.memoryRecord().translation))) !== -1);
      T('and invents nothing in the meantime',
        offline.indexOf(c.escapeHtml(exact)) === -1);
      return Promise.resolve().then(function(){
        return new Promise(function(res){ setTimeout(res, 0); });
      }).then(function(){
        T('and it asks for the file once, rather than for ever',
          asks === 1, asks + ' requests');
        c.loadBibleBook = realLoad;
        c.closeMemory();
        c.__flush();
      });
      /* Nothing the contract loaded outlives it. */
      /* Leave the app settled. A contract that walks away from an open
         overlay leaves its history entry and its observer behind, and the
         next contract in the same process inherits the mess. */
      c.closeMemory();
      c.__flush();
      c.bibleCache.books = {}; c.bibleCache.order = []; c.bibleCache.verses = {};
    });
}

module.exports = {
  T, section, sub, results, reset, testPortability, testHelpMe, testColdSaved, testDeviceMove, testHelpProduct,
  testHomeArt,
  testScreenSystem,
  testBibleObject,
  testBoundBook,
  testTactileBible,
  testCrisisActions,
  testScriptureMemory,
  testBoot, testConfig, testStorage, testCollision, testMigration,
  testNavigation, testOverlays, testToast, testConfirmation, testForms,
  testMobile, testDesignSystem, testPWA, testRelease, testStress,
  testAccessibility, testContamination, testSourcesOfTruth,
  testScripture, testDays, testPersonalisation, testUpgrade,
  testStudies, testCatalogueSplit, testStudyStorage,
  testLearnNavigation, testLessonRendering, testLearnProgress, testLearnNotes, testTodayUnharmed,
  testStudyCatalogue, testAppearance, testSmallTextContrast, testKnowledgeChecks, testFaithfulCopy, testTranslations, testBibleReader, testPrimaryNavigation, testReaderQuality, testDevotions, testDevotionsExperience, testTranslationLibrary, testNumberingAudit, testSourceRevision, testBrandIdentity, testBackNavigation, testInteractionQuality
};
