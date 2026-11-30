import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';
import { parsePickerRequest, PICKER_ADD } from '../src/shared/picker-request.js';
import { selectorProblem } from '../src/shared/selector.js';
import { addCustomSelector, validateSettings } from '../src/shared/settings.js';
import { SEED, rng } from './helpers/random-selectors.js';

const read = (p) => readFileSync(fileURLToPath(new URL(`../${p}`, import.meta.url)), 'utf8');
const pickerSource = read('src/content/picker.js');
const EXT = 'abcdefghijklmnopabcdefghijklmnop';

// ---------- the worker's gate ----------

const goodSender = { id: EXT, tab: { id: 3 }, frameId: 0, url: 'https://www.news.example.com/story?x=1' };
const goodMessage = { type: PICKER_ADD, selector: 'div.ad-box' };

test('a request from our own picker in a top frame is accepted; www is dropped from the site', () => {
  assert.deepEqual(parsePickerRequest(goodMessage, goodSender, EXT), { host: 'news.example.com', selector: 'div.ad-box' });
  assert.equal(parsePickerRequest(goodMessage, { ...goodSender, url: 'http://example.org/' }, EXT).host, 'example.org');
});

test('the site comes from the sender, never from the message', () => {
  const r = parsePickerRequest({ ...goodMessage, host: 'bank.example', url: 'https://bank.example/' }, goodSender, EXT);
  assert.equal(r.host, 'news.example.com');
  assert.deepEqual(Object.keys(r).sort(), ['host', 'selector']);
});

test('requests from anywhere else are refused', () => {
  const refused = [
    [goodMessage, { ...goodSender, id: 'someoneelse' }],                 // another extension
    [goodMessage, { ...goodSender, id: undefined }],                     // no id
    [goodMessage, { id: EXT, frameId: 0, url: 'chrome-extension://' + EXT + '/src/options/options.html' }], // our own page: no tab
    [goodMessage, { ...goodSender, frameId: 2 }],                        // an iframe
    [goodMessage, { ...goodSender, frameId: undefined }],
    [goodMessage, { ...goodSender, url: 'chrome://settings/' }],
    [goodMessage, { ...goodSender, url: 'file:///etc/passwd' }],
    [goodMessage, { ...goodSender, url: 'not a url' }],
    [goodMessage, { ...goodSender, url: undefined }],
    [{ type: 'addCustomSelector', host: 'a.com', selector: 'x' }, goodSender], // other request types do not get this path
    [{ ...goodMessage, selector: 5 }, goodSender],
    [{ ...goodMessage, selector: undefined }, goodSender],
    [null, goodSender], [undefined, goodSender], ['pickerAdd', goodSender], [goodMessage, null], [goodMessage, undefined]
  ];
  for (const [message, sender] of refused) assert.equal(parsePickerRequest(message, sender, EXT), null, JSON.stringify([message, sender]));
  assert.equal(parsePickerRequest(goodMessage, goodSender, ''), null);
  assert.equal(parsePickerRequest(goodMessage, goodSender, undefined), null);
});

test('whatever the picker sends still goes through the strict check before anything is saved', () => {
  const settings = validateSettings({});
  for (const bad of ['body', '*', '} body { display:none', 'div:not(.x)', '[data-mad] .x', '.a, .b', '']) {
    const r = parsePickerRequest({ type: PICKER_ADD, selector: bad }, goodSender, EXT);
    assert.throws(() => addCustomSelector(settings, r.host, r.selector), /not allowed/, bad);
  }
  const ok = parsePickerRequest(goodMessage, goodSender, EXT);
  assert.equal(addCustomSelector(settings, ok.host, ok.selector).custom.length, 1);
});

// ---------- suggesting selectors ----------

function loadPicker(extra = {}) {
  const hook = {};
  const listeners = [];
  const created = [];
  const sandbox = {
    URL, __MAD_PICKER_TEST__: hook,
    document: { createElement: (tag) => { created.push(tag); throw new Error('stop: UI is tested in the real browser'); } },
    chrome: { runtime: { id: EXT, onMessage: { addListener: (fn) => listeners.push(fn) } } },
    ...extra
  };
  vm.runInNewContext(pickerSource, sandbox);
  // The script runs in its own sandbox, so its arrays are a different "Array" than ours and
  // deepStrictEqual would call equal lists unequal. Copy the result into a normal array.
  const suggest = (el, query) => Array.from(hook.suggestSelectors(el, query));
  return { suggest, listeners, created };
}
const { suggest } = loadPicker();

const element = ({ tag = 'div', id = '', classes = [], attrs = {}, parent = null }) => ({
  tagName: tag.toUpperCase(), id, classList: classes, parentElement: parent,
  attributes: [...(id ? [{ name: 'id', value: id }] : []), ...Object.entries(attrs).map(([name, value]) => ({ name, value }))]
});
const any = () => ({ count: 1, hasTarget: true });
const strict = (s) => selectorProblem(s);

