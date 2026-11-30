import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import {
  TRACKING_PARAMS, TRACKING_ORIGINS, buildTrackingRules, validateTrackingRules, MAX_TRACKING_RULES
} from '../src/shared/tracking.js';
import { STATIC_RULESETS, rulesetPlan } from '../src/shared/rules.js';
import { validateSettings, summarizeSettings } from '../src/shared/settings.js';

const root = fileURLToPath(new URL('../', import.meta.url));
const read = (p) => JSON.parse(readFileSync(root + p, 'utf8'));
const manifest = read('manifest.json');

test('the generated rules pass the strict check, and the shipped file matches them exactly', () => {
  const rules = buildTrackingRules();
  assert.deepEqual(validateTrackingRules(rules), []);
  assert.equal(rules.length, TRACKING_PARAMS.length * 2);
  assert.deepEqual(read('rules/tracking-rules.json'), rules, 'run: npm run tracking');
});

test('each rule only removes parameters, on top-level GET page loads', () => {
  for (const rule of buildTrackingRules()) {
    assert.equal(rule.action.type, 'redirect');
    assert.deepEqual(Object.keys(rule.action.redirect), ['transform']);
    assert.deepEqual(Object.keys(rule.action.redirect.transform), ['queryTransform']);
    assert.deepEqual(Object.keys(rule.action.redirect.transform.queryTransform), ['removeParams']);
    assert.deepEqual(rule.condition.resourceTypes, ['main_frame']);
    assert.deepEqual(rule.condition.requestMethods, ['get']);
    assert.match(rule.condition.urlFilter, /^[?&][A-Za-z0-9_]+=$/);
  }
});

test('the parameter list is tracking tags only: nothing a site needs to work', () => {
  for (const name of ['ref', 'id', 'token', 'state', 'code', 'q', 'page', 'lang', 'redirect', 'url', 'next', 'session', 'si', 't']) {
    assert.ok(!TRACKING_PARAMS.includes(name), `${name} must never be removed`);
  }
  assert.ok(TRACKING_PARAMS.includes('utm_source') && TRACKING_PARAMS.includes('fbclid') && TRACKING_PARAMS.includes('gclid'));
  assert.equal(new Set(TRACKING_PARAMS).size, TRACKING_PARAMS.length, 'no duplicates');
});

test('the strict check refuses everything except "remove these parameters"', () => {
  const good = () => buildTrackingRules(['utm_source']).slice(0, 1);
  assert.deepEqual(validateTrackingRules(good()), []);
  const bad = (change) => { const [r] = good(); change(r); return validateTrackingRules([r]); };
  assert.notEqual(bad((r) => { r.action.redirect = { url: 'https://evil.example/' }; }).length, 0, 'redirect to a URL');
  assert.notEqual(bad((r) => { r.action.redirect.transform.host = 'evil.example'; }).length, 0, 'change the host');
  assert.notEqual(bad((r) => { r.action.redirect.transform.path = '/x'; }).length, 0, 'change the path');
  assert.notEqual(bad((r) => { r.action.redirect.transform.queryTransform.addOrReplaceParams = [{ key: 'a', value: 'b' }]; }).length, 0, 'add a parameter');
  assert.notEqual(bad((r) => { r.action = { type: 'block' }; }).length, 0, 'a different action');
  assert.notEqual(bad((r) => { r.action = { type: 'modifyHeaders' }; }).length, 0, 'modify headers');
  assert.notEqual(bad((r) => { r.condition.resourceTypes = ['main_frame', 'script']; }).length, 0, 'sub-resources');
  assert.notEqual(bad((r) => { r.condition.resourceTypes = ['sub_frame']; }).length, 0, 'frames');
  assert.notEqual(bad((r) => { delete r.condition.requestMethods; }).length, 0, 'any method (would break form posts)');
  assert.notEqual(bad((r) => { r.condition.requestMethods = ['post']; }).length, 0, 'POST');
  assert.notEqual(bad((r) => { r.condition.regexFilter = '.*'; }).length, 0, 'regex');
  assert.notEqual(bad((r) => { r.condition.urlFilter = '*'; }).length, 0, 'matches everything');
  assert.notEqual(bad((r) => { r.condition.urlFilter = '/utm_source='; }).length, 0, 'path separator');
  assert.notEqual(bad((r) => { r.condition.requestDomains = ['a.com']; }).length, 0, 'extra condition');
  assert.notEqual(bad((r) => { r.action.redirect.transform.queryTransform.removeParams = ['a b']; }).length, 0, 'odd name');
  assert.notEqual(bad((r) => { r.action.redirect.transform.queryTransform.removeParams = []; }).length, 0, 'empty list');
  assert.notEqual(bad((r) => { r.action.redirect.transform.queryTransform.removeParams = ['other']; }).length, 0, 'matched name not removed');
  assert.notEqual(bad((r) => { r.priority = 99; }).length, 0, 'priority');
  assert.notEqual(validateTrackingRules(Array.from({ length: MAX_TRACKING_RULES + 1 }, (_, i) => ({ ...good()[0], id: i + 1 }))).length, 0, 'too many');
  assert.notEqual(validateTrackingRules({}).length, 0);
  assert.notEqual(validateTrackingRules([null, 5, 'x', []]).length, 0);
});

test('it is opt-in: off by default, switched on only by the setting, and never while MAD Blocker is off', () => {
  assert.equal(STATIC_RULESETS.tracking_rules, 'trackingParams');
  assert.ok(rulesetPlan(validateSettings({})).disable.includes('tracking_rules'));
  assert.ok(rulesetPlan(validateSettings({ features: { trackingParams: true } })).enable.includes('tracking_rules'));
  assert.ok(!rulesetPlan(validateSettings({ enabled: false, features: { trackingParams: true } })).enable.includes('tracking_rules'));
});

test('the manifest declares the rules switched off, and the website access only as an optional permission', () => {
  const entry = manifest.declarative_net_request.rule_resources.find((r) => r.id === 'tracking_rules');
  assert.ok(entry && entry.enabled === false && entry.path === 'rules/tracking-rules.json');
  assert.equal(manifest.host_permissions, undefined);
  assert.deepEqual(manifest.optional_host_permissions, [...TRACKING_ORIGINS]);
  assert.ok(!(manifest.permissions ?? []).some((p) => /^(https?|<all_urls>|\*)/.test(p)), 'no host pattern among the permissions');
});

test('an imported file that turns it on says so in the confirmation text', () => {
  assert.ok(summarizeSettings(validateSettings({ features: { trackingParams: true } })).some((l) => /tracking links/i.test(l)));
  assert.ok(!summarizeSettings(validateSettings({})).some((l) => /tracking links|switched off/i.test(l)), 'off by default is not "switched off"');
});
