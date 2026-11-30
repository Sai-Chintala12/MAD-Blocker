import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  CATEGORIES, RULESET_CATEGORY, DEFAULT_RULE_CATEGORY, categoryOf, summarizeMatches, rulesetsToRead, parseBadgeText, formatCount
} from '../src/shared/blocked-count.js';
import { STATIC_RULESETS, AGGRESSIVE_BASE_ID, STRICT_BASE_ID, YOUTUBE_OFF_ID } from '../src/shared/rules.js';

const m = (rulesetId, ruleId) => ({ rule: { rulesetId, ruleId }, tabId: 1, timeStamp: 0 });
const blocks = () => 'block';

test('every static rule file in the manifest has a group, so no block is silently left out', () => {
  const manifest = JSON.parse(readFileSync(new URL('../manifest.json', import.meta.url), 'utf8'));
  for (const { id } of manifest.declarative_net_request.rule_resources) {
    assert.ok(id === 'default_rules' || RULESET_CATEGORY[id], `${id} has no group in blocked-count.js`);
  }
  for (const group of Object.values(RULESET_CATEGORY)) assert.ok(CATEGORIES.includes(group));
  for (const id of Object.keys(STATIC_RULESETS)) assert.ok(id === 'default_rules' || RULESET_CATEGORY[id]);
});

test('default_rules groups match the rule file (1 ads, 2 trackers, 3 pop-ups)', () => {
  const rules = JSON.parse(readFileSync(new URL('../rules/default-rules.json', import.meta.url), 'utf8'));
  assert.deepEqual(rules.map((r) => r.id).sort(), Object.keys(DEFAULT_RULE_CATEGORY).map(Number).sort());
});

test('matches are grouped by rule file', () => {
  const got = summarizeMatches([m('list_core', 5), m('list_extended', 9), m('youtube_rules', 1), m('list_privacy', 3), m('streaming_rules', 1), m('tracking_rules', 7), m('default_rules', 2)], blocks);
  assert.deepEqual(got, { ads: 3, trackers: 2, popups: 1, links: 1, total: 7 });
});

test('allow rules are never counted (list exceptions, paused sites, the YouTube exception)', () => {
  const actionOf = (set, id) => (id <= 2 ? 'allow' : 'block');
  const got = summarizeMatches([m('list_core', 1), m('list_core', 2), m('list_core', 3), m('_dynamic', 5), m('_dynamic', YOUTUBE_OFF_ID), m('_session', 1)], actionOf);
  assert.deepEqual(got, { ads: 1, trackers: 0, popups: 0, links: 0, total: 1 });
});

test('dynamic pop-under rules count as pop-ups', () => {
  assert.equal(categoryOf('_dynamic', AGGRESSIVE_BASE_ID), 'popups');
  assert.equal(categoryOf('_dynamic', STRICT_BASE_ID + 2), 'popups');
  assert.equal(categoryOf('_dynamic', 1), null, 'per-site allow rule');
  assert.equal(categoryOf('_dynamic', YOUTUBE_OFF_ID), null);
});

test('a rule that cannot be looked up is not counted, so the number is never too high', () => {
  assert.deepEqual(summarizeMatches([m('list_core', 4)], () => undefined), { ads: 0, trackers: 0, popups: 0, links: 0, total: 0 });
});

test('junk input never throws and counts nothing', () => {
  for (const junk of [null, undefined, 5, 'x', {}, [null, 1, 'a', {}, { rule: null }, { rule: { rulesetId: 5, ruleId: 'x' } }, m('unknown', 1), m('list_core', 1.5)]]) {
    assert.equal(summarizeMatches(junk, blocks).total, 0);
  }
});

test('only the static files that were matched are read', () => {
  assert.deepEqual(rulesetsToRead([m('list_core', 1), m('list_core', 2), m('_dynamic', 1), m('nope', 1), m('default_rules', 1)]), ['list_core', 'default_rules']);
  assert.deepEqual(rulesetsToRead(null), []);
});

test('the icon text is read, and anything odd gives null (shown as nothing)', () => {
  assert.deepEqual(parseBadgeText(''), { count: 0, atLeast: false });
  assert.deepEqual(parseBadgeText('12'), { count: 12, atLeast: false });
  assert.deepEqual(parseBadgeText(' 999+ '), { count: 999, atLeast: true });
  for (const bad of ['1.5k', 'abc', '-1', '1e3', null, undefined, 5, '99999999999']) assert.equal(parseBadgeText(bad), null);
});

test('numbers are formatted with separators and bad input is 0', () => {
  assert.equal(formatCount(1234567), '1,234,567');
  assert.equal(formatCount(-1), '0');
  assert.equal(formatCount(1.5), '0');
});
