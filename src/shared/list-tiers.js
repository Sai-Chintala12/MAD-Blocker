// Which bundled filter lists ("tiers") to switch on, and what to do when Chrome has no room for all of them.
// Pure and testable: no chrome.* calls. The service worker asks Chrome how much room there is and passes
// the number in.
//
// Chrome gives every extension 30,000 static rules for sure; anything beyond that comes from a pool of
// about 330,000 shared with every other installed extension. So a big list can fail to load when other
// blockers are installed. We therefore turn tiers on in priority order and stop when the room runs out,
// instead of letting the whole request fail.
import { LIST_SIZES } from './list-sizes.js';

// Priority order: the first tiers are kept when room is short.
export const TIER_IDS = Object.freeze(['list_core', 'list_extended', 'list_privacy']);

// Light = Core. Balanced = Core + Extended. Strict = everything.
export const LEVEL_TIERS = Object.freeze({
  light: Object.freeze(['list_core']),
  balanced: Object.freeze(['list_core', 'list_extended']),
  strict: Object.freeze(['list_core', 'list_extended', 'list_privacy'])
});

export const TIER_LABELS = Object.freeze({ list_core: 'Core', list_extended: 'Extended', list_privacy: 'Privacy' });

/** The tiers the settings ask for, in priority order. Nothing when MAD Blocker is off. */
export function wantedTiers(settings) {
  if (!settings.enabled) return [];
  const level = LEVEL_TIERS[settings.level] ?? LEVEL_TIERS.balanced;
  return TIER_IDS.filter((id) => level.includes(id));
}

/**
 * Picks which of the wanted tiers fit into `budget` rules. A tier that does not fit is skipped, and so is
 * every tier after it, so a lower-value list never loads while a higher-value one is missing.
 * Tiers with 0 rules (list not built) are ignored, not reported as missing.
 * Returns { enable: [...], skipped: [...], used }.
 */
export function chooseTiers(wanted, budget, sizes = LIST_SIZES) {
  const room = Number.isFinite(budget) ? Math.max(0, Math.floor(budget)) : 0;
  const enable = [];
  const skipped = [];
  let used = 0;
  let full = false;
  for (const id of wanted) {
    const size = Number.isInteger(sizes[id]) && sizes[id] > 0 ? sizes[id] : 0;
    if (size === 0) continue;
    if (!full && used + size <= room) {
      enable.push(id);
      used += size;
    } else {
      full = true;
      skipped.push(id);
    }
  }
  return { enable, skipped, used };
}

/** What the popup and settings page say about the lists. Plain text, never HTML. */
export function listStatus(settings, enabledIds, sizes = LIST_SIZES) {
  const wanted = wantedTiers(settings).filter((id) => sizes[id] > 0);
  if (!settings.enabled) return { state: 'off', message: '' };
  if (wanted.length === 0) return { state: 'none', message: '' }; // lists not built yet: say nothing
  const on = wanted.filter((id) => enabledIds.includes(id));
  const missing = wanted.filter((id) => !enabledIds.includes(id));
  const names = (ids) => ids.map((id) => TIER_LABELS[id]).join(', ');
  const rules = on.reduce((n, id) => n + sizes[id], 0);
  if (missing.length === 0) return { state: 'ok', message: `Filter lists on: ${names(on)} (${rules.toLocaleString('en-US')} rules).` };
  if (on.length === 0) {
    return { state: 'none-fit', message: 'Chrome has no room for the filter lists right now (other extensions use the shared rule space). Only the built-in rules are active.' };
  }
  return {
    state: 'partial',
    message: `Not enough rule space for everything. On: ${names(on)}. Skipped: ${names(missing)}. Other extensions may be using the shared space.`
  };
}
