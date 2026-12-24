const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const { chromium, webkit, devices } = require('playwright');

const base = new URL(process.env.RETRO_PORTAL_URL || 'http://retro.localhost:18091');
const api = new URL(base);
api.hostname = '127.0.0.1';
const fixtureDirectory = process.env.PSX_FIXTURES;
const browserName = process.argv[2] || 'chromium';

async function installFixtures() {
  const token = (await fs.readFile('catalog/admin-token', 'utf8')).trim();
  const games = [];
  for (const format of ['chd', 'pbp']) {
    const name = `rp001-${format}.${format}`;
    const rom = await fs.readFile(path.join(fixtureDirectory, name));
    const response = await fetch(new URL('/api/admin/upload/rom', api), {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, 'X-File-Name': name, 'X-System': 'ps1' },
      body: rom
    });
    assert.equal(response.status, 201);
    const { game } = await response.json();
    assert.equal(game.core, 'psx');
    assert.equal(game.romBytes, rom.length);
    games.push({ ...game, format, rom });
  }

  // This is an isolated catalog fixture for the bundled PCSX-ReARMed HLE BIOS.
  // Commercial games still use their configured BIOS requirement.
  if (process.env.RP02_DISPOSABLE_RUNTIME === '1') {
    assert.ok(games.every(game=>game.biosRequired===false&&game.playable===true));
    return games;
  }
  const filename = 'catalog/runtime-games.json';
  const catalog = JSON.parse(await fs.readFile(filename, 'utf8'));
  for (const game of games) catalog.games.find(entry => entry.id === game.id).bios = [];
  await fs.writeFile(`${filename}.rp001.tmp`, JSON.stringify(catalog), { mode: 0o600 });
  await fs.rename(`${filename}.rp001.tmp`, filename);
  return games;
}

async function setupPage(browser) {
  const { defaultBrowserType, ...iphone } = devices['iPhone 13'];
  const context = await browser.newContext({ ...iphone, viewport: { width: 844, height: 390 } });
  const page = await context.newPage();
  const errors = [];
  if (browserName === 'webkit') {
    // Diagnostic-only: preserve rejection semantics and record the original
    // API call site; do not prevent unhandledrejection or waive page errors.
    await page.addInitScript(() => {
      window.rpPermissionTrace = [];
      window.rpTestPhase = 'navigation';
      function record(api, error, caller) {
        const entry = {
          api, phase: window.rpTestPhase, name: error?.name,
          message: error?.message, caller, stack: error?.stack,
          activation: navigator.userActivation?.isActive ?? null
        };
        window.rpPermissionTrace.push(entry);
        console.warn('RP_PERMISSION_TRACE', JSON.stringify(entry));
      }
      function trace(proto, method, label) {
        const original = proto?.[method];
        if (typeof original !== 'function') return;
        try {
          proto[method] = function (...args) {
            const caller = new Error(label).stack;
            let result;
            try { result = Reflect.apply(original, this, args); }
            catch (error) { record(label, error, caller); throw error; }
            if (!result || typeof result.then !== 'function') return result;
            return result.then(undefined, error => {
              record(label, error, caller);
              throw error;
            });
          };
        } catch { /* Some native prototypes are immutable. */ }
      }
      for (const [proto, method, label] of [
        [window.AudioContext?.prototype, 'resume', 'AudioContext.resume'],
        [window.webkitAudioContext?.prototype, 'resume', 'webkitAudioContext.resume'],
        [window.AudioContext?.prototype, 'suspend', 'AudioContext.suspend'],
        [window.HTMLMediaElement?.prototype, 'play', 'HTMLMediaElement.play'],
        [window.Element?.prototype, 'requestPointerLock', 'Element.requestPointerLock'],
        [window.Element?.prototype, 'requestFullscreen', 'Element.requestFullscreen'],
        [window.Element?.prototype, 'webkitRequestFullscreen', 'Element.webkitRequestFullscreen'],
        [window.ScreenOrientation?.prototype, 'lock', 'ScreenOrientation.lock'],
        [window.WakeLock?.prototype, 'request', 'WakeLock.request'],
        [window.WakeLockSentinel?.prototype, 'release', 'WakeLockSentinel.release'],
        [window.BaseAudioContext?.prototype, 'resume', 'BaseAudioContext.resume'],
        [window.AudioContext?.prototype, 'close', 'AudioContext.close']
      ]) trace(proto, method, label);
      window.addEventListener('unhandledrejection', event => {
        record('unhandledrejection', event.reason, null);
      });
    });
    page.on('console', message => {
      if (message.text().startsWith('RP_PERMISSION_TRACE')) console.log(message.text());
    });
  }
  page.on('pageerror', error => errors.push(error.stack || error.message));
  return { context, page, errors };
}

