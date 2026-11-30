// Auto-reject cookie banners (opt-in: the "Auto-reject cookie banners" switch, off by default).
//
// What it does, and what it deliberately does not:
//  - It looks for the "Reject / Decline / Only necessary" button of a cookie banner and clicks it, ONCE per page load.
//    It never clicks "Accept", never opens a "preferences" panel, and never fills in anything.
//  - Two ways to find the button: (1) the button ids/classes of well-known consent tools, (2) a button with exactly
//    one of a short list of English "reject" labels that sits inside a box that mentions cookies.
//    Other languages and unusual banners are not handled: the banner just stays (or stays hidden, if the
//    "Hide cookie banners" protection is on, which keeps working as before).
//  - It watches the page for at most 12 seconds, then stops. No page scanning afterwards.
//  - Top-level pages only (not iframes). It reads only the settings from storage. It sends no messages and makes no
//    network requests, and it never reads page text beyond the banner's own button labels.
//  - Pausing the site, turning MAD Blocker off, or switching the protection off stops it.
// Clicking "reject" is the same thing you would do by hand; some sites show a banner again next visit.
(() => {
  'use strict';
  if (window.top !== window) return;
  const root = document.documentElement;
  if (!root) return;

  const WATCH_MS = 12000;
  const CHECK_DELAY_MS = 250;

  // Reject buttons of common consent tools.
  const KNOWN_BUTTONS = [
    '#onetrust-reject-all-handler',
    '#CybotCookiebotDialogBodyButtonDecline',
    '#CybotCookiebotDialogBodyLevelButtonLevelOptinDeclineAll',
    '#didomi-notice-disagree-button',
    '.cky-btn-reject',
    '.cmplz-deny',
    '.osano-cm-denyAll',
    '[data-testid="uc-deny-all-button"]',
    '.cm-btn-decline',
    '.iubenda-cs-reject-btn',
    '[data-tid="banner-decline"]',
    '#cn-refuse-cookie'
  ];
  const REJECT_LABELS = new Set([
    'reject', 'reject all', 'reject all cookies', 'decline', 'decline all', 'decline all cookies', 'deny', 'deny all',
    'refuse', 'refuse all', 'only necessary', 'necessary only', 'only necessary cookies', 'necessary cookies only',
    'only essential', 'essential only', 'only essential cookies', 'essential cookies only', 'reject non-essential',
    'reject non-essential cookies', 'reject optional cookies', 'use necessary cookies only', 'continue without accepting'
  ]);
  const BANNER_BOX = '[id*="cookie" i],[class*="cookie" i],[id*="consent" i],[class*="consent" i],[id*="gdpr" i],[class*="gdpr" i],[role="dialog"],[aria-modal="true"]';

  const normalize = (text) => String(text).replace(/[\s ]+/g, ' ').trim().toLowerCase().replace(/[.!]+$/, '');

  // Same site matching as page-cleanup.js (content scripts cannot import modules).
  function isPaused(sites, host) {
    if (!Array.isArray(sites)) return false;
    let best = null;
    for (const entry of sites) {
      if (!entry || typeof entry.host !== 'string') continue;
      if (host === entry.host || host.endsWith('.' + entry.host)) {
        if (!best || entry.host.length > best.host.length) best = entry;
      }
    }
    return best !== null && best.mode === 'paused';
  }

  const usable = (el) => el instanceof HTMLElement && !el.disabled && el.getAttribute('aria-disabled') !== 'true';

  function findKnown() {
    for (const selector of KNOWN_BUTTONS) {
      const el = document.querySelector(selector);
      if (el && usable(el)) return el;
    }
    return null;
  }

  function findByLabel() {
    const candidates = document.querySelectorAll('button, [role="button"], a[href="#"], input[type="button"], input[type="submit"]');
    for (const el of candidates) {
      if (!usable(el)) continue;
      const label = normalize(el.tagName === 'INPUT' ? el.value : el.textContent);
      if (label.length > 40 || !REJECT_LABELS.has(label)) continue;
      const box = el.closest(BANNER_BOX);
      if (box && /cookie|consent/i.test(box.textContent.slice(0, 4000))) return el;
    }
    return null;
  }

  let done = false;
  let observer = null;
  let timer = null;
  let stopAt = 0;

  function stop() {
    done = true;
    if (observer) observer.disconnect();
    observer = null;
    if (timer !== null) clearTimeout(timer);
    timer = null;
  }

  function check() {
    timer = null;
    if (done) return;
    try {
      const button = findKnown() || findByLabel();
      if (button) {
        stop();
        button.click();
        return;
      }
    } catch {
      stop(); // never let a page change break the page: just stop looking
      return;
    }
    if (Date.now() > stopAt) stop();
  }

  function schedule() {
    if (done || timer !== null) return;
    timer = setTimeout(check, CHECK_DELAY_MS);
  }

  function start() {
    if (observer || done) return;
    stopAt = Date.now() + WATCH_MS;
    observer = new MutationObserver(schedule);
    observer.observe(root, { childList: true, subtree: true });
    schedule();
    setTimeout(() => { if (!done) stop(); }, WATCH_MS + CHECK_DELAY_MS);
  }

  function wanted(settings) {
    const s = settings && typeof settings === 'object' ? settings : {};
    const host = location.hostname.toLowerCase().replace(/\.+$/, '');
    return s.enabled !== false && !isPaused(s.sites, host) && !!s.features && s.features.cookieReject === true;
  }

  chrome.storage.local.get('settings').then((r) => { if (wanted(r.settings)) start(); }).catch(() => {});
})();
