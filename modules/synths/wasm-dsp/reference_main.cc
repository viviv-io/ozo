// Native reference vectors for the WASM tests: the same shim and upstream sources as the .wasm, built for the host
// (build.sh --native), rendering fixed patches at the DSP's native rate. Output: a raw little-endian file on stdout,
// the layout the tests read (see macro-osc.test.ts and resonator.test.ts). Ours, no outside code.
#include <stdint.h>
#include <stdio.h>

extern "C" {
void init(float out_rate);
void set_param(int id, float value);
float* native_ptr();
int render_native(int blocks);
#ifdef OZO_ENGINE_macro_osc
void note_on(int v, float note, float velocity);
#else
void note_on(float note);
#endif
}

int main() {
#ifdef OZO_ENGINE_macro_osc
  // 24 models x (OUT, AUX) x 1024 int16 frames: note 48, gate mode, harmonics/timbre/morph at 0.3/0.6/0.4.
  const int kFrames = 1024, kNative = 48000;
  for (int model = 0; model < 24; ++model) {
    init(48000.0f);
    set_param(0, model);
    set_param(1, 0.3f);
    set_param(2, 0.6f);
    set_param(3, 0.4f);
    set_param(9, 1);  // gate
    note_on(0, 48.0f, 1.0f);
    render_native(kFrames / 12);
    const float* p = native_ptr();
    for (int ch = 0; ch < 2; ++ch) {
      for (int i = 0; i < kFrames; ++i) {
        int16_t s = static_cast<int16_t>(p[ch * kNative + i] * 32768.0f);
        fwrite(&s, 2, 1, stdout);
      }
    }
  }
#else
  // 6 models x (OUT, AUX) x 2048 float32 frames: one key (note 52) strummed at the start, polyphony 2.
  const int kFrames = 2048, kNative = 48000;
  for (int model = 0; model < 6; ++model) {
    init(48000.0f);
    set_param(0, model);
    set_param(1, 2);
    note_on(52.0f);
    render_native(kFrames / 24);
    const float* p = native_ptr();
    for (int ch = 0; ch < 2; ++ch) fwrite(p + ch * kNative, 4, kFrames, stdout);
  }
#endif
  return 0;
}
