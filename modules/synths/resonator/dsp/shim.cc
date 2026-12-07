// rinir (code name resonator): the C shim between ozo's AudioWorklet and the resonator DSP, compiled to WebAssembly
// by ../../wasm-dsp/build.sh. The DSP (rings/dsp, stmlib) is MIT code by Emilie Gillet, used unchanged from the
// upstream eurorack repository (commit in ../README.md); this file is ours. The strum and normalisation logic below
// follows upstream's rings.cc, cv_scaler.cc and dsp/strummer.h (same author, MIT), rewritten for keys and cables.
//
// Around the upstream Part (one resonator, 1 to 4 voices of its own, allocated round-robin on each strum):
//   - CV inputs as the worklet's audio inputs: pitch V/oct, strum, FM, structure, brightness, damping, position, and
//     an audio input that replaces the internal exciter (noise-gated as on the module). Channel 0 of a CV cable is
//     read once per 24-sample native block; every channel of the audio input is summed.
//   - keyboard notes: each key press is queued and strummed on its own block (0.5 ms apart), so a chord rolls out
//     across the voices instead of being swallowed by the strum inhibit;
//   - with nothing on the strum input, strums come as on the module: from a pitch change on the V/oct cable, or from
//     onsets in the audio input;
//   - a resampler from 48 kHz (the module's rate) to the AudioContext's.
#include <math.h>
#include <string.h>

#include "rings/dsp/part.h"
#include "rings/dsp/onset_detector.h"
#include "rings/dsp/patch.h"
#include "rings/dsp/performance_state.h"
#include "resampler.h"

#define EXPORT(name) extern "C" __attribute__((export_name(#name)))

namespace {

using namespace rings;

const int kQuantum = 128;
const int kBlock = kMaxBlockSize;  // 24
const int kQueue = 16;
const float kNoiseGateThreshold = 0.00003f;  // as in rings.cc
const int kInhibitBlocks = 20;  // 10 ms, the strummer's inhibit time

enum Port { PORT_PITCH, PORT_STRUM, PORT_FM, PORT_STRUCTURE, PORT_BRIGHTNESS, PORT_DAMPING, PORT_POSITION, PORT_AUDIO, PORT_LAST };
const int kAudioChannels = 16;

enum Param { P_MODEL, P_POLYPHONY, P_STRUCTURE, P_BRIGHTNESS, P_DAMPING, P_POSITION, P_TRANSPOSE, P_FM_AMOUNT, P_LAST };

uint16_t reverb_buffer[32768];
Part part;
OnsetDetector onset;
float params[P_LAST];
float cv[PORT_LAST][kAudioChannels][kQuantum];
int cv_channels[PORT_LAST];
float out[2][kQuantum];
ozo::Resampler<2> resampler;

float queue[kQueue];
int queue_head, queue_size;
float key_note;
bool keys_used;
float previous_strum_cv;
float previous_note;
int inhibit;
int chord;
float in_level;

const int kNativeMax = 48000;
float native_out[2][kNativeMax];

inline float Cv(int port, int index) { return cv_channels[port] > 0 ? cv[port][0][index] : 0.0f; }

inline float Clamp(float v, float lo, float hi) { return v < lo ? lo : (v > hi ? hi : v); }

void RenderBlock(int index, float* o, float* a) {
  const bool pitch_cable = cv_channels[PORT_PITCH] > 0;
  const bool strum_cable = cv_channels[PORT_STRUM] > 0;
  const bool audio_cable = cv_channels[PORT_AUDIO] > 0;

  // set_polyphony re-tunes every resonator (it marks them dirty), so call it only on a change, as the module's UI does.
  const int32_t polyphony = static_cast<int32_t>(Clamp(params[P_POLYPHONY], 1, kMaxPolyphony));
  if (polyphony != part.polyphony()) part.set_polyphony(polyphony);
  part.set_model(static_cast<ResonatorModel>(static_cast<int>(Clamp(params[P_MODEL], 0, RESONATOR_MODEL_LAST - 1))));

  Patch patch;
  patch.structure = Clamp(params[P_STRUCTURE] + Cv(PORT_STRUCTURE, index), 0.0f, 0.9995f);
  patch.brightness = Clamp(params[P_BRIGHTNESS] + Cv(PORT_BRIGHTNESS, index), 0.0f, 1.0f);
  patch.damping = Clamp(params[P_DAMPING] + Cv(PORT_DAMPING, index), 0.0f, 1.0f);
  patch.position = Clamp(params[P_POSITION] + Cv(PORT_POSITION, index), 0.0f, 1.0f);

  // Exciter input: every channel of the audio cable, through the module's noise gate.
  float in[kBlock];
  const int n_audio = cv_channels[PORT_AUDIO] > kAudioChannels ? kAudioChannels : cv_channels[PORT_AUDIO];
  for (int i = 0; i < kBlock; ++i) {
    // The audio input is read at the context rate; a native block takes the samples around `index`.
    int j = index + i - kBlock / 2;
    j = j < 0 ? 0 : (j >= kQuantum ? kQuantum - 1 : j);
    float s = 0.0f;
    for (int c = 0; c < n_audio; ++c) s += cv[PORT_AUDIO][c][j];
    const float error = s * s - in_level;
    in_level += error * (error > 0.0f ? 0.1f : 0.0001f);
    const float gain = in_level <= kNoiseGateThreshold ? (1.0f / kNoiseGateThreshold) * in_level : 1.0f;
    in[i] = audio_cable ? gain * s : 0.0f;
  }

  PerformanceState ps;
  ps.internal_exciter = !audio_cable;
  ps.internal_note = !(pitch_cable || keys_used);
  ps.internal_strum = !strum_cable;
  const float transpose = params[P_TRANSPOSE];
  ps.tonic = 12.0f + floorf(transpose + 0.5f);
  ps.fm = Clamp(12.0f * Cv(PORT_FM, index) * params[P_FM_AMOUNT], -48.0f, 48.0f);

  bool strum = false;
  if (queue_size > 0) {
    key_note = queue[queue_head];
    queue_head = (queue_head + 1) % kQueue;
    --queue_size;
    strum = true;
  }
  ps.note = (keys_used ? key_note - 12.0f : 0.0f) + 12.0f * Cv(PORT_PITCH, index);
  if (ps.internal_note) {
    ps.note = 0.0f;
    ps.tonic = 12.0f + transpose;
  }

  // Strum cable: a rising edge. Otherwise, as the module's strummer: a pitch change, or an onset in the audio.
  const float strum_cv = Cv(PORT_STRUM, index);
  const bool onset_found = audio_cable && onset.Process(in, kBlock);
  if (strum_cable) {
    if (strum_cv > 0.5f && previous_strum_cv <= 0.5f) strum = true;
  } else if (!strum) {
    bool internal = false;
    if (pitch_cable) internal = fabsf(ps.note - previous_note) > 0.4f;
    else if (audio_cable) internal = onset_found;
    if (inhibit > 0) {
      --inhibit;
    } else if (internal) {
      strum = true;
      inhibit = pitch_cable ? kInhibitBlocks : 4 * kInhibitBlocks;
    }
  }
  previous_strum_cv = strum_cv;
  previous_note = ps.note;
  ps.strum = strum;

  // Chord for the sympathetic-string models, from structure with the module's hysteresis.
  float c = patch.structure * static_cast<float>(kNumChords - 1);
  const float hysteresis = c - chord > 0.0f ? -0.1f : +0.1f;
  chord = static_cast<int32_t>(c + hysteresis + 0.5f);
  if (chord < 0) chord = 0;
  if (chord > kNumChords - 1) chord = kNumChords - 1;
  ps.chord = chord;

  part.Process(ps, patch, in, o, a, kBlock);
}

void RenderToResampler(int index) {
  float o[kBlock], a[kBlock];
  RenderBlock(index, o, a);
  for (int i = 0; i < kBlock; ++i) {
    float frame[2] = { o[i], a[i] };
    resampler.Push(frame);
  }
}

}  // namespace

