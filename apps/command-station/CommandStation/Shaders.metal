// starfield's backgrounds: five slow fields in the viviv spectrum on the #05050a ground, drawn behind the glass.
// SwiftUI colorEffect shaders ([[stitchable]]): one pass per pixel, no textures, capped at 30 fps by the view.
// pos: pixel; size: view size; t: seconds; amt: intensity 0..1; hue: shift 0..1.
#include <metal_stdlib>
#include <SwiftUI/SwiftUI_Metal.h>
using namespace metal;

constant half3 GROUND = half3(0.020, 0.020, 0.039);
constant half3 ECTO   = half3(0.486, 0.953, 1.000);
constant half3 VIOLET = half3(0.663, 0.608, 1.000);
constant half3 PINK   = half3(1.000, 0.561, 0.839);
constant half3 AMBER  = half3(1.000, 0.835, 0.604);

// The spectrum as a loop: ecto, violet, pink, amber, back to ecto.
static half3 spectrum(float x) {
    x = fract(x) * 4.0;
    half f = half(fract(x));
    if (x < 1.0) return mix(ECTO, VIOLET, f);
    if (x < 2.0) return mix(VIOLET, PINK, f);
    if (x < 3.0) return mix(PINK, AMBER, f);
    return mix(AMBER, ECTO, f);
}
static float hash(float2 p) { return fract(sin(dot(p, float2(127.1, 311.7))) * 43758.5453); }
static float noise(float2 p) {
    float2 i = floor(p), f = fract(p); float2 u = f * f * (3.0 - 2.0 * f);
    return mix(mix(hash(i), hash(i + float2(1, 0)), u.x), mix(hash(i + float2(0, 1)), hash(i + float2(1, 1)), u.x), u.y);
}
static float fbm(float2 p) { float v = 0.0, a = 0.5; for (int i = 0; i < 4; i++) { v += a * noise(p); p *= 2.03; a *= 0.5; } return v; }
static half4 finish(half3 c, float amt) { return half4(mix(GROUND, c, half(clamp(amt, 0.0, 1.0))), 1.0); }

// Thin-film iridescence: a slow oily flow whose thickness picks the colour.
[[ stitchable ]] half4 film(float2 pos, half4 color, float2 size, float t, float amt, float hue) {
    float2 uv = pos / max(size.x, size.y) * 2.2;
    float2 q = float2(fbm(uv + t * 0.03), fbm(uv + float2(5.2, 1.3) - t * 0.025));
    float th = fbm(uv + 2.0 * q + t * 0.02);
    half3 c = spectrum(th * 1.6 + hue) * half(0.55 + 0.45 * smoothstep(0.25, 0.85, th));
    return finish(c * 0.55h, amt);
}

// Soft aurora: a few curtains that sway, brightest near the top.
[[ stitchable ]] half4 aurora(float2 pos, half4 color, float2 size, float t, float amt, float hue) {
    float2 uv = pos / size;
    half3 acc = half3(0);
    for (int i = 0; i < 3; i++) {
        float fi = float(i);
        float y = 0.25 + 0.18 * fi + 0.08 * sin(uv.x * (3.0 + fi) + t * (0.15 + 0.05 * fi)) + 0.05 * fbm(float2(uv.x * 3.0, t * 0.05 + fi));
        float band = exp(-pow((uv.y - y) * (7.0 - fi), 2.0));
        acc += spectrum(hue + fi * 0.27 + uv.x * 0.2) * half(band * (0.6 - 0.12 * fi));
    }
    acc *= half(1.0 - 0.5 * uv.y);
    return finish(acc, amt);
}

