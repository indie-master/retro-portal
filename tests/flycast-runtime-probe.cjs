'use strict';
// A real EmulatorJS 4.2.3 loader + real Flycast release initialization test.
// Default stops before guest execution; --guest executes an original SH4 ELF.
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const { createReadStream } = require('node:fs');
const http = require('node:http');
const path = require('node:path');
const { chromium } = require('playwright');

const runtimeRoot = path.resolve('emulatorjs/data');
const probeRoot = process.env.FLYCAST_PROBE_DIR;
const guest = process.argv[2] === '--guest';
const guestFile = process.env.FLYCAST_GUEST_ELF;
if (guest) assert.ok(guestFile, 'Set FLYCAST_GUEST_ELF to the generated original ELF');
assert.ok(probeRoot, 'Set FLYCAST_PROBE_DIR to the verified temporary package directory');

const headers = {
  'Cross-Origin-Opener-Policy': 'same-origin',
  'Cross-Origin-Embedder-Policy': 'require-corp',
  'Cross-Origin-Resource-Policy': 'same-origin',
  'X-Content-Type-Options': 'nosniff',
  'Cache-Control': 'no-store',
  'Content-Security-Policy': "default-src 'self'; base-uri 'self'; object-src 'none'; script-src 'self' 'unsafe-eval' 'wasm-unsafe-eval' blob:; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; connect-src 'self' blob:; worker-src 'self' blob:; media-src 'self' blob:"
};

