import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import vm from 'node:vm';

const totalBytes = 10 * 1024 * 1024 + 317;
const requests = [];
let fallbackCalls = 0;
let fault;

class EmulatorJS {
  async downloadRom() { fallbackCalls += 1; }
}

async function fakeFetch(url, options = {}) {
  requests.push({ url: String(url), options });
  const etag = '"fixture"';
  if (options.method === 'HEAD') {
    return new Response(null, { headers: { 'Content-Length': totalBytes, ETag: etag } });
  }
  assert.equal(options.headers['If-Range'], etag);
  const [, first, last] = options.headers.Range.match(/^bytes=(\d+)-(\d+)$/);
  const start = Number(first);
  const end = Number(last);
  const mismatch = start > 0 && fault === 'version';
  const short = start > 0 && fault === 'short';
  const bytes = end - start + 1 - Number(short);
  const body = new ReadableStream({
    pull(controller) {
      const remaining = bytes - this.sent;
      if (!remaining) return controller.close();
      const chunk = Uint8Array.from({ length: Math.min(256 * 1024, remaining) },
        (_, index) => (start + this.sent + index) % 251);
      this.sent += chunk.length;
      controller.enqueue(chunk);
    },
    sent: 0
  });
  return new Response(body, {
    status: 206,
    headers: { 'Content-Range': `bytes ${start}-${end}/${totalBytes}`, ETag: mismatch ? '"changed"' : etag }
  });
}

const source = await fs.readFile(new URL('../public/mobile-disc-stream.js', import.meta.url), 'utf8');
vm.runInNewContext(source, {
  EmulatorJS, fetch: fakeFetch,
  location: { href: 'https://arcade.example/game.html?id=test', origin: 'https://arcade.example' },
  window: new EventTarget(), AbortController, URL, setTimeout, clearTimeout,
  console: { error() {} }
});

function disc() {
  let target;
  let closed = 0;
  let removed = 0;
  const file = { fd: 17 };
  const instance = new EmulatorJS();
  const fileSystem = {
    open(name, flags) {
      assert.equal(name, 'test.chd');
      assert.equal(flags, 'w+');
      return file;
    },
    ftruncate(fd, length) {
      assert.equal(fd, file.fd);
      assert.equal(length, totalBytes);
      target = new Uint8Array(length);
    },
    write(stream, chunk, offset, length, position) {
      assert.equal(stream, file);
      assert.ok(length <= 256 * 1024);
      target.set(chunk.subarray(offset, offset + length), position);
      return length;
    },
    close(stream) {
      assert.equal(stream, file);
      closed++;
    },
    unlink(name) {
      assert.equal(name, 'test.chd');
      removed++;
    }
  };
  instance.config = { gameUrl: '/roms/ps1/test.chd', mobileDiscStream: true };
  instance.gameManager = { FS: fileSystem };
  instance.textElem = { innerText: '' };
  instance.localization = () => 'Скачивание игровых данных';
  instance.getBaseFileName = () => 'test.chd';
  return { instance, state: () => ({ target, closed, removed }) };
}

const success = disc();
success.instance.startGameError = message => { assert.fail(message); };
await success.instance.downloadRom();
const { target, closed, removed } = success.state();
assert.equal(success.instance.fileName, 'test.chd');
assert.equal(requests[0].options.method, 'HEAD');
assert.equal(requests.filter(item => item.options.headers?.Range).length, 3);
assert.equal(target[0], 0);
assert.equal(target[4 * 1024 * 1024], (4 * 1024 * 1024) % 251);
assert.equal(target.at(-1), (totalBytes - 1) % 251);
assert.equal(closed, 1);
assert.equal(removed, 0);
assert.match(success.instance.textElem.innerText, /100%$/);

for (const [mode, pattern] of [
  ['short', /неполный блок/],
  ['version', /файл изменился/],
  ['missing', /отсутствуют методы: ftruncate/]
]) {
  fault = mode;
  const fixture = disc();
  if (mode === 'missing') delete fixture.instance.gameManager.FS.ftruncate;
  const message = await new Promise(resolve => {
    fixture.instance.startGameError = resolve;
    void fixture.instance.downloadRom();
  });
  assert.match(message, pattern);
  assert.equal(fixture.instance.fileName, undefined);
  assert.equal(fixture.state().closed, mode === 'missing' ? 0 : 1);
  assert.equal(fixture.state().removed, mode === 'missing' ? 0 : 1);
}

const cartridge = new EmulatorJS();
cartridge.config = { gameUrl: '/roms/md/test.md', mobileDiscStream: true };
await cartridge.downloadRom();
assert.equal(fallbackCalls, 1, 'non-disc formats must retain the upstream loader');

const loaderSource = await fs.readFile(new URL('../public/emulatorjs-mobile-loader.js', import.meta.url), 'utf8');
assert.match(loaderSource, /mobileDiscStream: window\.EJS_mobileDiscStream === true/);
assert.match(loaderSource, /mobile-player\.js/);
assert.match(loaderSource, /mobile-disc-stream\.js/);
assert.doesNotMatch(loaderSource, /https:\/\/cdn\.emulatorjs\.org/);
console.log('Mobile disc range streaming smoke checks passed.');
