import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import {
  validateSettings, setLevel, LEVELS, createDefaultSettings, parseImport, summarizeSettings
} from '../src/shared/settings.js';
import {
  TIER_IDS, LEVEL_TIERS, wantedTiers, chooseTiers, listStatus
} from '../src/shared/list-tiers.js';
import { LIST_SIZES } from '../src/shared/list-sizes.js';
import {
  buildDynamicRules, buildStrictRules, buildAllowRules, ALLOW_RULE_PRIORITY, AGGRESSIVE_RULE_PRIORITY, STRICT_BASE_ID,
  AGGRESSIVE_BASE_ID, AGGRESSIVE_URL_FILTERS
} from '../src/shared/rules.js';
import { validateRuleList } from '../src/shared/rules-validate.js';
import { applyStaticRulesets, planTiers, enabledTierIds } from '../src/background/static-rulesets.js';

const root = fileURLToPath(new URL('../', import.meta.url));
const read = (p) => readFileSync(root + p, 'utf8');
const SIZES = { list_core: 30000, list_extended: 70000, list_privacy: 20000 };

// ---------- protection level setting ----------
test('level defaults to balanced and only accepts the three known levels', () => {
  assert.equal(createDefaultSettings().level, 'balanced');
  assert.deepEqual([...LEVELS], ['light', 'balanced', 'strict']);
  for (const bad of ['', 'STRICT', 'max', 5, null, {}, [], undefined]) assert.equal(validateSettings({ level: bad }).level, 'balanced');
  for (const good of LEVELS) assert.equal(validateSettings({ level: good }).level, good);
});

test('setLevel changes only the level, immutably, and refuses junk', () => {
  const s = validateSettings({ placeholder: 'black', sites: [{ host: 'example.com', mode: 'paused' }] });
  const next = setLevel(s, 'strict');
  assert.equal(next.level, 'strict');
  assert.equal(s.level, 'balanced');
  assert.deepEqual(next.sites, s.sites);
  assert.equal(next.placeholder, 'black');
  assert.throws(() => setLevel(s, 'extreme'), /Unknown protection level/);
});

test('import keeps a valid level and ignores a bad one; the summary shows it', () => {
  assert.equal(parseImport(JSON.stringify({ level: 'strict' })).settings.level, 'strict');
  assert.equal(parseImport(JSON.stringify({ level: 'evil' })).settings.level, 'balanced');
  assert.match(summarizeSettings({ level: 'light' })[0], /Protection level: light/);
});

// ---------- which tiers each level wants ----------
test('Light is Core, Balanced is Core + Extended, Strict adds Privacy', () => {
  assert.deepEqual(wantedTiers(validateSettings({ level: 'light' })), ['list_core']);
  assert.deepEqual(wantedTiers(validateSettings({})), ['list_core', 'list_extended']);
  assert.deepEqual(wantedTiers(validateSettings({ level: 'strict' })), ['list_core', 'list_extended', 'list_privacy']);
  assert.deepEqual(wantedTiers(validateSettings({ enabled: false, level: 'strict' })), [], 'nothing while MAD Blocker is off');
  assert.deepEqual(Object.keys(LEVEL_TIERS).sort(), [...LEVELS].sort());
});

// ---------- choosing tiers by available room ----------
test('chooseTiers takes tiers in priority order while they fit', () => {
  const all = ['list_core', 'list_extended', 'list_privacy'];
  assert.deepEqual(chooseTiers(all, 330000, SIZES), { enable: all, skipped: [], used: 120000 });
  assert.deepEqual(chooseTiers(all, 100000, SIZES).enable, ['list_core', 'list_extended'], 'exactly enough room is enough');
  assert.deepEqual(chooseTiers(all, 100000, SIZES).skipped, ['list_privacy']);
  assert.deepEqual(chooseTiers(all, 99999, SIZES).enable, ['list_core']);
  assert.deepEqual(chooseTiers(all, 99999, SIZES).skipped, ['list_extended', 'list_privacy']);
});

test('chooseTiers never loads a lower tier while a higher one is missing', () => {
  // Privacy would fit in the leftover room, but Extended did not, so Privacy is skipped too.
  const r = chooseTiers(['list_core', 'list_extended', 'list_privacy'], 30000 + 20000, SIZES);
  assert.deepEqual(r.enable, ['list_core']);
  assert.deepEqual(r.skipped, ['list_extended', 'list_privacy']);
});

test('chooseTiers: no room, junk budgets, and tiers that are not built', () => {
  assert.deepEqual(chooseTiers(['list_core'], 0, SIZES).enable, []);
  for (const bad of [NaN, undefined, null, -5, Infinity, 'lots']) assert.deepEqual(chooseTiers(['list_core'], bad, SIZES).enable, []);
  const empty = { list_core: 0, list_extended: 0, list_privacy: 0 };
  assert.deepEqual(chooseTiers(['list_core', 'list_extended'], 330000, empty), { enable: [], skipped: [], used: 0 });
});

