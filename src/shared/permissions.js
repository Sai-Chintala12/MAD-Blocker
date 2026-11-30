// Runtime permission helper for extension pages (popup, options).
// chrome.permissions.request() only works directly inside a user click or
// change handler, so callers must await this FIRST in their handler.
import { POPUP_PERMISSION } from './popups.js';
import { TRACKING_ORIGINS } from './tracking.js';
import { PRIVACY_PERMISSION } from './privacy.js';

export async function requestPopupPermission() {
  try {
    return await chrome.permissions.request({ permissions: [POPUP_PERMISSION] });
  } catch {
    return false;
  }
}

// "Clean tracking links" needs Chrome's optional website access, asked for only when it is switched on.
export async function requestTrackingPermission() {
  try {
    return await chrome.permissions.request({ origins: [...TRACKING_ORIGINS] });
  } catch {
    return false;
  }
}

// Give the access back when the protection is switched off.
export async function removeTrackingPermission() {
  try {
    await chrome.permissions.remove({ origins: [...TRACKING_ORIGINS] });
  } catch {
    // Nothing to remove, or Chrome refused: the protection is off either way.
  }
}

// "Block cross-site cookies" and "WebRTC leak protection" need Chrome's optional 'privacy' permission.
export async function requestPrivacyPermission() {
  try {
    return await chrome.permissions.request({ permissions: [PRIVACY_PERMISSION] });
  } catch {
    return false;
  }
}

export async function removePrivacyPermission() {
  try {
    await chrome.permissions.remove({ permissions: [PRIVACY_PERMISSION] });
  } catch {
    // Nothing to remove: the settings were already handed back to Chrome.
  }
}
