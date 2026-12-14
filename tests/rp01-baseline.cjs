'use strict';

// Observational baseline for the isolated Runtime Browser Smoke job only.
// No credentials, uploads, play requests, commercial assets or production URL.
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const os = require('node:os');
const { execFileSync } = require('node:child_process');
const { performance } = require('node:perf_hooks');
const { chromium } = require('playwright');

const origin = new URL(process.env.RETRO_PORTAL_URL || 'http://retro.localhost:18091');
const output = process.env.RP01_BASELINE_DIR;
const round = value => Math.round(value * 100) / 100;
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
function percentile(samples, fraction) {
  const sorted = [...samples].sort((a, b) => a - b);
  assert.ok(sorted.length);
  return round(sorted[Math.ceil(sorted.length * fraction) - 1]);
}
async function request(endpoint, expected = 200) {
  const started = performance.now();
  const response = await fetch(new URL(endpoint, origin), {
    redirect: 'error', signal: AbortSignal.timeout(10000), cache: 'no-store'
  });
  const bytes = await response.arrayBuffer();
  assert.equal(response.status, expected, endpoint);
  return { ms: performance.now() - started, bytes: bytes.byteLength,
    value: bytes.byteLength ? JSON.parse(Buffer.from(bytes).toString('utf8')) : null };
}
async function sample(endpoint, count, validate) {
  for (let i = 0; i < 5; i++) {
    validate((await request(endpoint)).value);
    await sleep(100);
  }
  const times = [];
  let totalBytes = 0;
  for (let i = 0; i < count; i++) {
    const result = await request(endpoint);
    validate(result.value);
    times.push(result.ms);
    totalBytes += result.bytes;
    await sleep(100); // under Nginx's public API limit; single outstanding request
  }
  return { count, concurrency: 1, intervalMs: 100, p50Ms: percentile(times, .5),
    p95Ms: percentile(times, .95), maxMs: round(Math.max(...times)),
    meanBytes: Math.round(totalBytes / count), samplesMs: times.map(round) };
}
async function capture(browser, name, viewport, isMobile) {
  const context = await browser.newContext({ viewport, isMobile, hasTouch: isMobile, deviceScaleFactor: 1 });
  try {
    await context.addInitScript(() => {
      window.rp01LcpCandidate = null;
      if (PerformanceObserver.supportedEntryTypes.includes('largest-contentful-paint')) {
        const observer = new PerformanceObserver(list => {
          const last = list.getEntries().at(-1);
          if (last) window.rp01LcpCandidate = last.startTime;
        });
        observer.observe({ type: 'largest-contentful-paint', buffered: true });
      }
    });
    const page = await context.newPage();
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    const started = performance.now();
    const response = await page.goto(origin.href, { waitUntil: 'domcontentloaded', timeout: 15000 });
    assert.ok(response?.ok(), 'Catalog page load failed');
    await page.locator('#libraryContent .game-card').first().waitFor({ state: 'visible', timeout: 15000 });
    const firstCardMs = round(performance.now() - started);
    await page.evaluate(() => document.fonts.ready);
    await page.waitForTimeout(750);
    const navigation = await page.evaluate(() => {
      const nav = performance.getEntriesByType('navigation')[0];
      return {
        domContentLoadedMs: nav?.domContentLoadedEventEnd ?? null,
        loadEventMs: nav?.loadEventEnd ?? null,
        lcpCandidateMs: window.rp01LcpCandidate,
        cards: document.querySelectorAll('#libraryContent .game-card').length,
        crossOriginIsolated: window.crossOriginIsolated
      };
    });
    assert.ok(navigation.cards > 0);
    assert.equal(navigation.crossOriginIsolated, true);
    assert.deepEqual(errors, [], 'Catalog page error');
    await page.screenshot({ path: path.join(output, name + '.png'), timeout: 15000, animations: 'disabled' });
    return { viewport, isMobile, firstCardMs, ...navigation };
  } finally {
    await context.close();
  }
}
async function main() {
  assert.equal(process.env.GITHUB_ACTIONS, 'true', 'Run on the isolated GitHub Actions fixture');
  assert.equal(origin.origin, 'http://retro.localhost:18091', 'Refusing non-fixture endpoint');
  assert.equal(origin.href, origin.origin + '/', 'Unexpected fixture URL path or credentials');
  assert.ok(output && path.isAbsolute(output), 'Set an absolute RP01_BASELINE_DIR');
  await fs.mkdir(output, { recursive: true, mode: 0o700 });
  const readiness = await request('/readyz');
  assert.equal(readiness.value.ok, true);
  assert.equal(readiness.value.runtimeReady, true);
  const initial = (await request('/api/games')).value;
  assert.ok(Array.isArray(initial.games) && initial.games.length > 0);
  const ids = initial.games.map(game => game.id).sort();
  assert.equal(new Set(ids).size, ids.length);
  const validateCatalog = value => {
    assert.ok(Array.isArray(value.games));
    assert.deepEqual(value.games.map(game => game.id).sort(), ids, 'Catalog identity changed during read-only sample');
    assert.ok(value.games.every(game => game.publicVisible === true && game.public === true && game.playable === true));
  };
  const validateActivity = value => {
    assert.equal(value.real, true);
    assert.ok(Array.isArray(value.current) && Array.isArray(value.popular7d));
  };
  validateCatalog(initial);
  const detail = (await request('/api/games/' + encodeURIComponent(ids[0]))).value;
  assert.equal(detail.game.id, ids[0]);
  await request('/api/games/rp01-nonexistent-fixture', 404);
  await request('/api/admin/games', 401);
  const catalog = await sample('/api/games', 30, validateCatalog);
  const activity = await sample('/api/activity', 30, validateActivity);
  const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_EXECUTABLE || undefined,
    args: ['--disable-dev-shm-usage'] });
  try {
    const report = {
      schema: 1, kind: 'isolated-ci-observation', revision: execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim(),
      ciRun: process.env.GITHUB_RUN_ID, runtime: 'EmulatorJS 4.2.3',
      fixture: { publicGameCount: ids.length },
      runner: { os: os.platform(), arch: os.arch(), cpuCount: os.cpus().length,
        cpuModel: os.cpus()[0]?.model, memoryBytes: os.totalmem(), node: process.version },
      api: { catalog, activity },
      browser: { name: 'Chromium', version: browser.version(),
        desktop: await capture(browser, 'catalog-desktop', { width: 1440, height: 900 }, false),
        mobile: await capture(browser, 'catalog-mobile', { width: 390, height: 844 }, true) },
      limitations: ['Synthetic fixture, single client, not production', 'LCP candidate only; no field INP or physical device FPS', 'No latency acceptance threshold in RP-01 first measurement']
    };
    await fs.writeFile(path.join(output, 'baseline.json'), JSON.stringify(report, null, 2) + '\n', { mode: 0o600 });
    console.log('RP01 baseline: ' + JSON.stringify({ fixture: report.fixture, api: report.api, browser: report.browser }));
  } finally {
    await browser.close();
  }
}
main().catch(error => {
  console.error('RP01 baseline failed:', error.message);
  process.exitCode = 1;
});
