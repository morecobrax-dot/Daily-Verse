/* =========================================================
   TEST HARNESS
   ---------------------------------------------------------
   Loads the application into an isolated Node context with a DOM
   stub, so every system can be exercised without a browser, a
   bundler, or a single dependency.

   HOW IT WORKS
   index.html is read as TEXT. The largest <script> block is
   extracted and evaluated in a Node `vm` against an in-memory
   store. Nothing is written to disk and no real browser storage
   is touched.

   WHY THE LARGEST SCRIPT BLOCK
   The app is one file with one main script. That is what makes a
   zero-build app fully testable — but it also means code placed in
   a SECOND script block, or in a linked .js file, is invisible to
   every contract here and the suite will still pass. A contract
   asserts there is only one substantial block; keep it that way.

   ISOLATION GUARANTEE
   The harness never reads or writes real user data.
   ========================================================= */
'use strict';
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const ROOT = path.join(__dirname, '..');
const APP_PATH = path.join(ROOT, 'index.html');
const SW_PATH = path.join(ROOT, 'sw.js');
const MANIFEST_PATH = path.join(ROOT, 'manifest.webmanifest');
const PKG_PATH = path.join(ROOT, 'package.json');

function readApp(){ return fs.readFileSync(APP_PATH, 'utf8'); }
function readSW(){ return fs.readFileSync(SW_PATH, 'utf8'); }
function readManifest(){ return JSON.parse(fs.readFileSync(MANIFEST_PATH, 'utf8')); }
function readPkg(){ return JSON.parse(fs.readFileSync(PKG_PATH, 'utf8')); }

/* Every <script> block, and the one the app actually lives in. */
function scriptBlocks(src){
  return [...src.matchAll(/<script>([\s\S]*?)<\/script>/g)].map(m => m[1]);
}
function mainScript(src){
  const blocks = scriptBlocks(src);
  if(!blocks.length) throw new Error('no <script> block found in index.html');
  return blocks.reduce((a, b) => (b.length > a.length ? b : a));
}
function styleBlock(src){
  const a = src.indexOf('<style>'), b = src.indexOf('</style>');
  if(a === -1 || b === -1) throw new Error('no <style> block found in index.html');
  return src.slice(a + 7, b);
}
function bodyBlock(src){
  const a = src.indexOf('<body>'), b = src.lastIndexOf('</body>');
  if(a === -1 || b === -1) throw new Error('no <body> found in index.html');
  return src.slice(a + 6, b);
}

