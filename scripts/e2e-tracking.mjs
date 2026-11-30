// Real-browser check of "Clean tracking links". Run with:  npm run e2e:tracking
//
// Chrome only shows its website-access prompt to a human, so part 1 loads a temporary COPY of the extension
// in which the optional host access is already granted. Part 2 loads the real, unchanged manifest and
// proves that, WITHOUT that access, switching the setting on does nothing. Nothing in the project is changed.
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

const work = mkdtempSync(path.join(os.tmpdir(), 'mad-track-'));
const makeCopy = (name, grantHosts) => {
  const dir = path.join(work, name);
  for (const item of ['manifest.json', 'rules', 'src', 'icons']) cpSync(path.join(project, item), path.join(dir, item), { recursive: true });
  if (grantHosts) {
    const m = JSON.parse(readFileSync(path.join(dir, 'manifest.json'), 'utf8'));
    m.host_permissions = m.optional_host_permissions;
    delete m.optional_host_permissions;
    writeFileSync(path.join(dir, 'manifest.json'), JSON.stringify(m, null, 2));
  }
  return dir;
};
const granted = makeCopy('granted', true);
const plain = makeCopy('plain', false);

const hits = []; // what the server really received: "METHOD /path?query"
const server = http.createServer((req, res) => {
  hits.push(`${req.method} ${req.url}`);
  if (req.url.startsWith('/img')) {
    res.writeHead(200, { 'content-type': 'image/gif' });
    return res.end(Buffer.from('R0lGODlhAQABAAAAACw=', 'base64'));
  }
  if (req.url.startsWith('/favicon')) { res.writeHead(404); return res.end(); }
  res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' });
  res.end(`<!doctype html><meta charset="utf-8"><title>t</title>
<a id="link" href="/clicked?utm_campaign=c&keep=1&gclid=g">a tracked link</a>
<form id="f" method="post" action="/post?utm_source=zz&keep=2"><input name="a" value="1"></form>
<img src="/img.gif?utm_source=pixel&keep=3">`);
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

async function launch(dir) {
  const context = await chromium.launchPersistentContext(path.join(work, `profile-${path.basename(dir)}`), {
    headless: false,
    executablePath: process.env.CHROME_PATH || undefined,
    args: [
      '--headless=new', '--no-sandbox', '--no-proxy-server',
      `--disable-extensions-except=${dir}`, `--load-extension=${dir}`,
      '--host-resolver-rules=MAP *.test 127.0.0.1'
    ]
  });
  let [worker] = context.serviceWorkers();
  worker ??= await context.waitForEvent('serviceworker');
  const extId = new URL(worker.url()).host;
  const control = await context.newPage();
  await control.goto(`chrome-extension://${extId}/src/options/options.html`);
  const send = (m) => control.evaluate(async (msg) => chrome.runtime.sendMessage(msg), m);
  const page = await context.newPage();
  // Where a navigation to this path ends up (with the port removed, so lines are easy to read).
  const go = async (host, p) => {
    await page.goto(`http://${host}:${port}${p}`).catch(() => {});
    return page.url().replace(`:${port}`, '');
  };
  return { context, control, send, page, go };
}

try {
  // ---------------- Part 1: with website access ----------------
  let t = await launch(granted);
  const { send, page, go, control } = t;
  let state = await send({ type: 'getSettings' });
  check('access: Chrome reports website access as ready', state.trackingControl === 'ready', JSON.stringify(state.trackingControl));
  check('default: the protection is OFF', state.settings.features.trackingParams === false);
  check('default: links are left alone', (await go('news.test', '/a?utm_source=x&keep=1')) === 'http://news.test/a?utm_source=x&keep=1');

  hits.length = 0; // from here on, only requests made while the protection is ON
  await send({ type: 'setFeature', name: 'trackingParams', value: true });
  await page.waitForTimeout(300);
  check('on: tracking tags are removed and the rest is kept', (await go('news.test', '/a?utm_source=x&keep=1&fbclid=abc')) === 'http://news.test/a?keep=1');
  check('on: the website never received the tracking tags, only the clean address', hits.includes('GET /a?keep=1') && !hits.some((h) => h.startsWith('GET /a?') && /utm_source|fbclid/.test(h)), hits.join(' | '));
  check('on: only tracking tags in the address leaves a clean address', (await go('news.test', '/b?gclid=1')) === 'http://news.test/b');
  check('on: tags in the middle of the query', (await go('news.test', '/c?keep=1&utm_medium=m&x=2')) === 'http://news.test/c?keep=1&x=2');
  check('on: several different tags at once', (await go('news.test', '/d?utm_source=a&utm_medium=b&utm_campaign=c&msclkid=m&_hsenc=h')) === 'http://news.test/d');
  check('on: the #fragment is kept', (await go('news.test', '/e?utm_source=1#section')) === 'http://news.test/e#section');
  check('on: ordinary parameters are never touched', (await go('news.test', '/f?ref=home&id=7&q=ads&token=abc&next=%2Fa&si=1')) === 'http://news.test/f?ref=home&id=7&q=ads&token=abc&next=%2Fa&si=1');
  check('on: a tag name inside the path is left alone (no redirect loop)', (await go('news.test', '/utm_source=1/g?keep=1')) === 'http://news.test/utm_source=1/g?keep=1');
  check('on: a tag name inside the #fragment is left alone', (await go('news.test', '/h?keep=1#x?utm_source=1')) === 'http://news.test/h?keep=1#x?utm_source=1');
  check('on: an address without parameters is left alone', (await go('news.test', '/i')) === 'http://news.test/i');

  await go('news.test', '/links');
  await page.click('#link');
  await page.waitForLoadState();
  check('on: a tracked link you click is cleaned', page.url().replace(`:${port}`, '') === 'http://news.test/clicked?keep=1', page.url());

  hits.length = 0;
  await go('news.test', '/links');
  await page.waitForTimeout(300);
  check('on: images and other page parts are not changed', hits.some((h) => h.startsWith('GET /img.gif?utm_source=pixel')), hits.join(' | '));
  hits.length = 0;
  await page.evaluate(() => document.getElementById('f').submit());
  await page.waitForTimeout(500);
  check('on: a submitted form (POST) is never rewritten', hits.includes('POST /post?utm_source=zz&keep=2'), hits.join(' | '));

  await send({ type: 'setSiteMode', host: 'news.test', mode: 'paused' });
  await page.waitForTimeout(300);
  check('paused site: left completely alone', (await go('news.test', '/p?utm_source=x&keep=1')) === 'http://news.test/p?utm_source=x&keep=1');
  check('paused site: other websites are still cleaned', (await go('other.test', '/p?utm_source=x&keep=1')) === 'http://other.test/p?keep=1');
  await send({ type: 'removeSite', host: 'news.test' });
  await page.waitForTimeout(300);
  check('un-paused: cleaned again', (await go('news.test', '/p?utm_source=x&keep=1')) === 'http://news.test/p?keep=1');

  await send({ type: 'setEnabled', value: false });
  await page.waitForTimeout(300);
  check('MAD Blocker switched off: links are left alone', (await go('news.test', '/q?utm_source=x')) === 'http://news.test/q?utm_source=x');
  await send({ type: 'setEnabled', value: true });
  await page.waitForTimeout(300);

  await send({ type: 'setFeature', name: 'trackingParams', value: false });
  await page.waitForTimeout(300);
  check('switched off again: links are left alone', (await go('news.test', '/r?utm_source=x')) === 'http://news.test/r?utm_source=x');

  await control.reload();
  const box = control.locator('input[data-feature="trackingParams"]');
  check('settings page: the box is unticked when off', (await box.isChecked()) === false);
  check('settings page: no warning while access is granted', await control.locator('#trackingNotice').isHidden());
  await t.context.close();

  // ---------------- Part 2: the real manifest, no website access ----------------
  hits.length = 0;
  t = await launch(plain);
  state = await t.send({ type: 'getSettings' });
  check('no access: Chrome reports that access is still needed', state.trackingControl === 'needs-permission', JSON.stringify(state.trackingControl));
  await t.send({ type: 'setFeature', name: 'trackingParams', value: true }); // set directly, skipping the permission prompt
  await t.page.waitForTimeout(300);
  check('no access: switching it on changes nothing', (await t.go('news.test', '/z?utm_source=x&keep=1')) === 'http://news.test/z?utm_source=x&keep=1');
  await t.control.reload();
  check('no access: the settings page explains why it is not working', await t.control.locator('#trackingNotice').isVisible());
  check('no access: the real manifest grants no website access at install',
    (await t.control.evaluate(() => chrome.runtime.getManifest().host_permissions)) === undefined);
  await t.context.close();
} catch (err) {
  console.error(err);
  failed++;
} finally {
  server.close();
}

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed === 0 ? 0 : 1);
