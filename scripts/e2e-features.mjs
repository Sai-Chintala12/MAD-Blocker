// Real-browser checks for: auto-reject cookie banners, and the two privacy switches (cross-site cookies, WebRTC).
//   npm run e2e:features
//
// Cookie banners: local mock pages that copy the markup of common consent tools. They prove the logic (what is
// clicked, what is never clicked, timing, pausing, the switch). They do NOT prove that a particular real website's
// banner still has those names today, because sites change them. Check a few real sites by hand (docs/TESTING.md).
//
// Privacy switches: Chrome shows its permission prompt only to a human, so the part that changes the real Chrome
// settings runs on a temporary COPY in which the "privacy" permission is already granted. The real, unchanged
// manifest is used to prove the permission is declared as OPTIONAL and is refused without a click.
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

const work = mkdtempSync(path.join(os.tmpdir(), 'mad-feat-'));
const makeCopy = (name, grantPrivacy) => {
  const dir = path.join(work, name);
  for (const item of ['manifest.json', 'rules', 'src', 'icons']) cpSync(path.join(project, item), path.join(dir, item), { recursive: true });
  if (grantPrivacy) {
    const m = JSON.parse(readFileSync(path.join(dir, 'manifest.json'), 'utf8'));
    m.permissions.push('privacy');
    writeFileSync(path.join(dir, 'manifest.json'), JSON.stringify(m, null, 2));
  }
  return dir;
};

// Every mock page counts clicks per button in window.__clicks.
const counter = `<script>window.__clicks={};document.addEventListener('click',e=>{const b=e.target.closest('button,a');if(b){const k=b.id||b.textContent.trim();window.__clicks[k]=(window.__clicks[k]||0)+1;}},true);</script>`;
const PAGES = {
  '/onetrust': `<div id="onetrust-banner-sdk"><p>We use cookies.</p><button id="onetrust-accept-btn-handler">Accept All</button><button id="onetrust-reject-all-handler">Reject All</button></div>`,
  '/didomi': `<div id="didomi-host"><button id="didomi-notice-agree-button">Agree and close</button><button id="didomi-notice-disagree-button">Disagree and close</button></div>`,
  '/generic': `<div class="site-cookie-notice"><p>This site uses cookies to improve your experience.</p><button>Accept</button><button>Only necessary</button><button>Settings</button></div>`,
  '/late': `<script>setTimeout(()=>{document.body.insertAdjacentHTML('beforeend','<div id="cookie-bar"><p>Cookies!</p><button>Accept</button><button>Reject all</button></div>')},1500)</script>`,
  '/toolate': `<script>setTimeout(()=>{document.body.insertAdjacentHTML('beforeend','<div id="cookie-bar"><p>Cookies!</p><button>Reject all</button></div>')},14000)</script>`,
  '/acceptonly': `<div id="cookie-bar"><p>We use cookies.</p><button>Accept all</button><button>Manage preferences</button></div>`,
  '/decoy': `<div role="dialog"><p>You have been invited to a meeting.</p><button>Accept</button><button>Decline</button></div>`,
  '/decoy2': `<div class="newsletter-box"><p>Subscribe to our newsletter</p><button>Reject all</button></div>`,
  '/iframe': `<iframe srcdoc="<div id='cookie-bar'><p>cookies</p><button id='onetrust-reject-all-handler' onclick='parent.postMessage(1,&quot;*&quot;)'>Reject All</button></div>"></iframe>`,
  '/disabled': `<div id="cookie-bar"><p>cookies</p><button disabled>Reject all</button></div>`
};
const server = http.createServer((req, res) => {
  const url = new URL(req.url, 'http://x');
  res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' });
  const body = PAGES[url.pathname];
  res.end(`<!doctype html><meta charset="utf-8"><title>${url.pathname}</title>${counter}<body><p>page</p>${body ?? ''}`);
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
    await new Promise((r) => setTimeout(r, 1500));
    const control = await context.newPage();
    await control.goto(`chrome-extension://${extId}/src/options/options.html`);
    const send = (m) => control.evaluate(async (x) => chrome.runtime.sendMessage(x), m);
    await body({ context, worker, extId, control, send });
  } finally {
    await context.close();
  }
}

