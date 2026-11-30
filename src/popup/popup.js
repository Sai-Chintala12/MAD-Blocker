// Toolbar popup. Uses textContent only (never innerHTML) and talks to the
// service worker through validated messages.
import { findSiteEntry, getSitePolicy } from '../shared/popup-policy.js';
import { normalizeHost } from '../shared/settings.js';
import { needsPopupPermission } from '../shared/popups.js';
import { requestPopupPermission } from '../shared/permissions.js';
import { formatCount } from '../shared/blocked-count.js';
import { readTotal, readSplit } from './counts.js';

const $ = (id) => document.getElementById(id);
let settings = null;
let popupControl = 'needs-permission';
let lists = { state: 'none', message: '' };

const LEVEL_NOTES = {
  light: 'Fewest rules and the least chance of breaking a site.',
  balanced: 'Ad rules plus extra pattern rules. A good default.',
  strict: 'Everything in Balanced, plus tracker rules and pop-under blocking on every site. May break more sites. Pause a site if one misbehaves.'
};
let host = null;
let tabId = null;

async function send(message) {
  const response = await chrome.runtime.sendMessage(message);
  if (!response || !response.ok) throw new Error((response && response.error) || 'Request failed');
  settings = response.settings;
  popupControl = response.popupControl;
  if (response.lists && typeof response.lists.message === 'string') lists = response.lists;
  return settings;
}

async function getActiveTab() {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (!tab || !tab.url) return { host: null, tabId: null };
  try {
    const url = new URL(tab.url);
    if (url.protocol !== 'http:' && url.protocol !== 'https:') return { host: null, tabId: null };
    return { host: normalizeHost(url.hostname), tabId: typeof tab.id === 'number' ? tab.id : null };
  } catch {
    return { host: null, tabId: null };
  }
}

// On YouTube, shows real numbers from the page: ad breaks handled, or a warning if it gave up.
async function showYoutubeStatus() {
  const note = $('ytNote');
  note.hidden = true;
  note.classList.remove('error');
  const onYoutube = host === 'youtube.com' || (host !== null && host.endsWith('.youtube.com'));
  if (!onYoutube || tabId === null || !settings.enabled || getSitePolicy(settings, host).filtering === false) return;

  if (!settings.features.youtubeSkip) {
    note.textContent = 'YouTube ad skipping is switched off (settings page, Protections).';
    note.hidden = false;
    return;
  }
  try {
    const status = await chrome.tabs.sendMessage(tabId, { type: 'ytStatus' });
    if (!status || status.ok !== true) return;
    if (status.gaveUp) {
      note.textContent = 'Ad skipping paused on this page because playback looked stuck. If videos will not play, pause MAD Blocker on this site or switch off YouTube ad skipping in the settings page.';
      note.classList.add('error');
    } else if (status.gentle === true) {
      note.textContent = `Gentle YouTube mode: ads play muted and Skip is clicked when offered. Ad breaks handled on this page: ${Number.isInteger(status.adBreaks) ? status.adBreaks : 0}`;
    } else {
      note.textContent = `Ad breaks skipped on this page: ${Number.isInteger(status.adBreaks) ? status.adBreaks : 0}`;
    }
    note.hidden = false;
  } catch {
    // The page has no YouTube script running (not loaded yet). Show nothing.
  }
}

// Per-page count: real numbers from Chrome (see shared/blocked-count.js), or nothing.
async function showCounts() {
  const box = $('counts');
  box.hidden = true;
  const policy = host === null ? null : getSitePolicy(settings, host);
  if (host === null || tabId === null || !settings.enabled || policy.filtering === false) return;
  const [total, split] = await Promise.all([readTotal(tabId), readSplit(tabId)]);
  const splitShown = split !== null;
  const totalShown = splitShown || total !== null;
  $('countLine').hidden = !totalShown;
  $('countSplit').hidden = !splitShown;
  if (!totalShown) {
    // Chrome would not tell the popup the number (it needs the click on the toolbar icon). Say so, never guess.
    $('countNote').textContent = 'Chrome shows the number of blocked requests on the toolbar icon. Open this popup by clicking the icon to see the details here.';
    box.hidden = false;
    return;
  }
  const number = splitShown ? split.total : total.count;
  $('countTotal').textContent = formatCount(number) + (!splitShown && total.atLeast ? '+' : '');
  if (splitShown) {
    $('countAds').textContent = formatCount(split.ads);
    $('countTrackers').textContent = formatCount(split.trackers);
    $('countPopups').textContent = formatCount(split.popups);
  }
  const extra = splitShown && split.links > 0 ? ` ${formatCount(split.links)} tracking link(s) cleaned.` : '';
  $('countNote').textContent = (splitShown
    ? 'Web requests blocked since this page loaded, not ads you would have seen.'
    : 'Web requests blocked since this page loaded (the split by type is not available here).') + extra;
  box.hidden = false;
}

