// Real-browser check of the per-page blocked count and the first-run welcome page.   npm run e2e:count
//
// The truth it compares against: every request Chrome itself reports as blocked by the extension
// (net::ERR_BLOCKED_BY_CLIENT). The icon count and the popup numbers must equal that, so allow rules
// (list exceptions) cannot be inflating them.
//
// Chrome only lets getMatchedRules answer for a tab when the popup is opened by clicking the toolbar icon
// (activeTab). A script cannot click the toolbar icon, so:
//   part 1 loads a temporary COPY that also has "declarativeNetRequestFeedback" (which allows the same call without
//          the click) to prove the split and the popup text;
//   part 2 loads the real, unchanged manifest and proves the total from the icon still works, and that the popup
//          falls back to showing the total only when Chrome refuses the split.
// What this does NOT prove: the real click on the icon granting activeTab. Check that by hand (see docs/TESTING.md).
// Playwright is found as in e2e.mjs.
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { mkdtempSync, cpSync, readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath, pathToFileURL } from 'node:url';

const project = fileURLToPath(new URL('../', import.meta.url));
async function loadPlaywright() {
  const candidates = ['playwright'];
  if (process.env.PLAYWRIGHT_DIR) candidates.push(pathToFileURL(path.join(process.env.PLAYWRIGHT_DIR, 'index.mjs')).href);
  for (const c of candidates) {
    try { return await import(c); } catch { /* try the next one */ }
  }
  console.error('Playwright was not found. See the comment at the top of scripts/e2e.mjs.');
  process.exit(2);
}

const work = mkdtempSync(path.join(os.tmpdir(), 'mad-count-'));
const makeCopy = (name, feedback) => {
  const dir = path.join(work, name);
  for (const item of ['manifest.json', 'rules', 'src', 'icons']) cpSync(path.join(project, item), path.join(dir, item), { recursive: true });
  if (feedback) {
    const m = JSON.parse(readFileSync(path.join(dir, 'manifest.json'), 'utf8'));
    m.permissions.push('declarativeNetRequestFeedback');
    writeFileSync(path.join(dir, 'manifest.json'), JSON.stringify(m, null, 2));
  }
  return dir;
};

let serial = 0;
const server = http.createServer((req, res) => {
  if (req.url.startsWith('/page')) {
    const u = (host, n) => Array.from({ length: n }, (_, i) => `<img src="https://${host}/p${++serial}-${i}.gif" width="1" height="1">`).join('');
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' });
    // 3 ad requests (default rules), 2 list requests, 1 tracker (Strict list), 1 request covered by a list EXCEPTION (allow rule)
    return res.end(`<!doctype html><meta charset="utf-8"><title>count</title>${u('doubleclick.net', 3)}${u('123-stream.org', 2)}${u('3p-geo.yahoo.com', 1)}${u('ads-api.twitter.com', 1)}<p>hello</p>`);
  }
  res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
  res.end('<!doctype html><title>plain</title><p>plain page</p>');
});
await new Promise((r) => server.listen(0, '127.0.0.1', r));
const port = server.address().port;
const { chromium } = await loadPlaywright();

let passed = 0;
let failed = 0;
const check = (name, ok, detail = '') => {
  if (ok) passed++; else failed++;
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${ok ? '' : detail ? `  (${detail})` : ''}`);
};

async function session(dir, label, body) {
  const context = await chromium.launchPersistentContext(path.join(work, `profile-${label}`), {
    headless: false,
    executablePath: process.env.CHROME_PATH || undefined,
    args: ['--headless=new', '--no-sandbox', '--no-proxy-server', `--disable-extensions-except=${dir}`, `--load-extension=${dir}`,
      '--host-resolver-rules=MAP *.test 127.0.0.1']
  });
  try {
    let [worker] = context.serviceWorkers();
    worker ??= await context.waitForEvent('serviceworker');
    const extId = new URL(worker.url()).host;
    await new Promise((r) => setTimeout(r, 2000)); // let the first-install setup finish applying the rules
    await body(context, worker, extId);
  } finally {
    await context.close();
  }
}

// Opens the test page and returns the truth: how many requests Chrome says were blocked by the extension.
async function loadCounted(context, host = 'news.test') {
  const page = await context.newPage();
  let blocked = 0;
  page.on('requestfailed', (r) => { if ((r.failure()?.errorText ?? '').includes('BLOCKED_BY_CLIENT')) blocked++; });
  await page.goto(`http://${host}:${port}/page`, { waitUntil: 'load' });
  await page.waitForTimeout(600);
  await page.bringToFront();
  return { page, blocked: () => blocked };
}

const activeTabId = (worker) => worker.evaluate(async () => (await chrome.tabs.query({ active: true, currentWindow: true }))[0].id);
const badge = (worker, tabId) => worker.evaluate((id) => chrome.action.getBadgeText({ tabId: id }), tabId);

// A popup page that believes the given tab is the active one (a script cannot click the toolbar icon).
async function openPopup(context, extId, tabId, url) {
  const popup = await context.newPage();
  await popup.addInitScript(([id, u]) => {
    const real = chrome.tabs.query.bind(chrome.tabs);
    chrome.tabs.query = async (q) => (q && q.active ? [{ id, url: u }] : real(q));
  }, [tabId, url]);
  const errors = [];
  popup.on('pageerror', (e) => errors.push(String(e)));
  await popup.goto(`chrome-extension://${extId}/src/popup/popup.html`);
  await popup.waitForTimeout(800);
  return { popup, errors };
}
const text = (page, sel) => page.evaluate((s) => document.querySelector(s)?.textContent ?? null, sel);
const hidden = (page, sel) => page.evaluate((s) => document.querySelector(s).hidden, sel);

