import fs from 'node:fs/promises';
import path from 'node:path';

const PUBLIC_ROOT = process.env.PUBLIC_ROOT || '/public';
export const PLACEHOLDER_COVER = '/covers/placeholder.svg';
export const SCREENSHOT_KINDS = ['snap', 'title'];
export const IMAGE_TYPES = {
  '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.png': 'image/png', '.webp': 'image/webp'
};

export async function availableImage(value, kind) {
  const prefix = kind === 'cover' ? '/covers/' : '/screenshots/';
  if (typeof value !== 'string' || !value.startsWith(prefix) || /[?#]/.test(value)) return '';
  try {
    const parts = value.slice(1).split('/').map(decodeURIComponent);
    if (parts.some(part => !part || part.startsWith('.') || /[\/\\\u0000-\u001f]/.test(part))) return '';
    const extension = path.extname(parts.at(-1)).toLowerCase();
    if (!Object.hasOwn(IMAGE_TYPES, extension) && extension !== '.svg') return '';

    // Nginx runs under its own UID. Reject symlinks and paths it cannot traverse or read.
    let target = PUBLIC_ROOT;
    for (const part of parts.slice(0, -1)) {
      target = path.join(target, part);
      const info = await fs.lstat(target);
      if (!info.isDirectory() || !(info.mode & 0o001)) return '';
    }
    const info = await fs.lstat(path.join(target, parts.at(-1)));
    if (!info.isFile() || !info.size || !(info.mode & 0o004)) return '';
    return '/' + parts.map(encodeURIComponent).join('/');
  } catch {
    return '';
  }
}

// One catalog projection only: reuse an identical in-flight filesystem check.
// Never cache between HTTP requests; file replacement/removal remains visible.
export function createImageLookup(check = availableImage) {
  const pending = new Map();
  return (value, kind) => {
    if (typeof value !== 'string') return check(value, kind);
    const key = kind + '\0' + value;
    if (!pending.has(key)) pending.set(key, check(value, kind));
    return pending.get(key);
  };
}

export async function gameImages(game, check = availableImage) {
  const manual = Array.isArray(game.screenshots) ? game.screenshots.slice(0, 6) : [];
  const [cover, screenshots, managed] = await Promise.all([
    check(game.cover, 'cover'),
    Promise.all(manual.map(value => check(value, 'screenshot'))),
    Promise.all(SCREENSHOT_KINDS.map(kind => check(game.managedScreenshots?.[kind], 'screenshot')))
  ]);
  return {
    cover,
    screenshots: [...new Set([...screenshots, ...managed].filter(Boolean))].slice(0, 6),
    screenshotStatus: {
      snap: screenshots.some(Boolean) || Boolean(managed[0]),
      title: Boolean(managed[1])
    }
  };
}