function configureProbe() {
  const guest = new URLSearchParams(location.search).get('mode') === 'guest';
  window.__flycastProbe = { status: 'pending' };
  const failed = error => {
    window.__flycastProbe = { status: 'failed', error: String(error?.stack || error) };
  };
  window.EJS_player = '#game';
  window.EJS_core = 'flycast';
  window.EJS_controlScheme = 'gba';
  // The initialization mode must never fetch its sentinel.
  window.EJS_gameUrl = guest ? '/probe/rp-dreamcast.elf' : '/probe/no-game.chd';
  window.EJS_gameName = guest ? 'Original Dreamcast SH4 framebuffer test' : 'Flycast initialization probe';
  window.EJS_pathtodata = '/emulatorjs/data/';
  window.EJS_startOnLoaded = false;
  window.EJS_startButtonName = 'Start runtime probe';
  window.EJS_alignStartButton = 'center';
  window.EJS_language = 'en-US';
  window.EJS_disableAutoLang = false;
  window.EJS_threads = false;
  window.EJS_disableLocalStorage = true;
  window.EJS_defaultOptions = {
    webgl2Enabled: 'enabled', ejs_threads: 'disabled',
    ...(guest ? {
      reicast_hle_bios: 'enabled', reicast_boot_to_bios: 'disabled',
      reicast_threaded_rendering: 'disabled', reicast_internal_resolution: '640x480',
      reicast_emulate_framebuffer: 'enabled', reicast_cable_type: 'VGA'
    } : {})
  };
  window.EJS_biosUrl = '';
  window.EJS_disableCue = true;
  window.EJS_paths = {
    'flycast.json': '/probe/flycast.json',
    'flycast-wasm.data': '/probe/flycast-wasm.data'
  };
  window.EJS_ready = () => {
    const emulator = window.EJS_emulator;
    if (guest) {
      // Enable the pinned frontend's existing verbose logging, while keeping
      // its normal minified loader and game start path.
      emulator.debug = true;
      // Do not intercept downloadFiles/startGame/callMain on this path.
      // The pinned frontend must load the ELF and run the real guest.
      emulator.on('start', () => {
        window.__flycastProbe = { status: 'guest-started' };
      });
      window.__flycastGuestReady = true;
      return;
    }
    // Keep the upstream core download, 7z decoding, blob JS execution and
    // EJS_Runtime instantiation intact. Stop at the real downloadFiles boundary.
    emulator.downloadFiles = async function probeInitializedCore() {
      try {
        const module = this.Module;
        if (!module) throw new Error('EmulatorJS did not initialize a WASM module');
        if (this.getCore() !== 'flycast') throw new Error('Wrong core selected');
        if (!this.supportsWebgl2 || !this.webgl2Enabled) throw new Error('WebGL2 not selected');
        const exports = ['callMain', 'resumeMainLoop', 'cwrap', '_simulate_input',
          '_get_core_options', '_get_current_frame_count', '_cmd_savefiles',
          '_refresh_save_files', '_save_file_path', '_load_state'];
        const missing = exports.filter(name => typeof module[name] !== 'function');
        if (missing.length) throw new Error('Missing runtime exports: ' + missing.join(', '));
        this.gameManager = new window.EJS_GameManager(module, this);
        await this.gameManager.loadExternalFiles();
        const mountError = await this.gameManager.mountFileSystems();
        if (mountError) throw new Error('IDBFS mount: ' + String(mountError));
        const fs = this.gameManager.FS;
        const methods = ['open', 'write', 'read', 'close', 'unlink', 'stat', 'ftruncate'];
        const absent = methods.filter(name => typeof fs[name] !== 'function');
        if (absent.length) throw new Error('MEMFS lacks required methods: ' + absent.join(', '));
        const file = fs.open('/probe-memfs.bin', 'w+');
        const size = 4 * 1024 * 1024 + 19;
        const bytes = Uint8Array.of(0x52, 0x50, 0x44, 0x43);
        try {
          fs.ftruncate(file.fd, size);
          if (fs.stat('/probe-memfs.bin').size !== size) throw new Error('MEMFS size mismatch');
          for (const offset of [0, size - bytes.length]) {
            if (fs.write(file, bytes, 0, bytes.length, offset) !== bytes.length) throw new Error('Short write');
            const read = new Uint8Array(bytes.length);
            if (fs.read(file, read, 0, read.length, offset) !== read.length ||
                read.some((value, i) => value !== bytes[i])) throw new Error('MEMFS readback mismatch');
          }
        } finally {
          fs.close(file);
          fs.unlink('/probe-memfs.bin');
        }
        // The start event and core callMain must remain unexecuted.
        window.__flycastProbe = {
          status: 'initialized', core: this.getCore(), webgl2: this.webgl2Enabled,
          isolated: window.crossOriginIsolated, memoryBytes: module.HEAPU8?.byteLength ?? null,
          memfs: methods, persistentMount: true, started: Boolean(this.started)
        };
      } catch (error) {
        failed(error);
      }
    };
  };
}

const html = '<!doctype html><html lang="en"><meta charset="utf-8"><title>Flycast probe</title>' +
  '<div id="game" style="position:relative;width:640px;height:480px;margin:24px;overflow:hidden"></div>' +
  '<script src="/probe/bootstrap.js"></script><script src="/emulatorjs/data/loader.js"></script></html>';
const bootstrap = '(' + configureProbe.toString() + ')();';
const mime = { '.js': 'application/javascript', '.css': 'text/css', '.json': 'application/json',
  '.wasm': 'application/wasm', '.data': 'application/octet-stream' };

