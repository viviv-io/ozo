#!/bin/zsh
# Builds the WebAssembly engines from the upstream eurorack DSP (MIT, Emilie Gillet) and our shims:
#   macro-osc/macro-osc.wasm  (polop)    and  resonator/resonator.wasm  (rinir)
# plus, with --native, host builds of the same sources (into $OUT_NATIVE, default /private/tmp/ozo-wasm-dsp) that write
# the reference vectors the tests compare the WASM against (<engine>/fixtures/reference.bin).
#
# Tools (free, Homebrew): llvm (clang), lld (wasm-ld), wasi-libc and wasi-runtimes (libc, libc++ and builtins for
# wasm32-wasip1). Upstream source: ./vendor-src/eurorack at the pinned commits below; fetched with git if it
# is missing (its own scripts are never run, only its .cc/.h files compiled).
set -e
here=${0:A:h}
ozo=${here:h:h:h}
src=$ozo/vendor-src/eurorack
EURORACK_COMMIT=f4cfa7697095a28d292bff758beb51deb49b5a86
STMLIB_COMMIT=d18def816c51d1da0c108236928b2bbd25c17481

if [[ ! -d $src/plaits ]]; then
  mkdir -p $ozo/vendor-src
  git clone --quiet https://github.com/pichenettes/eurorack.git $src
  git -C $src checkout --quiet $EURORACK_COMMIT
  rmdir $src/stmlib 2>/dev/null || true
  git clone --quiet https://github.com/pichenettes/stmlib.git $src/stmlib
  git -C $src/stmlib checkout --quiet $STMLIB_COMMIT
fi
[[ $(git -C $src rev-parse HEAD) == $EURORACK_COMMIT ]] || echo "warning: eurorack is not at the pinned commit"
[[ $(git -C $src/stmlib rev-parse HEAD) == $STMLIB_COMMIT ]] || echo "warning: stmlib is not at the pinned commit"

brew=$(brew --prefix 2>/dev/null || echo /opt/homebrew)
CLANG=$brew/opt/llvm/bin/clang++
SYSROOT=$brew/opt/wasi-libc/share/wasi-sysroot
CXXROOT=$brew/opt/wasi-runtimes/share/wasi-sysroot
BUILTINS=$brew/opt/wasi-runtimes/share/wasi-runtimes/lib/wasm32-unknown-wasip1
export PATH=$brew/opt/lld/bin:$PATH

PLAITS=(
  $src/plaits/dsp/voice.cc $src/plaits/resources.cc
  $src/plaits/dsp/engine/*.cc $src/plaits/dsp/engine2/*.cc
  $src/plaits/dsp/chords/*.cc $src/plaits/dsp/fm/*.cc $src/plaits/dsp/speech/*.cc
  $src/plaits/dsp/physical_modelling/*.cc
  $src/stmlib/dsp/units.cc $src/stmlib/utils/random.cc
)
RINGS=(
  $src/rings/dsp/part.cc $src/rings/dsp/fm_voice.cc $src/rings/dsp/resonator.cc $src/rings/dsp/string.cc
  $src/rings/dsp/string_synth_part.cc $src/rings/resources.cc
  $src/stmlib/dsp/units.cc $src/stmlib/utils/random.cc
)
# -DTEST: upstream's desktop build switch (portable float code instead of Cortex-M asm, no flash access).
# -ffp-contract=off: no fused multiply-adds, so the native reference and the WASM round alike.
COMMON=(-DTEST -include stdio.h -Wno-macro-redefined -O2 -ffp-contract=off -fno-exceptions -fno-rtti -I$src -I$here -Wno-unused-variable -Wno-unused-private-field -Wno-deprecated)

wasm() {  # name shim sources...
  local name=$1 shim=$2; shift 2
  local out=$here/../$name/$name.wasm
  $CLANG --target=wasm32-wasip1 --sysroot=$SYSROOT -nostdinc++ -isystem $CXXROOT/include/wasm32-wasip1/c++/v1 -mexec-model=reactor -msimd128 $COMMON \
    -nostartfiles -Wl,--no-entry -Wl,--strip-all -Wl,-z,stack-size=262144 -Wl,--initial-memory=8388608 \
    -L$CXXROOT/lib/wasm32-wasip1 -L$BUILTINS -lclang_rt.builtins \
    -o $out $shim "$@"
  echo "built $out ($(stat -f %z $out) bytes)"
}

native() {  # name shim sources...
  local name=$1 shim=$2; shift 2
  local dir=${OUT_NATIVE:-/private/tmp/ozo-wasm-dsp}
  mkdir -p $dir
  $brew/opt/llvm/bin/clang++ $COMMON -Wno-unknown-attributes -DOZO_ENGINE_${name//-/_} -o $dir/$name $here/reference_main.cc $shim "$@"
  mkdir -p $here/../$name/fixtures
  $dir/$name > $here/../$name/fixtures/reference.bin
  echo "wrote $here/../$name/fixtures/reference.bin ($(stat -f %z $here/../$name/fixtures/reference.bin) bytes)"
}

wasm macro-osc $here/../macro-osc/dsp/shim.cc $PLAITS
wasm resonator $here/../resonator/dsp/shim.cc $RINGS
if [[ $1 == --native ]]; then
  native macro-osc $here/../macro-osc/dsp/shim.cc $PLAITS
  native resonator $here/../resonator/dsp/shim.cc $RINGS
fi