test('listStatus says nothing when lists are not built, and plain text otherwise', () => {
  const s = validateSettings({});
  assert.deepEqual(listStatus(s, [], { list_core: 0, list_extended: 0, list_privacy: 0 }), { state: 'none', message: '' });
  assert.equal(listStatus(s, ['list_core', 'list_extended'], SIZES).state, 'ok');
  assert.match(listStatus(s, ['list_core', 'list_extended'], SIZES).message, /Core, Extended \(100,000 rules\)/);
  const partial = listStatus(s, ['list_core'], SIZES);
  assert.equal(partial.state, 'partial');
  assert.match(partial.message, /Skipped: Extended/);
  assert.equal(listStatus(s, [], SIZES).state, 'none-fit');
  assert.equal(listStatus(validateSettings({ enabled: false }), [], SIZES).state, 'off');
});

// ---------- applying to Chrome, with a fake Chrome ----------
function fakeDnr({ available, enabled = [], limit = available, failFirst = 0 }) {
  const state = { enabled: new Set(enabled), calls: [], fails: failFirst };
  return {
    state,
    getAvailableStaticRuleCount: async () => available,
    getEnabledRulesets: async () => [...state.enabled],
    updateEnabledRulesets: async ({ enableRulesetIds, disableRulesetIds }) => {
      state.calls.push({ enableRulesetIds, disableRulesetIds });
      if (state.fails > 0) { state.fails--; throw new Error('Rule limit exceeded'); }
      const size = enableRulesetIds.reduce((n, id) => n + (SIZES[id] ?? 0), 0);
      if (size > limit) throw new Error('Rule limit exceeded');
      for (const id of disableRulesetIds) state.enabled.delete(id);
      for (const id of enableRulesetIds) state.enabled.add(id);
    }
  };
}
const BASE = ['default_rules', 'youtube_rules', 'streaming_rules'];

test('plenty of room: every wanted tier is switched on and the others off', async () => {
  const dnr = fakeDnr({ available: 330000 });
  const tiers = await applyStaticRulesets(dnr, validateSettings({ level: 'strict' }), SIZES);
  assert.deepEqual(tiers, ['list_core', 'list_extended', 'list_privacy']);
  assert.deepEqual(dnr.state.calls[0].enableRulesetIds, [...BASE, ...tiers]);
  assert.deepEqual(dnr.state.calls[0].disableRulesetIds, ['tracking_rules']);
});

test('Light level switches the bigger tiers off', async () => {
  const dnr = fakeDnr({ available: 330000, enabled: TIER_IDS });
  const tiers = await applyStaticRulesets(dnr, validateSettings({ level: 'light' }), SIZES);
  assert.deepEqual(tiers, ['list_core']);
  assert.deepEqual(dnr.state.calls[0].disableRulesetIds, ['tracking_rules', 'list_extended', 'list_privacy']);
  assert.deepEqual(await enabledTierIds(dnr), ['list_core']);
});

test('little room: lower tiers are skipped and the built-in rules still load', async () => {
  const dnr = fakeDnr({ available: 40000 });
  const tiers = await applyStaticRulesets(dnr, validateSettings({ level: 'strict' }), SIZES);
  assert.deepEqual(tiers, ['list_core']);
  assert.deepEqual(dnr.state.calls[0].enableRulesetIds, [...BASE, 'list_core']);
});

test('our own already-enabled lists count as room we can reuse when settings change', async () => {
  // Chrome reports only 5,000 free because our Core + Extended (100,000) are already on.
  const dnr = fakeDnr({ available: 5000, enabled: ['list_core', 'list_extended'], limit: 105000 });
  const tiers = await applyStaticRulesets(dnr, validateSettings({}), SIZES);
  assert.deepEqual(tiers, ['list_core', 'list_extended']);
});

test('no room at all: no list is switched on, nothing throws', async () => {
  const dnr = fakeDnr({ available: 0 });
  assert.deepEqual(await applyStaticRulesets(dnr, validateSettings({}), SIZES), []);
  assert.deepEqual(dnr.state.calls[0].enableRulesetIds, BASE);
});

test('if Chrome refuses anyway, the last tier is dropped and it tries again', async () => {
  const dnr = fakeDnr({ available: 330000, failFirst: 2 });
  const tiers = await applyStaticRulesets(dnr, validateSettings({ level: 'strict' }), SIZES);
  assert.deepEqual(tiers, ['list_core']);
  assert.equal(dnr.state.calls.length, 3);
});