async function tapControl(locator, name) {
  try {
    await locator.tap({ timeout: 8000 });
  } catch (error) {
    const detail = error.message.split('\n').map(line => line.trim()).filter(Boolean).slice(0, 12).join(' | ');
    throw new Error(`${name}: ${detail}`, { cause: error });
  }
}

async function resumeAudio(page, button, { allowAutomatic = false } = {}) {
  try {
    await tapControl(button, 'Resume audio');
  } catch (error) {
    if (!allowAutomatic || await button.isVisible() || !await page.evaluate(() =>
      window.EJS_emulator.Module.AL.currentCtx.audioCtx.state === 'running')) throw error;
    // At initial boot WebKit can start the AudioContext while Playwright is targeting the prompt.
    // The Mega Drive suspension test below always exercises the button itself.
    return;
  }
  try {
    await button.waitFor({ state: 'hidden', timeout: 5000 });
  } catch (error) {
    const state = await page.evaluate(() => ({
      audio: window.EJS_emulator.Module.AL.currentCtx.audioCtx.state,
      feedback: document.querySelector('.player-audio-prompt [role=status]')?.textContent
    }));
    throw new Error(`Audio prompt remained visible: ${JSON.stringify(state)}`, { cause: error });
  }
}

async function checkProgram(page) {
  const canvas = page.locator('#game canvas').first();
  // The homebrew program paints green after the BIOS has handed over execution.
  // Canvas/started alone could also be true while a game is stuck in BIOS.
  for (let attempt = 0; attempt < 16; attempt++) {
    const png = await canvas.screenshot({ timeout: 5000 });
    const color = await page.evaluate(async data => {
      const screenshot = new Image();
      screenshot.src = `data:image/png;base64,${data}`;
      await screenshot.decode();
      const sampler = document.createElement('canvas');
      sampler.width = sampler.height = 1;
      const ctx = sampler.getContext('2d');
      ctx.drawImage(screenshot, screenshot.width / 2, screenshot.height / 2, 1, 1, 0, 0, 1, 1);
      return Array.from(ctx.getImageData(0, 0, 1, 1).data);
    }, png.toString('base64'));
    if (color[1] > 125 && color[0] < 80 && color[2] < 115) return;
    if (attempt === 15) assert.fail(`Homebrew program did not render its green frame: ${color}`);
  }
}

function installDeniedWakeLock() {
  // Install an explicit test API on this page's navigator, even when
  // headless WebKit does not expose a native WakeLock object. Do not rely
  // on the native getter returning an object or on modifying its prototype.
  const state = { nativeAvailable: typeof navigator.wakeLock?.request === 'function', reads: 0, denials: 0 };
  const deniedLock = {
    request(type) {
      if (type !== 'screen') throw new Error('Unexpected Wake Lock type: ' + type);
      state.denials++;
      return Promise.reject(new DOMException('CI forced screen Wake Lock denial', 'NotAllowedError'));
    }
  };
  Object.defineProperty(navigator, 'wakeLock', {
    configurable: true,
    get() { state.reads++; return deniedLock; }
  });
  window.rpWakeLockTest = state;
  if (navigator.wakeLock !== deniedLock) throw new Error('Could not install deterministic Wake Lock test API');
  console.log('RP_WAKE_LOCK_TEST_INSTALLED', JSON.stringify(state));
}

