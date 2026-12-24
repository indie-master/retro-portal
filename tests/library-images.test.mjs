import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { approvedScreenshotUrls, readImageBytes, retryDelay } from '../backend/screenshot-sources.js';

test('screenshots are local, readable and backed by regular files', async t => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'retro-library-images-'));
  t.after(() => fs.rm(root, { force: true, recursive: true }));
  process.env.PUBLIC_ROOT = root;
  const { availableImage, createImageLookup, gameImages } = await import('../backend/library-images.js');
  const screenshotDir = path.join(root, 'screenshots/library');
  await fs.mkdir(screenshotDir, { recursive: true, mode: 0o755 });
  await fs.chmod(path.join(root, 'screenshots'), 0o755);
  await fs.chmod(screenshotDir, 0o755);
  const local = '/screenshots/library/manual.png';
  const unavailable = '/screenshots/library/unavailable.webp';
  const managed = '/screenshots/library/title.png';
  await fs.writeFile(path.join(screenshotDir, 'manual.png'), 'fixture', { mode: 0o644 });
  await fs.chmod(path.join(screenshotDir, 'manual.png'), 0o644);
  await fs.writeFile(path.join(screenshotDir, 'unavailable.webp'), 'private', { mode: 0o600 });
  await fs.writeFile(path.join(screenshotDir, 'title.png'), 'fixture', { mode: 0o644 });
  await fs.chmod(path.join(screenshotDir, 'title.png'), 0o644);
  await fs.symlink('manual.png', path.join(screenshotDir, 'linked.png'));

  assert.deepEqual(await gameImages({
    cover: '/covers/library/missing.webp',
    screenshots: [local, unavailable, '/screenshots/library/missing.webp'],
    managedScreenshots: { title: managed }
  }), { cover: '', screenshots: [local, managed], screenshotStatus: { snap: true, title: true } });
  for (const invalid of [
    unavailable, '/screenshots/library/linked.png', '/screenshots/library/%2e%2e/manual.png',
    '/screenshots/library%2fmanual.png', 'https://other.invalid/img.png'
  ]) {
    assert.equal(await availableImage(invalid, 'screenshot'), '');
  }
  let checks = 0;
  const first = createImageLookup((value, kind) => { checks++; return availableImage(value, kind); });
  assert.deepEqual(await Promise.all(Array.from({length: 100}, () => first(local, 'screenshot'))), Array(100).fill(local));
  assert.equal(checks, 1);
  await fs.chmod(screenshotDir, 0o700);
  assert.equal(await availableImage(local, 'screenshot'), '');
  // Fresh projection must see the permission change, never reuse stale results.
  assert.equal(await createImageLookup()(local, 'screenshot'), '');
});

test('each approved game resolves a screenshot and title screen for its platform', () => {
  const system = 'Sega_-_Mega_Drive_-_Genesis';
  const name = 'Example (USA)';
  assert.deepEqual(approvedScreenshotUrls({ libretroName: name }, system), {});
  const urls = approvedScreenshotUrls({ libretroName: name, rights: 'Permission on file' }, system);
  assert.match(urls.snap, /Sega_-_Mega_Drive_-_Genesis\/master\/Named_Snaps\/Example%20\(USA\)\.png$/);
  assert.match(urls.title, /\/Named_Titles\//);
  assert.deepEqual(approvedScreenshotUrls({
    rights: 'Permission on file', snap: 'https://unknown.example/screenshot.png', libretroName: '../title'
  }, system), {});
  const commons = 'https://upload.wikimedia.org/wikipedia/commons/a/ab/Game.png';
  assert.equal(approvedScreenshotUrls({ rights: 'CC BY 4.0', snap: commons }).snap, commons);
});

test('image size and Retry-After are bounded', async () => {
  assert.deepEqual(await readImageBytes(new Response('123'), 3), Buffer.from('123'));
  assert.equal(await readImageBytes(new Response('large'), 3), null);
  assert.equal(await readImageBytes(new Response('123', { headers: { 'content-length': '3000' } }), 3), null);
  assert.equal(retryDelay('300'), 300_000);
  assert.equal(retryDelay('5'), 60_000);
  assert.equal(retryDelay(null), 900_000);
});
