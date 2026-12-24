import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

const catalogFile = process.env.CATALOG_FILE || '/data/runtime-games.json';
const catalogTemplate = process.env.CATALOG_TEMPLATE_FILE || '/data/games.json';
const tokenFile = process.env.ADMIN_TOKEN_FILE || path.join(path.dirname(catalogFile), 'admin-token');

function publishIfMissing(file, contents) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const temporary = `${file}.tmp-${crypto.randomUUID()}`;
  fs.writeFileSync(temporary, contents, { flag: 'wx', mode: 0o600 });
  try {
    fs.linkSync(temporary, file);
  } catch (error) {
    if (error.code !== 'EEXIST') throw error;
  } finally {
    fs.unlinkSync(temporary);
  }
}

function readOrCreate(file, contents) {
  try {
    return fs.readFileSync(file, 'utf8');
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
  }
  publishIfMissing(file, contents());
  return fs.readFileSync(file, 'utf8');
}

try {
  if ((process.env.RP02_CATALOG_BACKEND ?? 'json') === 'json') readOrCreate(catalogFile, () => fs.readFileSync(catalogTemplate));
  const configuredToken = process.env.ADMIN_TOKEN;
  const token = configuredToken || readOrCreate(
    tokenFile, () => `${crypto.randomBytes(24).toString('hex')}\n`
  ).trim();
  if (token.length < 16 || !/^[\x21-\x7e]+$/.test(token)) {
    throw new Error('ADMIN_TOKEN must contain at least 16 printable ASCII characters without spaces');
  }
  process.env.ADMIN_TOKEN = token;
} catch (error) {
  console.error(`[library-manager] Runtime initialization failed: ${error.message}`);
  process.exitCode = 1;
  throw error;
}
