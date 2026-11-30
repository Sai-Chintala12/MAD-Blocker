// Per-page blocked counts for the popup. Pure and unit-tested (no chrome.* calls here).
//
// Where the numbers come from, so nothing is invented:
//  - TOTAL: Chrome itself counts the requests that MAD Blocker's rules blocked or redirected on each tab and shows
//    that number on the toolbar icon (declarativeNetRequest "action count"). The popup reads that number.
//  - SPLIT (Ads / Trackers / Pop-ups): Chrome's list of which rule matched on this tab (getMatchedRules). Each
//    match is put in a group by the rule file it came from. Allow rules (exceptions) are not counted.
//    That list can be refused (Chrome limits how often it may be asked, or the page was not opened by clicking
//    the icon). Then only the total is shown, and the popup says so.
// The numbers count web REQUESTS that were stopped on this page, not "ads you would have seen": one ad can be
// many requests, and a request can be a tracker, a font or a script. Nothing is stored, and nothing leaves the
// computer.

export const CATEGORIES = Object.freeze(['ads', 'trackers', 'popups', 'links']);

// Static rule files -> group. default_rules is split by rule number (see rules/default-rules.json).
export const RULESET_CATEGORY = Object.freeze({
  list_core: 'ads',
  list_extended: 'ads',
  youtube_rules: 'ads',
  list_privacy: 'trackers',
  streaming_rules: 'popups',
  tracking_rules: 'links'
});
export const DEFAULT_RULE_CATEGORY = Object.freeze({ 1: 'ads', 2: 'trackers', 3: 'popups' });

// Actions that Chrome counts on the icon. Allow rules never count.
export const COUNTED_ACTIONS = Object.freeze(['block', 'redirect']);

// Dynamic rule numbers (see rules.js): 1..1000 = per-site allow rules, 1000..1199 = pop-under blocking, 1200 = YouTube exception.
export const DYNAMIC_BLOCK_FROM = 1000;
export const DYNAMIC_BLOCK_TO = 1199;

/** Group of one matched rule, or null when it is not a counted block (an allow rule, or unknown). */
export function categoryOf(rulesetId, ruleId, actionOf) {
  if (typeof rulesetId !== 'string' || !Number.isInteger(ruleId)) return null;
  if (rulesetId === '_dynamic') {
    return ruleId >= DYNAMIC_BLOCK_FROM && ruleId <= DYNAMIC_BLOCK_TO ? 'popups' : null;
  }
  if (rulesetId === '_session') return null;
  const group = rulesetId === 'default_rules' ? DEFAULT_RULE_CATEGORY[ruleId] : RULESET_CATEGORY[rulesetId];
  if (!group) return null;
  // Static lists contain exception (allow) rules too: look the rule up and count blocks only.
  if (typeof actionOf === 'function') {
    const action = actionOf(rulesetId, ruleId);
    if (!COUNTED_ACTIONS.includes(action)) return null;
  }
  return group;
}

/** Adds up Chrome's matched-rule list into { ads, trackers, popups, links, total }. Never throws. */
export function summarizeMatches(matches, actionOf) {
  const out = { ads: 0, trackers: 0, popups: 0, links: 0, total: 0 };
  if (!Array.isArray(matches)) return out;
  for (const item of matches) {
    const rule = item && typeof item === 'object' ? item.rule : null;
    if (!rule) continue;
    const group = categoryOf(rule.rulesetId, rule.ruleId, actionOf);
    if (group === null) continue;
    out[group]++;
    out.total++;
  }
  return out;
}

/** The static rule files that appear in a match list, so the popup only reads those files. */
export function rulesetsToRead(matches) {
  const ids = new Set();
  if (Array.isArray(matches)) {
    for (const item of matches) {
      const id = item && item.rule ? item.rule.rulesetId : null;
      if (typeof id === 'string' && (id === 'default_rules' || id in RULESET_CATEGORY)) ids.add(id);
    }
  }
  return [...ids];
}

/**
 * Reads the text Chrome puts on the icon ("", "12", "999+") into { count, atLeast }.
 * Anything unreadable gives null, and the popup then shows nothing instead of a guess.
 */
export function parseBadgeText(text) {
  if (typeof text !== 'string') return null;
  const t = text.trim();
  if (t === '') return { count: 0, atLeast: false };
  const m = /^(\d{1,9})(\+?)$/.exec(t);
  if (!m) return null;
  return { count: Number(m[1]), atLeast: m[2] === '+' };
}

/** "1,234" style number for the popup. */
export function formatCount(n) {
  return Number.isInteger(n) && n >= 0 ? n.toLocaleString('en-US') : '0';
}