/* ---------- deterministic PRNG (same seed => same run) ---------- */
function mulberry32(seed){
  let a = seed >>> 0;
  return function(){
    a |= 0; a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/* =========================================================
   IN-MEMORY localStorage
   ---------------------------------------------------------
   A real implementation, not a no-op: the storage-namespace
   contracts depend on being able to inspect exactly which keys
   were written, and on two app ids sharing one store the way two
   deployments share one origin.
   ========================================================= */
function makeLocalStorage(shared, failWrites){
  const map = shared || new Map();
  return {
    _map: map,
    get length(){ return map.size; },
    key(i){ return [...map.keys()][i] ?? null; },
    getItem(k){ return map.has(String(k)) ? map.get(String(k)) : null; },
    setItem(k, v){
      if(failWrites) throw new Error('QuotaExceededError');
      map.set(String(k), String(v));
    },
    removeItem(k){ map.delete(String(k)); },
    clear(){ map.clear(); }
  };
}

/* =========================================================
   DOM STUB
   ---------------------------------------------------------
   Enough of a document for the overlay engine, the renderers and
   the boot sequence to run for real. Elements declared in the
   shipped markup are pre-registered with their real ids and
   classes, so `querySelectorAll('.overlay.open')` reflects genuine
   state rather than a fixture someone hand-maintained.
   ========================================================= */
function buildDom(src){
  const byId = new Map();
  const all = [];

  /* An element's style is a plain bag of properties, as it always was —
     camelCase assignment is what almost every caller does. The three
     CSSOM methods are here because a CUSTOM property has no camelCase
     name to assign: --bend can only be reached through setProperty, and
     without these the suite threw rather than reporting a failure, which
     is the worst way for a test harness to be wrong. They are
     non-enumerable so that Object.keys on a style still lists only the
     properties something actually set. */
  function mkStyle(){
    const s = {};
    const def = function(name, fn){
      Object.defineProperty(s, name, { value: fn, enumerable: false, writable: true });
    };
    def('setProperty', function(k, v){ s[k] = String(v); });
    def('removeProperty', function(k){
      const was = s[k]; delete s[k];
      return was === undefined ? '' : String(was);
    });
    def('getPropertyValue', function(k){ return s[k] === undefined ? '' : String(s[k]); });
    return s;
  }

  function mkEl(tag, id){
    const classes = new Set();
    const attrs = new Map();
    let _text = '', _html = '';
    const el = {
      tagName: (tag || 'div').toUpperCase(),
      id: id || '',
      style: mkStyle(),
      dataset: {},
      value: '',
      checked: false,
      disabled: false,
      files: [],
      children: [],
      parentNode: null,
      offsetParent: {},          // "visible" — focusables filter on this
      classList: {
        add(...c){ c.forEach(x => classes.add(x)); },
        remove(...c){ c.forEach(x => classes.delete(x)); },
        toggle(c, f){
          if(f === undefined){ classes.has(c) ? classes.delete(c) : classes.add(c); }
          else { f ? classes.add(c) : classes.delete(c); }
        },
        contains(c){ return classes.has(c); }
      },
      _classes: classes,
      setAttribute(k, v){ attrs.set(k, String(v)); },
      getAttribute(k){ return attrs.has(k) ? attrs.get(k) : null; },
      removeAttribute(k){ attrs.delete(k); },
      hasAttribute(k){ return attrs.has(k); },
      _attrs: attrs,
      appendChild(c){ this.children.push(c); c.parentNode = this; return c; },
      insertAdjacentHTML(){},
      insertAdjacentElement(){},
      remove(){
        if(this.parentNode){
          const i = this.parentNode.children.indexOf(this);
          if(i > -1) this.parentNode.children.splice(i, 1);
        }
        this.parentNode = null;
      },
      removeChild(c){ const i = this.children.indexOf(c); if(i > -1) this.children.splice(i, 1); },
      focus(){ dom.document.activeElement = this; },
      blur(){},
      click(){ const h = attrs.get('onclick'); if(h) try{ evalOnclick(h); }catch(e){} },
      addEventListener(type, fn){ (this._listeners[type] = this._listeners[type] || []).push(fn); },
      removeEventListener(type, fn){
        const l = this._listeners[type]; if(!l) return;
        const i = l.indexOf(fn); if(i > -1) l.splice(i, 1);
      },
      _listeners: {},
      dispatch(type, ev){ (this._listeners[type] || []).forEach(f => { try{ f(ev || {}); }catch(e){} }); },
      querySelector(sel){ return query(sel, this)[0] || null; },
      querySelectorAll(sel){ return query(sel, this); },
      /* Inside, by what the stub knows: an appended child, or an element the
         markup declared within this one's scope. The engine asks this before
         moving focus into a surface that may already hold it. */
      contains(node){
        for(let n = node; n; n = n.parentNode) if(n === this) return true;
        return !!(node && this.id && node._scope === this.id);
      },
      closest(){ return null; },
      scrollIntoView(){},
      get firstElementChild(){ return this.children[0] || null; },
      get childElementCount(){ return this.children.length; }
    };
    /* className is an accessor on a real element, not a plain string: code
       that assigns it must actually change the class list, or a later
       classList query silently disagrees with what was set. */
    Object.defineProperty(el, 'className', {
      enumerable: true, configurable: true,
      get(){ return [...classes].join(' '); },
      set(v){
        classes.clear();
        String(v == null ? '' : v).split(/\s+/).filter(Boolean).forEach(c => classes.add(c));
      }
    });
    /* textContent and innerHTML linked the way a real element links them.
       escapeHtml() works by assigning textContent to a detached div and
       reading innerHTML back; with plain string properties that returns ''
       and every escaped value in the app renders empty under test. */
    Object.defineProperty(el, 'textContent', {
      enumerable: true, configurable: true,
      get(){ return _text; },
      set(v){
        _text = v == null ? '' : String(v);
        _html = _text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
      }
    });
    Object.defineProperty(el, 'innerHTML', {
      enumerable: true, configurable: true,
      get(){ return _html; },
      set(v){
        _html = v == null ? '' : String(v);
        _text = _html.replace(/<[^>]*>/g, '');
        /* Children rendered by innerHTML are not modelled; the tests that
           care about generated markup assert on the HTML string itself. */
        this.children = [];
      }
    });
    all.push(el);
    return el;
  }

  let evalOnclick = () => {};

  /* Supports the selector shapes the app actually uses: `.a`, `.a.b`,
     `#id .a`, `tag`, and comma lists. Anything else returns []. */
  function query(sel, scope){
    const parts = String(sel).split(',').map(s => s.trim()).filter(Boolean);
    const out = [];
    parts.forEach(p => {
      let pool = all;
      const spaced = p.split(/\s+/);
      if(spaced.length === 2 && spaced[0].startsWith('#')){
        const parent = byId.get(spaced[0].slice(1));
        pool = parent ? all.filter(e => e._scope === parent.id) : [];
        p = spaced[1];
      } else if(spaced.length > 1){
        p = spaced[spaced.length - 1];
      }
      if(scope && scope !== dom.document && scope.id){
        pool = pool.filter(e => e === scope || e._scope === scope.id);
      }
      pool.forEach(e => {
        if(matches(e, p) && out.indexOf(e) === -1) out.push(e);
      });
    });
    return out;
  }
  function matches(el, sel){
    if(sel.startsWith('#')) return el.id === sel.slice(1);
    if(sel.startsWith('.')){
      return sel.split('.').filter(Boolean).every(c => el._classes.has(c));
    }
    if(/^[a-z]+$/i.test(sel)) return el.tagName === sel.toUpperCase();
    /* Presence only, `[onclick]`: how focus finds the control that replaced
       a repainted one. Anything more specific still returns nothing. */
    const has = sel.match(/^\[([\w-]+)\]$/);
    if(has) return el._attrs.has(has[1]);
    if(sel.includes('[')) return false;
    return false;
  }

  const body = mkEl('body', 'body');
  const html = mkEl('html', 'documentElement');

  const dom = {
    mkEl,
    byId,
    all,
    setOnclickEvaluator(fn){ evalOnclick = fn; },
    document: {
      body,
      documentElement: html,
      activeElement: body,
      visibilityState: 'visible',
      getElementById(id){
        if(byId.has(id)) return byId.get(id);
        return null;
      },
      createElement(tag){ return mkEl(tag, ''); },
      querySelector(sel){ return query(sel)[0] || null; },
      querySelectorAll(sel){ return query(sel); },
      addEventListener(type, fn){ (this._listeners[type] = this._listeners[type] || []).push(fn); },
      removeEventListener(){},
      _listeners: {},
      dispatch(type, ev){ (this._listeners[type] || []).forEach(f => { try{ f(ev || {}); }catch(e){} }); },
      contains(){ return true; }
    }
  };

  /* Register every element the shipped markup declares with an id, carrying
     its real class list and its owning overlay/view for scoped queries. */
  const bodyHtml = bodyBlock(src);
  const tagRe = /<(div|main|nav|section|header|footer|form|label|button|input|textarea|select|span|p|ul|ol|li|a|h1|h2|h3|h4)\b([^>]*)>/g;
  let m;

  /* Two passes: ids first (so scoping can resolve), then scope assignment by
     nearest enclosing element that has an id. */
  const found = [];
  while((m = tagRe.exec(bodyHtml)) !== null){
    const tag = m[1], attrText = m[2] || '';
    const idM = attrText.match(/\bid="([^"]+)"/);
    const clsM = attrText.match(/\bclass="([^"]+)"/);
    const onM = attrText.match(/\bonclick="([^"]+)"/);
    const roleM = attrText.match(/\brole="([^"]+)"/);
    found.push({ tag, id: idM ? idM[1] : null, cls: clsM ? clsM[1] : '',
                 onclick: onM ? onM[1] : null, role: roleM ? roleM[1] : null, at: m.index });
  }
  /* Nearest preceding element with an id and a container class becomes scope. */
  const containers = found.filter(f => f.id && /overlay|view|list|segmented|tabbar|host|panel|grid/.test(f.cls + ' ' + f.id));
  found.forEach(f => {
    if(!f.id) return;
    const el = mkEl(f.tag, f.id);
    f.cls.split(/\s+/).filter(Boolean).forEach(c => el.classList.add(c));
    /* onclick matters: the overlay engine reads a surface's declared close
       path out of this attribute rather than inventing one. */
    if(f.onclick) el.setAttribute('onclick', f.onclick);
    if(f.role) el.setAttribute('role', f.role);
    const owner = containers.filter(c => c.at < f.at && c.id !== f.id).pop();
    el._scope = owner ? owner.id : null;
    byId.set(f.id, el);
  });
  /* Class-only elements the engine and tests query for (.tab-btn, .view,
     .list-row) are registered too, scoped to their nearest id container. */
  const classRe = /<(button|div|main|nav|span|a|li)\b[^>]*class="([^"]*)"[^>]*>/g;
  while((m = classRe.exec(bodyHtml)) !== null){
    const attrAll = m[0];
    if(/\bid="/.test(attrAll)) continue;
    const el = mkEl(m[1], '');
    m[2].split(/\s+/).filter(Boolean).forEach(c => el.classList.add(c));
    const dataTab = attrAll.match(/data-tab="([^"]+)"/);
    if(dataTab) el.dataset.tab = dataTab[1];
    const dataFilter = attrAll.match(/data-filter="([^"]+)"/);
    if(dataFilter) el.dataset.filter = dataFilter[1];
    const dataStatus = attrAll.match(/data-status="([^"]+)"/);
    if(dataStatus) el.dataset.status = dataStatus[1];
    const onclick = attrAll.match(/onclick="([^"]+)"/);
    if(onclick) el.setAttribute('onclick', onclick[1]);
    /* A sheet may name itself; the engine reads that name for the dialog. */
    const labelledBy = attrAll.match(/aria-labelledby="([^"]+)"/);
    if(labelledBy) el.setAttribute('aria-labelledby', labelledBy[1]);
    const owner = containers.filter(c => c.at < m.index).pop();
    el._scope = owner ? owner.id : null;
  }

  return dom;
}

