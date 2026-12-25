const { chromium } = require('playwright');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

async function main() {
  const output = process.env.RP03_SCREENSHOTS_DIR;
  if (output) await fs.mkdir(output, { recursive: true });
  const browser = await chromium.launch({
    executablePath: process.env.CHROMIUM_EXECUTABLE,
    args: ['--disable-dev-shm-usage']
  });
  try {
    const page = await browser.newPage({ viewport: { width: 1440, height: 1000 }, reducedMotion: 'reduce' });
    const errors = [], external = [];
    page.on('pageerror', e => errors.push(e.message));
    page.on('request', r => { if (/^https?:/.test(r.url())) external.push(r.url()); });
    const url = pathToFileURL(path.resolve(__dirname, '../docs/design/rp03-preview.html')).href;
    const screen = view => page.locator('[data-screen="' + view + '"]');
    async function capture(view, width, height, name) {
      await page.setViewportSize({ width, height });
      await page.goto(url + '#' + view);
      await screen(view).waitFor();
      await page.evaluate(async () => {
        await document.fonts.ready;
        for (const img of document.querySelectorAll('[data-screen]:not([hidden]) img')) await img.decode();
      });
      assert.equal(await page.locator('[data-screen]:visible').count(), 1);
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false, 'overflow ' + name);
      if (output) await page.screenshot({ path: path.join(output, name + '.png'), fullPage: true, animations: 'disabled' });
      console.log('PASS', name);
    }
    const views = ['home', 'platform', 'detail', 'player', 'admin', 'tv', 'local'];
    for (const view of views) await capture(view, 1440, 1000, view);
    for (const view of views) await capture(view, 390, 844, view + '-mobile');
    await capture('player', 844, 390, 'player-landscape');
    await page.setViewportSize({ width: 1440, height: 1000 });
    await page.goto(url + '#home');

    // Search, empty state, genre filter and detail selection.
    await page.locator('#search').fill('Pong');
    assert.equal(await page.locator('#homecards .card').count(), 1);
    await page.locator('#search').fill('unknown');
    assert.match(await page.locator('#homecards').textContent(), /Ничего/);
    await page.locator('#search').fill('');
    await page.locator('[data-filter="puzzle"]').click();
    assert.equal(await page.locator('#homecards .card').count(), 1);
    await page.locator('#homecards a').click();
    await screen('detail').waitFor();
    assert.match(await page.locator('#detail-title').textContent(), /4TRIS/);

    // Empty platforms retain their own themes instead of invented game rows.
    await page.goto(url + '#home');
    await page.locator('#platforms [data-platform="ps"]').click();
    await screen('platform').waitFor();
    assert.equal(await page.locator('#platform-banner').getAttribute('data-theme'), 'ps');
    assert.equal(await page.locator('#platformcards .card').count(), 0);
    for (const platform of ['nintendo', 'arcade', 'mega']) {
      const tab = page.locator('#platform-tabs [data-platform="' + platform + '"]');
      await tab.click();
      assert.equal(await page.locator('#platform-banner').getAttribute('data-theme'), platform);
      assert.equal(await page.locator('#platformcards .card').count(), platform === 'mega' ? 6 : 0);
    }

    // Locale, player display controls and TV keyboard navigation are local.
    await page.locator('#lang').click();
    assert.equal(await page.locator('html').getAttribute('lang'), 'en');
    assert.equal(await page.locator('#lang').textContent(), 'RU');
    await page.goto(url + '#player');
    await page.locator('#player-crt').click();
    assert.equal(await page.locator('#crt').getAttribute('aria-pressed'), 'true');
    await page.locator('#fit').click();
    assert.equal(await page.locator('#player-image').evaluate(e => e.style.objectFit), 'cover');
    await page.goto(url + '#tv');
    await screen('tv').waitFor();
    await page.keyboard.press('ArrowRight');
    assert.equal(await page.locator(':focus').getAttribute('data-tv-card'), 'space');
    await page.keyboard.press('Enter');
    await screen('detail').waitFor();
    assert.equal(await page.locator('#detail-title').textContent(), 'SPACE SHOOTER');
    assert.deepEqual(errors, []);
    assert.deepEqual(external, []);
    console.log('PASS: navigation, search/filter, detail, four platform themes, EN/RU, CRT, fit, TV keyboard; no pageerror or HTTP(S) requests');
  } finally {
    await browser.close();
  }
}
main().catch(e => { console.error(e); process.exitCode = 1; });
