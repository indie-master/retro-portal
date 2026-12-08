const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const { chromium } = require('playwright');

const base = new URL(process.env.RETRO_PORTAL_URL || 'http://retro.localhost:18091');
const diskBase = new URL(base);
diskBase.hostname = '127.0.0.1';
const fixtures = [
  { path: 'games/roms/pong.bin', name: 'rp00-homebrew-pong.gen', touch: false },
  { path: 'games/roms/tank-battle.bin', name: 'rp00-homebrew-tank.bin', touch: true }
];

async function browserSmoke() {
  const token = (await fs.readFile('catalog/admin-token', 'utf8')).trim();
  const browser = await chromium.launch({
    executablePath: process.env.CHROMIUM_EXECUTABLE || undefined,
    args: ['--disable-dev-shm-usage']
  });
  const launched = [];
  try {
    for (const fixture of fixtures) {
      const rom = await fs.readFile(fixture.path);
      const context = await browser.newContext(fixture.touch ? {
        hasTouch: true, isMobile: true, viewport: { width: 820, height: 440 }
      } : {});
      const admin = await context.newPage();
      await admin.goto(new URL('/admin.html', base).href);
      await admin.locator('#adminToken').fill(token);
      await admin.locator('#connectAdmin').click();
      await admin.locator('#adminApp').waitFor({ state: 'visible', timeout: 10000 });
      await admin.locator('#romFile').setInputFiles({
        name: fixture.name, mimeType: 'application/octet-stream', buffer: rom
      });
      assert.equal(await admin.locator('#romSystem').inputValue(), 'auto');
      const [uploaded] = await Promise.all([
        admin.waitForResponse(response => response.url().endsWith('/api/admin/upload/rom')),
        admin.locator('#uploadRom').click()
      ]);
      assert.equal(uploaded.status(), 201);
      const { game } = await uploaded.json();
      assert.equal(game.system, 'Mega Drive');
      assert.equal(game.core, 'segaMD');
      assert.equal(game.runtimeReady, true);
      assert.equal(game.status, 'ready');
      assert.equal(game.romBytes, rom.length);

      const catalog = await (await fetch(new URL('/api/games', diskBase))).json();
      assert.ok(catalog.games.some(entry => entry.id === game.id && entry.playable));
      const range = await fetch(new URL(game.romUrl, diskBase), { headers: { Range: 'bytes=0-15' } });
      assert.equal(range.status, 206);
      assert.equal(range.headers.get('content-range'), `bytes 0-15/${rom.length}`);
      assert.equal(range.headers.get('cross-origin-resource-policy'), 'same-origin');
      assert.deepEqual(Buffer.from(await range.arrayBuffer()), rom.subarray(0, 16));

      const page = await context.newPage();
      const pageErrors = [];
      page.on('pageerror', error => pageErrors.push(error.message));
      const core = page.waitForResponse(response => /\/emulatorjs\/data\/cores\/genesis_plus_gx.*\.data$/.test(response.url()));
      const played = page.waitForResponse(response =>
        response.request().method() === 'POST' && response.url().endsWith(`/api/play/${game.id}`));
      const document = await page.goto(new URL(`/game.html?id=${game.id}`, base).href);
      assert.ok(document.ok());
      const headers = document.headers();
      assert.equal(headers['cross-origin-opener-policy'], 'same-origin');
      assert.equal(headers['cross-origin-embedder-policy'], 'require-corp');
      assert.equal(headers['cross-origin-resource-policy'], 'same-origin');
      assert.match(headers['content-security-policy'], /script-src[^;]*'wasm-unsafe-eval'/);
      assert.equal(await page.evaluate(() => crossOriginIsolated), true);
      const [coreResponse, playResponse] = await Promise.all([core, played]);
      assert.equal(coreResponse.status(), 200);
      assert.equal(coreResponse.headers()['cross-origin-resource-policy'], 'same-origin');
      assert.match(coreResponse.headers()['content-type'], /application\/octet-stream/);
      assert.equal(playResponse.status(), 200);
      await page.waitForFunction(() => window.EJS_emulator?.started === true &&
        window.EJS_emulator.paused === false && document.querySelector('#game canvas')?.width > 0);
      assert.deepEqual(pageErrors, []);
      console.log(`EmulatorJS started ${game.title} with a running canvas (${fixture.touch ? 'touch' : 'desktop'}).`);
      launched.push(game);
      if (launched.length === 1) await publicationSmoke(admin, game, token);
      await context.close();
    }
  } finally {
    await browser.close();
  }
  return { launched, token };
}