const server = http.createServer(async (req, res) => {
  try {
    if (!['GET', 'HEAD'].includes(req.method)) { res.writeHead(405, headers); res.end(); return; }
    const pathname = new URL(req.url, 'http://127.0.0.1').pathname;
    const send = (body, type) => {
      res.writeHead(200, { ...headers, 'Content-Type': type, 'Content-Length': Buffer.byteLength(body) });
      res.end(req.method === 'HEAD' ? undefined : body);
    };
    if (pathname === '/') return send(html, 'text/html; charset=utf-8');
    if (pathname === '/probe/bootstrap.js') return send(bootstrap, 'application/javascript');
    let file;
    if (guest && pathname === '/probe/rp-dreamcast.elf') {
      file = guestFile;
    } else if (['/probe/flycast.json', '/probe/flycast-wasm.data'].includes(pathname)) {
      file = path.join(probeRoot, path.basename(pathname));
    } else if (pathname.startsWith('/emulatorjs/data/')) {
      file = path.resolve(runtimeRoot, decodeURIComponent(pathname.slice('/emulatorjs/data/'.length)));
      if (!file.startsWith(runtimeRoot + path.sep)) throw new Error('Invalid runtime path');
    } else { res.writeHead(404, headers); res.end(); return; }
    const stat = await fs.stat(file);
    if (!stat.isFile()) throw new Error('Not a file');
    res.writeHead(200, { ...headers, 'Content-Type': mime[path.extname(file)] || 'application/octet-stream',
      'Content-Length': stat.size });
    if (req.method === 'HEAD') res.end();
    else {
      const stream = createReadStream(file);
      stream.on('error', () => res.destroy());
      res.on('close', () => stream.destroy());
      stream.pipe(res);
    }
  } catch {
    if (!res.headersSent) res.writeHead(404, headers);
    res.end();
  }
});

async function guestDiagnostics(page) {
  return page.evaluate(() => {
    const e = window.EJS_emulator;
    if (!e?.Module || !e.gameManager) return { available: false };
    const m = e.Module;
    const hex = n => '0x' + (n >>> 0).toString(16).padStart(8, '0');
    const read = address => hex(m._wasm_mem_read32(address));
    const canvas = e.canvas;
    const rect = canvas.getBoundingClientRect();
    const registers = {};
    const addresses = {
      FB_R_CTRL: 0xA05F8044, FB_R_SOF1: 0xA05F8050,
      FB_R_SOF2: 0xA05F8054, FB_R_SIZE: 0xA05F805C,
      SPG_CONTROL: 0xA05F80D0, SPG_LOAD: 0xA05F80D8,
      VO_CONTROL: 0xA05F80E8
    };
    // These are actual reads from the emulated address space, never writes.
    // The exported read helper charges guest memory cycles; use it only
    // after pixel sampling, not in the rendering or instruction loop.
    for (const [name, address] of Object.entries(addresses)) {
      registers[name] = read(address);
    }
    const rowBytes = 640 * 2;
    const vram = [0, 120 * rowBytes, 360 * rowBytes, 480 * rowBytes - 4]
      .map(offset => ({ offset, word: read(0xA5000000 + offset) }));
    const options = String(e.gameManager.getCoreOptions() || '').split('\n')
      .filter(line => /emulate_framebuffer|cable_type|internal_resolution|hle_bios/i.test(line));
    return {
      frame: e.gameManager.getFrameNum(), marker: read(0x8C020000),
      registers, vram, options, memoryBytes: m.HEAPU8?.byteLength ?? null,
      canvas: { width: canvas.width, height: canvas.height,
        cssWidth: rect.width, cssHeight: rect.height, count: document.querySelectorAll('#game canvas').length },
      started: e.started, paused: e.paused,
      loopTrace: m.rpLoopTrace ?? null, coreTrace: m.rpCoreTrace ?? null,
      documentHidden: document.hidden, visibility: document.visibilityState,
      audioContext: m.AL?.currentCtx?.audioCtx?.state ?? null
    };
  });
}