test('prefers an id, then ad-like classes; every suggestion passes the strict check', () => {
  assert.equal(suggest(element({ id: 'top-banner', classes: ['x-box'] }), any)[0], '#top-banner');
  const byClass = suggest(element({ classes: ['wrapper', 'ad-slot'] }), any);
  assert.equal(byClass[0], 'div.ad-slot', 'ad-like class comes first');
  for (const s of [...byClass, ...suggest(element({ id: 'top-banner' }), any)]) assert.equal(strict(s), null, s);
});

test('generated-looking class names and ids are not used', () => {
  const el = element({ id: 'a1b2c3d4e5', classes: ['css-1x2y3z', 'sc-abcdef', 'x9f8e7d6c5', 'item-123456', 'card'] });
  const out = suggest(el, any);
  assert.deepEqual(out, ['div.card']);
});

test('ids with a long number get a prefix rule, like div-gpt-ad-1234567-0', () => {
  const out = suggest(element({ id: 'div-gpt-ad-1234567-0' }), any);
  assert.ok(out.includes('div[id^="div-gpt-ad"]'), out.join(' | '));
  assert.ok(out.every((s) => strict(s) === null));
});

test('attributes: aria-label, title, data-*, and the host of an iframe address', () => {
  const out = suggest(element({ tag: 'iframe', attrs: { 'aria-label': 'Advertisement', 'data-ad-slot': 'top-1', src: 'https://ads.tracker.example/frame?id=9' } }), any);
  assert.ok(out.includes('iframe[aria-label="Advertisement"]'));
  assert.ok(out.includes('iframe[data-ad-slot="top-1"]'));
  assert.ok(out.includes('iframe[src*="ads.tracker.example"]'));
  assert.ok(out.every((s) => strict(s) === null), out.join(' | '));
});

test('custom elements are allowed, plain tags and html/body never are', () => {
  assert.deepEqual(suggest(element({ tag: 'amp-ad' }), any), ['amp-ad']);
  assert.deepEqual(suggest(element({ tag: 'div' }), any), []);
  assert.deepEqual(suggest(element({ tag: 'body', id: 'main-body' }), any), []);
  assert.deepEqual(suggest(element({ tag: 'html', id: 'root-html' }), any), []);
});

test('a parent narrows a rule that matches too much', () => {
  const side = element({ tag: 'aside', classes: ['sidebar'] });
  const el = element({ classes: ['slot'], parent: side });
  const query = (s) => (s.includes('aside.sidebar') ? { count: 1, hasTarget: true } : { count: 40, hasTarget: true });
  const out = suggest(el, query);
  assert.ok(out.length > 0 && out.every((s) => s.startsWith('aside.sidebar')), out.join(' | '));
  assert.ok(out.every((s) => strict(s) === null));
});

test('rules that miss the element or match more than 30 things are dropped; best (fewest) first', () => {
  const el = element({ id: 'one-thing', classes: ['ad-box', 'promo'] });
  assert.deepEqual(suggest(el, () => ({ count: 31, hasTarget: true })), []);
  assert.deepEqual(suggest(el, () => ({ count: 1, hasTarget: false })), []);
  assert.deepEqual(suggest(el, () => ({ count: 0, hasTarget: true })), []);
  const counts = { '#one-thing': 3, 'div.ad-box': 1, 'div.promo': 5 };
  const out = suggest(el, (s) => ({ count: counts[s] ?? 9, hasTarget: true }));
  assert.equal(out[0], 'div.ad-box');
  assert.ok(out.length <= 5);
});

test('never suggests anything that mentions MAD Blocker\'s own markers', () => {
  const el = element({ id: 'data-mad-box', classes: ['data-mad-ph', 'mad-blocker-x', 'fine'], attrs: { 'data-mad-host': 'x.com', 'data-mad': 'on', title: 'data-mad title', 'aria-label': 'ok label' } });
  const out = suggest(el, any);
  assert.ok(out.length > 0);
  for (const s of out) assert.ok(!/data-mad|mad-blocker/i.test(s), s);
});

test('a query that throws or a broken element never throws', () => {
  assert.deepEqual(suggest(element({ classes: ['ad-box'] }), () => { throw new Error('boom'); }), []);
  for (const v of [null, undefined, 5, 'x', {}, { tagName: 5 }, { tagName: 'DIV', classList: null, attributes: null }]) assert.doesNotThrow(() => suggest(v, any));
});

