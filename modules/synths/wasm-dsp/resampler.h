// A streaming windowed-sinc resampler for the WebAssembly engines (polop, rinir): their DSP runs at its own native
// rate (47872.34 Hz and 48 kHz, as on the hardware it was written for) and the AudioContext runs at whatever the
// device gives (44.1, 48, 96 kHz). Written for ozo; no outside code.
//
// Pull model: the caller asks Ready() before each output frame; when it is false, the caller renders one more native
// block and Push()es it. Next() then gives one output frame. Kernel: 2*kHalf taps of a Kaiser-windowed sinc, cut off
// at 0.92 of the lower Nyquist, read from a table of kPhases fractional phases with linear interpolation between
// phases. Every phase is normalised to unity DC gain. When the two rates are equal it passes samples straight through
// (delayed by kHalf), so a 48 kHz context hears the DSP's own samples untouched.
#ifndef OZO_WASM_DSP_RESAMPLER_H_
#define OZO_WASM_DSP_RESAMPLER_H_

#include <math.h>
#include <stdint.h>
#include <string.h>

namespace ozo {

template <int kChannels>
class Resampler {
 public:
  static const int kHalf = 16;
  static const int kTaps = 2 * kHalf;
  static const int kPhases = 256;
  static const int kRing = 1024;  // power of two, > kTaps + the largest pushed block

  void Init(double in_rate, double out_rate) {
    step_ = in_rate / out_rate;
    bypass_ = fabs(step_ - 1.0) < 1e-9;
    memset(ring_, 0, sizeof(ring_));
    written_ = kHalf;  // kHalf zeros of history
    pos_ = kHalf;
    frac_ = 0.0;
    const double ratio = step_ > 1.0 ? 1.0 / step_ : 1.0;
    const double fc = 0.5 * ratio * 0.92;  // cycles per input sample
    const double beta = 8.0;
    const double i0b = BesselI0(beta);
    for (int p = 0; p <= kPhases; ++p) {
      const double f = static_cast<double>(p) / kPhases;
      double sum = 0.0;
      for (int k = 0; k < kTaps; ++k) {
        const double x = (k - kHalf + 1) - f;  // distance from the output point, in input samples
        const double s = x == 0.0 ? 2.0 * fc : sin(2.0 * M_PI * fc * x) / (M_PI * x);
        const double r = x / kHalf;
        const double w = fabs(r) >= 1.0 ? 0.0 : BesselI0(beta * sqrt(1.0 - r * r)) / i0b;
        table_[p][k] = static_cast<float>(s * w);
        sum += s * w;
      }
      for (int k = 0; k < kTaps; ++k) table_[p][k] = static_cast<float>(table_[p][k] / sum);
    }
  }

  // True when enough input is buffered for the next output frame.
  inline bool Ready() const { return written_ > pos_ + kHalf; }

  // One native frame (kChannels samples).
  inline void Push(const float* frame) {
    float* slot = ring_[written_ & (kRing - 1)];
    for (int c = 0; c < kChannels; ++c) slot[c] = frame[c];
    ++written_;
  }

  inline void Next(float* out) {
    if (bypass_) {
      const float* s = ring_[pos_ & (kRing - 1)];
      for (int c = 0; c < kChannels; ++c) out[c] = s[c];
      ++pos_;
      return;
    }
    const double pf = frac_ * kPhases;
    const int p = static_cast<int>(pf);
    const float t = static_cast<float>(pf - p);
    const float* a = table_[p];
    const float* b = table_[p + 1];
    float acc[kChannels];
    for (int c = 0; c < kChannels; ++c) acc[c] = 0.0f;
    const int64_t base = pos_ - kHalf + 1;
    for (int k = 0; k < kTaps; ++k) {
      const float h = a[k] + t * (b[k] - a[k]);
      const float* s = ring_[(base + k) & (kRing - 1)];
      for (int c = 0; c < kChannels; ++c) acc[c] += h * s[c];
    }
    for (int c = 0; c < kChannels; ++c) out[c] = acc[c];
    frac_ += step_;
    const int64_t whole = static_cast<int64_t>(frac_);
    pos_ += whole;
    frac_ -= static_cast<double>(whole);
  }

  inline double step() const { return step_; }

 private:
  static double BesselI0(double x) {
    double sum = 1.0, term = 1.0;
    for (int k = 1; k < 40; ++k) {
      term *= (x / (2.0 * k)) * (x / (2.0 * k));
      sum += term;
      if (term < 1e-12 * sum) break;
    }
    return sum;
  }

  float ring_[kRing][kChannels];
  float table_[kPhases + 1][kTaps];
  int64_t written_;
  int64_t pos_;
  double frac_;
  double step_;
  bool bypass_;
};

}  // namespace ozo

#endif  // OZO_WASM_DSP_RESAMPLER_H_
