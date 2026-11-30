// Browser privacy switches: "Block cross-site cookies" and "WebRTC leak protection". Pure and unit-tested.
//
// Both use Chrome's own privacy settings (chrome.privacy), which need the OPTIONAL "privacy" permission.
// Chrome asks for it only when you switch one of them on. They are BROWSER-WIDE settings, not per site:
//   - There is no per-site pause for them. To allow cookies for one site, use Chrome's own list
//     "Sites that can always use cookies" (chrome://settings/cookies); Chrome keeps honouring it.
//   - If another extension or your organisation already controls the setting, Chrome ignores ours, and the
//     settings page says so.
//
// What they really do (and do not do):
//   Block cross-site cookies  thirdPartyCookiesAllowed = false. Third-party sites cannot set cookies. Some sites
//                             (logins through another company, embedded payments) may break.
//   WebRTC leak protection    webRTCIPHandlingPolicy = default_public_interface_only. A web page can no longer read
//                             your local network addresses through WebRTC. Your PUBLIC address stays visible to
//                             every site you visit, as it always is. Only a VPN or proxy changes that, and an
//                             extension cannot do it honestly on its own, so MAD Blocker does not claim to.

export const PRIVACY_PERMISSION = 'privacy';
export const WEBRTC_POLICY = 'default_public_interface_only';
export const PRIVACY_FEATURES = Object.freeze(['blockThirdPartyCookies', 'webrtcProtect']);

/** What Chrome's privacy settings should be for these settings. null means "give control back to Chrome". */
export function planPrivacy(settings) {
  const on = settings.enabled === true;
  return {
    blockThirdPartyCookies: on && settings.features.blockThirdPartyCookies === true,
    webrtcPolicy: on && settings.features.webrtcProtect === true ? WEBRTC_POLICY : null
  };
}

const CONTROL_TEXT = {
  controlled_by_other_extensions: 'another extension controls this setting, so Chrome ignores MAD Blocker here',
  not_controllable: 'your organisation or Chrome locks this setting',
  unavailable: 'this version of Chrome does not offer it'
};

/**
 * One plain sentence about a switched-on privacy feature that is not working, or '' when all is well.
 * `status` is { permission: boolean, cookies: levelOfControl|null, webrtc: levelOfControl|null }.
 */
export function privacyProblem(feature, settings, status) {
  if (!PRIVACY_FEATURES.includes(feature)) return '';
  if (settings.features[feature] !== true || !status) return '';
  if (!status.permission) return `Chrome has not been given the 'privacy' permission, so this is not working yet. Switch it off and on again and allow the request.`;
  const control = feature === 'blockThirdPartyCookies' ? status.cookies : status.webrtc;
  if (control && CONTROL_TEXT[control]) return `Not working: ${CONTROL_TEXT[control]}.`;
  return '';
}