/* =========================================================
   LOAD THE APP
   ---------------------------------------------------------
   `overrides.appId` rewrites APP_CONFIG.id before evaluation, which
   is how the cross-app collision contracts run two identities
   against one shared localStorage.

   `overrides.appName` rewrites APP_CONFIG.name and shortName, which is
   how the brand contract proves that renaming the product moves no
   stored record, cache or backup identity.
   ========================================================= */
const BRIDGE = [
  'APP_CONFIG', 'APP_UPDATES', 'APP_VERSION', 'APP_ID_PATTERN',
  'STORAGE_NAMESPACE', 'CACHE_NAMESPACE', 'KEYS',
  'Store', 'DATA_SCHEMA_VERSION', 'MIGRATIONS', 'migrationWarning', 'Domain',
  'SCRIPTURE', 'SCRIPTURE_SOURCE', 'REFLECTIONS', 'THEMES', 'FOCUS_CHOICES',
  'HOME_MARK',
  '_arrivedFor',
  'bxIndex', 'bxChapter', 'bxScene', 'bxWantsOpening', 'bxWantsResync', 'bxEditionBuilt', 'bxDrag',
  'bxTimer', 'bxLeafTimer', 'bxOpenedAt', 'bxTapBlocked',
  'TRANSLATIONS', 'TRANSLATION_TEXT', 'translation', 'DEFAULT_TRANSLATION',
  'STUDIES', 'STUDIES_VERSION', 'studyProgress', 'studyNotes', 'checkAnswers',
  'DEVOTIONS', 'DEVOTIONS_VERSION', 'devotionProgress',
  'HELP', 'HELP_VERSION', 'HELP_URGENT', 'CRISIS_ACTIONS', 'helpProgress',
  'MEMORY', 'MEMORY_VERSION', 'MEMORY_MAX_VERSES', 'MEMORY_STAGES',
  'RETIRED_TRANSLATIONS', 'retiredPreference',
  'scriptureMemory', 'memoryRevealed', 'memoryLoadTried',
  'openHelpPathId', 'openHelpStepId', 'helpStepCompleted',
  'openDevotionSeriesId', 'openDevotionEntryId',
  'openStudyId', 'openLessonId',
  'savedVerses', 'notes', 'assignments', 'selectedDay', 'savedView', 'editingNoteDate',
  'textSize', 'showReflections', 'focusThemes', 'focusStrength', 'onboarded',
  'appearance', 'APPEARANCES', 'LIGHT_THEME_COLOR',
  'TEXT_SIZES', 'SAVED_VIEWS', 'FOCUS_STRENGTHS', 'RAIL_DAYS',
  'DOW', 'MONTHS', 'currentTab',
  'BIBLE_BASE', 'BIBLE_BOOK_CACHE', 'bibleCache',
  'bibleLoadFailed', 'bibleBookCode',
  'AUTO_READ_ENABLED', 'HIGHLIGHT_COLORS', 'HIGHLIGHT_NAMES', 'bibleHighlights', 'bibleRead',
  'bibleSelection', 'bibleReadSession', 'bibleScrollWatch', 'bibleChapter', 'bibleFocus', 'bibleActionVerse',
  'TOAST_MS', 'MAX_TOASTS', 'TOAST_VARIANTS',
  'OVERLAY_Z_BASE', '_openSheetStack', '_sheetOpeners', '_lockDepth', '_lockedScrollY',
  '_historyDepth', '_pendingSelfPops', '_confirmResolve',
  'CLOSE_ACTION', 'GHOST_TAP_MS', '_screenChangedAt', 'FETCH_TIMEOUT_MS', 'bibleIndexFailed', 'bibleRequest',
  'bibleInFlight', 'savedLoadFailed', 'savedResolveTicket', 'SAVED_BOOKS_PER_PASS',
  'PREF_VALUE_MAX'
];