async function checkGuestFrame(page, expectedElf) {
  const runtime = await page.evaluate(() => {
    const emulator = window.EJS_emulator;
    const fs = emulator.gameManager.FS;
    return {
      core: emulator.getCore(), started: emulator.started, paused: emulator.paused,
      isolated: window.crossOriginIsolated, webgl2: emulator.webgl2Enabled,
      filename: emulator.fileName,
      bytes: Array.from(fs.readFile(emulator.fileName.startsWith('/') ? emulator.fileName : '/' + emulator.fileName)),
      frame: emulator.gameManager.functions.getFrameNum()
    };
  });
  assert.equal(runtime.core, 'flycast');
  assert.equal(runtime.started, true);
  assert.equal(runtime.paused, false);
  assert.equal(runtime.isolated, true);
  assert.equal(runtime.webgl2, true);
  assert.deepEqual(Buffer.from(runtime.bytes), expectedElf);
  const canvas = page.locator('#game canvas.ejs_canvas');
  assert.equal(await canvas.count(), 1, 'Expected exactly one actual EmulatorJS display canvas');
  let sampled, matched = false;
  // Read actual composited pixels instead of inspecting the emulated RAM or
  // trusting the start event. Never paint the test colors from host JS.
  // A bounded 30-second wall-clock window, including screenshot overhead.
  const deadline = Date.now() + 30000;
  while (Date.now() < deadline) {
    const screenshot = await canvas.screenshot({ timeout: 5000 });
    sampled = await page.evaluate(async base64 => {
      const image = new Image();
      image.src = 'data:image/png;base64,' + base64;
      await image.decode();
      const sample = document.createElement('canvas');
      sample.width = image.width;
      sample.height = image.height;
      const ctx = sample.getContext('2d', { willReadFrequently: true });
      ctx.drawImage(image, 0, 0);
      const points = [0.25, 0.75].map(y => Array.from(ctx.getImageData(
        Math.floor(image.width * 0.5), Math.floor(image.height * y), 1, 1).data));
      return { points, width: image.width, height: image.height };
    }, screenshot.toString('base64'));
    const [top, bottom] = sampled.points;
    const green = top[1] > 170 && top[0] < 80 && top[2] < 80;
    const magenta = bottom[0] > 170 && bottom[1] < 80 && bottom[2] > 170;
    if (green && magenta) { matched = true; break; }
    await new Promise(resolve => setTimeout(resolve, 250));
  }
  const diagnostics = await guestDiagnostics(page);
  console.log('FLYCAST_GUEST_DIAGNOSTICS', JSON.stringify({ firstFrame: runtime.frame, sampled, ...diagnostics }));
  assert.ok(diagnostics.options.some(line => line.includes('reicast_emulate_framebuffer|enabled;')), 'Full framebuffer core option was not registered/applied');
  assert.equal(diagnostics.marker, '0x52504443', 'Guest did not finish both framebuffer loops');
  assert.equal(matched, true, 'SH4 framebuffer signature absent: ' + JSON.stringify(sampled));
  await page.waitForFunction(previous =>
    window.EJS_emulator.gameManager.functions.getFrameNum() > previous,
  runtime.frame, { timeout: 15000 });
  console.log('FLYCAST_GUEST_RESULT', JSON.stringify({
    core: runtime.core, file: runtime.filename, bytes: runtime.bytes.length,
    firstFrame: runtime.frame, sampled,
    laterFrame: await page.evaluate(() => window.EJS_emulator.gameManager.functions.getFrameNum())
  }));
}

