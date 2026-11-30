// Real-browser checks for the element picker ("click an ad to hide it"). Called by scripts/e2e.mjs.
//
// The picker's panel lives in a CLOSED shadow root, so a test (like a web page) cannot click its
// buttons. That is the point of the design. The test drives it the way a person can: real mouse
// clicks on the page and the keyboard shortcuts (Up = bigger, Down = smaller, Enter = hide, Esc = cancel).
import path from 'node:path';
import { mkdirSync } from 'node:fs';

export async function run({ send, open, style, check, control }) {
  const hidden = async (page, sel) => (await style(page, sel, 'display')) === 'none';
  const customRules = async () => (await send({ type: 'getSettings' })).settings.custom;
  const panelCount = (page) => page.locator('mad-blocker-picker').count();
  const shots = process.env.E2E_SHOTS;

  // Starts the picker the way the toolbar popup does: a message from the extension to the active tab.
  const start = async (page) => {
    await page.bringToFront();
    await control.evaluate(async () => {
      const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
      await chrome.tabs.sendMessage(tab.id, { type: 'startPicker' });
    });
    await page.waitForSelector('mad-blocker-picker', { state: 'attached', timeout: 3000 });
  };
  const click = async (page, sel) => {
    const c = await page.evaluate((s) => {
      const r = document.querySelector(s).getBoundingClientRect();
      return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
    }, sel);
    await page.mouse.move(c.x, c.y);
    await page.mouse.click(c.x, c.y);
    await page.waitForTimeout(150);
  };
  const waitForRule = async (n) => {
    for (let i = 0; i < 40; i++) {
      if ((await customRules()).length >= n) return;
      await new Promise((r) => setTimeout(r, 100));
    }
  };

  await send({ type: 'resetCustom' });
  await send({ type: 'setPlaceholder', value: 'collapse' });

  // 1. Nothing happens until the extension asks
  let { page } = await open('news.test');
  check('picker: no panel until the extension asks', (await panelCount(page)) === 0);
  await page.evaluate(() => {
    window.postMessage({ type: 'startPicker' }, '*');
    window.dispatchEvent(new CustomEvent('startPicker'));
    document.dispatchEvent(new MessageEvent('message', { data: { type: 'startPicker' } }));
  });
  await page.waitForTimeout(200);
  check('picker: a web page cannot start it', (await panelCount(page)) === 0);

  // 2. Started by the extension
  await page.evaluate(() => {
    window.__clicks = 0;
    document.addEventListener('click', () => { window.__clicks++; });
    const wrap = document.createElement('div');
    wrap.className = 'promo-wrap';
    wrap.style.cssText = 'height:80px;background:#fc0';
    const inner = document.createElement('p');
    inner.className = 'plain-text';
    inner.textContent = 'Inside a wrapper';
    wrap.append(inner);
    document.body.append(wrap);
  });
  await start(page);
  check('picker: the extension starts it', (await panelCount(page)) === 1);
  const readable = await page.evaluate(() => document.querySelector('mad-blocker-picker').shadowRoot);
  check('picker: page scripts cannot read the panel (closed shadow root)', readable === null);
  const hostStyle = await page.evaluate(() => {
    const s = getComputedStyle(document.querySelector('mad-blocker-picker'));
    return { position: s.position, zIndex: s.zIndex, pointerEvents: s.pointerEvents };
  });
  check('picker: its host does not block the page underneath', hostStyle.position === 'fixed' && hostStyle.pointerEvents === 'none' && hostStyle.zIndex === '2147483647', JSON.stringify(hostStyle));

  // 3. Events made by the page itself are ignored
  await page.evaluate(() => {
    document.querySelector('#my-banner').click();
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
  });
  await page.waitForTimeout(200);
  check('picker: a click made by the page selects nothing and Esc/Enter from the page do nothing',
    (await panelCount(page)) === 1 && (await customRules()).length === 0);
  await page.keyboard.press('Enter');
  await page.waitForTimeout(200);
  check('picker: Enter with nothing selected saves nothing', (await customRules()).length === 0);

  // 4. A real click selects, and the page does not get the click
  await page.evaluate(() => { window.__clicks = 0; });
  await click(page, '#my-banner');
  check('picker: the click does not reach the website', (await page.evaluate(() => window.__clicks)) === 0);
  if (shots) {
    mkdirSync(shots, { recursive: true });
    await page.screenshot({ path: path.join(shots, 'picker-open.png') });
  }
  await page.keyboard.press('Enter');
  await waitForRule(1);
  const saved = await customRules();
  check('picker: Enter saves a rule for this site', saved.length === 1 && saved[0].host === 'news.test', JSON.stringify(saved));
  check('picker: it chose the stable id', saved[0]?.selector === '#my-banner', JSON.stringify(saved));
  await page.waitForFunction(() => getComputedStyle(document.querySelector('#my-banner')).display === 'none', null, { timeout: 3000 }).catch(() => {});
  check('picker: the element is hidden at once', await hidden(page, '#my-banner'));
  check('picker: other elements are untouched', !(await hidden(page, '#content')) && !(await hidden(page, '#footer')));
  await page.waitForSelector('mad-blocker-picker', { state: 'detached', timeout: 5000 }).catch(() => {});
  check('picker: the panel closes itself after saving', (await panelCount(page)) === 0);

  // 5. Escape cancels without saving
  await start(page);
  await click(page, '#footer');
  await page.keyboard.press('Escape');
  await page.waitForTimeout(200);
  check('picker: Esc closes the panel', (await panelCount(page)) === 0);
  check('picker: Esc saves nothing', (await customRules()).length === 1 && !(await hidden(page, '#footer')));

  // 6. Bigger / Smaller
  await start(page);
  await click(page, '.plain-text');
  await page.keyboard.press('ArrowUp'); // the wrapper around the text
  await page.keyboard.press('Enter');
  await waitForRule(2);
  let rules = await customRules();
  check('picker: Up makes the rule cover the parent', rules.some((r) => r.selector === 'div.promo-wrap'), JSON.stringify(rules));
  check('picker: hiding the parent hides the text inside it', await hidden(page, '.promo-wrap'));
  await page.waitForSelector('mad-blocker-picker', { state: 'detached', timeout: 5000 }).catch(() => {});
  await send({ type: 'resetCustom' });
  await page.close();

  // 7. Down undoes Up, so the smaller element is the one saved
  ({ page } = await open('news.test'));
  await page.evaluate(() => {
    const wrap = document.createElement('div');
    wrap.className = 'promo-wrap';
    const inner = document.createElement('p');
    inner.className = 'plain-text';
    inner.textContent = 'Inside a wrapper';
    wrap.append(inner);
    document.body.append(wrap);
  });
  await start(page);
  await click(page, '.plain-text');
  await page.keyboard.press('ArrowUp');
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Enter');
  await waitForRule(1);
  rules = await customRules();
  check('picker: Down goes back to the smaller element', rules.length === 1 && rules[0].selector.includes('plain-text'), JSON.stringify(rules));
  await page.waitForSelector('mad-blocker-picker', { state: 'detached', timeout: 5000 }).catch(() => {});
  await send({ type: 'resetCustom' });
  await page.close();

  // 8. The saved rule is the site's own, so another site is not affected
  await send({ type: 'addCustomSelector', host: 'news.test', selector: '#my-banner' });
  ({ page } = await open('other.test'));
  check('picker: a rule for one site does not hide the same element on another', !(await hidden(page, '#my-banner')));
  await page.close();
  await send({ type: 'resetCustom' });

  // 9. A page with a strict Content-Security-Policy
  ({ page } = await open('csp.test'));
  await start(page);
  check('picker: starts on a page with a strict Content-Security-Policy', (await panelCount(page)) === 1);
  const cspHost = await page.evaluate(() => getComputedStyle(document.querySelector('mad-blocker-picker')).position);
  check('picker: its styling still applies under that policy', cspHost === 'fixed', cspHost);
  await click(page, '#my-banner');
  await page.keyboard.press('Enter');
  await waitForRule(1);
  rules = await customRules();
  check('picker: saves a rule on that page too', rules.length === 1 && rules[0].host === 'csp.test', JSON.stringify(rules));
  await page.waitForFunction(() => getComputedStyle(document.querySelector('#my-banner')).display === 'none', null, { timeout: 3000 }).catch(() => {});
  check('picker: and the element is hidden', await hidden(page, '#my-banner'));
  await page.close();

  // 10. The saved rule shows up in the settings page, where it can be removed
  await control.reload();
  const row = await control.textContent('#customRules tr').catch(() => '');
  check('picker: the saved rule is listed in the settings page', row.includes('csp.test') && row.includes('#my-banner'), row);
  await send({ type: 'resetCustom' });
}
