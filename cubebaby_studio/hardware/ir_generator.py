"""Gerador de arquivos Impulse Response (.wav 48kHz Mono PCM) de filtros customizados para a Cube Baby.

Usa filtros digitais Biquad exatos (Audio EQ Cookbook) aplicados sobre um impulso unitário de Dirac
para criar filtros estáticos reais (Cocked Wah, EQ 3 Bandas, Mid-Scoop Metal, Mid-Boost Solo,
Lo-Fi Radio, Corte de Gabinete) exportáveis em .wav 48 kHz / 16-bit Mono (1024 samples = 21,3 ms)
para importação nos slots IR CAB (2–9) via CubeSuite ou audição ao vivo no Rack Híbrido DSP.
"""

from __future__ import annotations

import io
import math
import struct
import wave
from typing import Any, Dict, List, Tuple

SAMPLE_RATE = 48000
DEFAULT_NUM_SAMPLES = 1024  # 21.33 ms — tamanho ideal para IRs de guitarra/Cube Baby

FILTER_IR_PRESETS: Dict[str, Dict[str, Any]] = {
    "cocked_wah": {
        "name": "Cocked Wah Fixo (Schenker / Dire Straits / Slash)",
        "description": "Filtro Wah travado em ~1100 Hz com ressonância pronunciada — roda direto na Cube Baby sem PC.",
        "bass_db": -3.0,
        "mid_db": 9.5,
        "mid_freq": 1100.0,
        "mid_q": 3.2,
        "treble_db": -4.0,
        "lowpass_hz": 4800.0,
        "highpass_hz": 120.0,
    },
    "metal_scoop_cab": {
        "name": "Metal Mid-Scoop + 4x12 Roll-off",
        "description": "Corte nos médios em 750 Hz, graves firmes e presença cortante estilo Metallica / Thrash.",
        "bass_db": 4.5,
        "mid_db": -7.0,
        "mid_freq": 750.0,
        "mid_q": 1.4,
        "treble_db": 4.0,
        "lowpass_hz": 5800.0,
        "highpass_hz": 85.0,
    },
    "solo_mid_boost": {
        "name": "Solo Mid-Hump Boost (Corte de Mixagem)",
        "description": "Empurra médios em 900 Hz com agudos suavizados para solos destacarem na banda.",
        "bass_db": -1.5,
        "mid_db": 6.5,
        "mid_freq": 900.0,
        "mid_q": 1.6,
        "treble_db": -1.0,
        "lowpass_hz": 5200.0,
        "highpass_hz": 100.0,
    },
    "lofi_radio_postpunk": {
        "name": "Lo-Fi Radio / Post-Punk Bandpass",
        "description": "Filtro estreito estilo rádio antigo (420 Hz – 2.8 kHz) para intros e estética post-punk.",
        "bass_db": -6.0,
        "mid_db": 5.0,
        "mid_freq": 1350.0,
        "mid_q": 1.2,
        "treble_db": -6.0,
        "lowpass_hz": 2800.0,
        "highpass_hz": 420.0,
    },
    "bright_sparkle_clean": {
        "name": "Clean Sparkle & Presence (Twin Style)",
        "description": "Realce cristalino nas altas com médios levemente recuados para dedilhados e cleans abertos.",
        "bass_db": 2.0,
        "mid_db": -2.5,
        "mid_freq": 600.0,
        "mid_q": 1.0,
        "treble_db": 5.5,
        "lowpass_hz": 7500.0,
        "highpass_hz": 80.0,
    },
    "warm_jazz_dark": {
        "name": "Jazz Archtop Dark Roll-off",
        "description": "Agudos bem fechados e médio-graves quentes para acordes de jazz e woman tone.",
        "bass_db": 3.0,
        "mid_db": 2.0,
        "mid_freq": 450.0,
        "mid_q": 1.0,
        "treble_db": -6.5,
        "lowpass_hz": 3400.0,
        "highpass_hz": 75.0,
    },
}


def _biquad_lowshelf(fc: float, gain_db: float, fs: int = SAMPLE_RATE) -> Tuple[float, ...]:
    a = 10.0 ** (gain_db / 40.0)
    w0 = 2.0 * math.pi * fc / fs
    cw = math.cos(w0)
    sw = math.sin(w0)
    alpha = sw / 2.0 * math.sqrt(2.0)
    sq = 2.0 * math.sqrt(a) * alpha
    b0 = a * ((a + 1) - (a - 1) * cw + sq)
    b1 = 2 * a * ((a - 1) - (a + 1) * cw)
    b2 = a * ((a + 1) - (a - 1) * cw - sq)
    a0 = (a + 1) + (a - 1) * cw + sq
    a1 = -2 * ((a - 1) + (a + 1) * cw)
    a2 = (a + 1) + (a - 1) * cw - sq
    return b0 / a0, b1 / a0, b2 / a0, a1 / a0, a2 / a0


def _biquad_highshelf(fc: float, gain_db: float, fs: int = SAMPLE_RATE) -> Tuple[float, ...]:
    a = 10.0 ** (gain_db / 40.0)
    w0 = 2.0 * math.pi * fc / fs
    cw = math.cos(w0)
    sw = math.sin(w0)
    alpha = sw / 2.0 * math.sqrt(2.0)
    sq = 2.0 * math.sqrt(a) * alpha
    b0 = a * ((a + 1) + (a - 1) * cw + sq)
    b1 = -2 * a * ((a - 1) + (a + 1) * cw)
    b2 = a * ((a + 1) + (a - 1) * cw - sq)
    a0 = (a + 1) - (a - 1) * cw + sq
    a1 = 2 * ((a - 1) - (a + 1) * cw)
    a2 = (a + 1) - (a - 1) * cw - sq
    return b0 / a0, b1 / a0, b2 / a0, a1 / a0, a2 / a0