async function main() {
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });
  // Chromium resolves *.localhost to loopback. Unlike bare localhost, this
  // hostname does not trigger the pinned frontend's automatic CDN update check.
  const origin = 'http://flycast.localhost:' + server.address().port;
  let browser;
  try {
    browser = await chromium.launch({
      executablePath: process.env.CHROMIUM_EXECUTABLE || undefined,
      args: ['--disable-dev-shm-usage', '--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader']
    });
    const page = await browser.newPage();
    const errors = [], external = [], packages = [], sentinel = [], guests = [], trace = [];
    page.on('pageerror', error => errors.push(error.message));
    page.on('console', msg => {
      const line = msg.text().slice(0, 1600);
      if (guest && /libretro|REIOS|renderer|retro_load_game|shader|GL_VERSION|wasm.*jit|framebuffer|reicast_emulate_framebuffer|runloop|audio|core options|environ|context_reset|failed|error|shutdown/i.test(line)) {
        if (trace.length < 100) trace.push(line);
      }
      if (['warning', 'error'].includes(msg.type())) console.log('browser:', line);
    });
    page.on('request', request => {
      if (request.url().endsWith('/probe/no-game.chd')) sentinel.push(request.url());
    });
    page.on('response', response => {
      if (response.url().endsWith('/probe/flycast-wasm.data')) packages.push(response.status());
      if (response.url().endsWith('/probe/rp-dreamcast.elf')) guests.push(response.status());
    });
    await page.route('**/*', route => {
      const url = new URL(route.request().url());
      if (url.origin === origin || url.protocol === 'blob:' || url.protocol === 'data:') return route.continue();
      external.push(url.href);
      return route.abort();
    });
    await page.goto(origin + (guest ? '/?mode=guest' : '/'));
    await page.waitForFunction(isGuest => window.EJS_emulator &&
      (isGuest ? window.__flycastGuestReady :
        window.EJS_emulator.downloadFiles.name === 'probeInitializedCore'), guest, { timeout: 30000 });
    const button = page.locator('#game .ejs_start_button');
    await button.waitFor({ state: 'visible', timeout: 10000 });
    console.log('Start button bounds:', JSON.stringify(await button.boundingBox()));
    // Real click, not a bypass of the normal start handler.
    await button.click({ timeout: 10000 });
    try {
      await page.waitForFunction(() => window.__flycastProbe.status !== 'pending' ||
        window.EJS_emulator?.failedToStart, null, { timeout: 90000 });
    } catch (error) {
      console.error('Initialization timeout', errors, await page.evaluate(() => ({
        progress: window.EJS_emulator?.textElem?.innerText,
        module: Boolean(window.EJS_emulator?.Module), probe: window.__flycastProbe
      })));
      throw error;
    }
    const result = await page.evaluate(() => ({
      ...window.__flycastProbe, failedToStart: Boolean(window.EJS_emulator?.failedToStart),
      progress: window.EJS_emulator?.textElem?.innerText
    }));
    console.log('FLYCAST_PROBE_RESULT', JSON.stringify(result));
    if (guest) {
      assert.equal(result.status, 'guest-started', result.error || result.progress);
      assert.equal(result.failedToStart, false);
      assert.ok(guests.includes(200), 'The original guest ELF must be fetched');
      const fatal = trace.find(line => /Cannot open video driver|Fatal error received|GL: Invalid enum/.test(line));
      assert.equal(fatal, undefined, 'Native runtime failed before guest execution: ' + JSON.stringify(trace));
      try {
        await checkGuestFrame(page, await fs.readFile(guestFile));
      } catch (error) {
        console.error('FLYCAST_GUEST_TRACE', JSON.stringify(trace));
        console.error('FLYCAST_GUEST_FAILURE_STATE', JSON.stringify(await guestDiagnostics(page).catch(e => ({ error: String(e) }))));
        throw error;
      }
      assert.ok(packages.includes(200));
      assert.deepEqual(sentinel, []);
      assert.deepEqual(external, []);
      assert.deepEqual(errors, []);
      console.log('PASS: original SH4 guest executed, framebuffer signature and frame progression verified.');
      return;
    }
    assert.equal(result.status, 'initialized', result.error || result.progress);
    assert.equal(result.failedToStart, false);
    assert.equal(result.core, 'flycast');
    assert.equal(result.isolated, true);
    assert.equal(result.webgl2, true);
    assert.equal(result.started, false);
    assert.ok(packages.includes(200), 'The local real core package must be downloaded');
    assert.deepEqual(sentinel, [], 'No ROM/BIOS/game boot in this initialization probe');
    assert.deepEqual(external, [], 'No external browser requests allowed');
    assert.deepEqual(errors, []);
    console.log('PASS: real Flycast WASM initialized through EmulatorJS 4.2.3, GameManager and MEMFS verified. No game boot tested.');
  } finally {
    if (browser) await browser.close();
    server.closeAllConnections();
    await new Promise(resolve => server.close(resolve));
  }
}
main().catch(error => { console.error(error); process.exitCode = 1; });