// Slow caustics: light through moving water, thin bright lines.
[[ stitchable ]] half4 caustics(float2 pos, half4 color, float2 size, float t, float amt, float hue) {
    float2 p = pos / max(size.x, size.y) * 6.0;
    float c = 0.0; float2 i = p;
    for (int n = 0; n < 4; n++) {
        float tt = t * 0.12 * (1.0 - 3.5 / float(n + 1));
        i = p + float2(cos(tt - i.x) + sin(tt + i.y), sin(tt - i.y) + cos(tt + i.x));
        c += 1.0 / length(float2(p.x / (sin(i.x + tt) / 0.008), p.y / (cos(i.y + tt) / 0.008)));
    }
    c = 1.17 - pow(c / 4.0, 1.4);
    float l = pow(abs(c), 8.0);
    half3 col = spectrum(hue + 0.15 * sin(t * 0.05) + p.x * 0.03) * half(clamp(l, 0.0, 1.0)) * 0.7h;
    return finish(col + spectrum(hue + 0.5) * 0.04h, amt);
}

// Quiet drift: sparse stars on three depths, drifting slowly, a faint nebula behind.
[[ stitchable ]] half4 drift(float2 pos, half4 color, float2 size, float t, float amt, float hue) {
    half3 acc = spectrum(hue + 0.25) * half(0.06 * fbm(pos / 420.0 + t * 0.01));
    for (int l = 0; l < 3; l++) {
        float fl = float(l);
        float cell = 46.0 + fl * 34.0;
        float2 p = pos + float2(t * (4.0 + fl * 3.0), t * (1.0 + fl));
        float2 id = floor(p / cell), f = fract(p / cell) - 0.5;
        float h = hash(id + fl * 17.0);
        if (h > 0.72) {
            float2 o = float2(hash(id + 3.1), hash(id + 7.7)) - 0.5;
            float d = length(f - o * 0.7) * cell;
            float tw = 0.6 + 0.4 * sin(t * (0.5 + h) + h * 40.0);
            acc += spectrum(hue + h * 2.0) * half(smoothstep(1.8 + fl, 0.0, d) * tw * (0.9 - 0.2 * fl));
        }
    }
    return finish(acc, amt);
}

static float gauss(float x, float w) { float t = x / w; return exp(-t * t); }

// Three parallax depths of stars, drifting at different speeds, with a slow twinkle. p in pixels.
static half3 starLayers(float2 p, float t, float move, float hue) {
    half3 acc = half3(0);
    for (int l = 0; l < 3; l++) {
        float fl = float(l);
        float cell = 40.0 + fl * 30.0;
        float2 q = p + float2(t * move * (2.0 + fl * 4.0), t * move * (0.6 + fl * 1.2));
        float2 id = floor(q / cell), f = fract(q / cell) - 0.5;
        float h = hash(id + fl * 17.0);
        if (h > 0.70) {
            float2 o = float2(hash(id + 3.1), hash(id + 7.7)) - 0.5;
            float d = length(f - o * 0.7) * cell;
            float tw = 0.65 + 0.35 * sin(t * move * (0.3 + 0.5 * h) + h * 40.0);
            acc += spectrum(hue + h * 2.0) * half(smoothstep(1.4 + fl * 0.9, 0.0, d) * tw * (0.55 + 0.25 * fl));
        }
    }
    return acc;
}

// Now and then a slow shooting star: one every few windows, a short tail, gone in a second and a half.
static half3 shootingStar(float2 p, float t, float move, float hue) {
    float span = 9.0;
    float tm = t * max(move, 0.05);
    float w = floor(tm / span);
    float h = hash(float2(w, 4.2));
    if (h < 0.45) return half3(0);
    float life = fract(tm / span) * span / 1.6;
    if (life > 1.0) return half3(0);
    float2 start = float2(hash(float2(w, 1.0)) - 0.5, hash(float2(w, 2.0)) * 0.4 - 0.45) * float2(1.4, 1.0);
    float a = 0.35 + hash(float2(w, 3.0)) * 0.6;
    float2 dir = float2(cos(a), sin(a));
    float2 head = start + dir * life * 0.7;
    float2 d = p - head;
    float along = dot(d, dir);
    float perp = length(d - dir * along);
    float tail = (along < 0.0 && along > -0.18) ? (1.0 + along / 0.18) : 0.0;
    float b = gauss(perp, 0.0018) * tail + gauss(length(d), 0.004);
    return spectrum(hue + 0.05) * half(b * sin(3.14159 * life) * 0.9);
}