async function checkDisc(browser, game) {
  const { context, page, errors } = await setupPage(browser);
  const denyWakeLock = browserName === 'webkit' && game.format === 'chd';
  const wakeLockMessages = [];
  page.on('console', message => {
    if (/RP_WAKE_LOCK_TEST_INSTALLED|Retro Portal: screen Wake Lock denied|Unrecognized RetroArch Wake Lock glue/.test(message.text())) {
      wakeLockMessages.push(message.text());
      console.log(message.text());
    }
  });
  try {
    if (denyWakeLock) {
      // The exact failure captured in CI: a real core attempts a screen
      // Wake Lock and the browser denies the optional permission.
      // Keep every guest execution and pageerror assertion enabled.
      await page.addInitScript(installDeniedWakeLock);
    }
    // Cover the optional video-recording API being absent even on engines that normally expose it.
    if (browserName === 'chromium' && game.format === 'pbp') {
      await page.addInitScript(() => { delete window.MediaRecorder; });
    }
    const ranges = [];
    const cores = [];
    page.on('response', response => {
      const pathname = new URL(response.url()).pathname;
      if (pathname === game.romUrl) ranges.push(response);
      if (/\/pcsx_rearmed(?:-legacy)?-wasm\.data$/.test(pathname)) cores.push(response);
    });
    const response = await page.goto(new URL(`/game.html?id=${game.id}`, base).href);
    assert.equal(response.status(), 200);
    const headers = response.headers();
    assert.match(headers['content-security-policy'], /script-src[^;]*'wasm-unsafe-eval'[^;]*blob:/);
    assert.equal(headers['cross-origin-opener-policy'], 'same-origin');
    assert.equal(headers['cross-origin-embedder-policy'], 'require-corp');
    assert.equal(headers['cross-origin-resource-policy'], 'same-origin');
    assert.equal(await page.evaluate(() => crossOriginIsolated), true);
    try {
      await page.waitForFunction(() => window.EJS_emulator?.started === true ||
        window.EJS_emulator?.failedToStart === true ||
        document.querySelector('#game .ejs_error_text'), null, { timeout: 45_000 });
    } catch (error) {
      const details = await page.evaluate(() => ({
        text: window.EJS_emulator?.textElem?.innerText,
        notice: document.querySelector('#playerNotice')?.textContent,
        module: Boolean(window.EJS_emulator?.Module)
      }));
      throw new Error(`${browserName} ${game.format} startup: ${JSON.stringify(details)}; ${errors.join(', ')}`, { cause: error });
    }
    const runtime = await page.evaluate(() => {
      const instance = window.EJS_emulator;
      const fs = instance.gameManager.FS;
      return {
        started: instance.started,
        error: instance.textElem?.innerText,
        core: instance.getCore(),
        threads: instance.config.threads,
        touch: instance.hasTouchScreen,
        virtualGamepad: instance.getSettingValue('virtual-gamepad'),
        recordingAvailable: typeof globalThis.MediaRecorder?.isTypeSupported === 'function',
        recordingFormat: instance.capture.video.format,
        methods: [typeof fs.allocate, typeof fs.ftruncate],
        size: instance.fileName ? fs.stat(instance.fileName).size : null
      };
    });
    assert.equal(runtime.started, true, `${browserName} ${game.format}: ${runtime.error}; ${errors.join(', ')}`);
    assert.deepEqual(runtime.methods, ['undefined', 'function']);
    assert.equal(runtime.core, 'pcsx_rearmed');
    assert.equal(runtime.threads, false);
    assert.equal(runtime.touch, true);
    assert.equal(runtime.virtualGamepad, 'enabled');
    if (browserName === 'chromium' && game.format === 'pbp') assert.equal(runtime.recordingAvailable, false);
    assert.ok(runtime.recordingFormat, 'unavailable video recording must not corrupt settings');
    assert.equal(runtime.size, game.rom.length);
    assert.ok(cores.some(item => item.ok()), 'real PCSX-ReARMed WASM package must be loaded');
    assert.ok(ranges.some(item => item.request().method() === 'HEAD'));
    let offset = 0;
    for (const item of ranges.filter(item => item.request().method() === 'GET')) {
      assert.equal(item.status(), 206);
      const [, first, last, total] = item.headers()['content-range'].match(/^bytes (\d+)-(\d+)\/(\d+)$/).map(Number);
      assert.equal(first, offset);
      assert.equal(total, game.rom.length);
      assert.ok(last - first + 1 <= 4 * 1024 * 1024);
      offset = last + 1;
    }
    assert.ok(ranges.filter(item => item.status() === 206).length >= 2);
    assert.equal(offset, game.rom.length, 'all disc bytes must arrive in validated 206 responses');
    await page.evaluate(() => { window.rpTestPhase = 'audio activation'; });
    const resume = page.getByRole('button', { name: 'Продолжить игру' });
    if (await resume.isVisible()) await resumeAudio(page, resume, { allowAutomatic: true });
    await page.evaluate(() => { window.rpTestPhase = 'guest frame sampling'; });
    await checkProgram(page);
    await page.evaluate(() => { window.rpTestPhase = 'touch input'; });
    const touch = page.locator('#game .b_cross').first();
    await page.evaluate(() => {
      const manager = window.EJS_emulator.gameManager;
      const simulateInput = manager.simulateInput;
      window.testTouchValues = [];
      manager.simulateInput = function (player, button, value) {
        if (player === 0 && button === 0) window.testTouchValues.push(value);
        return simulateInput.call(this, player, button, value);
      };
    });
    await tapControl(touch, 'PlayStation Cross button');
    await page.waitForFunction(() => window.testTouchValues.includes(1) && window.testTouchValues.includes(0), null, { timeout: 5000 });
    if (denyWakeLock) {
      const wakeLock = await page.evaluate(() => window.rpWakeLockTest || null);
      console.log('RP_WAKE_LOCK_TEST_RESULT', JSON.stringify({ state: wakeLock, messages: wakeLockMessages }));
      assert.ok(wakeLock, 'Deterministic Wake Lock test API must be installed before the core starts');
      assert.ok(wakeLock.denials > 0, 'Actual PCSX-ReARMed must exercise the forced Wake Lock denial');
      assert.ok(wakeLockMessages.some(line => line.includes('Retro Portal: screen Wake Lock denied; continuing without it.')),
        'The real mobile core glue must handle the asynchronous denial');
      console.log('PASS: real WebKit CHD guest and touch input survived denied Wake Lock.');
    }
    if (errors.length) console.error('PS1 permission diagnostics:', JSON.stringify(
      await page.evaluate(() => window.rpPermissionTrace || [])));
    assert.deepEqual(errors, [], errors.join('\n'));
    console.log(`${browserName}: real PCSX-ReARMed streamed and executed ${game.format.toUpperCase()} (${game.rom.length} bytes).`);
  } finally {
    await context.close();
  }
}

