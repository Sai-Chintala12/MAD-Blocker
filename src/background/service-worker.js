// MAD Blocker background service worker (event-driven, no timers, no network calls).
import {
  validateSettings, setSiteMode, removeSite, normalizeHost, parseImport,
  addCustomSelector, removeCustomSelector, setFeature, setLevel, LEVELS,
  createDefaultSettings, PLACEHOLDERS, MODES
} from '../shared/settings.js';
import { buildDynamicRules } from '../shared/rules.js';
import { planPopupSettings, POPUP_PERMISSION } from '../shared/popups.js';
import { listStatus } from '../shared/list-tiers.js';
import { applyStaticRulesets, enabledTierIds } from './static-rulesets.js';
import { LIST_SIZES } from '../shared/list-sizes.js';
import { parsePickerRequest } from '../shared/picker-request.js';
import { TRACKING_ORIGINS } from '../shared/tracking.js';
import { PRIVACY_PERMISSION, planPrivacy } from '../shared/privacy.js';
import { shouldOpenWelcome, WELCOME_PAGE } from '../shared/welcome.js';

const STORAGE_KEY = 'settings';

async function loadSettings() {
  const stored = await chrome.storage.local.get(STORAGE_KEY);
  return validateSettings(stored[STORAGE_KEY]);
}

async function saveSettings(settings) {
  await chrome.storage.local.set({ [STORAGE_KEY]: settings });
}

// 'ready' | 'needs-permission' | 'unavailable'
async function popupControlState() {
  let granted = false;
  try {
    granted = await chrome.permissions.contains({ permissions: [POPUP_PERMISSION] });
  } catch {
    granted = false;
  }
  if (!granted) return 'needs-permission';
  return chrome.contentSettings && chrome.contentSettings.popups ? 'ready' : 'unavailable';
}

// 'ready' | 'needs-permission'. Chrome only runs redirect rules for sites the extension may access.
async function trackingControlState() {
  try {
    return (await chrome.permissions.contains({ origins: [...TRACKING_ORIGINS] })) ? 'ready' : 'needs-permission';
  } catch {
    return 'needs-permission';
  }
}

// Chrome's privacy settings (needs the optional 'privacy' permission). Only touched while a switch is on;
// switching it off, or turning MAD Blocker off, hands the setting back to Chrome.
async function privacySettingState(getter) {
  try {
    return (await getter.get({})).levelOfControl;
  } catch {
    return 'unavailable';
  }
}

async function privacyControlState() {
  let permission = false;
  try {
    permission = await chrome.permissions.contains({ permissions: [PRIVACY_PERMISSION] });
  } catch {
    permission = false;
  }
  if (!permission || !chrome.privacy) return { permission, cookies: permission ? 'unavailable' : null, webrtc: permission ? 'unavailable' : null };
  return {
    permission,
    cookies: await privacySettingState(chrome.privacy.websites.thirdPartyCookiesAllowed),
    webrtc: await privacySettingState(chrome.privacy.network.webRTCIPHandlingPolicy)
  };
}

async function applyPrivacySetting(setting, value) {
  try {
    const { levelOfControl } = await setting.get({});
    if (value === null) {
      if (levelOfControl === 'controlled_by_this_extension') await setting.clear({});
      return;
    }
    if (levelOfControl === 'controllable_by_this_extension' || levelOfControl === 'controlled_by_this_extension') {
      await setting.set({ value });
    }
  } catch {
    // Chrome refused (locked by policy, or not offered): the settings page shows the reason.
  }
}

async function applyPrivacySettings(settings) {
  if (!chrome.privacy) return;
  let granted = false;
  try {
    granted = await chrome.permissions.contains({ permissions: [PRIVACY_PERMISSION] });
  } catch {
    granted = false;
  }
  if (!granted) return;
  const plan = planPrivacy(settings);
  await applyPrivacySetting(chrome.privacy.websites.thirdPartyCookiesAllowed, plan.blockThirdPartyCookies ? false : null);
  await applyPrivacySetting(chrome.privacy.network.webRTCIPHandlingPolicy, plan.webrtcPolicy);
}

// Tell Chrome's own pop-up blocker what the user decided for each site.
async function applyPopupSettings(settings) {
  if ((await popupControlState()) !== 'ready') return;
  await chrome.contentSettings.popups.clear({ scope: 'regular' }); // removes only our own rules
  for (const { pattern, setting } of planPopupSettings(settings)) {
    try {
      await chrome.contentSettings.popups.set({ primaryPattern: pattern, setting, scope: 'regular' });
    } catch {
      // Skip a pattern Chrome refuses; the rest still apply.
    }
  }
}

// Push settings into Chrome's native network filtering and pop-up blocker.
async function applySettings(settings) {
  await applyStaticRulesets(chrome.declarativeNetRequest, settings, LIST_SIZES);
  const existing = await chrome.declarativeNetRequest.getDynamicRules();
  await chrome.declarativeNetRequest.updateDynamicRules({
    removeRuleIds: existing.map((r) => r.id),
    addRules: buildDynamicRules(settings)
  });
  await applyPopupSettings(settings);
  await applyPrivacySettings(settings);
}

