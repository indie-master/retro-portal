const LIBRETRO_ORIGIN = 'https://raw.githubusercontent.com/libretro-thumbnails';
const COMMONS_PREFIX = 'https://upload.wikimedia.org/wikipedia/commons/';
const COLLECTIONS = { snap: 'Named_Snaps', title: 'Named_Titles' };

export function approvedScreenshotUrls(approval, repository) {
  if (!approval || typeof approval.rights !== 'string' || !approval.rights.trim()) return {};
  const name = approval.libretroName;
  const libretro = repository && typeof name === 'string' && name.trim() === name &&
    name.length > 0 && name.length <= 180 && !/[\/\\\u0000-\u001f]/.test(name);
  return Object.fromEntries(Object.entries(COLLECTIONS).flatMap(([kind, collection]) => {
    const direct = approval[kind];
    if (typeof direct === 'string' && direct.startsWith(COMMONS_PREFIX)) {
      try {
        const url = new URL(direct);
        if (url.href.startsWith(COMMONS_PREFIX) && !url.search && !url.hash && !url.username && !url.password) {
          return [[kind, url.href]];
        }
      } catch { return []; }
    }
    return libretro
      ? [[kind, `${LIBRETRO_ORIGIN}/${repository}/master/${collection}/${encodeURIComponent(name)}.png`]]
      : [];
  }));
}

export async function readImageBytes(response, limit) {
  const size = Number(response.headers.get('content-length'));
  if (!response.body) return null;
  if (size > limit) {
    await response.body.cancel();
    return null;
  }
  const chunks = [];
  let length = 0;
  for await (const chunk of response.body) {
    length += chunk.length;
    if (length > limit) return null;
    chunks.push(chunk);
  }
  return length ? Buffer.concat(chunks, length) : null;
}

export function retryDelay(value, now = Date.now()) {
  const seconds = value && /^\d+$/.test(value) ? Number(value) * 1000 : Date.parse(value) - now;
  return Number.isFinite(seconds) ? Math.min(24 * 3600_000, Math.max(60_000, seconds)) : 15 * 60_000;
}