/* =========================================================
   SESSION HISTORY
   ---------------------------------------------------------
   A browser's, not a stub's, because the defect this exists for
   lived entirely in the difference. pushState and replaceState
   take effect at once. back(), forward() and go() are traversals
   that run LATER, each resolved against whichever entry is current
   when it runs, each firing popstate. A traversal below the first
   entry leaves the document: for an installed app, the app is gone
   and opening it again starts cold, on Today.

   Nothing runs until a test calls settle(), so contracts that never
   think about history are unaffected by it.

   `skipUngestured` is the rule browsers apply to the back gesture and
   button so a page cannot trap people. This is WebKit's form of it: an
   entry added outside a user gesture is skipped. Chrome's form skips the
   entry that was LEFT without one, until the page is next tapped. A push
   made inside the tap satisfies both. Taps a test makes are gestures;
   anything that runs after them — a promise callback, a popstate
   handler — is not.
   ========================================================= */
function makeHistory(options){
  const opt = options || {};
  const h = {
    entries: [{ state: opt.initialState == null ? null : clone(opt.initialState), gesture: true }],
    index: 0, queue: [], exited: false, inGesture: false, skipUngestured: !!opt.skipUngestured, errors: []
  };
  (opt.priorStates || []).forEach(s => { h.entries.splice(h.entries.length - 1, 0, { state: clone(s), gesture: true }); h.index++; });
  function clone(s){ return s == null ? null : JSON.parse(JSON.stringify(s)); }
  h.api = {
    get state(){ return h.entries[h.index].state; },
    get length(){ return h.entries.length; },
    pushState(state){
      h.entries = h.entries.slice(0, h.index + 1);
      h.entries.push({ state: clone(state), gesture: h.inGesture });
      h.index++;
    },
    replaceState(state){ h.entries[h.index] = { state: clone(state), gesture: h.entries[h.index].gesture }; },
    back(){ h.queue.push({ delta: -1, user: false }); },
    forward(){ h.queue.push({ delta: 1, user: false }); },
    go(n){ h.queue.push({ delta: Number(n) || 0, user: false }); }
  };
  h.userBack = () => h.queue.push({ delta: -1, user: true });
  h.userForward = () => h.queue.push({ delta: 1, user: true });
  /* One traversal. Returns the popstate event it should fire, or null. */
  h.step = () => {
    const t = h.queue.shift();
    if(!t || h.exited) return null;
    let target = h.index + t.delta;
    if(t.user && h.skipUngestured && t.delta < 0){
      while(target > 0 && !h.entries[target].gesture) target--;
    }
    if(target < 0){ h.exited = true; return null; }
    if(target >= h.entries.length || target === h.index) return null;
    h.index = target;
    return { state: h.entries[h.index].state };
  };
  return h;
}

