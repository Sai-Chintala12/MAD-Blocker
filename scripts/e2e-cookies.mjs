// Real-browser checks for "Hide cookie banners". Called by scripts/e2e.mjs.
// Banners are added to the page after it loads, the way consent tools do it, so the test also shows that the
// stylesheet catches things that appear later without any script running per element.
export async function run({ send, open, style, check }) {
  const hidden = async (page, sel) => (await style(page, sel, 'display')) === 'none';
  const settle = (page) => page.waitForTimeout(250);

  // A page with several well-known consent tools, plus things that must NEVER be hidden.
  const addBanners = (page) => page.evaluate(() => {
    const add = (tag, attrs, text = 'We use cookies') => {
      const el = document.createElement(tag);
      for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, v);
      el.textContent = text;
      el.style.cssText = 'height:30px;background:#ccc';
      document.body.append(el);
      return el;
    };
    add('div', { id: 'onetrust-consent-sdk' });
    add('div', { id: 'CybotCookiebotDialog' });
    add('div', { class: 'qc-cmp2-container' });
    add('div', { id: 'didomi-host' });
    add('div', { id: 'sp_message_container_12345' });
    add('div', { class: 'cc-window cc-banner' });
    add('div', { class: 'cookie-banner' });
    add('div', { id: 'cookie-notice' });
    // ordinary content that merely mentions cookies
    add('p', { id: 'cookies-and-cream' }, 'Recipe: cookies and cream');
    add('div', { class: 'cookie-recipe' }, 'Chocolate chip cookies');
    add('div', { id: 'cookie-policy-text' }, 'Our policy page text');
    add('div', { class: 'cc-number' }, 'card field');
  });
  const BANNERS = ['#onetrust-consent-sdk', '#CybotCookiebotDialog', '.qc-cmp2-container', '#didomi-host',
    '#sp_message_container_12345', '.cc-window', '.cookie-banner', '#cookie-notice'];
  const CONTENT = ['#cookies-and-cream', '.cookie-recipe', '#cookie-policy-text', '.cc-number', '#content', '#footer'];

  await send({ type: 'resetCustom' });
  await send({ type: 'setPlaceholder', value: 'collapse' });

  let { page } = await open('news.test');
  await addBanners(page);
  await settle(page);
  const attr = await page.evaluate(() => document.documentElement.getAttribute('data-mad-ck'));
  check('cookies: the page is marked while the protection is on (default)', attr === 'on', String(attr));
  for (const sel of BANNERS) check(`cookies: ${sel} is hidden`, await hidden(page, sel));
  for (const sel of CONTENT) check(`cookies: ${sel} is left alone`, !(await hidden(page, sel)));

  // Placeholder styles never paint a banner: it just goes away
  for (const mode of ['black', 'white']) {
    await send({ type: 'setPlaceholder', value: mode });
    await settle(page);
    const looks = await page.evaluate(() => {
      const s = getComputedStyle(document.querySelector('#onetrust-consent-sdk'));
      return { display: s.display, filter: s.filter };
    });
    check(`cookies: with the ${mode} ad-space style a banner is still removed, not painted`, looks.display === 'none' && looks.filter === 'none', JSON.stringify(looks));
  }
  await send({ type: 'setPlaceholder', value: 'collapse' });

  // A class on <body> must never hide the page
  await page.evaluate(() => { document.body.className = 'cookie-banner cookiebanner'; document.documentElement.className = 'cookie-banner'; });
  await settle(page);
  check('cookies: a banner class on <body> or <html> never hides the page', !(await hidden(page, 'body')) && !(await hidden(page, 'html')) && !(await hidden(page, '#content')));
  await page.evaluate(() => { document.body.className = ''; document.documentElement.className = ''; });

  // Scroll lock left behind by two consent tools
  await page.evaluate(() => {
    const st = document.createElement('style');
    st.textContent = 'body.sp-message-open, body.didomi-popup-open { overflow: hidden; }';
    document.head.append(st);
    document.body.classList.add('sp-message-open');
  });
  await settle(page);
  check('cookies: scroll lock from a known consent tool is lifted', (await style(page, 'body', 'overflow')) === 'auto', await style(page, 'body', 'overflow'));
  await page.evaluate(() => { document.body.classList.remove('sp-message-open'); document.body.classList.add('some-other-lock'); document.body.style.overflow = 'hidden'; });
  await settle(page);
  check('cookies: an unknown scroll lock is left alone', (await style(page, 'body', 'overflow')) === 'hidden');
  await page.evaluate(() => { document.body.style.overflow = ''; document.body.className = ''; });

  // The switch is live: no reload needed
  await send({ type: 'setFeature', name: 'cookieBanners', value: false });
  await settle(page);
  check('cookies: switched off, the page loses its marker', (await page.evaluate(() => document.documentElement.hasAttribute('data-mad-ck'))) === false);
  for (const sel of BANNERS) check(`cookies: switched off, ${sel} shows again`, !(await hidden(page, sel)));
  check('cookies: switched off, ads are still hidden', await hidden(page, '#div-gpt-ad-top'));
  await send({ type: 'setFeature', name: 'cookieBanners', value: true });
  await settle(page);
  check('cookies: switched back on, banners are hidden again', await hidden(page, '#onetrust-consent-sdk'));

  // Pause and global off
  await send({ type: 'setSiteMode', host: 'news.test', mode: 'paused' });
  await settle(page);
  check('cookies: a paused site keeps its banners', !(await hidden(page, '#onetrust-consent-sdk')));
  await send({ type: 'removeSite', host: 'news.test' });
  await send({ type: 'setEnabled', value: false });
  await settle(page);
  check('cookies: MAD Blocker switched off keeps banners too', !(await hidden(page, '#onetrust-consent-sdk')));
  await send({ type: 'setEnabled', value: true });
  await page.close();

  // A page with a strict Content-Security-Policy: the stylesheet comes from the extension, so it still works
  ({ page } = await open('csp.test'));
  await addBanners(page);
  await settle(page);
  check('cookies: works on a page with a strict Content-Security-Policy', await hidden(page, '#onetrust-consent-sdk') && await hidden(page, '.cookie-banner'));
  check('cookies: and leaves content alone there too', !(await hidden(page, '#cookies-and-cream')));
  await page.close();
}
