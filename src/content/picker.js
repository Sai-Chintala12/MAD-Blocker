// MAD Blocker element picker: "click an ad to hide it".
//
// It does NOTHING until the toolbar popup asks for it (a message from this extension). Then it shows
// a small panel, outlines the element under the mouse, lets you choose how wide the rule is, and sends
// ONE message to the service worker to save it as a normal custom hide rule for this site.
//
// Safety:
//  - starts only on a message from this extension (sender.id), never from the page
//  - ignores clicks and keys that the page generated itself (event.isTrusted)
//  - its panel lives in a CLOSED shadow root, so page scripts cannot read or click it
//  - the panel uses textContent and constructed stylesheets only (no innerHTML, no inline style text),
//    so it works on pages with a strict Content-Security-Policy
//  - it only ever PROPOSES a selector built from stable class names, ids and attribute values of a
//    restricted shape. The service worker checks it again with the strict safety rules, so a refused
//    selector simply shows an error; nothing is saved
//  - no network requests, nothing is stored here, nothing is read from the page except the element
//    you chose (its tag, id, classes and a few attributes) and how many elements a rule would match
(() => {
  'use strict';
  const isTop = typeof window === 'undefined' || window === window.top;
  const api = typeof chrome !== 'undefined' ? chrome : null;
  if (!isTop || !api || !api.runtime || !api.runtime.onMessage) return;

  const MAX_MATCHES = 30; // a rule that would hide more than this is not offered
  const MAX_CANDIDATES = 5;
  const MAX_QUERIES = 80; // keeps suggesting fast on huge pages
  const MAX_OUTLINES = 30;

  // ---------- Suggesting a selector (pure: works on any object shaped like a DOM element) ----------

  const UNSTABLE_PREFIX = /^(css|sc|jsx|svelte|emotion|styled)[-_][A-Za-z0-9]{4,}$/i;
  const AD_WORD = /(^|[-_])(ad|ads|advert|advertisement|banner|sponsor|sponsored|promo|promoted)([-_]|$)/i;
  const SAFE_NAME = /^[A-Za-z_][A-Za-z0-9_-]{1,47}$/;
  const SAFE_VALUE = /^[A-Za-z0-9_\-. :/%]{3,60}$/;
  const SAFE_DATA_ATTRIBUTE = /^data-[a-z0-9-]{2,40}$/;
  const PLAIN_ATTRIBUTES = ['title', 'aria-label', 'alt', 'name'];

  const unstable = (name) =>
    /\d{4,}/.test(name) || UNSTABLE_PREFIX.test(name) || /^(?=.*\d)(?=.*[A-Za-z])[A-Za-z0-9]{8,}$/.test(name);
  const markerFree = (text) => !/data-mad|mad-blocker/i.test(text);
  const goodName = (name) => typeof name === 'string' && SAFE_NAME.test(name) && !unstable(name) && markerFree(name);
  const goodValue = (value) => typeof value === 'string' && SAFE_VALUE.test(value) && markerFree(value);

  const tagOf = (node) => String(node.tagName || '').toLowerCase();
  const classesOf = (node) => {
    const list = Array.from(node.classList || []).filter(goodName);
    return [...list.filter((c) => AD_WORD.test(c)), ...list.filter((c) => !AD_WORD.test(c))];
  };
  const attributesOf = (node) => Array.from(node.attributes || [])
    .filter((a) => a && typeof a.name === 'string')
    .map((a) => ({ name: a.name.toLowerCase(), value: a.value }));

  // "div-gpt-ad-1234567-0" -> "div-gpt-ad": the part before the first long run of digits
  function stablePrefix(value) {
    const m = /\d{3,}/.exec(value);
    if (!m) return null;
    const prefix = value.slice(0, m.index).replace(/[-_ :]+$/, '');
    return prefix.length >= 4 && goodValue(prefix) ? prefix : null;
  }

  function hostOfAddress(text) {
    try {
      const host = new URL(text, 'https://placeholder.invalid/').hostname;
      return host !== 'placeholder.invalid' && /^[a-z0-9.-]{3,60}$/i.test(host) && host.includes('.') ? host.toLowerCase() : null;
    } catch {
      return null;
    }
  }

  /** Selectors that name just this one element, best first. */
  function simpleSelectors(node) {
    const out = [];
    const tag = tagOf(node);
    if (!/^[a-z][a-z0-9-]*$/.test(tag)) return out;
    if (goodName(node.id)) out.push(`#${node.id}`);
    const attrs = attributesOf(node);
    const id = attrs.find((a) => a.name === 'id');
    if (id && !goodName(id.value)) {
      const prefix = stablePrefix(id.value);
      if (prefix) out.push(`${tag}[id^="${prefix}"]`);
    }
    const classes = classesOf(node);
    for (const c of classes.slice(0, 3)) out.push(`${tag}.${c}`);
    if (classes.length >= 2) out.push(`${tag}.${classes[0]}.${classes[1]}`);
    for (const a of attrs) {
      if (PLAIN_ATTRIBUTES.includes(a.name) || (SAFE_DATA_ATTRIBUTE.test(a.name) && markerFree(a.name))) {
        if (goodValue(a.value)) out.push(`${tag}[${a.name}="${a.value}"]`);
      }
    }
    for (const a of attrs) {
      if ((a.name === 'src' || a.name === 'href') && ['iframe', 'img', 'a', 'embed', 'object'].includes(tag)) {
        const host = hostOfAddress(a.value);
        if (host) out.push(`${tag}[${a.name}*="${host}"]`);
      }
    }
    if (/^[a-z][a-z0-9]*-[a-z0-9-]*$/.test(tag)) out.push(tag); // custom element such as amp-ad
    return [...new Set(out)];
  }

  // A short, stable name for a parent, used only to narrow a rule: #id or tag.class
  function ancestorSelector(node) {
    const tag = tagOf(node);
    if (!/^[a-z][a-z0-9-]*$/.test(tag) || tag === 'html' || tag === 'body') return null;
    if (goodName(node.id)) return `#${node.id}`;
    const classes = classesOf(node);
    return classes.length > 0 ? `${tag}.${classes[0]}` : null;
  }

  /**
   * Proposes up to MAX_CANDIDATES selectors for `el`, most specific first.
   * `query(selector)` must return { count, hasTarget }: how many elements match on the page and
   * whether `el` is one of them. A selector is kept only if it matches el and at most MAX_MATCHES.
   */
  function suggestSelectors(el, query) {
    if (!el || typeof el !== 'object') return [];
    const tag = tagOf(el);
    if (tag === 'html' || tag === 'body') return [];
    const found = [];
    let queries = 0;
    const consider = (selector) => {
      if (selector.length > 200 || found.some((f) => f.selector === selector) || queries >= MAX_QUERIES) return;
      queries++;
      let result;
      try {
        result = query(selector);
      } catch {
        return;
      }
      if (result && result.hasTarget === true && result.count >= 1 && result.count <= MAX_MATCHES) {
        found.push({ selector, count: result.count, order: found.length });
      }
    };

    const own = simpleSelectors(el);
    for (const s of own) consider(s);

    let up = el.parentElement;
    for (let depth = 1; depth <= 4 && up && found.length < MAX_CANDIDATES; depth++, up = up.parentElement) {
      const parent = ancestorSelector(up);
      if (!parent) continue;
      for (const s of own.slice(0, 4)) {
        consider(`${parent} ${s}`);
        if (depth === 1) consider(`${parent} > ${s}`);
      }
    }
    return found.sort((a, b) => a.count - b.count || a.order - b.order).slice(0, MAX_CANDIDATES).map((f) => f.selector);
  }

  // ---------- The picker itself ----------

  let active = null; // the running picker, or null

  function start() {
    if (active) return;
    const doc = document;
    const el = (tag, className, text) => {
      const n = doc.createElement(tag);
      if (className) n.className = className;
      if (text !== undefined) n.textContent = text;
      return n;
    };

    const host = doc.createElement('mad-blocker-picker');
    for (const [k, v] of [['all', 'initial'], ['display', 'block'], ['position', 'fixed'], ['inset', '0'], ['z-index', '2147483647'], ['pointer-events', 'none']]) {
      host.style.setProperty(k, v, 'important');
    }
    const shadow = host.attachShadow({ mode: 'closed' });
    const sheet = new CSSStyleSheet();
    sheet.replaceSync(`
      .box { position: fixed; box-sizing: border-box; pointer-events: none; border: 2px solid #1f6feb; background: rgba(31,111,235,.16); border-radius: 2px; }
      .box.extra { border-style: dashed; border-color: #b7791f; background: rgba(250,204,21,.18); }
      .box.hover { border-color: #16a34a; background: rgba(22,163,74,.14); }
      .panel { position: fixed; top: 12px; right: 12px; width: 300px; box-sizing: border-box; padding: 12px; pointer-events: auto;
               background: #fff; color: #111; font: 13px/1.4 system-ui, -apple-system, 'Segoe UI', sans-serif;
               border: 1px solid #c8d1dc; border-radius: 10px; box-shadow: 0 6px 24px rgba(0,0,0,.28); }
      .panel h2 { margin: 0 0 6px; font-size: 14px; }
      .panel p { margin: 0 0 8px; }
      .panel code { display: block; min-height: 18px; margin: 0 0 8px; padding: 4px 6px; background: #f1f5f9; border-radius: 6px; font: 12px ui-monospace, Consolas, monospace; word-break: break-all; }
      .row { display: flex; gap: 6px; margin-bottom: 6px; }
      button { flex: 1; padding: 6px 4px; font: inherit; color: #111; background: #fff; border: 1px solid #c8d1dc; border-radius: 8px; cursor: pointer; }
      button:hover:not(:disabled) { border-color: #1f6feb; }
      button:disabled { opacity: .45; cursor: default; }
      button.primary { color: #fff; background: #1f6feb; border-color: #1f6feb; }
      .hint { margin: 6px 0 0; color: #475569; font-size: 11.5px; }
      .error { color: #b42318; }
    `);
    shadow.adoptedStyleSheets = [sheet];
    const layer = el('div');
    const panel = el('div', 'panel');
    panel.setAttribute('role', 'dialog');
    panel.setAttribute('aria-label', 'MAD Blocker element picker');
    const message = el('p', '', 'Click the element you want to hide.');
    const selectorLine = el('code', '', '');
    const bigger = el('button', '', 'Bigger ▲');
    const smaller = el('button', '', 'Smaller ▼');
    const another = el('button', '', 'Other rule');
    const hide = el('button', 'primary', 'Hide it');
    const cancel = el('button', '', 'Cancel');
    for (const b of [bigger, smaller, another, hide, cancel]) b.type = 'button';
    const row1 = el('div', 'row');
    row1.append(bigger, smaller, another);
    const row2 = el('div', 'row');
    row2.append(hide, cancel);
    panel.append(el('h2', '', 'MAD Blocker: hide an element'), message, selectorLine, row1, row2,
      el('p', 'hint', 'Keys: ↑ bigger, ↓ smaller, Enter hide, Esc cancel. You can undo a rule in the website settings page.'));
    shadow.append(layer, panel);

    let hover = null;
    let target = null;
    let trail = [];
    let candidates = [];
    let index = 0;
    let matches = [];
    let frame = 0;
    let saving = false;
    let closeTimer = 0;

    const say = (text, isError = false) => {
      message.textContent = text;
      message.className = isError ? 'error' : '';
    };
    const list = (selector) => {
      try {
        return Array.from(doc.querySelectorAll(selector)).filter((n) => n !== host).slice(0, 100);
      } catch {
        return [];
      }
    };
    const query = (selector) => {
      const found = list(selector);
      return { count: found.length, hasTarget: target !== null && found.includes(target) };
    };
    const pickable = (node) => {
      let n = node;
      while (n && n.nodeType !== 1) n = n.parentNode;
      if (!n || n === host || n === doc.documentElement || n === doc.body) return null;
      return n;
    };
    const fromPanel = (event) => event.target === host || (typeof event.composedPath === 'function' && event.composedPath().includes(host));

    function draw() {
      frame = 0;
      layer.replaceChildren();
      const add = (node, cls) => {
        const r = node.getBoundingClientRect();
        if (r.width < 1 || r.height < 1) return;
        const box = el('div', `box ${cls}`);
        box.style.left = `${r.left}px`;
        box.style.top = `${r.top}px`;
        box.style.width = `${r.width}px`;
        box.style.height = `${r.height}px`;
        layer.append(box);
      };
      if (target === null && hover !== null) add(hover, 'hover');
      for (const m of matches.slice(0, MAX_OUTLINES)) add(m, m === target ? '' : 'extra');
    }
    const redraw = () => {
      if (frame === 0) frame = requestAnimationFrame(draw);
    };

    function refreshSelection() {
      const selector = candidates[index] || null;
      matches = selector ? list(selector) : target ? [target] : [];
      selectorLine.textContent = selector || '';
      if (!selector) {
        say('No safe rule can be made for this element. Try Bigger or Smaller, or click another element.', true);
      } else {
        const r = target.getBoundingClientRect();
        const big = r.width * r.height > 0.6 * window.innerWidth * window.innerHeight;
        const n = matches.length;
        say((big ? 'Careful: this covers much of the page. ' : '') +
          (n === 1 ? 'This rule hides 1 element.' : `This rule hides ${n} elements on this page (dashed boxes show the others).`));
      }
      hide.disabled = !selector || saving;
      another.disabled = candidates.length < 2;
      bigger.disabled = target === null || pickable(target.parentElement) === null;
      smaller.disabled = trail.length === 0;
      redraw();
    }
    function chooseTarget(node) {
      target = node;
      candidates = suggestSelectors(node, query);
      index = 0;
      refreshSelection();
    }
    function goBigger() {
      const parent = target && pickable(target.parentElement);
      if (!parent) return;
      trail.push(target);
      chooseTarget(parent);
    }
    function goSmaller() {
      const child = trail.pop();
      if (child) chooseTarget(child);
    }
    function nextRule() {
      if (candidates.length < 2) return;
      index = (index + 1) % candidates.length;
      refreshSelection();
    }

    async function save() {
      const selector = candidates[index];
      if (!selector || saving) return;
      saving = true;
      hide.disabled = true;
      say('Saving…');
      try {
        const response = await api.runtime.sendMessage({ type: 'pickerAdd', selector });
        if (response && response.ok === true) {
          say('Done. The element is hidden on this site. Undo it in the website settings page.');
          closeTimer = setTimeout(close, 2200);
          return;
        }
        say((response && typeof response.error === 'string' && response.error) || 'MAD Blocker refused that rule.', true);
      } catch {
        say('Could not save. Reload the page and try again.', true);
      }
      saving = false;
      hide.disabled = false;
    }

    function close() {
      clearTimeout(closeTimer);
      if (frame !== 0) cancelAnimationFrame(frame);
      for (const [type, fn, capture] of listeners) window.removeEventListener(type, fn, capture);
      host.remove();
      active = null;
    }

    // Page events are blocked while picking, so clicking a link or button does not trigger it.
    const stop = (e) => {
      e.preventDefault();
      e.stopImmediatePropagation();
    };
    const listeners = [
      ['mousemove', (e) => {
        if (!e.isTrusted || fromPanel(e) || target !== null) return;
        const node = pickable(e.target);
        if (node !== hover) {
          hover = node;
          redraw();
        }
      }, true],
      ['click', (e) => {
        if (!e.isTrusted || fromPanel(e)) return;
        stop(e);
        const node = pickable(e.target);
        if (node) {
          trail = [];
          chooseTarget(node);
        }
      }, true],
      ['keydown', (e) => {
        if (!e.isTrusted) return;
        const handled = { Escape: close, Enter: save, ArrowUp: goBigger, ArrowDown: goSmaller }[e.key];
        if (handled) {
          stop(e);
          handled();
        }
      }, true],
      ['scroll', redraw, true],
      ['resize', redraw, true]
    ];
    for (const type of ['mousedown', 'mouseup', 'pointerdown', 'pointerup', 'dblclick', 'auxclick', 'contextmenu', 'touchstart', 'touchend']) {
      listeners.push([type, (e) => {
        if (e.isTrusted && !fromPanel(e)) stop(e);
      }, true]);
    }
    for (const [type, fn, capture] of listeners) window.addEventListener(type, fn, capture);

    bigger.addEventListener('click', goBigger);
    smaller.addEventListener('click', goSmaller);
    another.addEventListener('click', nextRule);
    hide.addEventListener('click', save);
    cancel.addEventListener('click', close);
    hide.disabled = true;
    bigger.disabled = true;
    smaller.disabled = true;
    another.disabled = true;

    doc.documentElement.append(host);
    active = { close };
  }

  api.runtime.onMessage.addListener((message, sender) => {
    if (sender.id !== api.runtime.id || message === null || typeof message !== 'object' || message.type !== 'startPicker') return false;
    start();
    return false;
  });

  // Test hook: only exists when a test defines this variable before loading the script.
  if (typeof __MAD_PICKER_TEST__ !== 'undefined') __MAD_PICKER_TEST__.suggestSelectors = suggestSelectors;
})();
