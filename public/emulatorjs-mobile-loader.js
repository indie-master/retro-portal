/*
 * Loads the pinned local EmulatorJS bootstrap and adds Retro Portal's mobile
 * disc range extension before EmulatorJS creates the player instance.
 */
(async function loadMobileEmulator() {
  const fail = (error) => {
    console.error('Mobile EmulatorJS loader failed', error);
    window.dispatchEvent(new CustomEvent('retro:emulator-error', { detail: error }));
  };

  try {
    const dataPath = String(window.EJS_pathtodata || '/emulatorjs/data/').replace(/\/?$/, '/');
    const response = await fetch(`${dataPath}loader.js`, { cache: 'no-store' });
    if (!response.ok) throw new Error(`EmulatorJS loader HTTP ${response.status}`);
    const source = await response.text();
    const marker = '    const config = {};';
    if (!source.includes(marker)) throw new Error('Unsupported EmulatorJS loader version');

    const extensions = ['/mobile-player.js'];
    if (window.EJS_mobileDiscStream === true) extensions.push('/mobile-disc-stream.js');
    const extension = `    for (const path of ${JSON.stringify(extensions)}) {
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