test('fuzz: hostile ids, classes and attribute values never produce a selector the strict check refuses', () => {
  const random = rng(SEED);
  const pieces = ['ad', 'box', '"]', '{', '}', ';', 'url(x)', '/*', '*/', '\\', '<', '>', ',', ' ', '\n', ':not(', ')', 'data-mad', '[', ']', '*', '|', 'a1b2c3d4e5', '12345', 'banner', 'é', '\u0000', "'", '"', '--', '.', '#', 'x', 'y-z', 'sponsor', 'http://ads.example.com/x'];
  const text = () => Array.from({ length: Math.floor(random() * 6) }, () => pieces[Math.floor(random() * pieces.length)]).join(random() < 0.3 ? '-' : '');
  let checked = 0;
  for (let i = 0; i < 4000; i++) {
    const parent = random() < 0.5 ? element({ tag: 'section', id: text(), classes: [text(), text()] }) : null;
    const el = element({
      tag: ['div', 'iframe', 'img', 'a', 'amp-ad', 'x-y', 'span', 'DIV'][Math.floor(random() * 8)],
      id: text(), classes: [text(), text(), text()], parent,
      attrs: { title: text(), 'aria-label': text(), name: text(), alt: text(), 'data-slot': text(), 'data-mad-x': text(), src: text(), href: text(), onclick: text() }
    });
    for (const s of suggest(el, any)) {
      checked++;
      assert.equal(strict(s), null, `refused: ${JSON.stringify(s)} (${strict(s)})`);
      assert.ok(!/data-mad/i.test(s));
    }
  }
  assert.ok(checked > 500, `only ${checked} suggestions were checked`);
});

// ---------- the script itself ----------

test('the picker starts only when this extension asks for it', () => {
  const { listeners, created } = loadPicker();
  assert.equal(listeners.length, 1, 'one message listener, and no UI at load time');
  assert.equal(created.length, 0);
  const [listener] = listeners;
  for (const [message, sender] of [
    [{ type: 'startPicker' }, { id: 'other-extension' }],
    [{ type: 'startPicker' }, {}],
    [{ type: 'ytStatus' }, { id: EXT }],
    [{ type: 'pickerAdd', selector: '.x' }, { id: EXT }],
    [null, { id: EXT }], ['startPicker', { id: EXT }]
  ]) {
    assert.equal(listener(message, sender), false);
  }
  assert.equal(created.length, 0, 'nothing was built for a foreign or unrelated message');
  assert.throws(() => listener({ type: 'startPicker' }, { id: EXT }), /stop: UI/);
  assert.deepEqual(created, ['mad-blocker-picker'], 'a valid request builds the panel');
});

test('the picker does not run in frames', () => {
  const { listeners } = loadPicker({ window: { top: {} } });
  assert.equal(listeners.length, 0);
});

test('the picker source is network-silent, storage-free and uses no unsafe DOM or code features', () => {
  // Look at the code only: the header comment is allowed to say "no innerHTML".
  const code = pickerSource.replace(/^\s*\/\/.*$/gm, '');
  for (const bad of [/innerHTML|outerHTML|insertAdjacentHTML|document\.write/, /\beval\s*\(|new Function|setTimeout\s*\(\s*['"`]/, /\bfetch\s*\(|XMLHttpRequest|sendBeacon|WebSocket|importScripts|import\s*\(/,
    /localStorage|sessionStorage|indexedDB|document\.cookie|chrome\.storage/, /attachShadow\(\s*\{\s*mode:\s*'open'/]) {
    assert.doesNotMatch(code, bad, `picker.js must not match ${bad}`);
  }
  assert.match(pickerSource, /attachShadow\(\{ mode: 'closed' \}\)/);
  assert.equal((pickerSource.match(/runtime\.sendMessage\(/g) ?? []).length, 1, 'exactly one message to the worker');
  assert.match(pickerSource, /type: 'pickerAdd', selector/);
  assert.match(pickerSource, /isTrusted/, 'ignores events generated by the page');
});

test('manifest: the picker script is isolated-world, top frame only, on web pages, and adds no permission', () => {
  const manifest = JSON.parse(read('manifest.json'));
  const entries = manifest.content_scripts.filter((c) => (c.js ?? []).includes('src/content/picker.js'));
  assert.equal(entries.length, 1);
  assert.equal(entries[0].world, undefined, 'never the page world');
  assert.equal(entries[0].all_frames, false);
  // Measured with npm run perf: injecting at document_idle or document_end added about 40 ms to every
  // page load even though the script does nothing until asked; document_start adds about 7 ms.
  assert.equal(entries[0].run_at, 'document_start');
  assert.deepEqual(entries[0].js, ['src/content/picker.js']);
  assert.deepEqual(entries[0].matches, ['http://*/*', 'https://*/*']);
  assert.deepEqual(manifest.permissions, ['storage', 'declarativeNetRequest', 'activeTab']);
});

test('the worker routes picker requests through the gate and the shared validation', () => {
  const worker = read('src/background/service-worker.js');
  assert.match(worker, /parsePickerRequest\(message, sender, chrome\.runtime\.id\)/);
  assert.match(worker, /addCustomSelector\(s, pick\.host, pick\.selector\)/);
  assert.ok(worker.indexOf('parsePickerRequest(') < worker.indexOf('const ownPage'), 'the gate comes first');
});

test('the popup offers the picker only where it can work', () => {
  const popup = read('src/popup/popup.js');
  assert.match(popup, /type: 'startPicker'/);
  assert.match(popup, /settings\.enabled && getSitePolicy\(settings, host\)\.filtering !== false/);
  assert.match(read('src/popup/popup.html'), /id="pick"/);
});