async function checkPause(browser) {
  const { context, page, errors } = await setupPage(browser);
  try {
    await page.goto(new URL('/game.html?id=tank-battle', base).href);
    await page.waitForFunction(() => window.EJS_emulator?.started, null, { timeout: 45_000 });
    console.log(`${browserName}: Mega Drive started, preparing audio suspension`);
    await page.evaluate(() => { window.rpTestPhase = 'Mega Drive initial audio'; });
    const initialPrompt = page.getByRole('button', { name: 'Продолжить игру' });
    if (await initialPrompt.isVisible()) await resumeAudio(page, initialPrompt, { allowAutomatic: true });
    // Do not request suspension of a context that was never allowed to run.
    // The pinned mobile adapter can show a prompt when WebKit denies autoplay.
    await page.evaluate(() => window.EJS_emulator.checkStarted());
    if (await initialPrompt.isVisible()) await resumeAudio(page, initialPrompt, { allowAutomatic: true });
    await page.waitForFunction(() => window.EJS_emulator.Module.AL.currentCtx.audioCtx.state === 'running',
      null, { timeout: 10000 });
    await page.evaluate(async () => {
      window.rpTestPhase = 'Mega Drive audio suspension';
      const emulator = window.EJS_emulator;
      const audio = emulator.Module.AL.currentCtx.audioCtx;
      let timer;
      try {
        await Promise.race([audio.suspend(), new Promise((_, reject) => {
          timer = setTimeout(() => reject(new Error('Audio suspension timed out: ' + audio.state)), 8000);
        })]);
      } finally { clearTimeout(timer); }
      if (audio.state !== 'suspended') throw new Error('Audio suspension not observed: ' + audio.state);
      emulator.checkStarted();
    });
    console.log(`${browserName}: Mega Drive audio suspended`);
    const resume = page.getByRole('button', { name: 'Продолжить игру' });
    await resume.waitFor();
    assert.doesNotMatch(await page.locator('#game').innerText(), /undefined|Click to resume Emulator/);
    await page.evaluate(() => { window.rpTestPhase = 'Mega Drive explicit resume'; });
    await resumeAudio(page, resume);
    console.log(`${browserName}: Mega Drive audio resumed`);
    await page.evaluate(() => { window.rpTestPhase = 'Mega Drive pause/unpause'; window.EJS_emulator.menu.open(true); });
    await tapControl(page.locator('.ejs_menu_bar button').filter({ hasText: /^Пауза$/ }).first(), 'Pause Mega Drive');
    assert.equal(await page.evaluate(() => window.EJS_emulator.paused), true);
    await tapControl(page.locator('.ejs_menu_bar button').filter({ hasText: /^Играть$/ }).first(), 'Unpause Mega Drive');
    assert.equal(await page.evaluate(() => window.EJS_emulator.paused), false);
    console.log(`${browserName}: Mega Drive pause/unpause passed`);
    await page.evaluate(() => { window.rpTestPhase = 'Mega Drive fullscreen'; });
    await tapControl(page.locator('#fullscreenGame'), 'Activate fullscreen');
    await page.waitForFunction(() => document.fullscreenElement ||
      document.webkitFullscreenElement || document.body.classList.contains('player-fullscreen-fallback'), null, { timeout: 10000 });
    const exit = page.locator('#gameFrame > #fullscreenExit');
    await exit.waitFor({ state: 'visible', timeout: 5000 });
    assert.equal(await exit.evaluate(button => {
      const r = button.getBoundingClientRect();
      return button.contains(document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2));
    }), true, 'Fullscreen exit must receive real pointer input');
    await tapControl(exit, 'Exit fullscreen');
    await page.waitForFunction(() => !document.fullscreenElement && !document.webkitFullscreenElement &&
      !document.body.classList.contains('player-fullscreen-fallback'), null, { timeout: 10000 });
    await exit.waitFor({ state: 'hidden', timeout: 5000 });
    if (errors.length) console.error('Mega Drive permission diagnostics:', JSON.stringify(await page.evaluate(() => window.rpPermissionTrace || [])));
    assert.deepEqual(errors, [], errors.join('\n'));
    console.log(`${browserName}: localized Mega Drive audio overlay, touch pause/resume and fullscreen passed.`);
  } finally {
    await context.close();
  }
}

async function main() {
  assert.ok(fixtureDirectory, 'Set PSX_FIXTURES to the generated images directory');
  const games = await installFixtures();
  const engine = { chromium, webkit }[browserName];
  assert.ok(engine, 'Use chromium or webkit');
  const launch = () => engine.launch(browserName === 'chromium'
    ? { executablePath: process.env.CHROMIUM_EXECUTABLE || undefined, args: ['--disable-dev-shm-usage'] }
    : {});
  const browser = await launch();
  try {
    for (const game of games) {
      try {
        await checkDisc(browser, game);
      } catch (error) {
        throw new Error(`${browserName} ${game.format}: ${error.message}`, { cause: error });
      }
    }
  } finally {
    await browser.close();
  }
  // The Mega Drive audio/fullscreen scenario gets a clean browser process,
  // independent of PS1 context/audio teardown on Linux WebKit.
  const controlsBrowser = await launch();
  try {
    await checkPause(controlsBrowser);
  } catch (error) {
    throw new Error(`${browserName} Mega Drive controls: ${error.message}`, { cause: error });
  } finally {
    await controlsBrowser.close();
  }
}

main().catch(error => {
  console.error('Browser check failed:', error);
  process.exitCode = 1;
});