console.log('-- Auto-reject cookie banners --');
await session(makeCopy('real', false), 'real', async ({ context, send }) => {
  const visit = async (route, wait = 2500, host = 'shop.test') => {
    const page = await context.newPage();
    await page.goto(`http://${host}:${port}${route}`, { waitUntil: 'load' });
    await page.waitForTimeout(wait);
    const clicks = await page.evaluate(() => window.__clicks);
    await page.close();
    return clicks;
  };

  // Off by default: nothing is clicked.
  check('off by default: the banner is left alone', Object.keys(await visit('/onetrust')).length === 0);

  await send({ type: 'setFeature', name: 'cookieReject', value: true });
  let c = await visit('/onetrust');
  check('known consent tool: Reject is clicked exactly once and Accept never', c['onetrust-reject-all-handler'] === 1 && !c['onetrust-accept-btn-handler'], JSON.stringify(c));
  c = await visit('/didomi');
  check('"disagree" button is clicked, "agree" never', c['didomi-notice-disagree-button'] === 1 && !c['didomi-notice-agree-button'], JSON.stringify(c));
  c = await visit('/generic');
  check('unknown banner: "Only necessary" is clicked; Accept and Settings never', c['Only necessary'] === 1 && !c['Accept'] && !c['Settings'], JSON.stringify(c));
  c = await visit('/late', 3500);
  check('a banner that appears 1.5 s later is still handled', c['Reject all'] === 1 && !c['Accept'], JSON.stringify(c));
  c = await visit('/acceptonly');
  check('only an Accept button: nothing is clicked', Object.keys(c).length === 0, JSON.stringify(c));
  c = await visit('/decoy');
  check('a non-cookie dialog with "Decline" is NOT clicked', Object.keys(c).length === 0, JSON.stringify(c));
  c = await visit('/decoy2');
  check('a "Reject all" button outside any cookie box is NOT clicked', Object.keys(c).length === 0, JSON.stringify(c));
  c = await visit('/disabled');
  check('a disabled button is not clicked', Object.keys(c).length === 0, JSON.stringify(c));
  const framePage = await context.newPage();
  const messages = [];
  await framePage.exposeBinding('__got', () => messages.push(1));
  await framePage.addInitScript(() => window.addEventListener('message', () => window.__got()));
  await framePage.goto(`http://shop.test:${port}/iframe`, { waitUntil: 'load' });
  await framePage.waitForTimeout(2500);
  check('banners inside iframes are not touched (top page only)', messages.length === 0);
  await framePage.close();
  check('page where the banner appears after 14 s (watch window is 12 s): not clicked', Object.keys(await (async () => {
    const page = await context.newPage();
    await page.goto(`http://shop.test:${port}/toolate`, { waitUntil: 'load' });
    await page.waitForTimeout(15500);
    const out = await page.evaluate(() => window.__clicks);
    await page.close();
    return out;
  })()).length === 0);

  // Pause and master switch
  await send({ type: 'setSiteMode', host: 'shop.test', mode: 'paused' });
  check('paused site: nothing is clicked', Object.keys(await visit('/onetrust')).length === 0);
  await send({ type: 'setSiteMode', host: 'shop.test', mode: 'default' });
  check('after un-pausing it works again', (await visit('/onetrust'))['onetrust-reject-all-handler'] === 1);
  await send({ type: 'setEnabled', value: false });
  check('MAD Blocker off: nothing is clicked', Object.keys(await visit('/onetrust')).length === 0);
  await send({ type: 'setEnabled', value: true });
  await send({ type: 'setFeature', name: 'cookieReject', value: false });
  check('switched off again: nothing is clicked', Object.keys(await visit('/onetrust')).length === 0);
});

