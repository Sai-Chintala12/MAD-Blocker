import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { planPrivacy, privacyProblem, WEBRTC_POLICY, PRIVACY_PERMISSION } from '../src/shared/privacy.js';
import { validateSettings, setFeature, summarizeSettings } from '../src/shared/settings.js';

const withOn = (...names) => names.reduce((s, n) => setFeature(s, n, true), validateSettings({}));

test('both privacy switches are off by default and nothing is requested then', () => {
  assert.deepEqual(planPrivacy(validateSettings({})), { blockThirdPartyCookies: false, webrtcPolicy: null });
});

test('switches map to exactly one Chrome setting each', () => {
  assert.deepEqual(planPrivacy(withOn('blockThirdPartyCookies')), { blockThirdPartyCookies: true, webrtcPolicy: null });
  assert.deepEqual(planPrivacy(withOn('webrtcProtect')), { blockThirdPartyCookies: false, webrtcPolicy: WEBRTC_POLICY });
});

test('WebRTC policy is the one that hides local addresses and does not break calls', () => {
  assert.equal(WEBRTC_POLICY, 'default_public_interface_only');
});

test('turning MAD Blocker off hands both settings back to Chrome', () => {
  const s = { ...withOn('blockThirdPartyCookies', 'webrtcProtect'), enabled: false };
  assert.deepEqual(planPrivacy(s), { blockThirdPartyCookies: false, webrtcPolicy: null });
});

test('the settings page explains why a switched-on feature is not working', () => {
  const s = withOn('blockThirdPartyCookies', 'webrtcProtect');
  assert.match(privacyProblem('webrtcProtect', s, { permission: false, cookies: null, webrtc: null }), /privacy.*permission/i);
  assert.match(privacyProblem('blockThirdPartyCookies', s, { permission: true, cookies: 'controlled_by_other_extensions', webrtc: 'controlled_by_this_extension' }), /another extension/);
  assert.equal(privacyProblem('webrtcProtect', s, { permission: true, cookies: 'controlled_by_other_extensions', webrtc: 'controlled_by_this_extension' }), '');
  assert.match(privacyProblem('webrtcProtect', s, { permission: true, cookies: 'x', webrtc: 'not_controllable' }), /locks/);
  assert.equal(privacyProblem('webrtcProtect', validateSettings({}), { permission: false }), '', 'nothing to say about a switch that is off');
  assert.equal(privacyProblem('nope', s, { permission: false }), '');
});

test('the import preview mentions every new switch that is on', () => {
  const lines = summarizeSettings(withOn('youtubeGentle', 'cookieReject', 'blockThirdPartyCookies', 'webrtcProtect')).join('\n');
  for (const word of [/Gentle YouTube/, /Auto-reject/, /cross-site cookies/, /WebRTC/]) assert.match(lines, word);
  assert.doesNotMatch(summarizeSettings(validateSettings({})).join('\n'), /Gentle|Auto-reject|cross-site|WebRTC/);
});

test("'privacy' is optional only, and asked for at runtime", () => {
  const manifest = JSON.parse(readFileSync(new URL('../manifest.json', import.meta.url), 'utf8'));
  assert.ok(manifest.optional_permissions.includes(PRIVACY_PERMISSION));
  assert.ok(!(manifest.permissions ?? []).includes(PRIVACY_PERMISSION));
});

test('the service worker only touches the two privacy settings while a switch is on, and clears them otherwise', () => {
  const src = readFileSync(new URL('../src/background/service-worker.js', import.meta.url), 'utf8');
  assert.match(src, /thirdPartyCookiesAllowed, plan\.blockThirdPartyCookies \? false : null/);
  assert.match(src, /setting\.clear\(\{\}\)/);
  assert.match(src, /controlled_by_this_extension/);
});
