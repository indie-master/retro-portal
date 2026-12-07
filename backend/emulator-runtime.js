const RUNTIME_ORIGIN = process.env.EMULATORJS_WEB_ORIGIN || 'http://web';
const RUNTIME_VERSION = '4.2.3';

// EmulatorJS can select another core saved in the browser's settings.
const cores = {
  segaMD: ['genesis_plus_gx', 'picodrive'],
  psx: ['pcsx_rearmed', 'mednafen_psx_hw'],
  nes: ['fceumm', 'nestopia'],
  snes: ['snes9x'],
  gb: ['gambatte'],
  gba: ['mgba'],
  n64: ['mupen64plus_next', 'parallel_n64'],
  arcade: ['fbneo', 'fbalpha2012_cps1', 'fbalpha2012_cps2']
};
const registeredCores = new Map(
  Object.values(cores).flat().map(core => [core, [core]])
);
const commonAssets = [
  'loader.js', 'emulator.min.js', 'emulator.min.css',
  'compression/extract7z.js', 'compression/extractzip.js', 'localization/ru-RU.json'
];
const variantSuffixes = ['-wasm.data', '-legacy-wasm.data', '-thread-wasm.data', '-thread-legacy-wasm.data'];
const archiveSignature = Buffer.from([0x37, 0x7a, 0xbc, 0xaf, 0x27, 0x1c]);
const cache = new Map();

async function checkAsset(file) {
  const url = new URL(`/emulatorjs/data/${file}`, RUNTIME_ORIGIN);
  const isArchive = file.endsWith('.data');
  const isVersion = file === 'version.json';
  const isLoader = file === 'loader.js';
  const response = await fetch(url, {
    method: isArchive || isVersion || isLoader ? 'GET' : 'HEAD',
    headers: isArchive ? { Range: 'bytes=0-5' } : {},
    redirect: 'error',
    signal: AbortSignal.timeout(2000)
  });
  const type = response.headers.get('content-type') || '';
  if (isArchive) {
    if (response.status === 206 && type.startsWith('application/octet-stream') &&
        response.headers.get('content-length') === '6' &&
        /^bytes 0-5\/[1-9]\d+$/.test(response.headers.get('content-range') || '') &&
        Number(response.headers.get('content-range').split('/')[1]) > 32) {
      return Buffer.from(await response.arrayBuffer()).equals(archiveSignature);
    }
    await response.body?.cancel();
    return false;
  }
  if (isVersion) {
    if (response.status === 200 && type.startsWith('application/json') &&
        Number(response.headers.get('content-length')) > 0 &&
        Number(response.headers.get('content-length')) <= 1024) {
      return (await response.json()).version === RUNTIME_VERSION;
    }
    await response.body?.cancel();
    return false;
  }
  if (isLoader) {
    const length = Number(response.headers.get('content-length'));
    if (response.status === 200 && /javascript/.test(type) && length > 0 && length <= 16384) {
      return (await response.text()).includes('    const config = {};');
    }
    await response.body?.cancel();
    return false;
  }
  const expectedType = file.endsWith('.js') ? /javascript/ : file.endsWith('.css') ? /^text\/css/ : /^application\/json/;
  return response.status === 200 && expectedType.test(type) &&
    Number(response.headers.get('content-length')) > 0;
}

function assetReady(file) {
  const cached = cache.get(file);
  if (cached && Date.now() < cached.expires) return cached.result;
  const entry = { expires: Infinity, result: null };
  entry.result = checkAsset(file).catch(() => false).then(ready => {
    entry.expires = Date.now() + (ready ? 5000 : 1000);
    return ready;
  });
  cache.set(file, entry);
  return entry.result;
}

export async function emulatorRuntimeReady(core) {
  const packages = Object.hasOwn(cores, core) ? cores[core] : registeredCores.get(core);
  if (!packages || !(await assetReady('version.json'))) return false;
  const files = [
    ...commonAssets,
    ...packages.flatMap(name => [
      `cores/reports/${name}.json`,
      ...variantSuffixes.map(suffix => `cores/${name}${suffix}`)
    ])
  ];
  return (await Promise.all(files.map(assetReady))).every(Boolean);
}

export async function standaloneRuntimeReady() {
  return (await Promise.all(Object.keys(cores).map(emulatorRuntimeReady))).every(Boolean);
}