function loadApp(opts){
  const o = opts || {};
  const src = readApp();
  let code = mainScript(src);

  if(o.appId){
    const before = code;
    code = code.replace(/(\bid:\s*)'[^']*'/, "$1'" + o.appId + "'");
    if(code === before) throw new Error('could not override APP_CONFIG.id');
  }
  if(o.appName){
    const before = code;
    code = code.replace(/(const APP_CONFIG = \{[\s\S]*?\bname:\s*)'[^']*'(,\s*shortName:\s*)'[^']*'/,
      "$1'" + o.appName + "'$2'" + o.appName + "'");
    if(code === before) throw new Error('could not override APP_CONFIG.name');
  }

  const dom = buildDom(src);
  const storage = makeLocalStorage(o.sharedStorage, o.failWrites);

  /* The app asks a first-run question, once, and that sheet is open on the
     stack from the moment boot finishes. Almost no contract is about
     onboarding, and every one of them would otherwise have to close it
     before it could assert on anything else. So the fixture is "a reader who
     has already answered", and the contracts that ARE about onboarding ask
     for a genuine first run with { firstRun: true }. */
  if(!o.firstRun){
    /* The prefix is read back out of the code being loaded, never written
       here: a harness that pinned the app's id would turn green into red the
       moment someone renamed the product. */
    const idMatch = code.match(/\bid:\s*'([^']*)'/);
    const appId = o.appId || (idMatch ? idMatch[1] : null);
    if(appId){ try{ storage.setItem(appId + '.ui.onboarded', '1'); }catch(e){} }
  }
  const errors = [];
  const logs = [];
  const timers = { count: 0, live: 0 };
  const hist = makeHistory(o.history);

  const sandbox = {
    console: {
      log: (...a) => logs.push(a.join(' ')),
      warn: (...a) => logs.push(a.join(' ')),
      error: (...a) => errors.push(a.map(String).join(' '))
    },
    document: dom.document,
    navigator: { serviceWorker: { register: () => Promise.resolve() }, vibrate: () => true },
    location: { protocol: 'https:', origin: 'https://example.github.io', href: '', reload(){} },
    history: hist.api,
    setTimeout: (fn, ms) => { timers.count++; timers.live++; const t = setTimeout(() => { timers.live--; fn(); }, ms); return t; },
    clearTimeout: (t) => { clearTimeout(t); },
    setInterval, clearInterval,
    requestAnimationFrame: f => f(),
    Blob: class { constructor(p){ this.parts = p; } },
    URL: Object.assign(function(u){ return { origin: 'https://example.github.io', href: u }; },
                       { createObjectURL: () => 'blob:x', revokeObjectURL(){} }),
    FileReader: class {
      readAsText(file){ this.result = file && file._text || ''; if(this.onload) this.onload(); }
    },
    Math, JSON, Date, Object, Array, String, Number, Boolean, RegExp, Error,
    parseInt, parseFloat, isNaN, isFinite, Promise, Set, Map, Symbol,
    __errors: errors, __logs: logs, __timers: timers
  };
  sandbox.window = {
    localStorage: storage,
    scrollY: 0, pageYOffset: 0,
    scrollTo(arg){ sandbox.window.scrollY = (arg && arg.top) || 0; },
    addEventListener(type, fn){ (sandbox.window._listeners[type] = sandbox.window._listeners[type] || []).push(fn); },
    removeEventListener(){},
    _listeners: {},
    dispatch(type, ev){ (sandbox.window._listeners[type] || []).forEach(f => { try{ f(ev || {}); }catch(e){} }); },
    matchMedia: () => ({ matches: false, addEventListener(){}, removeEventListener(){} }),
    MutationObserver: undefined
  };
  sandbox.globalThis = sandbox;
  sandbox.localStorage = storage;

  /* Minimal MutationObserver: registered like the real one, but fired on
     demand by a test through ctx.__flush(), so contracts drive the engine
     deterministically instead of racing a real observer. */
  const observers = [];
  sandbox.MutationObserver = class {
    constructor(cb){ this.cb = cb; observers.push(this); }
    observe(){}
    disconnect(){ const i = observers.indexOf(this); if(i > -1) observers.splice(i, 1); }
    takeRecords(){ return []; }
  };
  sandbox.window.MutationObserver = sandbox.MutationObserver;

  /* Top-level `let`/`const` in a VM context create LEXICAL bindings that are
     not attached to globalThis (unlike function declarations). A direct eval
     appended to the same scope can still see them, so each is bridged to a
     live accessor property — reads and writes hit the real binding. */
  const bootstrap = '\n;(function(){var __N=' + JSON.stringify(BRIDGE) + ';' +
    '__N.forEach(function(n){try{' +
    'eval(n);' +
    'Object.defineProperty(globalThis,n,{configurable:true,' +
    'get:function(){return eval(n);},' +
    'set:function(v){try{eval(n+"=v");}catch(e){}}});' +
    '}catch(e){}});})();';

  vm.createContext(sandbox);
  vm.runInContext(code + bootstrap, sandbox, { filename: 'app.js' });

  sandbox.__observers = observers;
  sandbox.__flush = () => observers.forEach(o => { try{ o.cb([]); }catch(e){} });
  sandbox.__storage = storage;
  sandbox.__history = hist;
  /* Let queued traversals run the way a browser runs them: microtasks and the
     overlay observer first, then one traversal and its popstate, repeated
     until nothing is queued. A popstate handler that throws is recorded, not
     swallowed. */
  sandbox.__settleHistory = async function(){
    for(let i = 0; i < 100; i++){
      sandbox.__flush();
      for(let k = 0; k < 10; k++) await Promise.resolve();
      sandbox.__flush();
      if(!hist.queue.length) break;
      hist.inGesture = false;
      const ev = hist.step();
      if(!ev) continue;
      (sandbox.window._listeners.popstate || []).forEach(f => {
        try{ f(ev); }catch(e){ hist.errors.push(String(e && e.stack || e)); }
      });
    }
    sandbox.__flush();
  };

  /* Clicking a stub element runs its onclick in the app's own context. */
  dom.setOnclickEvaluator(expr => vm.runInContext(expr, sandbox));

  return { ctx: sandbox, dom, storage, errors, logs, timers, src };
}

