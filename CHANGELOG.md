# Changelog

## Version 0.10.0

### Added
- **Blocked count** in the popup ("On this page"): the toolbar badge shows how many requests were blocked on the tab, and the popup shows the total with an Ads / Trackers / Pop-ups split when Chrome allows it. It adds no permission. It counts blocked web requests, not ads you would have seen. If Chrome refuses the split, only the total is shown and nothing is invented.
- **Welcome page** with a Light / Balanced / Strict picker. It opens once, on first install only (never on update), and can be reopened from the settings page.
- **Gentle YouTube mode** (off by default): a softer fallback if YouTube shows its "ad blockers are not allowed" warning. Ads play but are muted, and Skip is clicked when YouTube offers it. It blocks nothing on youtube.com and changes nothing in the player data. Real-browser tests check that it never speeds up or seeks the ad.
- **Auto-reject cookie banners** (off by default): clicks "Reject" / "Only necessary" once per page for about 12 seconds after load, top page only. It never clicks Accept. It knows about 12 common consent tools plus a short list of English labels; other banners stay (the "Hide cookie banners" protection still covers the common ones).
- **WebRTC leak protection** (off by default): stops pages reading your local network addresses through WebRTC. It does NOT hide your public IP address; only a VPN or proxy can, and MAD Blocker does not claim to.
- **Block cross-site cookies** (off by default): uses Chrome's own setting. Browser-wide, may break some third-party logins.
- WebRTC and cross-site cookies use the OPTIONAL `privacy` permission, asked for only when one of them is switched on and given back when both are off. If another extension or your organisation controls the setting, the settings page says so.
- 30 new unit tests (227 in all); `npm run e2e:features` (28 checks) and `npm run e2e:count` (26 checks).

### Known limits
- Cookie auto-reject cannot be proven against every real site; check a few by hand.
- YouTube changes often. Gentle mode and the other YouTube layers cannot be tested against live YouTube from the build environment.
- The privacy permission prompt is shown only to a human, so the tests use a copy with the permission already granted.

## Version 0.9.0

### Added
- **Hide cookie banners** (on by default, with its own switch in the website settings page): hides the consent pop-ups and bars of about 25 common consent tools (OneTrust, Cookiebot, Quantcast, Didomi, Sourcepoint, TrustArc, Usercentrics, CookieYes, Osano, Complianz, iubenda and others) plus a few very common generic names. It is hiding only: it never clicks "decline", so a site may still think you have not answered. Ad and tracker blocking is a separate protection and is not affected.
- It is built to be hard to get wrong: a banner is always removed, never painted black or white; every selector carries `:not(body):not(html)`, so a banner class on `<body>` can never hide the page; and each rule needs the page to be marked `data-mad-ck="on"`, which happens only while the switch is on, the site is not paused and MAD Blocker is on.
- Scroll lock: two consent tools (Sourcepoint, Didomi) stop the page scrolling while their banner is open. Their two "banner is open" classes get the lock lifted, only while the switch is on. Other tools' locks are not touched (a test proves it).
- 35 real-browser checks (`npm run e2e` is now 109) and 7 new unit tests (197 in all). They include a page with a strict Content-Security-Policy and things that only look like banners (`.cookie-recipe`, `#cookie-policy-text`, `.cc-number`), which must stay visible.

### Known limits
- Hiding is not the same as declining. A few sites will not work until you answer; switch the protection off, or pause the site, for those.
- Only the listed consent tools and a few generic names are covered. A site with its own home-made banner needs the element picker.
- The generated stylesheet grew from about 17 KB to about 22 KB. Style calculation on a 5,000-element page did not change (+0.2 ms).

## Version 0.8.0

### Added
- **Clean tracking links** (off by default): removes tracking tags such as `utm_source`, `fbclid` and `gclid` from the address of a page before it loads, using Chrome's own rule engine. It only removes named parameters and cannot change where a link goes; top-level GET page loads only, so forms, images and scripts are never touched. Paused sites are skipped. Switch it on in the website settings page.
- **Optional website access.** Chrome runs redirect rules only for sites an extension may access, and content scripts do not count (checked in a real Chromium: with no access the rules do nothing). So the setting asks for `http://*/*` and `https://*/*` as an OPTIONAL permission when you tick the box, and gives it back when you untick it. Nothing is granted at install. The manifest test still forbids `host_permissions` and now pins the optional list exactly.
- A strict check for the tracking rules (`validateTrackingRules`) that allows exactly one shape of redirect and refuses every other; `npm run tracking` regenerates the file and the tests fail if it drifts.
- 27 real-browser checks (`npm run e2e:tracking`) and 7 new unit tests (190 in all).

