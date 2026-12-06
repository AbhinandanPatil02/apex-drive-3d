"""Original 128 BPM trap/EDM-style beat for the promo, synthesized from scratch (no samples, nothing downloaded).
v2 (Reel v2): 32 bars. 0-2 cold open (drone + heartbeat, leaves room for the crowd + passes), 3 build, 4-13 drop A,
14-15 break, 16-25 drop B, 26-28 finale (double-time hats, rising), 29-31 outro. Sidechain pump on pad/bass/stabs.
Also writes transition SFX: whoosh.wav, shimmer.wav, impact.wav.  Run: python promo/tools/beat2.py"""
import numpy as np, wave, os

SR = 48000
BPM = 128
BEAT = 60 / BPM
BAR = 4 * BEAT
N = int(round(32 * BAR * SR))
rng = np.random.default_rng(7)
L = np.zeros(N); R = np.zeros(N)
TL = np.zeros(N); TR = np.zeros(N)  # tonal bus (ducked by the kick)

def t_(dur): return np.arange(int(dur * SR)) / SR
def add(sig, at, pan=0.0, gain=1.0, tonal=False):
    i = int(round(at * SR))
    if i >= N: return
    s = sig[: N - i] * gain
    A, Bb = (TL, TR) if tonal else (L, R)
    A[i:i + len(s)] += s * np.sqrt(0.5 * (1 - pan)) * 1.414
    Bb[i:i + len(s)] += s * np.sqrt(0.5 * (1 + pan)) * 1.414
def env(n, a, d):  # attack / exp decay (seconds)
    t = np.arange(n) / SR
    return np.minimum(1, t / max(a, 1e-4)) * np.exp(-t / d)
def lowpass(x, fc):
    k = np.arange(-64, 65); h = np.sinc(2 * fc / SR * k) * np.hamming(len(k)); h /= h.sum()
    return np.convolve(x, h, 'same')
def hp_noise(n):
    x = rng.standard_normal(n); return x - np.convolve(x, np.ones(8) / 8, 'same')

# ---- instruments
def kick(big=False):
    t = t_(0.55 if big else 0.4)
    f = 45 + 160 * np.exp(-t / 0.035)
    ph = 2 * np.pi * np.cumsum(f) / SR
    s = np.sin(ph) * np.exp(-t / (0.35 if big else 0.22))
    s += 0.5 * hp_noise(len(t)) * np.exp(-t / 0.004)
    return np.tanh(2.2 * s) * 0.9
def clap():
    n = int(0.3 * SR); x = hp_noise(n); e = np.zeros(n)
    for k, off in enumerate([0, 0.011, 0.022]): i = int(off * SR); e[i:] += np.exp(-np.arange(n - i) / SR / (0.012 if k < 2 else 0.12))
    return 0.35 * x * e
def hat(open_=False):
    n = int((0.25 if open_ else 0.05) * SR); return 0.12 * hp_noise(n) * env(n, 0.001, 0.08 if open_ else 0.015)
def snare():
    n = int(0.18 * SR); t = np.arange(n) / SR
    return 0.3 * (0.6 * hp_noise(n) + 0.5 * np.sin(2 * np.pi * 190 * t)) * env(n, 0.001, 0.05)
def note(f): return 440 * 2 ** ((f - 69) / 12)
def sub(midi, dur):
    t = t_(dur); f = note(midi)
    s = np.sin(2 * np.pi * f * t) + 0.35 * np.sin(4 * np.pi * f * t)
    s = np.tanh(2.5 * s) * np.minimum(1, t / 0.005) * np.minimum(1, (dur - t) / 0.02)
    return 0.42 * s
def saw_stack(midi, dur, cutoff=2500, det=(0, 0.11, -0.11, 0.07, -0.07)):
    t = t_(dur); out = np.zeros(len(t))
    for d in det:
        f = note(midi + d); out += 2 * ((t * f + rng.random()) % 1) - 1
    out = lowpass(out / len(det), cutoff)
    return out * np.minimum(1, t / 0.004) * np.exp(-t / (dur * 0.6))
