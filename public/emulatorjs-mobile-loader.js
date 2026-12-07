/*
 * Loads the pinned local EmulatorJS bootstrap and adds Retro Portal's mobile
 * disc range extension before EmulatorJS creates the player instance.
 */
(async function loadMobileEmulator() {
  let runtimeUrl;
  const fail = (error) => {
    if (runtimeUrl) URL.revokeObjectURL(runtimeUrl);
    console.error('Mobile EmulatorJS loader failed', error);
    window.dispatchEvent(new CustomEvent('retro:emulator-error', { detail: error }));
  };

  try {
    const dataPath = String(window.EJS_pathtodata || '/emulatorjs/data/').replace(/\/?$/, '/');
    const response = await fetch(`${dataPath}loader.js`, { cache: 'no-store' });
    if (!response.ok) throw new Error(`EmulatorJS loader HTTP ${response.status}`);
    let source = await response.text();
    const marker = '    const config = {};';
    if (!source.includes(marker)) throw new Error('Unsupported EmulatorJS loader version');

    if (typeof globalThis.MediaRecorder?.isTypeSupported !== 'function') {
      // 4.2.3 builds video recording settings even when its recording button is disabled.
      // Omit that block from the pinned bundle when recording is unavailable. Keep screenshot settings.
      const bundleMarker = 'else if (file.endsWith("emulator.min.js")) {\n                    return scriptPath + file;';
      const response = await fetch(`${dataPath}emulator.min.js`);
      if (!response.ok) throw new Error(`EmulatorJS runtime HTTP ${response.status}`);
      const runtime = await response.text();
      const recordingSettings = /const \w+=this\.capture\.video\.fps\.toString\(\);[\s\S]*?,"screenRecordAudioBitrate",[^;]+?\),(\w+\(\w+\);)(?=const \w+=\w+\(!0,"Speed Options",)/;
      const recording = runtime.match(recordingSettings);
      if (!source.includes(bundleMarker) || !recording?.[0].includes('MediaRecorder.isTypeSupported(')) {
        throw new Error('Не удалось отключить запись видео в неподдерживаемой сборке EmulatorJS.');
      }
      runtimeUrl = URL.createObjectURL(new Blob([runtime.replace(recordingSettings, '$1')], { type: 'text/javascript' }));
      source = source.replace(bundleMarker, bundleMarker.replace('scriptPath + file', JSON.stringify(runtimeUrl)));
    }

    const extensions = ['/mobile-player.js'];
    if (window.EJS_mobileDiscStream === true) extensions.push('/mobile-disc-stream.js');
    const extension = `    ${runtimeUrl ? `URL.revokeObjectURL(${JSON.stringify(runtimeUrl)});` : ''}
    for (const path of ${JSON.stringify(extensions)}) {
        const loaded = await new Promise(resolve => {
            const script = document.createElement("script");
            script.src = path;
            script.onload = () => resolve(true);
            script.onerror = () => {
                const error = new Error("Не удалось загрузить модуль проигрывателя: " + path);
                window.dispatchEvent(new CustomEvent("retro:emulator-error", { detail: error }));
                resolve(false);
            };
            document.head.appendChild(script);
        });
        if (!loaded) return;
    }
    const config = { mobileDiscStream: window.EJS_mobileDiscStream === true };`;
    const patchedSource = source.replace(marker, extension);
    const blobUrl = URL.createObjectURL(new Blob([patchedSource], { type: 'text/javascript' }));
    const script = document.createElement('script');
    script.src = blobUrl;
    script.onload = () => URL.revokeObjectURL(blobUrl);
    script.onerror = () => {
      URL.revokeObjectURL(blobUrl);
      fail(new Error('Failed to execute EmulatorJS loader'));
    };
    document.head.appendChild(script);
  } catch (error) {
    fail(error);
  }
})();
