// Builds the dynamic (per-site) network rules from settings. Pure and testable.
import { MAX_SITES } from './settings.js';

export const ALLOW_RULE_PRIORITY = 100; // must be higher than static block rules (priority 1)
// Bundled filter lists use priority 1 (block), 2 (exception) and 3 ($important). The pop-under rules sit
// above all of them, so a list exception can never switch them off. Paused sites still win (100).
export const AGGRESSIVE_RULE_PRIORITY = 4;
export const STRICT_BASE_ID = 1100; // Strict-level rules for every site; never collide with 1..500 or 1000..
export const YOUTUBE_OFF_ID = 1200; // see buildYoutubeOffRules
export const YOUTUBE_OFF_PRIORITY = 50; // above every list rule and the pop-under rules, below a paused site (100)
export const AGGRESSIVE_BASE_ID = 1000; // allow rules use ids 1..MAX_SITES, so these never collide

// URL fragments that pop-under and click-under ad scripts commonly use.
// Deliberately narrow, to avoid breaking real sites.
export const AGGRESSIVE_URL_FILTERS = Object.freeze(['/popunder', '/pop-under', '/clickunder']);

/**
 * For every paused site, an "allowAllRequests" rule lets all requests made by
 * that site's pages through. Chrome evaluates it when the page loads, so the
 * page must be reloaded after the setting changes.
 *
 * Only main_frame (the page you navigate to) is matched, never sub_frame. With sub_frame, pausing
 * youtube.com would also have unblocked every YouTube embed on every OTHER website, and the
 * content script (which looks at the address-bar site) would have disagreed with the network rules.
 */
export function buildAllowRules(settings) {
  const rules = [];
  for (const site of settings.sites) {
    if (site.mode !== 'paused') continue;
    if (rules.length >= MAX_SITES) break;
    rules.push({
      id: rules.length + 1,
      priority: ALLOW_RULE_PRIORITY,
      action: { type: 'allowAllRequests' },
      condition: { requestDomains: [site.host], resourceTypes: ['main_frame'] }
    });
  }
  return rules;
}

/**
 * Extra blocking only for sites set to "Block more aggressively": scripts and
 * frames whose URL looks like a pop-under, requested by those sites' pages.
 */
export function buildAggressiveRules(settings) {
  const hosts = settings.sites.filter((s) => s.mode === 'aggressive').map((s) => s.host).slice(0, MAX_SITES);
  if (hosts.length === 0) return [];
  return AGGRESSIVE_URL_FILTERS.map((urlFilter, i) => ({
    id: AGGRESSIVE_BASE_ID + i,
    priority: AGGRESSIVE_RULE_PRIORITY,
    action: { type: 'block' },
    condition: { urlFilter, initiatorDomains: hosts, resourceTypes: ['script', 'sub_frame'] }
  }));
}

/**
 * Strict level: the same narrow pop-under URL rules, applied on every site (not only sites set to
 * "Block more aggressively"). This is network blocking only. It does not change Chrome's own pop-up
 * blocker, so it needs no permission. Pausing a site still switches it off there (priority 100).
 */
export function buildStrictRules(settings) {
  if (settings.level !== 'strict') return [];
  return AGGRESSIVE_URL_FILTERS.map((urlFilter, i) => ({
    id: STRICT_BASE_ID + i,
    priority: AGGRESSIVE_RULE_PRIORITY,
    action: { type: 'block' },
    condition: { urlFilter, resourceTypes: ['script', 'sub_frame'] }
  }));
}

/**
 * "YouTube network rules" switched off means: stop blocking YouTube's own requests. The bundled filter
 * lists also name some YouTube ad addresses, so switching off only our own YouTube rule file would not
 * be enough. While the switch is off, one narrow exception lets requests TO youtube.com through. Ad
 * networks on other domains (doubleclick.net and so on) stay blocked, as before. Needs no page reload.
 */
export function buildYoutubeOffRules(settings) {
  // Gentle YouTube mode also means: block nothing on YouTube's own domain.
  if (settings.features.youtubeNetwork !== false && settings.features.youtubeGentle !== true) return [];
  return [{
    id: YOUTUBE_OFF_ID,
    priority: YOUTUBE_OFF_PRIORITY,
    action: { type: 'allow' },
    condition: {
      requestDomains: ['youtube.com'],
      resourceTypes: ['sub_frame', 'stylesheet', 'script', 'image', 'font', 'object', 'xmlhttprequest', 'ping', 'media', 'websocket', 'other']
    }
  }];
}

/** Everything that goes into Chrome's dynamic rule set. Nothing when MAD Blocker is off. */
export function buildDynamicRules(settings) {
  if (!settings.enabled) return [];
  return [
    ...buildAllowRules(settings), ...buildAggressiveRules(settings), ...buildStrictRules(settings),
    ...buildYoutubeOffRules(settings)
  ];
}

// Static rule files declared in manifest.json, and which protection switches each one on.
// default_rules has no switch of its own: it is on whenever MAD Blocker is on.
export const STATIC_RULESETS = Object.freeze({
  default_rules: null,
  youtube_rules: 'youtubeNetwork',
  streaming_rules: 'streaming',
  tracking_rules: 'trackingParams' // opt-in: starts off, and needs the optional website-access permission
});

/** Which static rulesets to enable and disable for these settings. */
export function rulesetPlan(settings) {
  const enable = [];
  const disable = [];
  for (const [id, feature] of Object.entries(STATIC_RULESETS)) {
    let wanted = settings.enabled && (feature === null || settings.features[feature] === true);
    if (id === 'youtube_rules' && settings.features.youtubeGentle === true) wanted = false; // gentle mode blocks nothing on YouTube
    (wanted ? enable : disable).push(id);
  }
  return { enable, disable };
}