### Fixed
- `npm run check:privacy` no longer reads `build-cache/` (the downloaded filter lists). It reported the EasyList authors' public contact address in their file headers, which is not yours and is never published.

## Version 0.7.0

### Added
- **Element picker** ("click an ad to hide it"): a **Hide an element on this page** button in the popup. Click the element, use Bigger / Smaller (or the Up / Down keys) to widen or narrow the rule, then **Hide it** (Enter) or Cancel (Esc). It saves a normal per-site hide rule, which you can remove in the website settings page. It adds no permission.
  - It does nothing until you ask for it, ignores clicks and keys made by the page itself, keeps its panel in a closed shadow root that page scripts cannot read, and works on pages with a strict Content-Security-Policy.
  - It only proposes selectors built from stable class names, ids and attributes (generated names like `css-1x2y3z` are skipped, and a rule that matches more than 30 elements is not offered). The background worker takes the site from the sender's address, never from the message, and runs the strict rule check again before saving.
- 24 new real-browser checks (`npm run e2e` is now 74) and unit tests for the picker (183 unit tests in all).

### Changed
- The picker script is injected at `document_start`. Measured with `npm run perf`, injecting it later added about 40 ms to every page load even though it does nothing until asked; at `document_start` the cost is about 1 to 7 ms, in line with the rest of the extension.

### Fixed
- Picker tests: arrays made inside the test sandbox were compared as "different" from normal arrays, and the safety test matched the word "innerHTML" in a code comment. Both were test problems, not picker problems.

### Known limits
- The bundled lists in this version are a **test build**: converted in a sandbox from the network-filter files of the EasyList repository on GitHub (about 19,000 filters, 11,600 Chrome rules after merging). Run `npm run lists:fetch` then `npm run lists` on your own computer to rebuild them from the official lists before you publish. The count will differ, and it is below the 100,000 target: most of EasyList is page-hiding rules, which Chrome cannot take as network rules.

## Version 0.6.0

### Changed
- Licence cleanup: the project is GPL-3.0-only. `LICENSE` now holds the full, unmodified GPL v3 text (it used to hold MIT wording under a GPL heading) and the README no longer says MIT.
- New `NOTICE` file credits EasyList and EasyPrivacy, as their licence requires.
- `LICENSE` and `NOTICE` are now inside the store package, so anyone who receives the zip also receives the licence.

### Added
- Protection levels: Light (Core list), Balanced (Core + Extended, the default) and Strict (adds the Privacy list and applies the narrow pop-under rules on every site). Selector in the popup and the settings page. Per-site pause and site modes work as before; a paused site still beats every list rule.
- Safe list loading: the service worker asks Chrome how much static-rule room is left, switches the lists on in priority order (Core, Extended, Privacy) and skips lower ones when space is short, instead of failing. If Chrome still refuses, it drops the lowest tier and retries. The popup shows a plain message when a list is skipped.
- `src/shared/list-sizes.js` (written by `npm run lists`) records each list's size; a test fails if it ever disagrees with the files.
- Build-time list pipeline (`npm run lists:fetch`, `npm run lists`): converts EasyList and EasyPrivacy network rules into Chrome rules, in tiers (Core, Extended, Privacy), with a report of what was converted and what was skipped. Nothing is downloaded by the extension itself.

## Version 0.5.1

### Added
- Added YouTube page-world ad-pruning protection.
- Added tests for MAIN-world script restrictions and network-silent behavior.
- Added documentation covering YouTube privacy and protection controls.

### Improved
- YouTube ad skipping now respects the user's protection settings.
- Added separate YouTube pruning control using `data-mad-yt-off`.
- Improved ad-skip handling and per-ad-break safety counter resets.

