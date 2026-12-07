// polop (code name macro-osc): the C shim between ozo's AudioWorklet and the macro-oscillator DSP, compiled to
// WebAssembly by ../../wasm-dsp/build.sh. The DSP itself (plaits/dsp, stmlib) is MIT code by Emilie Gillet, used
// unchanged from the upstream eurorack repository (commit in ../README.md); this file is ours.
//
// What it adds around the upstream Voice:
//   - up to 16 voices, each with its own Voice and 16 KB of RAM, summed into OUT and AUX;
//   - CV inputs as the worklet's audio inputs (pitch V/oct, trigger, level, harmonics, timbre, morph, FM, model),
//     each mono (every voice) or poly (channel n drives voice n), read once per 12-sample native block like the
//     hardware's ADC;
//   - keyboard notes per voice (pitch, gate, velocity), three envelope modes (pluck: the low-pass gate pinged by
//     the trigger; gate: the gate held open while the key is down; drone: no trigger, the oscillator runs free);
//   - a resampler from the hardware's real frame rate (47872.34 Hz, see plaits/dsp/dsp.h) to the AudioContext's.
//     Running the DSP at that rate keeps pitch and every time constant exactly as on the module.
#include <math.h>
#include <stdlib.h>
#include <string.h>

#include "plaits/dsp/voice.h"
#include "stmlib/utils/buffer_allocator.h"
#include "resampler.h"

#define EXPORT(name) extern "C" __attribute__((export_name(#name)))