// A comet now and then: a slow head with an acid-trip haze tail (smeared, oil-slick hues from the spectrum shifting
// along it), a soft bloom and slight chromatic fringing (the tail drawn three times, nudged apart, one per channel).
static float cometTail(float2 p, float2 head, float2 dir, float len, float width) {
    float2 d = p - head;
    float along = dot(d, dir);
    float perp = length(d - dir * along);
    if (along > 0.08 || along < -len * 1.2) return 0.0;
    float k = clamp(-along / len, 0.0, 1.0);
    // Soft at both ends (no hard cut at the head), spreading wide and thinning out as it ages, like smoke.
    float front = smoothstep(0.08, -0.03, along);
    float spread = width * (0.6 + 7.0 * k * k);
    float thin = (0.3 + 0.7 * width / spread);
    float fade = exp(-3.2 * k);
    float wisps = 0.55 + 0.45 * fbm(float2(along * 14.0, perp * 40.0));
    return gauss(perp, spread) * front * thin * fade * wisps;
}
static half3 comet(float2 p, float t, float freq, float haze, float hue) {
    if (freq <= 0.0) return half3(0);
    float span = mix(90.0, 20.0, freq);
    float w = floor(t / span);
    if (hash(float2(w, 9.1)) > 0.5 + 0.4 * freq) return half3(0);
    float life = fract(t / span) * span / 14.0;
    if (life > 1.0) return half3(0);
    float side = hash(float2(w, 2.3)) > 0.5 ? 1.0 : -1.0;
    float2 start = float2(-0.9 * side, hash(float2(w, 5.5)) * 0.8 - 0.4);
    float a = (hash(float2(w, 6.6)) - 0.5) * 0.6;
    float2 dir = float2(side * cos(a), sin(a));
    float ease = 1.0 - (1.0 - life) * (1.0 - life) * 0.4;
    float2 head = start + dir * ease * 1.8 * life;
    // The tail curls slowly, like haze in a breeze.
    float2 tdir = normalize(dir + float2(0.0, 0.25 * sin(t * 0.3 + w)));
    float len = 0.35 + 0.25 * haze;
    float wid = 0.006 + 0.02 * haze;
    float2 fr = float2(-tdir.y, tdir.x) * (0.0015 + 0.002 * haze);
    float tr = cometTail(p + fr, head, tdir, len, wid);
    float tg = cometTail(p, head, tdir, len, wid);
    float tb = cometTail(p - fr, head, tdir, len, wid);
    float along = -dot(p - head, tdir) / len;
    float oil = fbm(p * 9.0 + float2(t * 0.2, -t * 0.15)) * 1.5 + along * 2.0 + t * 0.12;
    // Muted: the hues drift slowly and lean toward a pale haze, so it reads as a dissolving glow, not a rainbow band.
    half3 film = mix(spectrum(hue + oil * 0.35), half3(0.75, 0.78, 0.9), 0.45h);
    half3 col = half3(half(tr) * film.r, half(tg) * film.g, half(tb) * film.b) * half(0.28 + 0.3 * haze);
    float hd = length(p - head);
    col += (half3(0.95, 0.98, 1.0) * half(gauss(hd, 0.006)) + spectrum(hue + 0.1) * half(gauss(hd, 0.05) * 0.35 * (0.4 + haze)));
    float env = smoothstep(0.0, 0.1, life) * (1.0 - smoothstep(0.85, 1.0, life));
    return col * half(env);
}

