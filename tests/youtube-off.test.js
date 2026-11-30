import { test } from 'node:test';
import assert from 'node:assert/strict';
import { validateSettings, setFeature } from '../src/shared/settings.js';
import {
  buildYoutubeOffRules, buildDynamicRules, YOUTUBE_OFF_ID, YOUTUBE_OFF_PRIORITY, ALLOW_RULE_PRIORITY, AGGRESSIVE_RULE_PRIORITY
} from '../src/shared/rules.js';
import { validateRuleList } from '../src/shared/rules-validate.js';
import { PRIORITY } from '../scripts/lib/list-convert.mjs';

const off = () => setFeature(validateSettings({}), 'youtubeNetwork', false);

test('no YouTube exception while the YouTube network switch is on (the default)', () => {
  assert.deepEqual(buildYoutubeOffRules(validateSettings({})), []);
});

test('switching it off adds one narrow exception that only names youtube.com', () => {
  const rules = buildYoutubeOffRules(off());
  assert.equal(rules.length, 1);
  assert.equal(rules[0].id, YOUTUBE_OFF_ID);
  assert.equal(rules[0].action.type, 'allow');
  assert.deepEqual(rules[0].condition.requestDomains, ['youtube.com']);
  assert.ok(!rules[0].condition.resourceTypes.includes('main_frame'));
  assert.deepEqual(validateRuleList(rules), []);
});

test('its priority beats every list rule and the pop-under rules, but never a paused site', () => {
  assert.ok(YOUTUBE_OFF_PRIORITY > PRIORITY.important);
  assert.ok(YOUTUBE_OFF_PRIORITY > AGGRESSIVE_RULE_PRIORITY);
  assert.ok(YOUTUBE_OFF_PRIORITY < ALLOW_RULE_PRIORITY);
});

test('it joins the dynamic rules without id clashes, and disappears when MAD Blocker is off', () => {
  const rules = buildDynamicRules(setFeature(validateSettings({ level: 'strict', sites: [{ host: 'a.com', mode: 'paused' }, { host: 'b.com', mode: 'aggressive' }] }), 'youtubeNetwork', false));
  assert.equal(new Set(rules.map((r) => r.id)).size, rules.length);
  assert.ok(rules.some((r) => r.id === YOUTUBE_OFF_ID));
  assert.deepEqual(validateRuleList(rules), []);
  assert.deepEqual(buildDynamicRules({ ...off(), enabled: false }), []);
});