namespace {

using namespace plaits;

const int kMaxVoices = 16;
const int kQuantum = 128;
const int kRamSize = 16384;
const double kNativeRate = 47872.34;
// The modulations.trigger low time forced between two key presses on one voice, in native blocks, so the
// voice's trigger detector (which waits for the value to fall under 0.1) sees a fresh rising edge.
const int kRetriggerBlocks = 2;
// A released voice whose output stays under this (int16 units) for kIdleBlocks is skipped until its next note.
const int kIdleLevel = 8;  // -72 dBFS; the post-processor's rounding leaves a 1-LSB offset
const int kIdleBlocks = 4000;  // about one second
const float kOutputScale = 0.5f;

enum Port { PORT_PITCH, PORT_TRIGGER, PORT_LEVEL, PORT_HARMONICS, PORT_TIMBRE, PORT_MORPH, PORT_FM, PORT_MODEL, PORT_LAST };

enum Param {
  P_MODEL, P_HARMONICS, P_TIMBRE, P_MORPH, P_FM_AMOUNT, P_TIMBRE_AMOUNT, P_MORPH_AMOUNT, P_DECAY, P_LPG_COLOUR,
  P_ENV_MODE, P_TRANSPOSE, P_VOICES, P_LAST
};

enum EnvMode { ENV_PLUCK, ENV_GATE, ENV_DRONE };

struct Slot {
  Voice voice;
  char ram[kRamSize];
  float note;
  float velocity;
  bool gate;
  int retrigger;
  int quiet;
  bool active;
  Voice::Frame frames[kBlockSize];
};

Slot slots[kMaxVoices];
float params[P_LAST];
float cv[PORT_LAST][kMaxVoices][kQuantum];
int cv_channels[PORT_LAST];
float out[2][kQuantum];
ozo::Resampler<2> resampler;

const int kNativeMax = 48000;
float native_out[2][kNativeMax];

inline float Cv(int port, int voice, int index) {
  const int n = cv_channels[port];
  if (n <= 0) return 0.0f;
  if (n == 1) return cv[port][0][index];
  return voice < n ? cv[port][voice][index] : 0.0f;
}

inline int NumVoices() {
  int n = static_cast<int>(params[P_VOICES]);
  return n < 1 ? 1 : (n > kMaxVoices ? kMaxVoices : n);
}

// Renders one native block for one voice into its frames; returns false when the voice is idle and was skipped.
bool RenderVoice(int v, int index) {
  Slot& s = slots[v];
  const int mode = static_cast<int>(params[P_ENV_MODE]);
  const bool trigger_cable = cv_channels[PORT_TRIGGER] > 0 && (cv_channels[PORT_TRIGGER] == 1 || v < cv_channels[PORT_TRIGGER]);
  const bool level_cable = cv_channels[PORT_LEVEL] > 0 && (cv_channels[PORT_LEVEL] == 1 || v < cv_channels[PORT_LEVEL]);
  const bool pitch_cable = cv_channels[PORT_PITCH] > 1 && v < cv_channels[PORT_PITCH];
  if (!s.active && !trigger_cable && !level_cable && !pitch_cable) return false;

  Patch patch;
  patch.note = s.note + params[P_TRANSPOSE];
  patch.harmonics = params[P_HARMONICS];
  patch.timbre = params[P_TIMBRE];
  patch.morph = params[P_MORPH];
  patch.frequency_modulation_amount = params[P_FM_AMOUNT];
  patch.timbre_modulation_amount = params[P_TIMBRE_AMOUNT];
  patch.morph_modulation_amount = params[P_MORPH_AMOUNT];
  patch.engine = static_cast<int>(params[P_MODEL]);
  patch.decay = params[P_DECAY];
  patch.lpg_colour = params[P_LPG_COLOUR];

  Modulations m;
  m.engine = Cv(PORT_MODEL, v, index);
  m.note = 12.0f * Cv(PORT_PITCH, v, index);
  m.frequency = 12.0f * Cv(PORT_FM, v, index);
  m.harmonics = Cv(PORT_HARMONICS, v, index);
  m.timbre = Cv(PORT_TIMBRE, v, index);
  m.morph = Cv(PORT_MORPH, v, index);
  m.frequency_patched = cv_channels[PORT_FM] > 0;
  m.timbre_patched = cv_channels[PORT_TIMBRE] > 0;
  m.morph_patched = cv_channels[PORT_MORPH] > 0;

  float key = s.gate ? s.velocity : 0.0f;
  if (s.retrigger > 0) { key = 0.0f; --s.retrigger; }
  // A trigger cable is a gate too: it opens the gate-mode level like a key at full velocity.
  if (trigger_cable && Cv(PORT_TRIGGER, v, index) > 0.3f) key = fmaxf(key, 1.0f);
  m.trigger_patched = mode != ENV_DRONE || trigger_cable;
  m.trigger = mode == ENV_DRONE && !trigger_cable ? 0.0f : (key > 0.0f ? 1.0f : 0.0f);

  m.level_patched = mode == ENV_GATE || level_cable;
  float level = mode == ENV_GATE ? key : 1.0f;
  if (level_cable) level *= Cv(PORT_LEVEL, v, index);
  m.level = level;

  s.voice.Render(patch, m, s.frames, kBlockSize);

  int peak = 0;
  for (size_t i = 0; i < kBlockSize; ++i) {
    const int a = abs(s.frames[i].out) > abs(s.frames[i].aux) ? abs(s.frames[i].out) : abs(s.frames[i].aux);
    if (a > peak) peak = a;
  }
  if (mode == ENV_DRONE || s.gate || trigger_cable || level_cable || peak > kIdleLevel) {
    s.quiet = 0;
  } else if (++s.quiet > kIdleBlocks) {
    s.active = false;
  }
  return true;
}

void RenderBlock(int index) {
  float mix[kBlockSize][2];
  memset(mix, 0, sizeof(mix));
  const int n = NumVoices();
  const int mode = static_cast<int>(params[P_ENV_MODE]);
  for (int v = 0; v < n; ++v) {
    if (!RenderVoice(v, index)) continue;
    // In gate mode velocity already sets the level; otherwise it scales the voice.
    // kOutputScale: the module's full scale (int16) becomes 0.5, leaving room for the resampler's overshoot.
    const float gain = (mode == ENV_GATE ? 1.0f : slots[v].velocity) * kOutputScale / 32768.0f;
    for (size_t i = 0; i < kBlockSize; ++i) {
      mix[i][0] += gain * slots[v].frames[i].out;
      mix[i][1] += gain * slots[v].frames[i].aux;
    }
  }
  for (size_t i = 0; i < kBlockSize; ++i) resampler.Push(mix[i]);
}

}  // namespace

