import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import {
  parseFilter, convertList, buildTiers, readHeader, withoutBadfilter,
  DEFAULT_TYPES, PRIORITY, DOMAINS_PER_RULE
} from '../scripts/lib/list-convert.mjs';
import { validateRuleList } from '../src/shared/rules-validate.js';

const fixture = readFileSync(fileURLToPath(new URL('./fixtures/sample-easylist.txt', import.meta.url)), 'utf8');
const ok = (line) => { const r = parseFilter(line); assert.ok(r.filter, `${line} should convert, got ${JSON.stringify(r)}`); return r.filter; };
const skipReason = (line) => { const r = parseFilter(line); assert.ok(r.skip, `${line} should be skipped`); return r.skip; };
const numbered = (items) => items.map((it, i) => ({ id: i + 1, ...it.rule }));

test('a domain rule becomes a requestDomains rule with the default resource types', () => {
  const f = ok('||ads.example.com^');
  assert.equal(f.host, 'ads.example.com');
  assert.deepEqual(f.types, [...DEFAULT_TYPES]);
  assert.ok(!f.types.includes('main_frame'), 'page navigations are never blocked');
});

test('options: third-party, resource types, negated types, domain=, important', () => {
  assert.equal(ok('||a.example.com^$third-party').domainType, 'thirdParty');
  assert.equal(ok('||a.example.com^$~third-party').domainType, 'firstParty');
  assert.deepEqual(ok('||a.example.com^$script,image').types, ['script', 'image']);
  assert.ok(!ok('||a.example.com^$~script').types.includes('script'));
  assert.deepEqual(ok('||a.example.com^$xhr').types, ['xmlhttprequest']);
  assert.deepEqual(ok('||a.example.com^$subdocument').types, ['sub_frame']);
  const d = ok('||a.example.com^$domain=x.example.com|~y.example.com');
  assert.deepEqual(d.initiators, ['x.example.com']);
  assert.deepEqual(d.excludedInitiators, ['y.example.com']);
  assert.equal(ok('||a.example.com/p.gif$important').important, true);
  assert.equal(ok('@@||a.example.com/p.js').allow, true);
});

test('patterns are lowercased, trimmed of useless wildcards, and path rules stay urlFilters', () => {
  assert.equal(ok('||Ads.Example.COM^').pattern, '||ads.example.com^');
  assert.equal(ok('*/adframe/*').pattern, '/adframe/');
  assert.equal(ok('||cdn.example.com/ads/x.js').host, null);
  assert.equal(ok('|https://ads.example.com/x|').pattern, '|https://ads.example.com/x|');
});

test('everything Chrome cannot do exactly is skipped, with a reason', () => {
  assert.equal(skipReason('example.com##.ad'), 'cosmetic');
  assert.equal(skipReason('example.com#@#.ad'), 'cosmetic');
  assert.equal(skipReason('example.com#+js(abort-on-property-read, x)'), 'cosmetic');
  assert.equal(skipReason('/banner\\d+\\.gif/'), 'regex');
  assert.equal(skipReason('||a.example.com^$redirect=noopjs'), 'unsupported-option:redirect');
  assert.equal(skipReason('||a.example.com^$removeparam=utm'), 'unsupported-option:removeparam');
  assert.equal(skipReason('||a.example.com^$popup'), 'unsupported-option:popup');
  assert.equal(skipReason('||a.example.com^$document'), 'unsupported-option:document');
  assert.equal(skipReason('||a.example.com^$all'), 'unsupported-option:all');
  assert.equal(skipReason('||a.example.com^$domain=google.*'), 'domain-entity-or-wildcard');
  assert.equal(skipReason('||é.example.com^'), 'non-ascii-or-space');
  assert.equal(skipReason('ad*'), 'too-short-or-broad');
  assert.equal(skipReason('||a.example.com^$~script,~image,~stylesheet,~font,~object,~xhr,~subdocument,~ping,~media,~websocket,~other'), 'no-resource-types');
  assert.equal(skipReason('@@||a.example.com^$important'), 'important-exception');
});

test('a wildcard inside a host pattern stays a plain urlFilter (Chrome supports *), never a merged domain', () => {
  assert.equal(ok('||a.example.*^$script').host, null);
});

test('comments and blank lines are not filters', () => {
  for (const l of ['', '   ', '! comment', '[Adblock Plus 2.0]']) assert.equal(skipReason(l), 'comment');
});

test('junk input never throws', () => {
  for (const v of [undefined, null, 5, {}, [], '\u0000', '$', '$$$', '@@', '||', '|', '^', '*', '||^', '$domain=', '||a.b^$domain=', '@@@@']) {
    assert.doesNotThrow(() => parseFilter(v));
  }
  assert.doesNotThrow(() => convertList(undefined));
  assert.doesNotThrow(() => convertList('\0\0\n$$$\n||\n'));
});