// All changes run one at a time so quick clicks cannot overwrite each other.
let queue = Promise.resolve();
function change(mutator) {
  const run = queue.then(async () => {
    const next = validateSettings(mutator(await loadSettings()));
    await saveSettings(next);
    await applySettings(next);
    return next;
  });
  queue = run.catch(() => {});
  return run;
}

async function handle(message) {
  if (message === null || typeof message !== 'object') throw new Error('Bad request');
  switch (message.type) {
    case 'getSettings':
      return await loadSettings();
    case 'setEnabled':
      if (typeof message.value !== 'boolean') throw new Error('Bad value');
      return await change((s) => ({ ...s, enabled: message.value }));
    case 'setPlaceholder':
      if (!PLACEHOLDERS.includes(message.value)) throw new Error('Bad value');
      return await change((s) => ({ ...s, placeholder: message.value }));
    case 'setSiteMode': {
      const host = normalizeHost(message.host);
      if (!host || !MODES.includes(message.mode)) throw new Error('Bad value');
      return await change((s) => setSiteMode(s, host, message.mode));
    }
    case 'removeSite': {
      const host = normalizeHost(message.host);
      if (!host) throw new Error('Bad value');
      return await change((s) => removeSite(s, host));
    }
    case 'resetSites':
      return await change((s) => ({ ...s, sites: [] }));
    case 'addCustomSelector':
      return await change((s) => addCustomSelector(s, message.host, message.selector));
    case 'removeCustomSelector':
      return await change((s) => removeCustomSelector(s, message.host, message.selector));
    case 'setLevel':
      if (!LEVELS.includes(message.value)) throw new Error('Bad value');
      return await change((s) => setLevel(s, message.value));
    case 'setFeature':
      return await change((s) => setFeature(s, message.name, message.value));
    case 'resetCustom':
      return await change((s) => ({ ...s, custom: [] }));
    case 'importSettings': {
      const parsed = parseImport(message.text);
      if (!parsed.ok) throw new Error(parsed.error);
      return await change(() => parsed.settings);
    }
    default:
      throw new Error('Unknown request');
  }
}

// Who may talk to this worker:
//  - MAD Blocker's own pages (popup, options): any request in handle()
//  - MAD Blocker's own element-picker script, running in the top frame of a tab: ONE request, "pickerAdd",
//    which adds a custom hide rule for the site the picker is running on (see shared/picker-request.js)
// Web pages cannot message it: the manifest has no externally_connectable.
chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  const pick = parsePickerRequest(message, sender, chrome.runtime.id);
  if (pick) {
    change((s) => addCustomSelector(s, pick.host, pick.selector)) // runs the full strict selector check
      .then(() => sendResponse({ ok: true }))
      .catch((err) => sendResponse({ ok: false, error: err instanceof Error ? err.message : 'Failed' }));
    return true;
  }
  const ownPage = sender.id === chrome.runtime.id &&
    typeof sender.url === 'string' &&
    sender.url.startsWith(chrome.runtime.getURL(''));
  if (!ownPage) return false;

  handle(message)
    .then(async (settings) => sendResponse({
      ok: true, settings, popupControl: await popupControlState(), trackingControl: await trackingControlState(), privacyControl: await privacyControlState(),
      lists: listStatus(settings, await enabledTierIds(chrome.declarativeNetRequest))
    }))
    .catch((err) => sendResponse({ ok: false, error: err instanceof Error ? err.message : 'Failed' }));
  return true; // keep the channel open for the async response
});

// Chrome counts blocked requests per tab and can show the number on the toolbar icon; the popup reads it.
async function setupBadge() {
  try {
    await chrome.declarativeNetRequest.setExtensionActionOptions({ displayActionCountAsBadgeText: true });
    await chrome.action.setBadgeBackgroundColor({ color: '#1f5fd1' });
  } catch {
    // Not offered in this Chrome: there is simply no count.
  }
}

chrome.runtime.onInstalled.addListener(async (details) => {
  await setupBadge();
  // First install only (never on update or browser update): show the welcome page once.
  if (shouldOpenWelcome(details)) {
    try {
      await chrome.tabs.create({ url: chrome.runtime.getURL(WELCOME_PAGE) });
    } catch {
      // No window to open it in: the settings page has a link to it.
    }
  }
  const stored = await chrome.storage.local.get(STORAGE_KEY);
  const settings = stored[STORAGE_KEY] ? validateSettings(stored[STORAGE_KEY]) : createDefaultSettings();
  await saveSettings(settings);
  await applySettings(settings);
});

chrome.runtime.onStartup.addListener(async () => {
  await setupBadge();
  await applySettings(await loadSettings());
});

// When the user grants the pop-up permission, apply the saved choices right away.
chrome.permissions.onAdded.addListener(async () => {
  try {
    await applySettings(await loadSettings());
  } catch {
    // Ignore: the next settings change will apply them.
  }
});
