# Filter lists (build-time pipeline)

MAD Blocker bundles rules converted from EasyList and EasyPrivacy. The extension never downloads anything; the lists are fetched by you, on your computer, when you build a release.

## Commands

    npm run lists:fetch    # downloads both lists into build-cache/lists/ (needs internet)
    npm run lists          # converts them into rules/lists/*.json (works offline)
    npm test

`npm run lists` prints a report: how many filter lines were read, how many were converted, how many were skipped and why, and the size of each tier. Paste that report into the changelog when you update the lists.

## What the converter does

- Converts `||domain^`, domain-plus-path, and plain pattern filters, with the options `third-party`, resource types, `~types`, `domain=`, `important`, and `@@` exceptions.
- Merges many `||domain^` filters that share the same options into one Chrome rule (up to 500 domains each). Chrome counts rules, not domains, so this stretches the rule budget a long way. Expect far fewer rules than filter lines.
- Skips what Chrome cannot do exactly: cosmetic rules, scriptlets, regex filters, `redirect`, `removeparam`, `csp`, `popup`, `document`, `all`, non-ASCII patterns, and patterns too short to be safe. `$badfilter` is honoured.
- Never produces a rule that blocks page navigation. Every output file is checked by the project's rule validator before it is written; a failure stops the build.

## Tiers

| File | Contents | Budget |
|---|---|---|
| `core.json` | exceptions first, then whole-domain rules, then domain+path rules (EasyList) | 30,000 (Chrome guarantees this much to every extension) |
| `extended.json` | the rest of EasyList (generic pattern rules) | 70,000 |
| `privacy.json` | EasyPrivacy, same order | 30,000 |

Anything that does not fit a budget is counted in the report, not hidden.

## How the extension loads them

| Level | Lists on | Also |
|---|---|---|
| Light | Core | |
| Balanced (default) | Core + Extended | |
| Strict | Core + Extended + Privacy | pop-under URL rules on every site |

Chrome guarantees each extension 30,000 static rules; the rest comes from a pool of about 330,000 shared with all installed extensions. At startup and whenever settings change, `src/background/static-rulesets.js` asks Chrome how much room is left and switches tiers on in the order Core, Extended, Privacy. If one does not fit, it and every later tier are skipped, the popup says so in plain words, and the built-in rules still load. `npm run lists` also writes `src/shared/list-sizes.js`; the list files ship empty (`[]`) until you run it, and empty lists are never switched on.

## Licence

EasyList and EasyPrivacy are dual-licensed (GPL v3 or later, and CC BY-SA 3.0). MAD Blocker uses them under GPL v3. Credits are in `NOTICE`; `rules/lists/SOURCES.json` records the exact version and licence line of the copy used. Check that licence line each time you update.

## About the lists shipped in version 0.7.0

The lists in `rules/lists/` were built in a sandbox that could not reach easylist.to, so they come from the network-filter files of the EasyList repository on GitHub (`rules/lists/SOURCES.json` says so). They hold about 19,000 filters, merged into 11,600 Chrome rules (Core 1,694, Extended 1,254, Privacy 8,693). That is below the original 100,000 target. Most of EasyList is page-hiding rules, which Chrome cannot take as network rules, so counting filter lines never reaches 100,000 from these two lists alone.

Before you publish, rebuild them on your own computer with `npm run lists:fetch` then `npm run lists`, and put the new report in the changelog. If you want more coverage, a third list of known ad and tracker hosts is the next step; it would be a decision about licence and false positives, so ask before adding one.

