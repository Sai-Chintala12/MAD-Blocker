// Switches Chrome's static rulesets on and off, including the bundled filter lists, safely.
// The Chrome API object is passed in, so this is testable in Node with a fake.
import { rulesetPlan } from '../shared/rules.js';
import { TIER_IDS, wantedTiers, chooseTiers } from '../shared/list-tiers.js';

/** Ids of the bundled filter lists that Chrome currently has switched on. */
export async function enabledTierIds(dnr) {
  try {
    const ids = await dnr.getEnabledRulesets();
    return ids.filter((id) => TIER_IDS.includes(id));
  } catch {
    return [];
  }
}

/**
 * Chrome shares one pool of static rules between all installed extensions, so a big list can fail to load.
 * Ask how much room there is (our own already-enabled lists count as room we can reuse) and pick the
 * tiers that fit, in priority order.
 */
export async function planTiers(dnr, settings, sizes) {
  const wanted = wantedTiers(settings);
  if (wanted.every((id) => !(sizes[id] > 0))) return [];
  let budget = 0;
  try {
    const available = await dnr.getAvailableStaticRuleCount();
    const mine = (await enabledTierIds(dnr)).reduce((n, id) => n + (sizes[id] || 0), 0);
    budget = available + mine;
  } catch {
    budget = 0; // cannot tell: switch no list on rather than risk a failed update
  }
  return chooseTiers(wanted, budget, sizes).enable;
}

/**
 * Applies the plan. If Chrome still refuses (the space changed under us), the last and lowest-value tier is
 * dropped and it tries again, so the built-in rules are never lost because a big list did not fit.
 * Returns the tiers that ended up enabled. Throws only if even the built-in rules cannot be set.
 */
export async function applyStaticRulesets(dnr, settings, sizes) {
  const plan = rulesetPlan(settings);
  let tiers = await planTiers(dnr, settings, sizes);
  for (;;) {
    try {
      await dnr.updateEnabledRulesets({
        enableRulesetIds: [...plan.enable, ...tiers],
        disableRulesetIds: [...plan.disable, ...TIER_IDS.filter((id) => !tiers.includes(id))]
      });
      return tiers;
    } catch (err) {
      if (tiers.length === 0) throw err;
      tiers = tiers.slice(0, -1);
    }
  }
}