console.log('-- Part 1: copy with declarativeNetRequestFeedback (split and popup text) --');
await session(makeCopy('feedback', true), 'fb', async (context, worker, extId) => {
  const control = await context.newPage();
  await control.goto(`chrome-extension://${extId}/src/options/options.html`);
  const send = (m) => control.evaluate(async (x) => chrome.runtime.sendMessage(x), m);
  await context.pages()[0]?.bringToFront();

  for (const level of ['balanced', 'strict']) {
    await send({ type: 'setLevel', value: level });
    const { page, blocked } = await loadCounted(context);
    const tabId = await activeTabId(worker);
    const icon = await badge(worker, tabId);
    check(`${level}: some requests were really blocked by Chrome`, blocked() >= 5, String(blocked()));
    check(`${level}: icon count equals the requests Chrome blocked (allow rules not counted)`, icon === String(blocked()), `icon=${icon} blocked=${blocked()}`);
    const { popup, errors } = await openPopup(context, extId, tabId, `http://news.test:${port}/page`);
    check(`${level}: popup has no script errors`, errors.length === 0, errors.join('; '));
    check(`${level}: popup shows the count section`, (await hidden(popup, '#counts')) === false);
    const total = Number((await text(popup, '#countTotal')).replace(/,/g, ''));
    const ads = Number(await text(popup, '#countAds'));
    const trackers = Number(await text(popup, '#countTrackers'));
    const popups = Number(await text(popup, '#countPopups'));
    check(`${level}: popup total equals what Chrome blocked`, total === blocked(), `popup=${total} blocked=${blocked()}`);
    check(`${level}: split adds up to the total`, ads + trackers + popups === total, `${ads}+${trackers}+${popups} vs ${total}`);
    check(`${level}: split is shown`, (await hidden(popup, '#countSplit')) === false);
    if (level === 'balanced') check('balanced: ads counted, no tracker-list hits', ads >= 5 && trackers === 0, `ads=${ads} trackers=${trackers}`);
    else check('strict: the tracker request is counted as a tracker', trackers >= 1, `trackers=${trackers}`);
    check(`${level}: note says these are requests, not ads you would have seen`, /not ads you would have seen/.test(await text(popup, '#countNote')));
    await popup.close();

    // Navigation resets the count.
    await page.goto(`http://news.test:${port}/plain`, { waitUntil: 'load' });
    await page.waitForTimeout(400);
    check(`${level}: count resets on a page with nothing to block`, (await badge(worker, tabId)) === '', `icon="${await badge(worker, tabId)}"`);
    await page.close();
  }

  // Paused site: no section at all.
  await send({ type: 'setSiteMode', host: 'news.test', mode: 'paused' });
  const { page } = await loadCounted(context);
  const tabId = await activeTabId(worker);
  const { popup } = await openPopup(context, extId, tabId, `http://news.test:${port}/page`);
  check('paused site: the popup shows no count', (await hidden(popup, '#counts')) === true);
  await popup.close();
  await page.close();
  await send({ type: 'setSiteMode', host: 'news.test', mode: 'default' });
  await send({ type: 'setEnabled', value: false });
  const off = await loadCounted(context);
  check('MAD Blocker off: nothing blocked and icon empty', off.blocked() === 0 && (await badge(worker, await activeTabId(worker))) === '');
  await off.page.close();
  await send({ type: 'setEnabled', value: true });
});

console.log('-- Part 2: the real manifest (no feedback permission) --');
await session(makeCopy('real', false), 'real', async (context, worker, extId) => {
  const control = await context.newPage();
  await control.goto(`chrome-extension://${extId}/src/options/options.html`);
  const { page, blocked } = await loadCounted(context);
  const tabId = await activeTabId(worker);
  // Without the feedback permission, reading the icon text from code gives Chrome's placeholder, not a number.
  // The visible icon still shows the count (Chrome renders it), but the popup cannot read it, so it never tries to show it.
  const raw = await badge(worker, tabId);
  check('real manifest: blocking works and the icon text is Chrome\'s count placeholder (not readable as a number)', blocked() >= 5 && raw === '<<declarativeNetRequestActionCount>>', `raw=${raw} blocked=${blocked()}`);
  const { popup, errors } = await openPopup(context, extId, tabId, `http://news.test:${port}/page`);
  check('real manifest: popup has no script errors', errors.length === 0, errors.join('; '));
  const refused = await popup.evaluate(async (id) => {
    try { await chrome.declarativeNetRequest.getMatchedRules({ tabId: id }); return 'allowed'; } catch (e) { return String(e.message || e); }
  }, tabId);
  console.log(`      (Chrome's answer to getMatchedRules here: ${refused})`);
  if (refused === 'allowed') {
    check('real manifest: split answered', (await hidden(popup, '#countSplit')) === false);
  } else {
    check('real manifest: when Chrome refuses, the popup shows no numbers and says where the count is', (await hidden(popup, '#countSplit')) === true && (await hidden(popup, '#countLine')) === true && /toolbar icon/.test(await text(popup, '#countNote')), `note=${await text(popup, '#countNote')}`);
    check('real manifest: nothing invented (no total shown)', (await hidden(popup, '#counts')) === false);
  }
  await popup.close();
  await page.close();
  await control.close();
});

server.close();
console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed === 0 ? 0 : 1);
