import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
import { shouldOpenWelcome, PRESETS, WELCOME_PAGE } from '../src/shared/welcome.js';
import { LEVELS } from '../src/shared/settings.js';
import { LEVEL_TIERS } from '../src/shared/list-tiers.js';

const root = (p) => new URL('../' + p, import.meta.url);

test('the welcome page opens on a fresh install only', () => {
  assert.equal(shouldOpenWelcome({ reason: 'install' }), true);
  for (const reason of ['update', 'chrome_update', 'shared_module_update', undefined, 5]) assert.equal(shouldOpenWelcome({ reason }), false);
  for (const bad of [null, undefined, 'install', 5, []]) assert.equal(shouldOpenWelcome(bad), false);
});

test('presets are exactly the real protection levels, with one recommendation: the default', () => {
  assert.deepEqual(PRESETS.map((p) => p.level), [...LEVELS]);
  assert.deepEqual(PRESETS.filter((p) => p.recommended).map((p) => p.level), ['balanced']);
  for (const p of PRESETS) assert.ok(LEVEL_TIERS[p.level], p.level);
});

test('the wording of each preset matches what the level really does', () => {
  const light = PRESETS.find((p) => p.level === 'light').text;
  const strict = PRESETS.find((p) => p.level === 'strict').text;
  assert.deepEqual(LEVEL_TIERS.light, ['list_core']);
  assert.match(light, /core ad rules only/i);
  assert.ok(LEVEL_TIERS.strict.includes('list_privacy') && !LEVEL_TIERS.balanced.includes('list_privacy'));
  assert.match(strict, /tracker/i);
  assert.match(strict, /pop-under/i);
});

test('the welcome page files exist, load only local files, and use no inline script or innerHTML', () => {
  for (const f of [WELCOME_PAGE, 'src/welcome/welcome.css', 'src/welcome/welcome.js']) assert.ok(existsSync(root(f)), f);
  const html = readFileSync(root(WELCOME_PAGE), 'utf8');
  assert.doesNotMatch(html, /<script(?![^>]*\bsrc=)/i, 'no inline script');
  assert.doesNotMatch(html, /\son[a-z]+\s*=/i, 'no inline event handlers');
  for (const [, ref] of html.matchAll(/(?:src|href)="([^"#?]+)"/g)) {
    assert.ok(!/^https?:|^\/\//.test(ref), ref);
    assert.ok(existsSync(new URL(ref, root(WELCOME_PAGE))), `missing ${ref}`);
  }
  const js = readFileSync(root('src/welcome/welcome.js'), 'utf8').replace(/^\s*\/\/.*$/gm, ''); // comments may mention the words
  assert.doesNotMatch(js, /innerHTML|eval\(|fetch\(|XMLHttpRequest/);
  assert.match(js, /type: 'setLevel'/);
});

test('the service worker opens it only through shouldOpenWelcome, and needs no tabs permission', () => {
  const sw = readFileSync(root('src/background/service-worker.js'), 'utf8');
  assert.match(sw, /if \(shouldOpenWelcome\(details\)\)/);
  const manifest = JSON.parse(readFileSync(root('manifest.json'), 'utf8'));
  assert.ok(!(manifest.permissions ?? []).includes('tabs'));
});
