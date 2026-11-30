import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { validateSettings, setFeature } from '../src/shared/settings.js';
import { buildYoutubeOffRules, buildDynamicRules, rulesetPlan } from '../src/shared/rules.js';

const src = (p) => readFileSync(new URL('../' + p, import.meta.url), 'utf8');
const gentle = () => setFeature(validateSettings({}), 'youtubeGentle', true);

test('gentle YouTube mode is off by default', () => {
  assert.equal(validateSettings({}).features.youtubeGentle, false);
  assert.equal(validateSettings({ features: { youtubeGentle: 'yes' } }).features.youtubeGentle, false);
});

test('gentle mode lets YouTube requests through and drops the YouTube rule file', () => {
  const s = gentle();
  assert.equal(buildYoutubeOffRules(s).length, 1);
  assert.deepEqual(buildYoutubeOffRules(s)[0].condition.requestDomains, ['youtube.com']);
  assert.ok(buildDynamicRules(s).some((r) => r.action.type === 'allow' && r.condition.requestDomains?.[0] === 'youtube.com'));
  const plan = rulesetPlan(s);
  assert.ok(plan.disable.includes('youtube_rules') && !plan.enable.includes('youtube_rules'));
  assert.ok(plan.enable.includes('default_rules'), 'the other rules stay on');
});

test('without gentle mode nothing changes', () => {
  assert.deepEqual(buildYoutubeOffRules(validateSettings({})), []);
  assert.ok(rulesetPlan(validateSettings({})).enable.includes('youtube_rules'));
});

test('the content script turns pruning off and sets "gentle" for the player script', () => {
  const s = src('src/content/page-cleanup.js');
  assert.match(s, /setAttribute\('data-mad-yt', 'gentle'\)/);
  assert.match(s, /youtubeGentle === true/);
});

test('gentle mode never fast-forwards or seeks (checked in the source)', () => {
  const s = src('src/content/youtube.js');
  const at = s.indexOf('if (gentle) {');
  const rate = s.indexOf('video.playbackRate = 16');
  const seek = s.indexOf('video.currentTime =');
  assert.ok(at > 0 && at < rate && rate < seek, 'the gentle branch returns before speeding up or seeking');
  assert.match(s.slice(at, rate), /return;/);
});

test('auto-reject never clicks accept-style buttons: no accept word in its selectors or labels', () => {
  const s = src('src/content/cookie-reject.js');
  const lists = s.slice(s.indexOf('const KNOWN_BUTTONS'), s.indexOf('const BANNER_BOX'));
  // ('disagree' is Didomi's reject button; 'continue without accepting' is a reject label)
  assert.doesNotMatch(lists.replace(/disagree|continue without accepting/gi, ''), /accept|agree|allow|consent-all|accept-all|ok['"]/i);
  assert.match(lists, /reject|decline|deny|refuse|necessary|essential/i);
});

test('auto-reject is top-frame only, time-limited, makes no requests and sends no messages', () => {
  const s = src('src/content/cookie-reject.js');
  assert.match(s, /window\.top !== window/);
  assert.match(s, /WATCH_MS = 12000/);
  for (const bad of [/fetch\s*\(/, /XMLHttpRequest/, /sendMessage/, /innerHTML/, /eval\s*\(/, /document\.cookie/, /localStorage/]) assert.doesNotMatch(s, bad);
  assert.match(s, /features\.cookieReject === true/);
});