function settle(ms){ return new Promise(r => setTimeout(r, ms === undefined ? 30 : ms)); }

/* =========================================================
   SERVICE WORKER HARNESS
   ---------------------------------------------------------
   sw.js, actually executed, against a fake Cache Storage and a
   network the test writes itself.

   WHY THIS EXISTS
   The service worker was covered by regexes over its own source:
   "does the text contain fetch(req).catch(...)". That proves a
   shape and not a behaviour, so it passed while the shell cached
   whatever a bad deploy returned, and it could not have noticed a
   launch that waits for a network that never answers. Both of
   those are the failures the worker exists to prevent, and both
   are only visible by running it.

   THE CLOCK IS FAKE ON PURPOSE
   The shell's network timeout is measured in seconds. A test that
   waited them out would be slow and flaky; instead setTimeout is
   recorded and the test fires it, so the timeout is asserted by
   its declared length and by what happens when it expires.
   ========================================================= */
function makeResponse(opts){
  const o = opts || {};
  const status = o.status === undefined ? 200 : o.status;
  return {
    body: o.body === undefined ? 'body:' + status : o.body,
    status,
    ok: status >= 200 && status < 300,
    type: o.type || 'basic',
    clone(){ return makeResponse({ status, body: this.body, type: this.type }); }
  };
}

