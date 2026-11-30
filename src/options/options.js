// Options page: manage per-site settings, export / import. textContent only.
import { MODES, MAX_IMPORT_BYTES, parseImport, summarizeSettings } from '../shared/settings.js';
import { needsPopupPermission } from '../shared/popups.js';
import {
  requestPopupPermission, requestTrackingPermission, removeTrackingPermission,
  requestPrivacyPermission, removePrivacyPermission
} from '../shared/permissions.js';
import { privacyProblem, PRIVACY_FEATURES } from '../shared/privacy.js';

const $ = (id) => document.getElementById(id);
const LABELS = {
  default: 'Default',
  'allow-popups': 'Allow pop-ups',
  aggressive: 'Block more aggressively',
  paused: 'Paused'
};
let settings = null;
let popupControl = 'needs-permission';
let trackingControl = 'needs-permission';
let privacyControl = { permission: false, cookies: null, webrtc: null };
let lists = { state: 'none', message: '' };

async function send(message) {
  const response = await chrome.runtime.sendMessage(message);
  if (!response || !response.ok) throw new Error((response && response.error) || 'Request failed');
  settings = response.settings;
  popupControl = response.popupControl;
  trackingControl = response.trackingControl;
  if (response.privacyControl) privacyControl = response.privacyControl;
  if (response.lists && typeof response.lists.message === 'string') lists = response.lists;
}

// Asks for the optional pop-up permission when a pop-up mode is chosen.
// Call it first in a click or change handler. Throws if the user says no.
async function ensurePermissionFor(mode) {
  if (!needsPopupPermission(mode)) return;
  if (!(await requestPopupPermission())) {
    throw new Error('Pop-up control needs permission, so nothing was changed.');
  }
}

function showStatus(text, isError = false) {
  const el = $('status');
  el.textContent = text;
  el.classList.toggle('error', isError);
}

function render() {
  const body = $('sites');
  body.replaceChildren();
  const sites = [...settings.sites].sort((a, b) => a.host.localeCompare(b.host));
  $('empty').hidden = sites.length > 0;

  const usesPopupModes = sites.some((s) => needsPopupPermission(s.mode));
  const notice = $('popupNotice');
  notice.hidden = !(usesPopupModes && popupControl !== 'ready');
  notice.textContent = popupControl === 'needs-permission'
    ? 'Some sites use pop-up settings that are not active yet, because the pop-up permission was not granted. Choose a pop-up setting again and allow the request.'
    : 'Some sites use pop-up settings that are not active yet. Reload the extension in chrome://extensions.';

  for (const site of sites) {
    const tr = document.createElement('tr');

    const hostCell = document.createElement('td');
    hostCell.className = 'host';
    hostCell.textContent = site.host;

    const modeCell = document.createElement('td');
    const select = document.createElement('select');
    select.setAttribute('aria-label', `Setting for ${site.host}`);
    for (const mode of MODES.filter((m) => m !== 'default')) {
      const option = document.createElement('option');
      option.value = mode;
      option.textContent = LABELS[mode];
      option.selected = mode === site.mode;
      select.append(option);
    }
    select.addEventListener('change', () => {
      const mode = select.value; // read before awaiting, keep the click gesture
      return run(async () => {
        await ensurePermissionFor(mode);
        await send({ type: 'setSiteMode', host: site.host, mode });
      });
    });
    modeCell.append(select);

    const actionCell = document.createElement('td');
    const remove = document.createElement('button');
    remove.type = 'button';
    remove.textContent = 'Remove';
    remove.setAttribute('aria-label', `Remove ${site.host}`);
    remove.addEventListener('click', () => run(() => send({ type: 'removeSite', host: site.host })));
    actionCell.append(remove);

    tr.append(hostCell, modeCell, actionCell);
    body.append(tr);
  }
  renderProtections();
  renderCustom();
}

function renderLevel() {
  $('level').value = settings.level;
  const note = $('listNotice');
  note.textContent = lists.message;
  note.hidden = lists.message === '';
}

function renderProtections() {
  renderLevel();
  for (const box of document.querySelectorAll('input[data-feature]')) {
    box.checked = settings.features[box.dataset.feature] === true; // the worker always sends every feature
  }
  const notice = $('trackingNotice');
  const waiting = settings.features.trackingParams === true && trackingControl !== 'ready';
  notice.hidden = !waiting;
  notice.textContent = waiting
    ? 'Clean tracking links is on, but Chrome has not been given website access, so it is not working yet. Switch it off and on again and allow the request.'
    : '';
  const problems = PRIVACY_FEATURES.map((f) => privacyProblem(f, settings, privacyControl)).filter(Boolean);
  const privacyNotice = $('privacyNotice');
  privacyNotice.hidden = problems.length === 0;
  privacyNotice.textContent = problems.join(' ');
}