def reese(midi, dur):
    t = t_(dur); f = note(midi - 12)
    x = (2 * ((t * f) % 1) - 1) + (2 * ((t * f * 1.007 + 0.3) % 1) - 1)
    x = 0.5 * lowpass(x, 380) + 0.5 * lowpass(x, 900) * (0.5 + 0.5 * np.sin(2 * np.pi * t / dur))
    return 0.3 * np.tanh(1.5 * x) * np.minimum(1, t / 0.01) * np.minimum(1, (dur - t) / 0.02)
def pad(midis, dur, cutoff=900):
    t = t_(dur); out = np.zeros(len(t))
    for m in midis:
        for d in (-0.08, 0, 0.08): out += 2 * ((t * note(m + d) + rng.random()) % 1) - 1
    out = lowpass(out / (3 * len(midis)), cutoff)
    return 0.22 * out * np.minimum(1, t / 0.6) * np.minimum(1, (dur - t) / 0.5)
def riser(dur, gain=0.25):
    n = int(dur * SR); t = np.arange(n) / SR; x = hp_noise(n)
    sweep = np.sin(2 * np.pi * np.cumsum(200 + 2400 * (t / dur) ** 2) / SR)
    return gain * (0.7 * x + 0.3 * sweep) * (t / dur) ** 2
def impact():
    n = int(2.5 * SR); t = np.arange(n) / SR
    boom = np.sin(2 * np.pi * np.cumsum(30 + 90 * np.exp(-t / 0.08)) / SR) * np.exp(-t / 0.9)
    return np.tanh(1.8 * (boom + 0.4 * lowpass(rng.standard_normal(n), 1200) * np.exp(-t / 0.5))) * 0.9

# chord roots (A minor: Am F C G) per bar, bass riff in 8ths (semitone offsets)
ROOTS = [33, 29, 36, 31]  # A1 F1 C2 G1
CHORDS = [[57, 60, 64], [53, 57, 60], [55, 60, 64], [55, 59, 62]]
RIFF = [0, None, 0, 12, None, 0, 10, 12]
LEAD = [76, 74, 72, 74, 76, 79, 76, 72]

def drop_bar(b, variant):
    s = b * BAR; root = ROOTS[b % 4]
    for q in range(4):
        add(kick(), s + q * BEAT)
        add(hat(), s + q * BEAT + BEAT / 2, pan=0.3)
        if variant in ('B', 'F'): add(hat(), s + q * BEAT + BEAT / 4, pan=-0.3, gain=0.6); add(hat(), s + q * BEAT + 3 * BEAT / 4, pan=-0.3, gain=0.6)
        if variant == 'F':
            for e in range(4): add(hat(), s + q * BEAT + e * BEAT / 4 + BEAT / 8, pan=0.5, gain=0.35)
    for q in (1, 3): add(clap(), s + q * BEAT)
    if b % 2 == 1: add(hat(True), s + 3.5 * BEAT, pan=-0.4)
    for k, r in enumerate(RIFF):
        if r is not None: add(sub(root + r, BEAT / 2 * 0.9), s + k * BEAT / 2, tonal=True)
    add(pad(CHORDS[b % 4], BAR), s, gain=0.8, tonal=True)
    add(reese(root + 12, BAR), s, gain=0.5, tonal=True)
    for k in (0, 3, 6):  # stabs
        for m in CHORDS[b % 4]: add(saw_stack(m + 12, 0.22, 3500), s + k * BEAT / 2, pan=(-0.4, 0.4)[k % 2], gain=0.18, tonal=True)
    if variant in ('B', 'F'):
        for k, m in enumerate(LEAD): add(saw_stack(m - 12 * (b % 2), BEAT / 2, 5000, (0, 0.06, -0.06)), s + k * BEAT / 2, pan=0.25 * np.sin(k), gain=0.12)

# cold open (bars 0-2): dark drone + heartbeat kick; the crowd and the passes carry it
add(pad([33, 45, 52], 3 * BAR, 300), 0, gain=1.4, tonal=True)
for q in range(12):
    if q % 2 == 0: add(kick(), q * BEAT, gain=0.45)