def _biquad_peaking(fc: float, gain_db: float, q: float, fs: int = SAMPLE_RATE) -> Tuple[float, ...]:
    a = 10.0 ** (gain_db / 40.0)
    w0 = 2.0 * math.pi * fc / fs
    cw = math.cos(w0)
    sw = math.sin(w0)
    alpha = sw / (2.0 * max(0.2, q))
    b0 = 1 + alpha * a
    b1 = -2 * cw
    b2 = 1 - alpha * a
    a0 = 1 + alpha / a
    a1 = -2 * cw
    a2 = 1 - alpha / a
    return b0 / a0, b1 / a0, b2 / a0, a1 / a0, a2 / a0


def _biquad_lowpass(fc: float, q: float = 0.707, fs: int = SAMPLE_RATE) -> Tuple[float, ...]:
    w0 = 2.0 * math.pi * min(fc, fs * 0.45) / fs
    cw = math.cos(w0)
    sw = math.sin(w0)
    alpha = sw / (2.0 * max(0.2, q))
    b0 = (1 - cw) / 2.0
    b1 = 1 - cw
    b2 = (1 - cw) / 2.0
    a0 = 1 + alpha
    a1 = -2 * cw
    a2 = 1 - alpha
    return b0 / a0, b1 / a0, b2 / a0, a1 / a0, a2 / a0


def _biquad_highpass(fc: float, q: float = 0.707, fs: int = SAMPLE_RATE) -> Tuple[float, ...]:
    w0 = 2.0 * math.pi * max(20.0, fc) / fs
    cw = math.cos(w0)
    sw = math.sin(w0)
    alpha = sw / (2.0 * max(0.2, q))
    b0 = (1 + cw) / 2.0
    b1 = -(1 + cw)
    b2 = (1 + cw) / 2.0
    a0 = 1 + alpha
    a1 = -2 * cw
    a2 = 1 - alpha
    return b0 / a0, b1 / a0, b2 / a0, a1 / a0, a2 / a0


def _apply_biquad(samples: List[float], coeffs: Tuple[float, ...]) -> List[float]:
    b0, b1, b2, a1, a2 = coeffs
    x1 = x2 = y1 = y2 = 0.0
    out: List[float] = []
    for x0 in samples:
        y0 = b0 * x0 + b1 * x1 + b2 * x2 - a1 * y1 - a2 * y2
        out.append(y0)
        x2, x1 = x1, x0
        y2, y1 = y1, y0
    return out


def generate_filter_ir_wav(
    preset_id: str = "",
    bass_db: float = 0.0,
    mid_db: float = 0.0,
    mid_freq: float = 900.0,
    mid_q: float = 1.4,
    treble_db: float = 0.0,
    lowpass_hz: float = 5500.0,
    highpass_hz: float = 85.0,
    num_samples: int = DEFAULT_NUM_SAMPLES,
) -> bytes:
    """Sintetiza um arquivo WAV PCM 48kHz / 16-bit Mono contendo a resposta ao impulso do filtro."""
    if preset_id and preset_id in FILTER_IR_PRESETS:
        p = FILTER_IR_PRESETS[preset_id]
        bass_db = float(p["bass_db"])
        mid_db = float(p["mid_db"])
        mid_freq = float(p["mid_freq"])
        mid_q = float(p["mid_q"])
        treble_db = float(p["treble_db"])
        lowpass_hz = float(p["lowpass_hz"])
        highpass_hz = float(p["highpass_hz"])

    # Impulso unitário de Dirac
    n = max(256, min(4096, int(num_samples)))
    sig = [0.0] * n
    sig[0] = 1.0

    # Cascata de filtros digitais reais
    sig = _apply_biquad(sig, _biquad_highpass(max(30.0, min(1200.0, float(highpass_hz)))))
    sig = _apply_biquad(sig, _biquad_lowpass(max(1200.0, min(16000.0, float(lowpass_hz)))))
    if abs(bass_db) > 0.1:
        sig = _apply_biquad(sig, _biquad_lowshelf(140.0, max(-15.0, min(15.0, float(bass_db)))))
    if abs(mid_db) > 0.1:
        sig = _apply_biquad(
            sig,
            _biquad_peaking(
                max(200.0, min(4000.0, float(mid_freq))),
                max(-15.0, min(15.0, float(mid_db))),
                max(0.4, min(6.0, float(mid_q))),
            ),
        )
    if abs(treble_db) > 0.1:
        sig = _apply_biquad(sig, _biquad_highshelf(3200.0, max(-15.0, min(15.0, float(treble_db)))))

    # Normalização limpa a -1 dBFS (~0.891) com fade-out suave nos últimos 32 samples para zero clique
    peak = max((abs(v) for v in sig), default=1.0) or 1.0
    scale = 0.891 / peak
    fade = min(32, n // 8)
    pcm = bytearray()
    for i, v in enumerate(sig):
        val = v * scale
        if i >= n - fade:
            val *= (n - i) / float(fade)
        int16_val = max(-32768, min(32767, int(round(val * 32767.0))))
        pcm.extend(struct.pack("<h", int16_val))

    buf = io.BytesIO()
    with wave.open(buf, "wb") as wf:
        wf.setnchannels(1)
        wf.setsampwidth(2)
        wf.setframerate(SAMPLE_RATE)
        wf.writeframes(bytes(pcm))
    return buf.getvalue()