test('withoutBadfilter finds the filter that a badfilter switches off', () => {
  assert.equal(withoutBadfilter('||a.com^$badfilter'), '||a.com^');
  assert.equal(withoutBadfilter('||a.com^$script,badfilter'), '||a.com^$script');
  assert.equal(withoutBadfilter('||a.com^$script'), null);
  assert.equal(withoutBadfilter('! $badfilter'), null);
});

test('convertList on the sample: merges domains, keeps exceptions, reports skips', () => {
  const { items, skipped, counts } = convertList(fixture);
  const rules = numbered(items);
  assert.deepEqual(validateRuleList(rules, { maxRules: 100000 }), [], 'every generated rule passes the project validator');

  // ||ads.example.com^ (default types, any party) and its duplicate in another case: one entry
  const plain = rules.find((r) => r.condition.requestDomains?.includes('ads.example.com') && !r.condition.domainType);
  assert.ok(plain, 'ads.example.com is blocked');
  assert.ok(plain.condition.requestDomains.includes('tracker.example.net'), 'domains with the same options are merged into one rule');
  assert.ok(!plain.condition.requestDomains.includes('bad-one.example.com'), 'a $badfilter removes its target');
  assert.equal(plain.priority, PRIORITY.block);

  const third = rules.find((r) => r.condition.requestDomains?.includes('pop.example.org'));
  assert.deepEqual(third.condition.resourceTypes, ['script']);
  assert.equal(third.condition.domainType, 'thirdParty');
  assert.ok(third.condition.requestDomains.includes('video.example.org'), 'same options, merged');

  const important = rules.find((r) => r.condition.urlFilter === '||metrics.example.com/pixel.gif');
  assert.equal(important.priority, PRIORITY.important);

  const exceptions = rules.filter((r) => r.action.type === 'allow');
  assert.equal(exceptions.length, 2, 'two supported exceptions (the $document one is skipped)');
  assert.ok(exceptions.every((r) => r.priority === PRIORITY.allow));

  // duplicates of the same path rule collapse
  assert.equal(rules.filter((r) => r.condition.urlFilter === '||cdn.example.com/ads/banner.js').length, 1);

  assert.equal(skipped.cosmetic, 4);
  assert.equal(skipped.regex, 1);
  assert.equal(skipped['unsupported-option:redirect'], 1);
  assert.equal(skipped['unsupported-option:removeparam'], 1);
  assert.equal(skipped['unsupported-option:csp'], 1);
  assert.equal(skipped['unsupported-option:popup'], 1);
  assert.equal(skipped['unsupported-option:document'], 2, 'blocking and exception forms');
  assert.equal(skipped['unsupported-option:all'], 1);
  assert.ok(counts.rules < counts.convertedFilters, 'merging means fewer rules than filters');
});

test('no generated rule can block page navigation or be untargeted', () => {
  const rules = numbered(convertList(fixture).items);
  for (const r of rules) {
    assert.ok(!(r.condition.resourceTypes ?? []).includes('main_frame'));
    assert.ok(r.condition.urlFilter || r.condition.requestDomains);
  }
});

test('large domain groups are split into rules of at most DOMAINS_PER_RULE domains', () => {
  const text = Array.from({ length: DOMAINS_PER_RULE * 2 + 7 }, (_, i) => `||host${i}.example.com^`).join('\n');
  const { items, counts } = convertList(text);
  assert.equal(items.length, 3);
  assert.deepEqual(items.map((i) => i.rule.condition.requestDomains.length).sort((a, b) => a - b), [7, DOMAINS_PER_RULE, DOMAINS_PER_RULE]);
  assert.equal(counts.convertedFilters, DOMAINS_PER_RULE * 2 + 7);
  assert.deepEqual(validateRuleList(numbered(items)), []);
});

test('output is deterministic: the same list always gives the same rules', () => {
  assert.equal(JSON.stringify(convertList(fixture).items), JSON.stringify(convertList(fixture).items));
});

test('tiers: exceptions first, then domains, paths, generic; caps are respected and drops are counted', () => {
  const { items } = convertList(fixture);
  const kinds = items.map((i) => i.kind);
  assert.ok(kinds.includes('exception') && kinds.includes('domain') && kinds.includes('path') && kinds.includes('generic'));
  const t = buildTiers(items, items, { coreCap: 3, extendedCap: 2, privacyCap: 4 });
  assert.equal(t.core.length, 3);
  assert.equal(t.extended.length, 2);
  assert.equal(t.privacy.length, 4);
  assert.equal(t.dropped, (items.length - 5) + (items.length - 4));
  assert.deepEqual(t.core.slice(0, 2).map((r) => r.action.type), ['allow', 'allow'], 'exceptions load first');
  for (const tier of [t.core, t.extended, t.privacy]) {
    assert.deepEqual(tier.map((r) => r.id), tier.map((_, i) => i + 1), 'ids are 1..n inside each file');
    assert.deepEqual(validateRuleList(tier, { maxRules: 100000 }), []);
  }
});

