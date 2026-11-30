// The chrome.* side of the per-page count (the pure part is shared/blocked-count.js).
// Needs no extra permission: the total is the icon's own count, and the split uses getMatchedRules, which
// Chrome allows for the tab you just opened the popup on (activeTab). If Chrome refuses, only the total shows.
import { parseBadgeText, summarizeMatches, rulesetsToRead, COUNTED_ACTIONS } from '../shared/blocked-count.js';

/** Total from the icon's own count, or null when it cannot be read. */
export async function readTotal(tabId) {
  try {
    return parseBadgeText(await chrome.action.getBadgeText({ tabId }));
  } catch {
    return null;
  }
}

// Reads the action of each rule in the static files that were matched. Files are our own, read once per popup.
async function loadActions(rulesetIds) {
  const manifest = chrome.runtime.getManifest();
  const paths = new Map((manifest.declarative_net_request?.rule_resources ?? []).map((r) => [r.id, r.path]));
  const actions = new Map();
  for (const id of rulesetIds) {
    const path = paths.get(id);
    if (!path) continue;
    try {
      const response = await fetch(chrome.runtime.getURL(path));
      const rules = await response.json();
      if (!Array.isArray(rules)) continue;
      for (const rule of rules) {
        if (rule && Number.isInteger(rule.id) && rule.action && COUNTED_ACTIONS.includes(rule.action.type)) {
          actions.set(`${id}:${rule.id}`, rule.action.type);
        }
      }
    } catch {
      // Cannot read this file: its rules are then not counted (never over-counted).
    }
  }
  return (rulesetId, ruleId) => actions.get(`${rulesetId}:${ruleId}`);
}

/** { ads, trackers, popups, links, total } for the tab, or null when Chrome refuses to say. */
export async function readSplit(tabId) {
  try {
    const { rulesMatchedInfo } = await chrome.declarativeNetRequest.getMatchedRules({ tabId });
    const actionOf = await loadActions(rulesetsToRead(rulesMatchedInfo));
    return summarizeMatches(rulesMatchedInfo, actionOf);
  } catch {
    return null;
  }
}
