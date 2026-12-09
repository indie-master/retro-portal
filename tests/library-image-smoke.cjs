const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const { execFile } = require('node:child_process');
const { promisify } = require('node:util');
const path = require('node:path');
const os = require('node:os');
const { chromium } = require('playwright');

const exec = promisify(execFile);
const browserUrl = process.env.RETRO_PORTAL_URL || 'http://retro.localhost:18091';
const apiUrl = new URL(browserUrl);
apiUrl.hostname = '127.0.0.1';
const png = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAusB9Y9ZQmcAAAAASUVORK5CYII=';
const binary = Buffer.from(png, 'base64');
const missingCover = '/covers/library/rp00-missing-cover.webp';
const missingSnap = '/screenshots/library/rp00-missing-screenshot.webp';
const manualSnap = '/screenshots/library/rp00-manual.png';
const local = url => path.join('public', url.slice(1));

async function main() {
  const token = (await fs.readFile('catalog/admin-token', 'utf8')).trim();
  const catalogFile = 'catalog/runtime-games.json';
  const catalog = JSON.parse(await fs.readFile(catalogFile, 'utf8'));
  const entry = catalog.games.find(game => game.title === 'rp00-homebrew-pong');
  assert.ok(entry, 'Run emulator-browser-smoke.cjs first');
  entry.cover = missingCover;
  entry.screenshots = [missingSnap];
  delete entry.managedScreenshots;
  await fs.writeFile(`${catalogFile}.tmp`, JSON.stringify(catalog), { mode: 0o600 });
  await fs.rename(`${catalogFile}.tmp`, catalogFile);

  const getGame = async () => {
    const response = await fetch(new URL(`/api/games/${entry.id}`, apiUrl));
    assert.ok(response.ok);
    return (await response.json()).game;
  };
  let game = await getGame();
  assert.equal(game.cover, '/covers/placeholder.svg');
  assert.deepEqual(game.screenshots, []);
  assert.equal(game.playable, true);

  const overHttp = await fetch(new URL(game.cover, apiUrl));
  assert.equal(overHttp.status, 200);

  const fixture = await fs.mkdtemp(path.join(os.tmpdir(), 'retro-images-smoke-'));
  const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_EXECUTABLE || undefined });
  try {
    async function checkCatalog() {
      const page = await browser.newPage();
      try {
        const failedImages = [];
        page.on('response', response => {
          if (response.status() >= 400 && /\/(screenshots|covers)\//.test(response.url())) {
            failedImages.push(response.url());
          }
        });
        await page.goto(browserUrl);
        const card = page.locator('article.game-card').filter({ hasText: entry.title });
        await card.waitFor({ state: 'visible', timeout: 15000 });
        // Deterministically reproduce the presence update that previously
        // detached a lazy-loading card during scrollIntoViewIfNeeded().
        // Use the real event handler, then the real HTTP activity refresh.
        const stability = await card.evaluate(async (article, id) => {
          const image = article.querySelector('img');
          const link = article.querySelector('.play-button');
          const sameCard = () => article.isConnected &&
            article.querySelector('img') === image &&
            article.querySelector('.play-button') === link;
          link.focus({ preventScroll: true });
          const emit = count => window.dispatchEvent(new CustomEvent('arcade:presence', {
            detail: { online: count, byGame: count ? { [id]: count } : {} }
          }));
          emit(2);
          const created = article.querySelector('.playing-badge')?.textContent === '● 2 играет';
          emit(3);
          const updated = article.querySelector('.playing-badge')?.textContent === '● 3 играет';
          emit(0);
          const removed = !article.querySelector('.playing-badge');
          const presencePreserved = sameCard() && document.activeElement === link;
          await loadActivity();
          const httpPreserved = sameCard() && document.activeElement === link;
          return { created, updated, removed, presencePreserved, httpPreserved };
        }, entry.id);
        assert.deepEqual(stability, {
          created: true, updated: true, removed: true,
          presencePreserved: true, httpPreserved: true
        }, 'Presence and HTTP activity must not replace catalog cards or lose focus');
        console.log('PASS: live activity updates preserve cards, images and keyboard focus.');
        await card.scrollIntoViewIfNeeded();
        await card.locator('img').first().waitFor();
        await page.waitForFunction(title => {
          const article = [...document.querySelectorAll('article.game-card')]
            .find(item => item.textContent.includes(title));
          const images = [...(article?.querySelectorAll('img') || [])];
          return images.length > 0 && images.every(image => image.complete && image.naturalWidth > 0);
        }, entry.title);
        assert.deepEqual(failedImages, []);
      } finally { await page.close(); }
    }

    await checkCatalog();

    const covers = await fetch(new URL(`/api/admin/upload/cover/${entry.id}`, apiUrl), {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, 'X-File-Name': 'manual.png' },
      body: binary
    });
    assert.equal(covers.status, 201);
    const { cover } = await covers.json();
    const competing = await fetch(new URL(`/api/admin/upload/cover/${entry.id}`, apiUrl), {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`, 'X-File-Name': 'download.png',
        'X-Retro-Automated-Metadata': '1'
      },
      body: binary
    });
    assert.equal((await competing.json()).changed, false);

    const latest = JSON.parse(await fs.readFile(catalogFile, 'utf8'));
    latest.games.find(item => item.id === entry.id).screenshots.push(manualSnap);
    await fs.writeFile(local(manualSnap), binary);
    await fs.chmod(local(manualSnap), 0o644);
    await fs.writeFile(`${catalogFile}.tmp`, JSON.stringify(latest), { mode: 0o600 });
    await fs.rename(`${catalogFile}.tmp`, catalogFile);

    // Stub only the external image provider. Upload, storage, policy and the API are real.
    const sources = path.join(fixture, 'sources.json');
    await fs.writeFile(sources, JSON.stringify({
      [entry.id]: { rights: 'Image fixture owned by the test', libretroName: 'RP00 CI Homebrew' }
    }));
    const provider = new URL(`data:text/javascript,${encodeURIComponent(`
      const originalFetch = globalThis.fetch;
      globalThis.fetch = (input, options) => {
        const url = new URL(input);
        if (url.hostname !== 'raw.githubusercontent.com') return originalFetch(input, options);
        const matches = /\\/Named_(Snaps|Titles)\\/RP00%20CI%20Homebrew\\.png$/.test(url.pathname);
        return Promise.resolve(matches
          ? new Response(Buffer.from(${JSON.stringify(png)}, 'base64'), { headers: { 'Content-Type': 'image/png' } })
          : new Response(null, { status: 404 }));
      };
    `)}`);
    const runRecovery = () => exec(process.execPath, [
      '--import', provider.href, 'backend/metadata-worker.js', '--repair-images'
    ], { env: {
      ...process.env, IMAGE_SOURCES_FILE: sources, BACKEND_URL: apiUrl.origin,
      ADMIN_TOKEN: token, WIKIPEDIA_METADATA: '0', THEGAMESDB_API_KEY: ''
    }, timeout: 45000 });

    await runRecovery();
    game = await getGame();
    assert.equal(game.cover, cover);
    assert.deepEqual(game.screenshots.slice(0, 1), [manualSnap]);
    assert.match(game.screenshots[1], /-title-/);
    assert.deepEqual(await fs.readFile(local(manualSnap)), binary);
    const title = game.screenshots[1];

    await fs.unlink(local(manualSnap));
    await fs.unlink(local(title));
    await runRecovery();
    game = await getGame();
    assert.equal(game.cover, cover);
    assert.equal(game.screenshots.length, 2);
    assert.match(game.screenshots[0], /-snap-/);
    assert.equal(game.screenshots[1], title);
    for (const url of game.screenshots) {
      const response = await fetch(new URL(url, apiUrl));
      assert.equal(response.status, 200);
      assert.deepEqual(Buffer.from(await response.arrayBuffer()), binary);
    }
    await checkCatalog();
    console.log('Catalog showed fallback artwork, preserved manual images, and restored missing screenshot and title assets.');
  } finally {
    await browser.close();
    await fs.rm(fixture, { recursive: true, force: true });
  }
}

main().catch(error => {
  console.error(error.stack || error.message);
  process.exitCode = 1;
});