test('validator: maxRules raises the limit only when asked, and never for default use', () => {
  const many = Array.from({ length: 5001 }, (_, i) => ({ id: i + 1, priority: 1, action: { type: 'block' }, condition: { urlFilter: `/ad${i}/x`, resourceTypes: ['script'] } }));
  assert.notEqual(validateRuleList(many).length, 0);
  assert.deepEqual(validateRuleList(many, { maxRules: 6000 }), []);
  assert.notEqual(validateRuleList(many, { maxRules: 5000 }).length, 0);
});

test('readHeader reads the title, version and licence lines', () => {
  const h = readHeader(fixture);
  assert.equal(h.title, 'Sample EasyList');
  assert.equal(h.version, '202601010000');
  assert.equal(h.license, 'https://easylist.to/pages/licence.html');
});

// ---- the build script, end to end, on the sample list (no network) ----
import { buildLists, reportText, DEFAULT_CAPS } from '../scripts/build-lists.mjs';
import { mkdtempSync, writeFileSync as wf, readFileSync as rf, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';

test('buildLists: validates every tier and reports honestly', () => {
  const r = buildLists(fixture, fixture, DEFAULT_CAPS);
  assert.deepEqual(r.problems, []);
  assert.ok(r.summary.core > 0);
  assert.equal(r.sources.easylist.header.title, 'Sample EasyList');
  assert.match(r.sources.easylist.sha256, /^[0-9a-f]{64}$/);
  const text = reportText(r);
  assert.match(text, /filter lines/);
  assert.match(text, /skipped/);
  assert.match(text, /Tiers: core/);
});

test('npm run lists works offline from the cache and writes only the expected files', () => {
  const dir = mkdtempSync(join(tmpdir(), 'mad-lists-'));
  wf(join(dir, 'easylist.txt'), fixture);
  wf(join(dir, 'easyprivacy.txt'), fixture);
  const script = fileURLToPath(new URL('../scripts/build-lists.mjs', import.meta.url));
  const run = spawnSync(process.execPath, [script, '--cache', dir, '--out', join(dir, 'out'), '--sizes', join(dir, 'sizes.js')], { encoding: 'utf8' });
  assert.equal(run.status, 0, run.stderr);
  for (const f of ['core.json', 'extended.json', 'privacy.json', 'SOURCES.json']) assert.ok(existsSync(join(dir, 'out', f)), f);
  const core = JSON.parse(rf(join(dir, 'out', 'core.json'), 'utf8'));
  assert.deepEqual(validateRuleList(core, { maxRules: 30000 }), []);
  const again = spawnSync(process.execPath, [script, '--cache', dir, '--out', join(dir, 'out'), '--sizes', join(dir, 'sizes.js')], { encoding: 'utf8' });
  assert.equal(rf(join(dir, 'out', 'core.json'), 'utf8'), JSON.stringify(core) + '\n', 'same input, same output');
  assert.equal(again.status, 0);
});

test('npm run lists says how to fix a missing cache, and refuses bad numbers', () => {
  const dir = mkdtempSync(join(tmpdir(), 'mad-lists-'));
  const script = fileURLToPath(new URL('../scripts/build-lists.mjs', import.meta.url));
  const missing = spawnSync(process.execPath, [script, '--cache', dir, '--out', join(dir, 'o'), '--sizes', join(dir, 'sizes.js')], { encoding: 'utf8' });
  assert.notEqual(missing.status, 0);
  assert.match(missing.stderr, /npm run lists:fetch/);
  const bad = spawnSync(process.execPath, [script, '--cache', dir, '--core-cap', 'abc'], { encoding: 'utf8' });
  assert.notEqual(bad.status, 0);
  assert.match(bad.stderr, /whole number/);
});

test('buildLists: generic pattern rules go to Extended, not into Core, even when Core has room', () => {
  const r = buildLists(fixture, fixture, DEFAULT_CAPS);
  const generic = (rule) => rule.condition.urlFilter !== undefined && !rule.condition.urlFilter.startsWith('||');
  assert.ok(r.tiers.core.every((rule) => !generic(rule) || rule.action.type === 'allow'), 'no generic block rule in Core');
  assert.ok(r.tiers.extended.length > 0 && r.tiers.extended.every(generic), 'Extended holds the generic rules');
});
