#!/usr/bin/env bash
# Only isolated repository checkout; never run on an operator installation.
set -Eeuo pipefail
[[ "${GITHUB_ACTIONS:-}" == true && "$(realpath "$PWD")" == "$(realpath "$GITHUB_WORKSPACE")" ]]
mkdir -p _site/roms _site/covers _site/assets _site/screenshots
cp public/index.html public/game.html public/local.html \
   public/styles.css public/styles-base.css public/styles-library.css public/styles-local.css \
   public/styles-responsive.css public/styles-art.css public/styles-v060.css \
   public/styles-controls.css public/styles-activity.css public/styles-mobile-player.css \
   public/controls.js _site/
cp -a public/covers/. _site/covers/
cp -a public/assets/. _site/assets/
if [ -d public/screenshots ]; then cp -a public/screenshots/. _site/screenshots/; fi
cp pages/app.js _site/app.js
cp pages/game.js _site/game.js
cp pages/local.js _site/local.js
cp pages/presence.js _site/presence.js
cp games/roms/tank-battle.bin games/roms/battle-4tris.bin games/roms/pong.bin games/roms/snake-arena.bin games/roms/space-shooter.bin games/roms/breakout.bin _site/roms/
python3 - <<'PY'
import json, pathlib
root = pathlib.Path('.')
data = json.loads((root/'catalog/games.json').read_text())
out = []
for game in data.get('games', []):
    is_demo = bool(game.get('demo') or 'homebrew' in game.get('tags', []))
    if not is_demo:
        continue
    g = dict(game)
    installed = (root/'games/roms'/g.get('rom','')).is_file()
    if not installed:
        continue
    g['demo'] = True
    g['installed'] = True
    g['biosRequired'] = False
    g['biosInstalled'] = True
    g['experimental'] = False
    g['playable'] = True
    g['romUrl'] = f"roms/{g['rom']}"
    g['romBytes'] = (root/'games/roms'/g['rom']).stat().st_size
    g['romFormat'] = (root/'games/roms'/g['rom']).suffix.lstrip('.').lower()
    if g.get('cover'): g['cover'] = g['cover'].lstrip('/')
    g['screenshots'] = [s.lstrip('/') for s in g.get('screenshots', [])]
    out.append(g)
pathlib.Path('_site/catalog.json').write_text(json.dumps({'games':out},ensure_ascii=False,indent=2)+'\n')
PY
sed -i -e 's|href="/|href="|g' -e 's|src="/|src="|g' _site/*.html
sed -i -e "s|url('/|url('|g" _site/*.css
touch _site/.nojekyll
cat > _site/README.txt <<'EOF'
Retro Portal GitHub Pages demo.
Only games that are actually playable in the public demo are displayed.
The included demo ROMs are redistributable homebrew titles.
EmulatorJS runtime is loaded from the official stable CDN only in the GitHub Pages build.
Activity widgets use representative demo data so the complete interface can be previewed.
EOF