add(riser(3 * BAR, 0.06), 0)
# build (bar 3): snare roll + riser, cut before the drop
s = 3 * BAR
for k in range(16): add(snare(), s + k * BEAT / 4, gain=0.35 + 0.65 * k / 15)
add(riser(BAR, 0.4), s)
for b in range(4, 14): drop_bar(b, 'A')
add(impact(), 4 * BAR, gain=0.8)
# break (bars 14-15)
s = 14 * BAR
add(pad([45, 57, 60, 64, 69], 2 * BAR, 1400), s, gain=1.3, tonal=True)
for k in range(32): add(snare(), s + BAR + k * BEAT / 8 if k >= 16 else s + k * BEAT / 4, gain=0.25 + 0.6 * k / 31)
add(riser(2 * BAR, 0.4), s)
for b in range(16, 26): drop_bar(b, 'B')
add(impact(), 16 * BAR, gain=0.8)
# finale (bars 26-28): busier hats, riser into the logo
for b in range(26, 29): drop_bar(b, 'F')
add(riser(3 * BAR, 0.3), 26 * BAR)
# outro (bars 29-31)
s = 29 * BAR
add(impact(), s, gain=1.0)
add(kick(True), s)
add(pad([45, 57, 60, 64, 69], 3 * BAR, 700), s, gain=1.0, tonal=True)

# sidechain pump: duck the tonal bus on every kick in the drops
pump = np.ones(N)
tt = np.arange(int(BEAT * SR)) / SR
shape = 1 - 0.75 * np.exp(-tt / 0.09)
for b in list(range(4, 14)) + list(range(16, 29)):
    for q in range(4):
        i = int(round((b * BAR + q * BEAT) * SR)); j = min(N, i + len(shape))
        pump[i:j] = shape[: j - i]
L += TL * pump; R += TR * pump

# master: glue + limit + fade
mix = np.stack([L, R])
mix /= np.max(np.abs(mix)) + 1e-9
mix = np.tanh(1.6 * mix) / np.tanh(1.6)
fade = np.ones(N); fn = int(1.5 * SR); fade[-fn:] = np.linspace(1, 0, fn)
mix *= fade * 0.89
os.makedirs('promo/audio', exist_ok=True)
pcm = (np.clip(mix.T, -1, 1) * 32767).astype('<i2')
with wave.open('promo/audio/beat2.wav', 'wb') as w:
    w.setnchannels(2); w.setsampwidth(2); w.setframerate(SR); w.writeframes(pcm.tobytes())
print('promo/audio/beat2.wav', N / SR, 's')

# ---- transition SFX
def save(name, x):
    x = x / (np.max(np.abs(x)) + 1e-9) * 0.9
    st = np.stack([x, x]).T if x.ndim == 1 else x
    with wave.open(f'promo/audio/{name}.wav', 'wb') as w:
        w.setnchannels(2); w.setsampwidth(2); w.setframerate(SR); w.writeframes((st * 32767).astype('<i2').tobytes())
n = int(0.6 * SR); t = np.arange(n) / SR
x = rng.standard_normal(n); bands = []
whoosh = np.zeros(n)
for k in range(0, n, 512):  # sweeping band-pass via short FIR blocks
    fc = 300 + 5000 * np.sin(np.pi * k / n) ** 2
    seg = x[k:k + 1024]
    if len(seg) < 256: break
    whoosh[k:k + len(seg)] += lowpass(seg, fc) * np.hanning(len(seg))
save('whoosh', whoosh * np.sin(np.pi * t / t[-1]) ** 2)
n = int(1.0 * SR); t = np.arange(n) / SR
sh = sum(np.sin(2 * np.pi * f * t + rng.random() * 6) for f in (2093, 2637, 3136, 4186, 5274))
save('shimmer', sh * np.minimum(1, t / 0.4) * np.exp(-np.maximum(0, t - 0.4) / 0.25) + 0.3 * hp_noise(n) * np.exp(-t / 0.3) * np.minimum(1, t / 0.4))
save('impact', impact())
print('sfx: whoosh shimmer impact')