function loadSW(){
  const caches = new Map();          /* cache name -> Map(url -> response) */
  const timers = [];
  const handlers = {};
  let claimed = false, skipped = false;
  /* The network, as the test chooses to define it. Default: everything 200s. */
  let network = url => Promise.resolve(makeResponse({ body: 'net:' + url }));

  const cacheFor = name => {
    if(!caches.has(name)) caches.set(name, new Map());
    return caches.get(name);
  };
  /* The real Cache API keys on the resolved request URL, so './index.html'
     stored during precache is found by caches.match('./index.html') later.
     Without this the offline fallback silently misses and the worker looks
     broken when it is the harness that is. */
  const SCOPE = 'https://example.test/';
  const keyOf = req => {
    const raw = String(req && req.url !== undefined ? req.url : req);
    try{ return new URL(raw, SCOPE).href; }catch(e){ return raw; }
  };

  const wrap = name => ({
    addAll: list => Promise.all(list.map(u => network(keyOf(u)).then(res => {
      if(!res || !res.ok) throw new Error('precache failed: ' + u);
      cacheFor(name).set(keyOf(u), res);
    }))),
    put: (req, res) => { cacheFor(name).set(keyOf(req), res); return Promise.resolve(); },
    match: req => Promise.resolve(cacheFor(name).get(keyOf(req)))
  });

  const sandbox = {
    URL, Promise, Object, Array, String, Error, JSON, console,
    setTimeout: (fn, ms) => { timers.push({ fn, ms, cleared: false }); return timers.length - 1; },
    clearTimeout: id => { if(timers[id]) timers[id].cleared = true; },
    location: { origin: 'https://example.test' },
    fetch: req => network(keyOf(req)),
    caches: {
      open: name => Promise.resolve(wrap(name)),
      keys: () => Promise.resolve([...caches.keys()]),
      delete: name => Promise.resolve(caches.delete(name)),
      /* The real one searches every cache, newest first. */
      match: req => {
        for(const store of caches.values()){
          const hit = store.get(keyOf(req));
          if(hit) return Promise.resolve(hit);
        }
        return Promise.resolve(undefined);
      }
    }
  };
  sandbox.self = {
    addEventListener: (name, fn) => { handlers[name] = fn; },
    skipWaiting: () => { skipped = true; },
    clients: { claim: () => { claimed = true; return Promise.resolve(); } }
  };

  const ctx = vm.createContext(sandbox);
  vm.runInContext(readSW(), ctx, { filename: 'sw.js' });

  const fire = (name, extra) => {
    let waited = null, answered = null;
    const event = Object.assign({
      waitUntil: p => { waited = p; },
      respondWith: p => { answered = p; }
    }, extra);
    if(handlers[name]) handlers[name](event);
    return { waited, answered };
  };

  return {
    ctx,
    /* A top-level `const` lives in the script's lexical scope and never
       becomes a property of the sandbox, so it is read back by evaluating it. */
    cacheName: vm.runInContext('CACHE_NAME', ctx),
    get caches(){ return caches; },
    get timers(){ return timers; },
    get claimed(){ return claimed; },
    get skipped(){ return skipped; },
    res: makeResponse,
    /* Define the network for the next request. `fn(url)` returns a response,
       a rejected promise, or a promise the test resolves later. */
    serve(fn){ network = fn; return this; },
    /* Put a response in a cache without going through the worker. */
    seed(name, url, res){ cacheFor(name).set(keyOf(url), res || makeResponse({ body: 'cached:' + url })); return this; },
    cached(name, url){ return cacheFor(name).get(keyOf(url)); },
    contents(name){ return cacheFor(name); },
    install(){ return Promise.resolve(fire('install').waited); },
    activate(){ return Promise.resolve(fire('activate').waited); },
    /* One GET through the fetch handler. `answered` is null when the worker
       declined to handle it, which means the browser would go to the network
       on its own. */
    request(url, method){
      const req = { url, method: method || 'GET' };
      return fire('fetch', { request: req }).answered;
    },
    /* Expire the pending timeout the way the clock would. */
    expire(){
      const live = timers.filter(t => !t.cleared);
      live.forEach(t => { t.cleared = true; t.fn(); });
      return live.length;
    },
    /* Let queued microtasks run. */
    async drain(n){
      for(let i = 0; i < (n || 20); i++) await Promise.resolve();
    },
    /* Read a response without ever awaiting a promise that may not settle.
       The clock here is fake, so once microtasks are drained a response that
       has not arrived is never going to; it comes back as {pending:true} and
       the assertion fails with a readable reason. A bare `await` on the same
       promise would instead leave the event loop empty, which Node exits as a
       success — see the completion guard in test/run.js. */
    async answer(p){
      if(!p) return null;
      let settled = false, value = null;
      p.then(v => { settled = true; value = v; },
             e => { settled = true; value = { error: String(e && e.message || e) }; });
      for(let i = 0; i < 200 && !settled; i++) await Promise.resolve();
      return settled ? value : { pending: true };
    }
  };
}

module.exports = {
  ROOT, APP_PATH, SW_PATH, MANIFEST_PATH, PKG_PATH,
  readApp, readSW, readManifest, readPkg,
  scriptBlocks, mainScript, styleBlock, bodyBlock,
  loadApp, loadSW, settle, mulberry32, makeLocalStorage, makeHistory, BRIDGE
};