function showStatus(text, isError = false) {
  const el = $('status');
  el.textContent = text;
  el.classList.toggle('error', isError);
}

function describe(entry) {
  if (!settings.enabled) return 'MAD Blocker is off everywhere.';
  const parts = [];
  if (entry && entry.host !== host) {
    parts.push(`This setting comes from ${entry.host} and covers its subdomains.`);
  }
  const mode = entry ? entry.mode : 'default';
  if (mode === 'paused') parts.push('Paused here. Reload the page to apply.');
  if (mode === 'allow-popups') parts.push('Pop-ups from this site are allowed. Ads are still blocked.');
  if (mode === 'aggressive') parts.push("Chrome's pop-up blocker is kept on here, with extra pop-under rules. Pop-ups from your own clicks still open.");
  if (needsPopupPermission(mode) && popupControl !== 'ready') {
    parts.push(popupControl === 'needs-permission'
      ? 'Not active yet: pop-up permission was not granted.'
      : 'Not active yet: reload the extension in chrome://extensions.');
  }
  return parts.join(' ');
}

function renderLevel() {
  const select = $('level');
  select.value = settings.level;
  select.disabled = !settings.enabled;
  $('levelNote').textContent = LEVEL_NOTES[settings.level] || '';
  const note = $('listNote');
  note.textContent = settings.enabled ? lists.message : '';
  note.hidden = note.textContent === '';
  note.classList.toggle('error', lists.state === 'partial' || lists.state === 'none-fit');
}

// The picker needs a normal web page where MAD Blocker is on and not paused.
function renderPicker() {
  const canPick = host !== null && tabId !== null && settings.enabled && getSitePolicy(settings, host).filtering !== false;
  $('pick').disabled = !canPick;
  $('pickNote').textContent = canPick
    ? 'Click an ad or box on the page and MAD Blocker hides it on this site. Undo it in the website settings page.'
    : 'Open a website where MAD Blocker is on (and not paused) to use this.';
}

function render() {
  $('enabled').checked = settings.enabled;
  renderLevel();
  for (const radio of document.querySelectorAll('input[name="placeholder"]')) {
    radio.checked = radio.value === settings.placeholder;
  }

  const select = $('siteMode');
  const note = $('modeNote');

  renderPicker();

  if (!host) {
    $('host').textContent = 'MAD Blocker does not run on this page.';
    select.disabled = true;
    select.value = 'default';
    note.textContent = '';
    $('summary').textContent = settings.enabled ? 'Active' : 'Off';
    return;
  }

  const entry = findSiteEntry(settings, host);
  const policy = getSitePolicy(settings, host);
  $('host').textContent = host;
  select.disabled = !settings.enabled;
  select.value = entry ? entry.mode : 'default';
  note.textContent = describe(entry);

  if (!settings.enabled) $('summary').textContent = 'Off';
  else if (policy.reason === 'paused') $('summary').textContent = 'Paused on this site';
  else $('summary').textContent = 'Active on this site';
}

async function run(action) {
  try {
    await action();
    showStatus('');
  } catch (err) {
    showStatus(err instanceof Error ? err.message : 'Something went wrong', true);
  }
  render();
}

async function init() {
  ({ host, tabId } = await getActiveTab());
  await send({ type: 'getSettings' });
  render();
  await showYoutubeStatus();
  await showCounts();

  $('enabled').addEventListener('change', (e) =>
    run(() => send({ type: 'setEnabled', value: e.target.checked })));

  for (const radio of document.querySelectorAll('input[name="placeholder"]')) {
    radio.addEventListener('change', (e) =>
      run(() => send({ type: 'setPlaceholder', value: e.target.value })));
  }

  $('level').addEventListener('change', (e) => {
    const value = e.target.value; // read before awaiting
    run(() => send({ type: 'setLevel', value }));
  });

  $('siteMode').addEventListener('change', async (e) => {
    // (the YouTube note is refreshed after the change below)
    const mode = e.target.value;
    const entry = findSiteEntry(settings, host);
    const target = entry ? entry.host : host; // edit the rule that actually applies

    // Must be the first await in this handler so Chrome still sees the user's click.
    if (needsPopupPermission(mode)) {
      const granted = await requestPopupPermission();
      if (!granted) {
        showStatus('Pop-up control needs permission, so nothing was changed.', true);
        render();
        return;
      }
    }
    await run(() => send({ type: 'setSiteMode', host: target, mode }));
    await showYoutubeStatus();
  });

  $('pick').addEventListener('click', async () => {
    try {
      await chrome.tabs.sendMessage(tabId, { type: 'startPicker' });
      window.close(); // the picker panel appears on the page
    } catch {
      showStatus('Could not start on this page. Reload the page and try again.', true);
    }
  });

  $('openOptions').addEventListener('click', () => chrome.runtime.openOptionsPage());
}

init().catch((err) => showStatus(err instanceof Error ? err.message : 'Could not load settings', true));