console.log('-- Privacy switches: the real manifest --');
await session(makeCopy('real2', false), 'real2', async ({ worker, control }) => {
  // (Asking for the permission from a script would open Chrome's real prompt and wait for a human, so it is not done here.)
  const m = await control.evaluate(() => chrome.runtime.getManifest());
  check("'privacy' is declared OPTIONAL and is not in the install-time permissions", (m.optional_permissions ?? []).includes('privacy') && !(m.permissions ?? []).includes('privacy'), JSON.stringify([m.permissions, m.optional_permissions]));
  const has = await worker.evaluate(() => chrome.permissions.contains({ permissions: ['privacy'] }));
  check("nothing is granted at install: 'privacy' is not held", has === false);
  const api = await worker.evaluate(() => typeof chrome.privacy);
  check('without the permission the privacy API is not available to the extension', api === 'undefined', api);
});

console.log('-- Privacy switches: copy with the permission granted --');
await session(makeCopy('priv', true), 'priv', async ({ worker, send }) => {
  const get = (which) => worker.evaluate(async (w) => {
    const s = w === 'cookies' ? chrome.privacy.websites.thirdPartyCookiesAllowed : chrome.privacy.network.webRTCIPHandlingPolicy;
    const d = await s.get({});
    return { value: d.value, level: d.levelOfControl };
  }, which);

  let cookies = await get('cookies');
  let rtc = await get('webrtc');
  check('before: Chrome defaults, nothing controlled by MAD Blocker', cookies.level !== 'controlled_by_this_extension' && rtc.level !== 'controlled_by_this_extension' && rtc.value === 'default', JSON.stringify({ cookies, rtc }));
  const baselineCookies = cookies.value;

  let r = await send({ type: 'setFeature', name: 'blockThirdPartyCookies', value: true });
  cookies = await get('cookies');
  rtc = await get('webrtc');
  check('cross-site cookies switch: Chrome now blocks third-party cookies, controlled by MAD Blocker', cookies.value === false && cookies.level === 'controlled_by_this_extension', JSON.stringify(cookies));
  check('cross-site cookies switch: WebRTC is untouched', rtc.level !== 'controlled_by_this_extension' && rtc.value === 'default', JSON.stringify(rtc));
  check('the worker reports the state to the settings page', r.privacyControl && r.privacyControl.permission === true && r.privacyControl.cookies === 'controlled_by_this_extension', JSON.stringify(r.privacyControl));

  await send({ type: 'setFeature', name: 'webrtcProtect', value: true });
  rtc = await get('webrtc');
  check('WebRTC switch: only public addresses are used (default_public_interface_only)', rtc.value === 'default_public_interface_only' && rtc.level === 'controlled_by_this_extension', JSON.stringify(rtc));

  await send({ type: 'setFeature', name: 'blockThirdPartyCookies', value: false });
  cookies = await get('cookies');
  check('switching cookies off hands the setting back to Chrome', cookies.level !== 'controlled_by_this_extension' && cookies.value === baselineCookies, JSON.stringify(cookies));
  rtc = await get('webrtc');
  check('...and leaves WebRTC as it was', rtc.value === 'default_public_interface_only');

  await send({ type: 'setFeature', name: 'blockThirdPartyCookies', value: true });
  await send({ type: 'setEnabled', value: false });
  cookies = await get('cookies');
  rtc = await get('webrtc');
  check('turning MAD Blocker off hands BOTH settings back', cookies.level !== 'controlled_by_this_extension' && rtc.level !== 'controlled_by_this_extension' && rtc.value === 'default', JSON.stringify({ cookies, rtc }));
  await send({ type: 'setEnabled', value: true });
  cookies = await get('cookies');
  check('turning it back on applies them again', cookies.value === false && cookies.level === 'controlled_by_this_extension');
  await send({ type: 'setFeature', name: 'blockThirdPartyCookies', value: false });
  await send({ type: 'setFeature', name: 'webrtcProtect', value: false });
  rtc = await get('webrtc');
  check('everything off: both are back to Chrome', rtc.level !== 'controlled_by_this_extension' && rtc.value === 'default');
});

server.close();
console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed === 0 ? 0 : 1);
