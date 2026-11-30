// First-run welcome page: when it opens, and the presets it offers. Pure and unit-tested.
//
// It opens ONLY on a fresh install (never on an update, a browser update, or a reload of the extension), once,
// in a normal tab. It collects nothing and makes no network request. Choosing a preset sends the same
// "setLevel" request the popup already uses; nothing else is changed.

export const WELCOME_PAGE = 'src/welcome/welcome.html';

export function shouldOpenWelcome(details) {
  return details !== null && typeof details === 'object' && details.reason === 'install';
}

// Wording must match what the level really does (see list-tiers.js and rules.js).
export const PRESETS = Object.freeze([
  {
    level: 'light',
    title: 'Light',
    text: 'The core ad rules only. The fewest rules and the least chance of breaking a site.'
  },
  {
    level: 'balanced',
    title: 'Balanced',
    text: 'Core ad rules plus extra pattern rules. A good default for most people.',
    recommended: true
  },
  {
    level: 'strict',
    title: 'Strict',
    text: 'Everything in Balanced, plus tracker rules and pop-under blocking on every site. Blocks the most, and is the most likely to break a site.'
  }
]);