function renderCustom() {
  const body = $('customRules');
  body.replaceChildren();
  const rules = [...settings.custom].sort((a, b) => a.host.localeCompare(b.host) || a.selector.localeCompare(b.selector));
  $('customEmpty').hidden = rules.length > 0;
  $('resetCustom').hidden = rules.length === 0;

  for (const rule of rules) {
    const tr = document.createElement('tr');
    const hostCell = document.createElement('td');
    hostCell.className = 'host';
    hostCell.textContent = rule.host;
    const selectorCell = document.createElement('td');
    selectorCell.className = 'selector';
    selectorCell.textContent = rule.selector;
    const actionCell = document.createElement('td');
    const remove = document.createElement('button');
    remove.type = 'button';
    remove.textContent = 'Remove';
    remove.setAttribute('aria-label', `Remove rule ${rule.selector} for ${rule.host}`);
    remove.addEventListener('click', () =>
      run(() => send({ type: 'removeCustomSelector', host: rule.host, selector: rule.selector })));
    actionCell.append(remove);
    tr.append(hostCell, selectorCell, actionCell);
    body.append(tr);
  }
}

async function run(action, okText = '') {
  try {
    await action();
    showStatus(okText);
  } catch (err) {
    showStatus(err instanceof Error ? err.message : 'Something went wrong', true);
  }
  render();
}

function exportSettings() {
  const blob = new Blob([JSON.stringify(settings, null, 2)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = 'mad-blocker-settings.json';
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

async function importFile(file) {
  if (!file) return;
  if (file.size > MAX_IMPORT_BYTES) throw new Error('File is too large');
  const text = await file.text();
  const parsed = parseImport(text);
  if (!parsed.ok) throw new Error(parsed.error);
  // Show what the file would do BEFORE applying it. A settings file from somebody else could pause
  // protection on a site or hide an element you need (for example a security warning).
  const question = 'This file will REPLACE all your current settings with the following:\n\n' +
    summarizeSettings(parsed.settings).join('\n') +
    '\n\nOnly continue if you trust the person who gave you this file.';
  if (!confirm(question)) throw new Error('Import cancelled. Nothing was changed.');
  await send({ type: 'importSettings', text });
}

async function init() {
  await send({ type: 'getSettings' });
  render();

  $('addForm').addEventListener('submit', (e) => {
    e.preventDefault();
    const host = $('newHost').value;
    const mode = $('newMode').value;
    run(async () => {
      await ensurePermissionFor(mode);
      await send({ type: 'setSiteMode', host, mode });
      $('newHost').value = '';
    }, 'Saved. Reload open tabs of that site for the change to apply.');
  });

  $('level').addEventListener('change', (e) => {
    const value = e.target.value; // read before awaiting
    run(() => send({ type: 'setLevel', value }), 'Saved. Reload open pages for it to apply.');
  });

  for (const box of document.querySelectorAll('input[data-feature]')) {
    box.addEventListener('change', () => {
      const name = box.dataset.feature;
      const value = box.checked; // read before awaiting, keep the click gesture
      run(async () => {
        // Cleaning links needs Chrome's optional website access. Ask first; if it is refused, change nothing.
        if (name === 'trackingParams' && value && !(await requestTrackingPermission())) {
          throw new Error('Clean tracking links needs website access, so nothing was changed.');
        }
        // The two privacy switches need Chrome's optional 'privacy' permission, asked for first, in the click.
        if (PRIVACY_FEATURES.includes(name) && value && !(await requestPrivacyPermission())) {
          throw new Error("This needs the 'privacy' permission, so nothing was changed.");
        }
        await send({ type: 'setFeature', name, value });
        if (name === 'trackingParams' && !value) await removeTrackingPermission();
        // Give the permission back only when BOTH privacy switches are off (the setting was handed back first).
        if (PRIVACY_FEATURES.includes(name) && !value && PRIVACY_FEATURES.every((f) => settings.features[f] !== true)) {
          await removePrivacyPermission();
        }
      }, 'Saved. Reload open pages for it to apply.');
    });
  }

  $('customForm').addEventListener('submit', (e) => {
    e.preventDefault();
    const host = $('customHost').value;
    const selector = $('customSelector').value;
    run(async () => {
      await send({ type: 'addCustomSelector', host, selector });
      $('customSelector').value = '';
    }, 'Rule added. It applies to open pages of that site right away.');
  });
  $('resetCustom').addEventListener('click', () => {
    if (confirm('Remove all custom rules?')) run(() => send({ type: 'resetCustom' }), 'All custom rules removed.');
  });

  $('export').addEventListener('click', exportSettings);
  $('importBtn').addEventListener('click', () => $('importFile').click());
  $('importFile').addEventListener('change', (e) => {
    const file = e.target.files[0];
    e.target.value = '';
    run(() => importFile(file), 'Imported.');
  });
  $('reset').addEventListener('click', () => {
    if (confirm('Remove all website settings?')) run(() => send({ type: 'resetSites' }), 'All sites removed.');
  });
}

init().catch((err) => showStatus(err instanceof Error ? err.message : 'Could not load settings', true));
