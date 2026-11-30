# Release checklist: GitHub first, then the Chrome Web Store

Do the parts in order. Nothing here needs a paid tool. Commands are for Git Bash in the project folder.

## A. Before every release (about 5 minutes)

1. `npm run lists:fetch` then `npm run lists` (monthly, or when a site you use shows new ads).
2. `npm test` must show 0 failing.
3. `npm run check:privacy -- --names "Your Real Name,your-github-username"` must say "Nothing personal found". Run it again after Git is set up: it then checks the commit history too.
4. Bump `version` in BOTH `manifest.json` and `package.json` (the same number), and add a section to `CHANGELOG.md`.
5. `npm run package` writes `dist/MAD-Blocker-v<version>.zip`.
6. Test that zip: unzip it into a new empty folder, then `chrome://extensions` > Developer mode > Load unpacked. Open YouTube, a news site and one site you use. Check the icon count and the settings page.

## B. Put it on GitHub (first time)

1. On github.com, create a new repository named `MAD-Blocker`. Do not add a README, licence or .gitignore there (the project already has them).
2. Use your GitHub no-reply address, not your real email. On GitHub: Settings > Emails > keep my email private; copy the `...@users.noreply.github.com` address.
3. In the project folder:
```
git init -b main
git config user.name "Your Name or username"
git config user.email "YOUR-NUMBER+username@users.noreply.github.com"
git add .
git status
```
   Read the `git status` list. You should NOT see `dist/`, `build-cache/`, `node_modules/` or any `.zip` file (`.gitignore` blocks them). You SHOULD see `rules/lists/` and `src/shared/list-sizes.js`: the tests and the package need them.
4. `npm run check:privacy -- --names "Your Real Name,your-github-username"`, then:
```
git commit -m "MAD Blocker 0.10.0"
git remote add origin https://github.com/YOUR-USERNAME/MAD-Blocker.git
git push -u origin main
```
5. On GitHub, check: the CI run is green, CodeQL and push protection are on, 2-Step Verification is on, and Settings > Branches protects `main` (require a pull request and passing CI).
6. Tag the release and attach the zip:
```
git tag v0.10.0
git push origin v0.10.0
```
   Then GitHub > Releases > Draft a new release > choose the tag > upload `dist/MAD-Blocker-v0.10.0.zip`. Friends can install from that zip (see `docs/PUBLISHING.md`, option A).

## C. Privacy policy page (the store needs a public link)

Make the repository public, or turn on GitHub Pages. Then the link is the `docs/PRIVACY.md` page. Read it once more: it must match what the extension really does (settings stay on the device, no data is collected, no network requests of its own).

## D. Chrome Web Store

1. Open the Chrome Web Store Developer Dashboard with a Google account that has 2-Step Verification. Pay the one-time registration fee shown there.
2. The dashboard asks for a contact email and may show it publicly on the listing. Decide this first: use a separate address made for this project, not your personal inbox or your real name.
3. Add new item > upload `dist/MAD-Blocker-v<version>.zip` (the file from `npm run package`, with `manifest.json` at the top).
4. Store listing: name "MAD Blocker", a short description, a longer description, category, 1280x800 screenshots (the popup with the count, the welcome page, the settings page) and the icon. Say "helps reduce ads and trackers", never "blocks all ads". Do not promise that YouTube blocking always works. Do not name movie or anime sites.
5. Privacy tab:
   - Single purpose: "Block advertisements and trackers while browsing."
   - Permission reasons: copy the table at the end of `docs/SECURITY.md`. Explain the optional ones in one line each: `contentSettings` (pop-up controls per site), `privacy` (the two off-by-default switches for cross-site cookies and WebRTC), website access (the off-by-default "Clean tracking links" switch). None is granted at install.
   - Remote code: "No". The extension downloads and runs no code; its rules ship inside the package.
   - Data usage: collects none; tick the three certifications only if they are true (they are, as built).
   - Privacy policy URL: the public link from part C.
6. Distribution: choose **Unlisted** first. Install it from the link on a second Chrome profile, check it works, then switch to Public.
7. Submit. Review can take days. If it is rejected, the email says which rule; send me the text and I will fix the cause.

## E. Updating later

Branch > change > CI green > merge > bump the version > `npm run package` > upload as a new version in the dashboard > tag it on GitHub. Review every change to `manifest.json` (permissions) before uploading: a new permission can disable the extension for existing users until they accept it.