## 0.5.0
- Security hardening of custom hide rules (typed or imported): no pseudo-classes, no namespace-style attribute checks, substring checks need at least 3 characters, no reference to MAD Blocker's own page markers, the element that gets hidden must be named by a class, an id or an attribute, and at most 5 parts. A rule that no longer passes is dropped when settings load. Every custom rule also gets `:not(body):not(html)`, so it can never hide the whole page. New fuzz tests check this with thousands of random selectors, in Node and in real Chromium.
- Importing a settings file now shows what it contains (paused sites, pop-up settings, hide rules) and asks before replacing your settings.
- Pause fixes: the pause rule matches only the page you navigate to, so pausing youtube.com no longer unblocks YouTube embeds on other websites; a paused subdomain no longer inherits "Allow pop-ups" from its parent site.
- The hide stylesheet is written as plain selector lists instead of `:is(...)`, which `npm run perf` measured at 1.7 ms instead of 12.8 ms of style calculation on a 5,000-element page.
- A site address with a trailing dot (`example.com.`) is treated like `example.com` by the page script.
- New commands: `npm run check:privacy` (emails, personal folder paths, image metadata and Git history), `npm run perf` with `docs/PERFORMANCE.md`, and `npm run package`, which builds the Web Store zip and works in Git Bash.
- CI now also checks that the stylesheet is up to date, runs the privacy scan and builds the package.
- Tests: 116 unit tests. Real-browser: `npm run e2e` 50 checks, `npm run e2e:popups` 18, `npm run e2e:streaming` 29.

## 0.4.0
- Phase 4, YouTube and streaming sites:
  - YouTube ad slots are hidden (17 selectors, only on YouTube), including the empty grid cell around a sponsored tile.
  - New in-player ad handler (`src/content/youtube.js`): clicks Skip, or mutes, speeds up and jumps to the end of an ad, then restores your own volume and speed. It acts only while a real ad is showing, gives up after 45 seconds or 80 actions per page load, and the popup shows the real number of ad breaks handled or a warning if it gave up.
  - New rule files: `rules/youtube-rules.json` (known YouTube ad requests) and `rules/streaming-rules.json` (well-known pop-under and click-under ad networks, including the tabs they open).
  - New "Protections" switches in the settings page, so each part can be turned off on its own if it breaks a site.
- Only the bundled streaming list may block page navigations, and only for named domains. Everything else is still validated strictly.
- Real-browser test `npm run e2e:streaming` (28 checks on a simulated YouTube page and streaming site). 88 unit tests.
- Corrected the docs: Chrome shows an "all websites" install warning because the ad-hiding script runs on every page.
- New `docs/MOBILE.md`: what works on phones and what it would take.

## 0.3.0
- Phase 2, cosmetic filtering: bundled hide list is now a validated source file (`rules/cosmetic.json`) that builds one stylesheet (`npm run build`), with more well-known ad-network patterns and overlay rules.
- New "Hide a specific element" section in the settings page: your own per-site hide rules with strict validation, applied live and in the chosen ad-space style.
- Real-browser tests: `npm run e2e` (42 checks) and `npm run e2e:popups` (18 checks) load the extension in Chromium. 76 automated unit tests.
- Corrected the description of "Block more aggressively": Chrome's pop-up blocker never stops pop-ups opened by your own click, so those still open. The mode keeps the blocker on for the site even if you allowed pop-ups everywhere, and blocks well-known pop-under scripts.

## 0.2.0
- Renamed from CleanFeed to **MAD Blocker** (folder, extension name, popup, settings page, docs, package name, settings export file).
- New blue, yellow and green shield logo, with an animated version shown in the popup, settings page and README.
- Interface colours changed to blue.
- Phase 3: per-site "Allow pop-ups" and "Block more aggressively", using Chrome's own pop-up blocker.
- New optional permission `contentSettings`, asked for only when a pop-up mode is first chosen.
- Extra pop-under rules for sites set to aggressive mode.
- Local pop-up test page (`npm run test:popups`) and 11 new automated tests (46 in total).

## 0.1.0 (first build, named CleanFeed)
- Manifest V3 extension with on/off switch, per-site pause, ad-space style selector, site manager with export and import.
- Starter network rules, validated settings and rules, strict permissions, zero dependencies.
- Tests, GitHub Actions CI, CodeQL, Dependabot and the setup, security, privacy, testing and publishing docs.

### Changed (continued)
- The pop-under ("Block more aggressively") rules now have priority 4, above the bundled lists' exceptions, so a list exception cannot switch them off.