async function publicationSmoke(admin, game, token) {
  const headers = { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' };
  const adminUrl = new URL(`/api/admin/games/${encodeURIComponent(game.id)}`, diskBase);
  const publicUrl = new URL(`/api/games/${encodeURIComponent(game.id)}`, diskBase);
  const patch = async data => {
    const response = await fetch(adminUrl, { method: 'PATCH', headers, body: JSON.stringify(data) });
    assert.equal(response.status, 200);
    return (await response.json()).game;
  };
  try {
    const hidden = await patch({ public: false });
    assert.equal(hidden.public, false);
    assert.equal(hidden.playable, true);
    assert.equal(hidden.publicVisible, false);
    assert.equal((await fetch(publicUrl)).status, 404);

    await admin.reload();
    const card = admin.locator(`[data-game-id="${game.id}"]`);
    await card.waitFor({ state: 'visible', timeout: 10000 });
    await card.locator('summary').click();
    const checkbox = card.locator('[data-field="public"]');
    assert.equal(await checkbox.isChecked(), false);
    await card.locator('[data-field="description"]').fill('Publication regression fixture');
    const [saved] = await Promise.all([
      admin.waitForResponse(response => response.request().method() === 'PATCH' &&
        response.url().endsWith(`/api/admin/games/${game.id}`)),
      card.locator('[data-save]').click()
    ]);
    assert.equal(saved.status(), 200);
    assert.equal((await saved.json()).game.public, false);
    assert.equal((await fetch(publicUrl)).status, 404);
    const catalog = await (await fetch(new URL('/api/games', diskBase))).json();
    assert.ok(!catalog.games.some(entry => entry.id === game.id));
    console.log('Editing a hidden game preserves its publication choice.');
  } finally {
    const restored = await patch({ public: true, description: game.description || '' });
    assert.equal(restored.publicVisible, true);
  }
}

// This is a catalog-gating fixture, NOT a valid Dreamcast disc or a boot test.
// Run only in the disposable integration environment used by this test suite.
async function dreamcastGateSmoke({ token }) {
  const headers = { Authorization: `Bearer ${token}` };
  const biosPaths = ['games/bios/dreamcast/dc_boot.bin', 'games/bios/dreamcast/dc_flash.bin'];
  const created = [];
  try {
    for (const path of biosPaths) {
      await fs.writeFile(path, Buffer.from('synthetic catalog fixture'), { flag: 'wx' });
      created.push(path);
    }
    const response = await fetch(new URL('/api/admin/upload/rom', diskBase), {
      method: 'POST',
      headers: { ...headers, 'Content-Type': 'application/octet-stream',
        'X-System': 'dreamcast', 'X-File-Name': encodeURIComponent('rp01-dreamcast-gate-fixture.chd') },
      body: Buffer.from('MComprHD synthetic catalog fixture')
    });
    assert.equal(response.status, 201);
    const { game } = await response.json();
    assert.equal(game.system, 'Dreamcast');
    assert.equal(game.installed, true);
    assert.equal(game.biosInstalled, true);
    assert.equal(game.experimental, true);
    assert.equal(game.runtimeReady, false);
    assert.equal(game.playable, false);
    assert.equal(game.publicVisible, false);
    const admin = await fetch(new URL('/api/admin/games', diskBase), { headers });
    assert.equal(admin.status, 200);
    assert.ok((await admin.json()).games.some(entry => entry.id === game.id && entry.status === 'experimental'));
    const catalog = await (await fetch(new URL('/api/games', diskBase))).json();
    assert.ok(!catalog.games.some(entry => entry.id === game.id));
    assert.equal((await fetch(new URL(`/api/games/${game.id}`, diskBase))).status, 404);
    assert.equal((await fetch(new URL('/readyz', diskBase))).status, 200);
    console.log('Unsupported Dreamcast remains visible to administrators only, without failing stable runtime readiness.');
  } finally {
    for (const path of created) await fs.unlink(path);
  }
}

async function readinessSmoke({ launched, token }) {
  const archive = 'emulatorjs/data/cores/genesis_plus_gx-thread-legacy-wasm.data';
  const unavailable = `${archive}.rp00-hidden`;
  const gameUrl = new URL(`/api/games/${launched[0].id}`, diskBase);
  const adminUrl = new URL('/api/admin/games', diskBase);
  const healthUrl = new URL('/healthz', diskBase);
  const readyUrl = new URL('/readyz', diskBase);

  async function waitForStatus(url, status) {
    for (let attempt = 0; attempt < 20; attempt++) {
      const response = await fetch(url);
      if (response.status === status) return;
      await new Promise(resolve => setTimeout(resolve, 500));
    }
    assert.fail(`${url.pathname} did not return HTTP ${status}`);
  }
  async function checkUnavailable(reason) {
    await waitForStatus(readyUrl, 503);
    await waitForStatus(healthUrl, 204);
    await waitForStatus(gameUrl, 404);
    const response = await fetch(adminUrl, { headers: { Authorization: `Bearer ${token}` } });
    assert.ok(response.ok);
    const { games } = await response.json();
    const game = games.find(entry => entry.id === launched[0].id);
    assert.equal(game.runtimeReady, false);
    assert.equal(game.status, 'runtime-missing');
    console.log(`${reason} blocked readiness and hid the game from the public catalog.`);
  }

  await waitForStatus(readyUrl, 200);
  await fs.rename(archive, unavailable);
  try {
    await checkUnavailable('Missing core');
    await fs.writeFile(archive, Buffer.alloc(256));
    await checkUnavailable('Corrupt core');
  } finally {
    await fs.rename(unavailable, archive);
  }
  await waitForStatus(readyUrl, 200);
  await waitForStatus(gameUrl, 200);

  await fs.rename('emulatorjs/data', 'emulatorjs/data.rp00-hidden');
  try {
    await checkUnavailable('Missing runtime');
  } finally {
    await fs.rename('emulatorjs/data.rp00-hidden', 'emulatorjs/data');
  }
  await waitForStatus(readyUrl, 200);
  await waitForStatus(gameUrl, 200);
}

browserSmoke().then(async result => {
  await readinessSmoke(result);
  await dreamcastGateSmoke(result);
}).catch(error => {
  console.error(error);
  process.exitCode = 1;
});
