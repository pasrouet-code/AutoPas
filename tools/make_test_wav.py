#!/usr/bin/env python3
"""Fichier son de test du compte-tours : moteur 4 cylindres synthétique à régimes connus.

Même modèle que js/audio/synth.js : claquements (bruit amorti passé dans une
résonance vers 3,8 kHz) à la fréquence d'allumage, + grondement, bruit de roulement
et bruit blanc. À faire écouter au téléphone (haut-parleur du Mac, casque posé près
du micro...) : AutoPas doit afficher le régime annoncé pour chaque palier.

    python3 tools/make_test_wav.py            -> audio-test/regime-paliers.wav
"""
import os
import sys
import wave

import numpy as np
from scipy.signal import lfilter

FS = 48000
CYL, STROKES = 4, 4

# (durée s, régime début, régime fin)
PROFILE = [
    (4, 850, 850),        # ralenti
    (5, 1000, 1000),
    (5, 2000, 2000),
    (5, 3000, 3000),
    (5, 4000, 4000),
    (5, 5000, 5000),
    (5, 6000, 6000),
    (1, 6000, 1500),
    (10, 1500, 6000),     # montée continue
    (6, 6000, 1000),      # descente continue
    (3, 850, 850),
]


def rpm_curve():
    parts = []
    for dur, a, b in PROFILE:
        n = int(dur * FS)
        parts.append(np.linspace(a, b, n, endpoint=False))
    return np.concatenate(parts)


def bandpass(fc, q):
    w0 = 2 * np.pi * fc / FS
    alpha = np.sin(w0) / (2 * q)
    b = np.array([alpha, 0, -alpha])
    a = np.array([1 + alpha, -2 * np.cos(w0), 1 - alpha])
    return b / a[0], a / a[0]


def synth(seed=1):
    rng = np.random.default_rng(seed)
    rpm = rpm_curve()
    n = len(rpm)
    f = rpm / 60 * CYL / (STROKES / 2)           # fréquence d'allumage (Hz)
    phase = np.cumsum(f / FS)
    fires = np.flatnonzero(np.diff(np.floor(phase)) > 0) + 1

    gains = [1, 0.8, 1.15, 0.9]                    # cylindres un peu déséquilibrés
    decay = np.exp(-1 / (0.0025 * FS))
    env = np.zeros(n)
    tail = decay ** np.arange(int(0.03 * FS))
    for k, i in enumerate(fires):
        g = gains[k % 4] * (0.85 + 0.3 * rng.random())
        m = min(len(tail), n - i)
        env[i:i + m] = np.maximum(env[i:i + m], g * tail[:m])
    exc = env * (rng.random(n) * 2 - 1)
    b, a = bandpass(3800, 3)
    burst = lfilter(b, a, exc) * 4

    boom = 0.15 * np.sin(2 * np.pi * (phase % 1))
    brown = lfilter([0.02], [1, -0.998], rng.random(n) * 2 - 1)
    out = burst + boom + 0.6 * brown + 0.05 * (rng.random(n) * 2 - 1)
    return out * (0.8 / np.max(np.abs(out)))


def main():
    root = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
    path = sys.argv[1] if len(sys.argv) > 1 else os.path.join(root, 'audio-test', 'regime-paliers.wav')
    os.makedirs(os.path.dirname(path), exist_ok=True)
    pcm = (synth() * 32767).astype('<i2')
    with wave.open(path, 'wb') as w:
        w.setnchannels(1)
        w.setsampwidth(2)
        w.setframerate(FS)
        w.writeframes(pcm.tobytes())
    t = 0
    print(path)
    for dur, a, b in PROFILE:
        print(f'  {t:5.1f}–{t + dur:5.1f} s : {a if a == b else f"{a} → {b}"} tr/min')
        t += dur


if __name__ == '__main__':
    main()