// Gravity: iris bodies (the Holo iris engine's look, ported: a gaussian spectrum ring with a wide halo, an inner ring
// and swirling plumes, dark at the heart) that bend the starlight around them, pull stars in on spiral paths, throw
// new stars out, and now and then flare into quasars. Body positions come from the CPU sim in Look.swift.
// b: [count, flare x, flare y, flare amount, then per body x, y, radius, alpha, quasar, jet angle].
[[ stitchable ]] half4 gravity(float2 pos, half4 color, float2 size, float t, float amt, float hue,
                               device const float *b, int bn, float move, float emit,
                               float ripple, float comets, float haze) {
    float s = min(size.x, size.y);
    float2 p = (pos - size * 0.5) / s;
    int nb = min(int(b[0]), 4);

    // Lensing: the background is looked up through each body's bend, so starlight curves round it.
    float2 lp = p;
    half dark = 1.0h;
    for (int i = 0; i < nb; i++) {
        float2 c = float2(b[4 + i * 6], b[5 + i * 6]);
        float R = b[6 + i * 6], al = b[7 + i * 6];
        float2 d = p - c; float dd = dot(d, d) + 1e-4;
        lp -= d * (R * R * 1.6 * al / dd);
        // Iris ripple: rings running outward that bend the starlight behind them.
        float rr = sqrt(dd) / R;
        lp += d / sqrt(dd) * (ripple * al * R * 0.22 * sin(rr * 5.5 - t * 1.6) * exp(-rr / 3.5) * smoothstep(0.8, 1.3, rr));
        dark *= half(1.0 - al * (1.0 - smoothstep(R * 0.22, R * 0.5, sqrt(dd))));
    }
    half3 acc = spectrum(hue + 0.25) * half(0.05 * fbm(lp * 2.6 + t * 0.006 * move));
    acc += starLayers(lp * s, t, move, hue);
    acc += shootingStar(p, t, move, hue);
    acc *= dark;

    // Ripple light: concentric iris rings around each body; where two bodies' rings cross (as they pull into each
    // other) the interference is brighter, scaled by how close they are.
    if (ripple > 0.0) {
        float w[4] = {0, 0, 0, 0};
        for (int i = 0; i < nb; i++) {
            float2 c = float2(b[4 + i * 6], b[5 + i * 6]);
            float R = b[6 + i * 6], al = b[7 + i * 6];
            float rr = length(p - c) / R;
            float ring = gauss(fract(rr * 0.55 - t * 0.28) - 0.5, 0.07) * exp(-rr / 4.0) * smoothstep(1.0, 1.6, rr);
            w[i] = ring * al;
            acc += spectrum(hue + 0.6 + rr * 0.08 - t * 0.02) * half(ring * al * 0.16 * ripple);
        }
        if (nb >= 2) {
            float sep = length(float2(b[4], b[5]) - float2(b[10], b[11]));
            float close = 1.0 / (1.0 + sep / 0.25);
            acc += spectrum(hue + 0.8 - t * 0.03) * half(w[0] * w[1] * 3.0 * close * ripple);
        }
    }
    acc += comet(p, t, comets, haze, hue);

    for (int i = 0; i < nb; i++) {
        float2 c = float2(b[4 + i * 6], b[5 + i * 6]);
        float R = b[6 + i * 6], al = b[7 + i * 6], qz = b[8 + i * 6], ja = b[9 + i * 6];
        if (al <= 0.001) continue;
        float2 d = p - c;
        float r = max(length(d), 1e-4);
        float a = atan2(d.y, d.x);
        float fi = float(i) * 1.7;
        half3 body = half3(0);
        if (r < R * 7.0) {
            // The iris: a ring that wobbles with a slow flow, a halo, an inner ring and swirling plumes.
            float lr = log(r / R);
            float sw = a + 1.6 / (r / R + 0.35) + t * 0.25;
            float f = fbm(float2(sw * 1.3 + fi, lr * 3.0 - t * 0.35));
            float wr = R * (1.0 + 0.10 * (f - 0.5));
            float core = gauss(r - wr, R * 0.09);
            float halo = gauss(r - wr, R * 0.55);
            float inner = gauss(r - wr * 0.58, R * 0.07);
            float tsm = 0.5 + 0.5 * sin(a * 7.0 + lr * 9.0 - t * 1.1 + 2.0 * sin(a * 3.0 + t * 0.3 + fi));
            float plume = tsm * tsm * tsm * smoothstep(R * 0.25, R * 0.7, r) * (1.0 - smoothstep(R * 0.9, R * 2.2, r));
            float idx = a / 6.28318 + 0.5;
            body += spectrum(idx + t * 0.02 + hue + fi) * half(core * 0.95 + halo * 0.22);
            body += spectrum(idx + 0.31 + hue) * half(inner * 0.35);
            body += spectrum(hue + 0.55 + lr * 0.5 - t * 0.03) * half(plume * 0.38);
            body += spectrum(hue + 0.44) * half(exp(-r / R * 1.3) * 0.08);

            // Infall: stars pulled in on bent, spiralling paths (log-polar cells moving inwards, sheared by the spin).
            if (r > R * 0.6) {
                float2 g = float2(lr * 5.0 + t * 0.5 * move, (a + 1.4 / (r / R) + t * 0.15) / 6.28318 * 28.0);
                float2 id = floor(g), ff = fract(g) - 0.5;
                float h = hash(id + fi * 31.0);
                if (h > 0.78) {
                    // Cells grow with r in log-polar space; measure in pixels so every star stays a point,
                    // stretched a little along the spin (the bent path).
                    float dd = length(ff * float2(r * s / 5.0, 6.28318 * r * s / 28.0 * 0.35));
                    body += spectrum(hue + h * 3.0) * half(smoothstep(2.2, 0.0, dd) * smoothstep(R * 0.6, R * 1.2, r) * (1.0 - smoothstep(R * 3.0, R * 6.0, r)) * 0.6);
                }
            }
            // Emission: new stars thrown outwards, straight-ish, thinning as they leave.
            if (r > R * 1.1 && emit > 0.0) {
                float2 g = float2(lr * 4.0 - t * 0.4 * move, (a + fi) / 6.28318 * 22.0);
                float2 id = floor(g), ff = fract(g) - 0.5;
                float h = hash(id + fi * 13.0 + 5.0);
                if (h > 1.0 - 0.18 * emit) {
                    float dd = length(ff * float2(r * s / 4.0 * 0.5, 6.28318 * r * s / 22.0));
                    body += spectrum(hue + h * 5.0) * half(smoothstep(1.8, 0.0, dd) * (1.0 - smoothstep(R * 2.0, R * 6.5, r)) * 0.55);
                }
            }
        }
        // Quasar: a bright core and two thin opposite jets.
        if (qz > 0.001) {
            float2 dir = float2(cos(ja), sin(ja));
            float along = dot(d, dir);
            float perp = length(d - dir * along);
            float aa = abs(along);
            float jet = gauss(perp, R * 0.035 * (1.0 + aa / R * 0.25)) * exp(-aa / (R * 7.0)) * smoothstep(R * 0.2, R * 0.6, aa);
            float knot = gauss(perp, R * 0.08) * gauss(fract(aa / R * 0.6 - t * 0.8) - 0.5, 0.12) * exp(-aa / (R * 5.0)) * 0.4;
            body += (spectrum(hue + 0.02) * half(jet + knot) + half3(1.0, 0.97, 0.95) * half(exp(-r / (R * 0.13)) * 0.9)) * half(qz);
        }
        acc += body * half(al);
    }
    // The meld's flare.
    float fa = b[3];
    if (fa > 0.002) {
        float fd = length(p - float2(b[1], b[2]));
        acc += (spectrum(hue + 0.1) * 0.6h + half3(0.4)) * half(fa * (gauss(fd, 0.05) * 0.9 + gauss(fd, 0.22) * 0.25));
    }
    acc = acc / (1.0h + acc * 0.35h);
    return finish(acc, amt);
}