test('if even the built-in rules fail, the error is reported', async () => {
  const dnr = fakeDnr({ available: 330000, failFirst: 99 });
  await assert.rejects(applyStaticRulesets(dnr, validateSettings({}), SIZES), /Rule limit exceeded/);
});

test('a Chrome that cannot report room gets no lists rather than a failed update', async () => {
  const dnr = fakeDnr({ available: 1 });
  dnr.getAvailableStaticRuleCount = async () => { throw new Error('nope'); };
  assert.deepEqual(await planTiers(dnr, validateSettings({}), SIZES), []);
});

test('turning MAD Blocker off switches every list off', async () => {
  const dnr = fakeDnr({ available: 330000, enabled: [...BASE, ...TIER_IDS] });
  assert.deepEqual(await applyStaticRulesets(dnr, validateSettings({ enabled: false }), SIZES), []);
  assert.deepEqual(dnr.state.enabled.size, 0);
});

test('lists that are not built yet are never switched on (shipped state)', async () => {
  const dnr = fakeDnr({ available: 330000 });
  const none = { list_core: 0, list_extended: 0, list_privacy: 0 };
  assert.deepEqual(await applyStaticRulesets(dnr, validateSettings({ level: 'strict' }), none), []);
});

// ---------- Strict-level pop-under rules, and priorities ----------
test('Strict adds the pop-under rules for every site; other levels do not', () => {
  assert.deepEqual(buildStrictRules(validateSettings({})), []);
  assert.deepEqual(buildStrictRules(validateSettings({ level: 'light' })), []);
  const strict = validateSettings({ level: 'strict' });
  const rules = buildStrictRules(strict);
  assert.equal(rules.length, AGGRESSIVE_URL_FILTERS.length);
  assert.ok(rules.every((r) => r.condition.initiatorDomains === undefined && r.action.type === 'block'));
  assert.deepEqual(validateRuleList(rules), []);
  assert.deepEqual(buildDynamicRules(validateSettings({ level: 'strict', enabled: false })), []);
});

test('rule ids never clash and a paused site still beats every list and Strict rule', () => {
  const s = validateSettings({ level: 'strict', sites: [{ host: 'a.example.com', mode: 'paused' }, { host: 'b.example.com', mode: 'aggressive' }] });
  const rules = buildDynamicRules(s);
  const ids = rules.map((r) => r.id);
  assert.equal(new Set(ids).size, ids.length);
  assert.ok(STRICT_BASE_ID >= AGGRESSIVE_BASE_ID + AGGRESSIVE_URL_FILTERS.length);
  assert.ok(ALLOW_RULE_PRIORITY > AGGRESSIVE_RULE_PRIORITY);
  assert.ok(AGGRESSIVE_RULE_PRIORITY > 3, 'above list priorities 1 (block), 2 (exception), 3 ($important)');
  assert.deepEqual(validateRuleList(rules), []);
  assert.equal(buildAllowRules(s).length, 1);
});

// ---------- the shipped files agree with each other ----------
test('list-sizes.js matches the real rule files (run "npm run lists" if this fails)', () => {
  const files = { list_core: 'rules/lists/core.json', list_extended: 'rules/lists/extended.json', list_privacy: 'rules/lists/privacy.json' };
  for (const [id, file] of Object.entries(files)) {
    const rules = JSON.parse(read(file));
    assert.ok(Array.isArray(rules));
    assert.equal(rules.length, LIST_SIZES[id], `${id}: file has ${rules.length} rules, list-sizes.js says ${LIST_SIZES[id]}`);
    assert.deepEqual(validateRuleList(rules, { maxRules: 100000 }), [], `${file} passes the validator`);
  }
});

test('the manifest declares the three lists, switched off until the service worker enables them', () => {
  const manifest = JSON.parse(read('manifest.json'));
  const byId = Object.fromEntries(manifest.declarative_net_request.rule_resources.map((r) => [r.id, r]));
  for (const id of TIER_IDS) {
    assert.ok(byId[id], `${id} declared`);
    assert.equal(byId[id].enabled, false, `${id} starts off`);
    assert.match(byId[id].path, /^rules\/lists\/[a-z]+\.json$/);
  }
  for (const id of ['default_rules', 'youtube_rules', 'streaming_rules']) assert.equal(byId[id].enabled, true);
});

test('the popup and settings page have the level selector, with all three levels', () => {
  for (const page of ['src/popup/popup.html', 'src/options/options.html']) {
    const html = read(page);
    assert.match(html, /<select id="level"/);
    for (const level of LEVELS) assert.match(html, new RegExp(`<option value="${level}"`));
  }
  for (const js of ['src/popup/popup.js', 'src/options/options.js']) assert.match(read(js), /type: 'setLevel'/);
  assert.match(read('src/background/service-worker.js'), /case 'setLevel'/);
});
