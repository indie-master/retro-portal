#!/usr/bin/env bash
# Disposable CI source-build candidate. Does not install into the portal runtime.
set -Eeuo pipefail
umask 077
[[ $# == 1 && -n "$1" ]] || { echo 'Usage: build-flycast-probe.sh NEW_OUTPUT_DIRECTORY' >&2; exit 2; }
dest="$1"
[[ ! -e "$dest" && ! -L "$dest" ]] || { echo 'Output already exists; refusing to overwrite.' >&2; exit 2; }
for cmd in git python3 node cmake make 7z sha256sum; do
  command -v "$cmd" >/dev/null || { echo "Missing $cmd" >&2; exit 2; }
done
mkdir -p -- "$(dirname -- "$dest")"
parent="$(cd "$(dirname -- "$dest")" && pwd -P)"
dest="$parent/$(basename -- "$dest")"
work="$(mktemp -d "$parent/.flycast-source.XXXXXX")"
trap 'rm -rf -- "$work"' EXIT
trap 'exit 130' INT
trap 'exit 143' TERM
port_sha=16e9c7b4b7065a4bd42e7490e8aab3e9283d5415
core_sha=2c48c0188a2afc158b02b6d1865d898756a03071
ra_sha=97f2cfa65d01d57406e4ce9459242c8ada7c7e3b
sdk_sha=3d6d8ee910466516a53e665b86458faa81dae9ba
checkout() {
  local url="$1" sha="$2" dir="$3"
  git init -q "$dir"
  git -C "$dir" remote add origin "$url"
  git -C "$dir" -c protocol.file.allow=never fetch --depth=1 --no-tags origin "$sha"
  git -C "$dir" checkout --detach FETCH_HEAD
  test "$(git -C "$dir" rev-parse HEAD)" = "$sha"
}
checkout https://github.com/nasomers/flycast-wasm.git "$port_sha" "$work/port"
checkout https://github.com/flyinghead/flycast.git "$core_sha" "$work/source"
checkout https://github.com/EmulatorJS/RetroArch.git "$ra_sha" "$work/ra"
checkout https://github.com/emscripten-core/emsdk.git "$sdk_sha" "$work/emsdk"

git -C "$work/source" -c protocol.file.allow=never submodule update --init --recursive --depth 1
# Upstream patch includes two dirty-submodule markers without content changes.
# Keep the pinned gitlinks; normalize the known CRLF source before applying.
sed -i 's/\r$//' "$work/source/shell/libretro/audiostream.cpp"
git -C "$work/source" apply --check \
  --exclude=core/deps/DreamPicoPort-API --exclude=core/deps/SDL \
  "$work/port/patches/wasm-jit-phase1-modified.patch"
git -C "$work/source" apply \
  --exclude=core/deps/DreamPicoPort-API --exclude=core/deps/SDL \
  "$work/port/patches/wasm-jit-phase1-modified.patch"
mkdir -p "$work/source/core/rec-wasm"
cp "$work/port/patches/rec_wasm.cpp" "$work/port/patches/"*.h "$work/source/core/rec-wasm/"

# Correct an upstream C++ namespace error without dropping the AICA timing
# instrumentation. The renderer defines ::g_fly_rp, not aica::g_fly_rp.
python3 - "$work/source/core/hw/aica/aica.cpp" "$work/source/core/rend/gles/gles.cpp" <<'PY'
import sys
from pathlib import Path
aica, renderer = map(Path, sys.argv[1:])
s = aica.read_text()
if renderer.read_text().count("\ndouble g_fly_rp[10];") != 1:
    raise SystemExit("Unexpected renderer timing-counter definition")
namespace = "\nnamespace aica\n{"
declaration = "\textern double g_fly_rp[10];\n"
update = "\tg_fly_rp[5] += emscripten_get_now() - fly_t0;"
if s.count(namespace) != 1 or s.count(declaration) != 2 or s.count(update) != 2:
    raise SystemExit("Unexpected upstream AICA timing instrumentation")
s = s.replace(namespace, "\n#ifdef __EMSCRIPTEN__\nextern double g_fly_rp[10];\n#endif\n" + namespace)
s = s.replace(declaration, "").replace(update, "\t::g_fly_rp[5] += emscripten_get_now() - fly_t0;")
aica.write_text(s)
PY
git -C "$work/source" diff --check -- core/hw/aica/aica.cpp
echo 'Corrected AICA timing-counter namespace; instrumentation preserved.'

# SDK version used by the documented community reproduction recipe.
"$work/emsdk/emsdk" install 3.1.74
"$work/emsdk/emsdk" activate 3.1.74
set +u
# shellcheck disable=SC1091
source "$work/emsdk/emsdk_env.sh"
set -u
emcc --version
cmake --version
export EMCC_CFLAGS=-flto
export JOBS=2
export SOURCE_DIR="$work/source"
export BUILD_DIR="$work/source/build-wasm-prod"
export EJS_RA="$work/ra"
export STUBS="$work/port/build/flycast_stubs.o"
export GL_OVERRIDE="$work/port/build/gl_override.js"
export OUT_DIR="$work/out"

# Correct the pinned port's glGetString override. GL_EXTENSIONS (0x1F03)
# is a GLES enum, not a WebGL getParameter enum. Passing it through poisons
# the GL error state and can abort RetroArch gl2 initialization.
# Keep version/vendor/renderer handling intact; never clear GL errors.
python3 - "$GL_OVERRIDE" <<'PY'
import sys
from pathlib import Path
p = Path(sys.argv[1])
s = p.read_text()
old = "      str = ctx ? (ctx.getParameter(name) || '') : '';"
new = "      if (ctx && name === 0x1F03) {\n        // GLES GL_EXTENSIONS is not a valid WebGL getParameter enum.\n        // Match Emscripten's extension naming convention.\n        var extensions = ctx.getSupportedExtensions() || [];\n        str = extensions.concat(extensions.map(function(ext) { return 'GL_' + ext; })).join(' ');\n      } else {\n        str = ctx ? (ctx.getParameter(name) || '') : '';\n      }"
if s.count(old) != 1:
    raise SystemExit("Unexpected pinned GL override")
p.write_text(s.replace(old, new))
PY
# Validate the actual generated JS override before spending time compiling.
node - "$GL_OVERRIDE" <<'NODE'
const assert = require('node:assert/strict');
const fs = require('node:fs');
const library = {};
const calls = [];
const gl = { currentContext: { GLctx: {
  getParameter(name) {
    calls.push(name);
    assert.notEqual(name, 0x1F03, 'GL_EXTENSIONS is not a valid WebGL parameter');
    return 'Test Vendor';
  },
  getSupportedExtensions() { return ['EXT_color_buffer_float', 'OES_texture_float_linear']; }
} } };
const heap = new Map();
let ptr = 16;
new Function('mergeInto', 'LibraryManager', 'GL', '_malloc', 'stringToUTF8',
  fs.readFileSync(process.argv[2], 'utf8'))(
  Object.assign, { library }, gl,
  n => { const result = ptr; ptr += n; return result; },
  (s, address) => heap.set(address, s)
);
assert.equal(heap.get(library.glGetString(0x1F03)),
  'EXT_color_buffer_float OES_texture_float_linear GL_EXT_color_buffer_float GL_OES_texture_float_linear');
assert.deepEqual(calls, []);
assert.equal(heap.get(library.glGetString(0x1F00)), 'Test Vendor');
assert.equal(heap.get(library.glGetString(0x1F02)), 'OpenGL ES 3.0 WebGL 2.0');
console.log('PASS: GL override extension query contract (unit model)');
NODE

# Correct a confirmed ABI defect in the pinned RetroArch frontend:
# get_core_options() returns a pointer to a local VLA. EJS 4.2.3 calls
# this legacy function via cwrap; retain a stable buffer until the next call.
# Add bounded first-frame diagnostics without changing emulation scheduling.
python3 - "$EJS_RA/runloop.c" "$EJS_RA/retroarch.c" "$SOURCE_DIR/shell/libretro/libretro.cpp" <<'PY'
import sys
from pathlib import Path
runloop, frontend, core = map(Path, sys.argv[1:])

def once(s, old, new):
    if s.count(old) != 1:
        raise SystemExit("Unexpected pinned source: " + old)
    return s.replace(old, new)

s = runloop.read_text()
begin = s.index("char* get_core_options(void)")
end = s.index("char* get_core_options_json(void)", begin)
fn = s[begin:end]
fn = once(fn, "    int o = 0;", "    static char *rv = NULL;\n    int o = 0;\n    if (!runloop_st->core_options) return \"\";")
fn = once(fn, "    char rv[size];\n    memset(rv, '\\0', sizeof(rv));",
          "    char *next = (char *)realloc(rv, (size_t)size);\n"
          "    if (!next) return \"\";\n"
          "    rv = next;\n    memset(rv, '\\0', (size_t)size);")
runloop.write_text(s[:begin] + fn + s[end:])

s = frontend.read_text()
begin = s.index("void emscripten_mainloop(void)\n{")
end = s.index("\n#ifdef EMULATORJS\n", s.index("emscripten_force_exit(0);", begin))
fn = s[begin:end]
fn = once(fn, "void emscripten_mainloop(void)\n{",
          "void emscripten_mainloop(void)\n{\n"
          "   EM_ASM({ var t = Module.rpLoopTrace || (Module.rpLoopTrace = {}); t.enter = (t.enter || 0) + 1; });")
fn = once(fn, "       EJS_MAINLOOP_PAUSED = true;\n       return;", "       EJS_MAINLOOP_PAUSED = true;\n       EM_ASM({ Module.rpLoopTrace.paused = true; });\n       return;") if "       EJS_MAINLOOP_PAUSED = true;\n       return;" in fn else once(fn, "      EJS_MAINLOOP_PAUSED = true;\n      return;", "      EJS_MAINLOOP_PAUSED = true;\n      EM_ASM({ Module.rpLoopTrace.paused = true; });\n      return;")
fn = once(fn, "   if (platform_emscripten_should_drop_iter())\n      return;",
          "   if (platform_emscripten_should_drop_iter()) {\n"
          "      EM_ASM({ var t = Module.rpLoopTrace; t.dropped = (t.dropped || 0) + 1; });\n"
          "      return;\n   }")
fn = once(fn, "   if (rwebaudio_external_block())\n      return;",
          "   if (rwebaudio_external_block()) {\n"
          "      EM_ASM({ var t = Module.rpLoopTrace; t.audioBlocked = (t.audioBlocked || 0) + 1; });\n"
          "      return;\n   }")
fn = once(fn, "   ret = runloop_iterate();", "   EM_ASM({ var t = Module.rpLoopTrace; t.iterate = (t.iterate || 0) + 1; });\n"
          "   ret = runloop_iterate();\n"
          "   EM_ASM({ var t = Module.rpLoopTrace; t.returned = (t.returned || 0) + 1; t.lastReturn = $0; }, ret);")
frontend.write_text(s[:begin] + fn + s[end:])

s = core.read_text()
s = once(s, "void retro_run()\n{",
         "void retro_run()\n{\n#ifdef __EMSCRIPTEN__\n"
         "\tEM_ASM({ var t = Module.rpCoreTrace || (Module.rpCoreTrace = {}); t.run = (t.run || 0) + 1; t.pc = $0 >>> 0; }, Sh4cntx.pc);\n#endif")
core.write_text(s)
PY
git -C "$EJS_RA" diff --check -- runloop.c retroarch.c
git -C "$SOURCE_DIR" diff --check -- shell/libretro/libretro.cpp

# Compile the complete object prerequisite list directly. Do not ignore a
# failed RetroArch make merely because its final standalone link normally
# expects an external libretro archive.
printf '.PHONY: rp-objects\nrp-objects: $(RARCH_OBJ)\n' > "$work/objects.mk"
(
  cd "$EJS_RA"
  emmake make -f Makefile.emulatorjs -f "$work/objects.mk" \
    -j"$JOBS" HAVE_OPENGLES3=1 HAVE_STATIC_DUMMY=0 rp-objects
)
for obj in retroarch.o runloop.o input/drivers/emulatorjs_input.o libretro-common/glsym/glsym_es3.o; do
  test -s "$EJS_RA/obj-emscripten/$obj"
done

# Apply narrowly checked modifications to the pinned upstream link recipe.
# The static Flycast archive does not carry CMake's transitive libraries
# when linked manually: supply the real libzip, libelf and miniupnpc archives.
# Never permit unresolved symbols to become deferred JS abort functions.
python3 - "$work/port/build-prod.sh" "$work/build-strict.sh" <<'PY'
import sys
from pathlib import Path
src, dst = map(Path, sys.argv[1:])
s = src.read_text()

def replace(old, new):
    global s
    if s.count(old) != 1:
        raise SystemExit("Unexpected upstream recipe: " + old)
    s = s.replace(old, new)

replace('  -DUSE_GLES=ON \\', '  -DUSE_GLES=ON \\\n  -DUSE_HOST_LIBZIP=OFF \\')
replace('emmake make -j"$(nproc)"', 'emmake make -j"$JOBS"')
replace('  -s WARN_ON_UNDEFINED_SYMBOLS=0 \\', '  -s ERROR_ON_UNDEFINED_SYMBOLS=1 \\')
# Match the pinned RetroArch frontend's documented 4 MiB stack and global
# pre-JS scope, rather than inheriting the SDK's much smaller default stack.
replace('  -s INITIAL_MEMORY=268435456 \\', '  -s INITIAL_MEMORY=268435456 \\\n  -s STACK_SIZE=4194304 \\')
replace('--pre-js "$EJS_RA/emscripten/pre.js"', '--extern-pre-js "$EJS_RA/emscripten/pre.js"')
replace('-Wl,--wrap=glGetString -Wl,--allow-undefined', '-Wl,--wrap=glGetString')
anchor = '  "$BUILD_DIR/core/deps/libchdr/libchdr-static.a" \\'
replace(anchor, '  "$BUILD_DIR/core/deps/libzip/lib/libzip.a" \\\n'
        '  "$BUILD_DIR/core/deps/libelf/libelf.a" \\\n'
        '  "$BUILD_DIR/core/deps/miniupnpc/libminiupnpc.a" \\\n' + anchor)
anchor = '  --js-library "$EJS_RA/emscripten/library_rwebcam.js" \\'
replace(anchor, anchor + '\n  --js-library "$EJS_RA/emscripten/emulatorjs.js" \\')
# Verify the archive targets before the final link. This is intentionally not
# a shim for any of these libraries; an absent archive must fail the build.
anchor = 'echo "=== STEP 3: Link against EmulatorJS RetroArch objects ==="'
replace(anchor, anchor + '\n'
        'test -s "$BUILD_DIR/core/deps/libzip/lib/libzip.a"\n'
        'test -s "$BUILD_DIR/core/deps/libelf/libelf.a"\n'
        'test -s "$BUILD_DIR/core/deps/miniupnpc/libminiupnpc.a"\n'
        'find "$BUILD_DIR" -type f -name \'*.a\' -print | sort')
dst.write_text(s)
PY
bash -n "$work/build-strict.sh"
# The upstream prebuilt bitcode support object is still a provenance limitation.
# Keep it confined to this non-distributed, disposable feasibility candidate.
"$work/emsdk/upstream/bin/llvm-nm" --defined-only "$STUBS"
bash "$work/build-strict.sh"

mkdir "$work/package" "$work/output"
cp "$OUT_DIR/flycast_libretro.js" "$OUT_DIR/flycast_libretro.wasm" "$work/package/"
cp "$work/port/config/core.json" "$work/package/core.json"
cp "$work/port/LICENSE" "$work/package/license.txt"
node - "$work/package/flycast_libretro.js" "$work/package/flycast_libretro.wasm" <<'NODE'
const fs = require('node:fs');
const assert = require('node:assert/strict');
const js = fs.readFileSync(process.argv[2], 'utf8');
assert.ok(WebAssembly.validate(fs.readFileSync(process.argv[3])), 'Invalid rebuilt WASM');
assert.ok(!/missing function:\s*[A-Za-z_]/.test(js), 'Deferred unresolved-symbol abort stub in rebuilt JS');
NODE
(
  cd "$work/package"
  sha256sum flycast_libretro.js flycast_libretro.wasm | tee "$work/output/SHA256SUMS"
  7z a -t7z -mx=1 "$work/output/flycast-wasm.data" \
    flycast_libretro.js flycast_libretro.wasm core.json license.txt >/dev/null
  7z t "$work/output/flycast-wasm.data" >/dev/null
)
printf '%s\n' '{"buildStart":"rp-flycast-strict-source-probe","options":{"defaultWebGL2":true}}' > "$work/output/flycast.json"
mv -T -- "$work/output" "$dest"
echo 'Built strict-link Flycast candidate; browser initialization and guest tests still required.'
