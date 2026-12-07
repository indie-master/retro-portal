/*
 * EmulatorJS 4.2.3 exports FS.ftruncate but not FS.allocate. For PS1 discs
 * pre-size the single MEMFS backing store and fill it in place from HTTP ranges.
 */
(() => {
  const originalDownloadRom = EmulatorJS.prototype.downloadRom;
  const CHUNK_BYTES = 4 * 1024 * 1024;
  const REQUEST_TIMEOUT_MS = 30_000;
  const STREAMABLE_EXTENSIONS = new Set(['chd', 'pbp']);

  async function request(url, options, transfer, consume) {
    const controller = new AbortController();
    const abort = () => controller.abort();
    transfer.addEventListener('abort', abort, { once: true });
    const timer = setTimeout(abort, REQUEST_TIMEOUT_MS);
    let response;
    try {
      if (transfer.aborted) abort();
      response = await fetch(url, {
        ...options,
        signal: controller.signal,
        cache: 'no-store',
        credentials: 'same-origin',
        redirect: 'error'
      });
      return await consume(response);
    } catch (error) {
      if (controller.signal.aborted && !transfer.aborted) {
        throw new Error('истекло время ожидания ответа или данных', { cause: error });
      }
      throw error;
    } finally {
      clearTimeout(timer);
      transfer.removeEventListener('abort', abort);
      if (response?.body && !response.bodyUsed) await response.body.cancel().catch(() => {});
    }
  }

  function identity(headers) {
    const etag = headers.get('etag');
    return etag && !etag.startsWith('W/')
      ? { header: 'etag', value: etag }
      : { header: 'last-modified', value: headers.get('last-modified') };
  }

  async function writeRange(response, fs, file, start, end, total, version) {
    const expected = end - start + 1;
    const range = response.headers.get('content-range');
    if (response.status !== 206 || range !== `bytes ${start}-${end}/${total}`) {
      throw new Error(`ожидался HTTP 206 с диапазоном ${start}–${end}, получен HTTP ${response.status} (${range || 'без Content-Range'})`);
    }
    if (version.value && response.headers.get(version.header) !== version.value) {
      throw new Error('файл изменился во время передачи');
    }
    const encoding = response.headers.get('content-encoding');
    if (encoding && encoding !== 'identity') throw new Error(`неподдерживаемое сжатие ответа: ${encoding}`);
    const length = response.headers.get('content-length');
    if (length !== null && Number(length) !== expected) throw new Error('Content-Length не совпадает с диапазоном');
    if (!response.body) throw new Error('ответ не содержит поток данных');

    const reader = response.body.getReader();
    let received = 0;
    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        if (received + value.byteLength > expected) throw new Error('получено больше байтов, чем запрошено');
        const written = fs.write(file, value, 0, value.byteLength, start + received);
        if (written !== value.byteLength) throw new Error(`неполная запись MEMFS: ${written}/${value.byteLength}`);
        received += written;
      }
    } finally {
      await reader.cancel().catch(() => {});
      reader.releaseLock();
    }
    if (received !== expected) throw new Error(`неполный блок: ${received}/${expected} байт`);
  }

  EmulatorJS.prototype.downloadRom = async function downloadMobileDisc() {
    const url = this.config.gameUrl;
    if (!this.config.mobileDiscStream || typeof url !== 'string') return originalDownloadRom.call(this);
    const absoluteUrl = new URL(url, location.href);
    const extension = absoluteUrl.pathname.split('.').pop().toLowerCase();
    if (!STREAMABLE_EXTENSIONS.has(extension)) return originalDownloadRom.call(this);

    const fs = this.gameManager?.FS;
    const transfer = new AbortController();
    const abort = () => transfer.abort();
    window.addEventListener('pagehide', abort, { once: true });
    let file;
    let fileName;
    let created = false;
    let phase = 'проверка конфигурации';
    try {
      if (absoluteUrl.origin !== location.origin) throw new Error('образ должен раздаваться с того же сайта');
      if (!fs) throw new Error('ядро не предоставило GameManager.FS');
      const missing = ['open', 'ftruncate', 'write', 'close', 'unlink'].filter(method => typeof fs[method] !== 'function');
      if (missing.length) throw new Error(`в MEMFS ядра отсутствуют методы: ${missing.join(', ')}`);

      const progress = this.localization('Download Game Data');
      this.textElem.innerText = progress;
      phase = 'чтение заголовков образа';
      const { total, version } = await request(absoluteUrl.href, { method: 'HEAD' }, transfer.signal, response => {
        if (!response.ok) throw new Error(`HEAD вернул HTTP ${response.status}`);
        const total = Number(response.headers.get('content-length'));
        if (!Number.isSafeInteger(total) || total <= 0) throw new Error('отсутствует корректный размер образа');
        return { total, version: identity(response.headers) };
      });

      phase = `выделение ${Math.ceil(total / 1024 ** 2)} МиБ в MEMFS`;
      fileName = this.getBaseFileName(true);
      file = fs.open(fileName, 'w+');
      created = true;
      // In the pinned cores ftruncate allocates once, and writes within the
      // resulting length use TypedArray.set without growing or copying the file.
      fs.ftruncate(file.fd, total);

      for (let start = 0; start < total; start += CHUNK_BYTES) {
        const end = Math.min(start + CHUNK_BYTES, total) - 1;
        phase = `загрузка байтов ${start}–${end}`;
        const headers = { Range: `bytes=${start}-${end}` };
        if (version.value) headers['If-Range'] = version.value;
        await request(absoluteUrl.href, { headers }, transfer.signal,
          response => writeRange(response, fs, file, start, end, total, version));
        this.textElem.innerText = `${progress} ${Math.floor((end + 1) / total * 100)}%`;
      }

      phase = 'закрытие образа';
      fs.close(file);
      file = null;
      this.fileName = fileName;
    } catch (error) {
      try { if (file) fs.close(file); } catch { /* Continue discarding the partial file. */ }
      try { if (created) fs.unlink(fileName); } catch (cleanupError) {
        console.error('Ошибка очистки частично загруженного образа PlayStation', cleanupError);
      }
      if (!transfer.signal.aborted) {
        const reason = error?.message || String(error);
        const message = `Не удалось загрузить образ PlayStation (${phase}): ${reason}.`;
        console.error(message, error);
        this.startGameError(message);
      }
      // downloadFiles() in 4.2.3 proceeds unconditionally after a resolved
      // downloadRom() and has no rejection handler. Do not start a partial disc.
      return new Promise(() => {});
    } finally {
      window.removeEventListener('pagehide', abort);
    }
  };
})();