EXPORT(init) void init(float out_rate) {
  memset(reverb_buffer, 0, sizeof(reverb_buffer));
  part.Init(reverb_buffer);
  onset.Init(8.0f / kSampleRate, 160.0f / kSampleRate, 1600.0f / kSampleRate, kSampleRate / kBlock, 0.01f);
  memset(cv_channels, 0, sizeof(cv_channels));
  params[P_MODEL] = 0;
  params[P_POLYPHONY] = 4;
  params[P_STRUCTURE] = 0.4f;
  params[P_BRIGHTNESS] = 0.6f;
  params[P_DAMPING] = 0.6f;
  params[P_POSITION] = 0.3f;
  params[P_TRANSPOSE] = 0.0f;
  params[P_FM_AMOUNT] = 1.0f;
  queue_head = queue_size = 0;
  key_note = 48.0f;
  keys_used = false;
  previous_strum_cv = 0.0f;
  previous_note = 0.0f;
  inhibit = 0;
  chord = 0;
  in_level = 0.0f;
  resampler.Init(kSampleRate, out_rate);
}

EXPORT(set_param) void set_param(int id, float value) {
  if (id >= 0 && id < P_LAST) params[id] = value;
}

EXPORT(cv_ptr) float* cv_ptr() { return &cv[0][0][0]; }
EXPORT(cv_channels_ptr) int* cv_channels_ptr() { return cv_channels; }
EXPORT(out_ptr) float* out_ptr() { return &out[0][0]; }
EXPORT(native_ptr) float* native_ptr() { return &native_out[0][0]; }
EXPORT(native_rate) double native_rate() { return kSampleRate; }
EXPORT(quantum) int quantum() { return kQuantum; }
EXPORT(audio_channels) int audio_channels() { return kAudioChannels; }

// A key press: strums the next voice at this pitch (MIDI note). The module has no velocity, and neither does this.
EXPORT(note_on) void note_on(float note) {
  keys_used = true;
  if (queue_size == kQueue) return;
  queue[(queue_head + queue_size) % kQueue] = note;
  ++queue_size;
}

EXPORT(process) void process(int offset, int n) {
  float frame[2];
  for (int i = offset; i < offset + n; ++i) {
    while (!resampler.Ready()) RenderToResampler(i);
    resampler.Next(frame);
    out[0][i] = frame[0];
    out[1][i] = frame[1];
  }
}

// Test hook: `blocks` native blocks of 24 into native_out (OUT, AUX), no resampler.
EXPORT(render_native) int render_native(int blocks) {
  int frames = 0;
  for (int b = 0; b < blocks && frames + kBlock <= kNativeMax; ++b) {
    RenderBlock(0, &native_out[0][frames], &native_out[1][frames]);
    frames += kBlock;
  }
  return frames;
}