EXPORT(init) void init(float out_rate) {
  for (int v = 0; v < kMaxVoices; ++v) {
    Slot& s = slots[v];
    stmlib::BufferAllocator allocator(s.ram, kRamSize);
    s.voice.Init(&allocator);
    s.note = 48.0f;
    s.velocity = 0.8f;
    s.gate = false;
    s.retrigger = 0;
    s.quiet = 0;
    s.active = false;
  }
  memset(cv_channels, 0, sizeof(cv_channels));
  params[P_MODEL] = 8.0f;
  params[P_HARMONICS] = 0.5f;
  params[P_TIMBRE] = 0.5f;
  params[P_MORPH] = 0.5f;
  params[P_FM_AMOUNT] = 0.0f;
  params[P_TIMBRE_AMOUNT] = 0.0f;
  params[P_MORPH_AMOUNT] = 0.0f;
  params[P_DECAY] = 0.5f;
  params[P_LPG_COLOUR] = 0.5f;
  params[P_ENV_MODE] = ENV_PLUCK;
  params[P_TRANSPOSE] = 0.0f;
  params[P_VOICES] = 8.0f;
  resampler.Init(kNativeRate, out_rate);
}

EXPORT(set_param) void set_param(int id, float value) {
  if (id >= 0 && id < P_LAST) params[id] = value;
}

EXPORT(cv_ptr) float* cv_ptr() { return &cv[0][0][0]; }
EXPORT(cv_channels_ptr) int* cv_channels_ptr() { return cv_channels; }
EXPORT(out_ptr) float* out_ptr() { return &out[0][0]; }
EXPORT(native_ptr) float* native_ptr() { return &native_out[0][0]; }
EXPORT(native_rate) double native_rate() { return kNativeRate; }
EXPORT(max_voices) int max_voices() { return kMaxVoices; }
EXPORT(quantum) int quantum() { return kQuantum; }

// A key on voice v: pitch (MIDI note), velocity 0..1. A press on a voice already held retriggers it.
EXPORT(note_on) void note_on(int v, float note, float velocity) {
  if (v < 0 || v >= kMaxVoices) return;
  Slot& s = slots[v];
  if (s.gate) s.retrigger = kRetriggerBlocks;
  s.note = note;
  s.velocity = velocity;
  s.gate = true;
  s.active = true;
  s.quiet = 0;
}

EXPORT(note_off) void note_off(int v) {
  if (v >= 0 && v < kMaxVoices) slots[v].gate = false;
}

// Glide-free pitch change on a held voice (mono legato).
EXPORT(set_note) void set_note(int v, float note) {
  if (v >= 0 && v < kMaxVoices) slots[v].note = note;
}

EXPORT(voice_active) int voice_active(int v) {
  return v >= 0 && v < kMaxVoices && slots[v].active ? 1 : 0;
}

// Renders out[0..1][offset .. offset+n) at the AudioContext rate, reading CV from the same indexes.
EXPORT(process) void process(int offset, int n) {
  float frame[2];
  for (int i = offset; i < offset + n; ++i) {
    while (!resampler.Ready()) RenderBlock(i);
    resampler.Next(frame);
    out[0][i] = frame[0];
    out[1][i] = frame[1];
  }
}

// Test hook: voice 0 alone at the native rate, no resampler, `blocks` blocks of 12 into native_out (OUT, AUX).
// The reference vectors (macro-osc.test.ts) are this, from the same source built natively.
EXPORT(render_native) int render_native(int blocks) {
  int frames = 0;
  for (int b = 0; b < blocks && frames + static_cast<int>(kBlockSize) <= kNativeMax; ++b) {
    if (!RenderVoice(0, 0)) {
      for (size_t i = 0; i < kBlockSize; ++i) { native_out[0][frames + i] = 0.0f; native_out[1][frames + i] = 0.0f; }
    } else {
      for (size_t i = 0; i < kBlockSize; ++i) {
        native_out[0][frames + i] = slots[0].frames[i].out / 32768.0f;
        native_out[1][frames + i] = slots[0].frames[i].aux / 32768.0f;
      }
    }
    frames += kBlockSize;
  }
  return frames;
}
