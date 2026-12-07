#!/usr/bin/env bash

standalone_ready() {
  curl -fsS --max-time 10 "$1/readyz" 2>/dev/null |
    jq -e '.ok == true and .runtimeReady == true' >/dev/null
}

# Run inside the metadata container so the check verifies its real token
# source, filesystem permissions and network access to the backend.
check_standalone_admin() {
  "$@" exec -T metadata node --input-type=module - <<'JS'
import fs from 'node:fs/promises';
const token = process.env.ADMIN_TOKEN ||
  (await fs.readFile(process.env.ADMIN_TOKEN_FILE, 'utf8')).trim();
const response = await fetch(new URL('/api/admin/status', process.env.BACKEND_URL), {
  headers: { Authorization: `Bearer ${token}` },
  signal: AbortSignal.timeout(3000)
});
if (!response.ok || !(await response.json()).ok) {
  throw new Error(`Metadata admin check failed (HTTP ${response.status})`);
}
JS
}
