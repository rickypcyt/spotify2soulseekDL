"""BPM de una canción: primero Deezer (por ISRC) y, si no lo tiene, análisis del audio.

Spotify dejó de dar el tempo a las apps nuevas (audio-features, nov. 2024). Deezer lo
da gratis y sin clave para muchas pistas, buscando por ISRC (la misma grabación).
Para el resto se analiza el archivo: ffmpeg lo decodifica a mono con poca resolución
y numpy saca la envolvente de ataques (spectral flux) y su autocorrelación.

Todo resultado se pliega (×2 / ÷2) al rango de BPM configurado: los algoritmos y las
bases de datos confunden a menudo el tempo con su mitad o su doble (87 frente a 174).
"""

from __future__ import annotations

import math
import re
import subprocess
import sys
from typing import Any

import requests

from backend.audio_conversion import ffmpeg_executable
from backend.audio_info import audio_info

DEFAULT_BPM_RANGE = (70.0, 180.0)

_ISRC_RE = re.compile(r"^[A-Z]{2}[A-Z0-9]{3}\d{7}$")
_DEEZER_ISRC_URL = "https://api.deezer.com/track/isrc:{isrc}"

# Análisis: 11 025 Hz bastan para bombos, cajas y charles; ventana de 46 ms y salto de
# 5,8 ms (≈172 envolventes por segundo) para que el tempo salga con décimas.
_SR = 11025
_N_FFT = 512
_HOP = 64
_FPS = _SR / _HOP
_MAX_SECONDS = 120.0
_BANDS = 12


class BpmError(RuntimeError):
    """No se pudo obtener el BPM."""


# ---- utilidades ------------------------------------------------------------------
def normalize_range(low: Any, high: Any) -> tuple[float, float]:
    """Rango válido (mínimo 30, máximo 300, al menos una octava de ancho)."""
    try:
        lo, hi = float(low), float(high)
    except (TypeError, ValueError):
        return DEFAULT_BPM_RANGE
    lo, hi = max(30.0, lo), min(300.0, hi)
    if hi < lo * 2 - 1e-6:  # menos de una octava: habría tempos sin representante
        return DEFAULT_BPM_RANGE
    return lo, hi


def fold_bpm(bpm: float, low: float, high: float) -> float:
    """Lleva el tempo al rango multiplicando o dividiendo por 2 (lo mínimo posible)."""
    if bpm <= 0:
        return bpm
    if low <= bpm <= high:
        return bpm
    candidates = [bpm * 2.0**k for k in range(-4, 5)]
    inside = [c for c in candidates if low <= c <= high]
    if inside:
        return min(inside, key=lambda c: abs(math.log2(c / bpm)))
    return min(candidates, key=lambda c: min(abs(math.log2(c / low)), abs(math.log2(c / high))))


def tidy_bpm(bpm: float) -> float:
    """Una décima; casi entero (±0,15) se redondea, que es lo habitual en música de club."""
    nearest = round(bpm)
    if abs(bpm - nearest) <= 0.15:
        return float(nearest)
    return round(bpm, 1)


# ---- Deezer --------------------------------------------------------------------------
def deezer_bpm(isrc: str, timeout: float = 10.0) -> float | None:
    """BPM que Deezer tiene para un ISRC, o None si no lo tiene (Deezer da 0 a muchas)."""
    isrc = (isrc or "").strip().upper().replace("-", "")
    if not _ISRC_RE.match(isrc):
        return None
    try:
        response = requests.get(_DEEZER_ISRC_URL.format(isrc=isrc), timeout=timeout)
        response.raise_for_status()
        data = response.json()
    except (requests.RequestException, ValueError):
        return None
    if not isinstance(data, dict) or data.get("error"):
        return None
    try:
        bpm = float(data.get("bpm") or 0)
    except (TypeError, ValueError):
        return None
    return bpm if 30 <= bpm <= 300 else None


# ---- análisis del audio --------------------------------------------------------------
def _decode(path: str, start: float, seconds: float):
    import numpy as np

    command = [
        ffmpeg_executable(),
        "-hide_banner", "-loglevel", "error", "-nostdin",
        "-ss", f"{start:.2f}", "-t", f"{seconds:.2f}",
        "-i", path,
        "-vn", "-ac", "1", "-ar", str(_SR), "-f", "f32le", "-",
    ]
    flags = subprocess.CREATE_NO_WINDOW if sys.platform == "win32" else 0
    try:
        result = subprocess.run(command, capture_output=True, timeout=180, check=False, creationflags=flags)
    except subprocess.TimeoutExpired as exc:
        raise BpmError("El análisis del audio tardó demasiado.") from exc
    if result.returncode != 0:
        detail = result.stderr.decode("utf-8", "replace").strip()
        raise BpmError(detail or "ffmpeg no pudo leer el archivo.")
    return np.frombuffer(result.stdout, dtype="<f4").astype(np.float64)


def onset_envelope(samples):
    """Spectral flux: cuánto sube la energía en cada banda de un instante al siguiente."""
    import numpy as np
    from numpy.lib.stride_tricks import sliding_window_view

    if samples.size < _N_FFT * 4:
        raise BpmError("El audio es demasiado corto para calcular el BPM.")
    window = np.hanning(_N_FFT)
    frames = sliding_window_view(samples, _N_FFT)[::_HOP]
    # Bandas logarítmicas (como el oído): así el bombo, que ocupa pocas frecuencias,
    # pesa lo mismo que charles y platos, que ocupan casi todo el espectro.
    freqs = np.fft.rfftfreq(_N_FFT, 1.0 / _SR)
    edges = np.geomspace(30.0, _SR / 2, _BANDS + 1)
    band_of = np.digitize(freqs, edges) - 1
    valid = (band_of >= 0) & (band_of < _BANDS)
    membership = np.zeros((freqs.size, _BANDS))
    membership[np.flatnonzero(valid), band_of[valid]] = 1.0
    membership /= np.maximum(membership.sum(axis=0), 1.0)
    bands = []
    for chunk in range(0, len(frames), 4096):  # por trozos: no reservar cientos de MB
        power = np.abs(np.fft.rfft(frames[chunk:chunk + 4096] * window, axis=1)) ** 2
        bands.append(power @ membership)
    energy = np.log1p(1000.0 * np.vstack(bands))
    flux = np.maximum(0.0, np.diff(energy, axis=0)).sum(axis=1)
    # Quita la tendencia lenta (subidas, breaks) y deja solo los golpes.
    width = max(1, int(_FPS * 0.25))
    trend = np.convolve(flux, np.ones(width) / width, mode="same")
    envelope = np.maximum(0.0, flux - trend)
    peak = envelope.max()
    if peak <= 0:
        raise BpmError("No se detectan golpes en el audio (¿silencio?).")
    return envelope / peak


def tempo_from_envelope(envelope, low: float, high: float, fps: float = _FPS) -> float:
    """Tempo más probable dentro de [low, high] según la autocorrelación de la envolvente."""
    import numpy as np

    n = envelope.size
    centered = envelope - envelope.mean()
    spectrum = np.fft.rfft(centered, 2 * n)
    acf = np.fft.irfft(spectrum * np.conj(spectrum))[:n]
    acf /= np.arange(n, 0, -1)  # sin sesgo: los retardos largos suman menos términos
    if acf[0] <= 0:
        raise BpmError("No se pudo calcular el BPM de este audio.")
    acf /= acf[0]
    lags = np.arange(n)

    def comb(bpms, multiples):
        lag = 60.0 * fps / bpms
        total = np.zeros_like(bpms)
        for k in multiples:
            total += np.interp(k * lag, lags, acf, right=0.0)
        return total

    # 1) Tempo aproximado: peine con 4 pulsos, con una leve preferencia por el centro
    #    del rango para decidir entre un tempo y su mitad cuando ambos caben.
    coarse = np.arange(low, high + 0.05, 0.1)
    center = math.sqrt(low * high)
    prior = np.exp(-0.5 * (np.log2(coarse / center) / 0.5) ** 2)
    best = float(coarse[np.argmax(comb(coarse, (1, 2, 3, 4)) * prior)])

    # 2) Afinado: pulsos lejanos (hasta 16 tiempos) para ganar precisión.
    max_k = max(4, min(16, int((n / fps) * best / 60.0 / 2)))
    fine = np.arange(best * 0.97, best * 1.03, 0.01)
    fine = fine[(fine >= low - 0.5) & (fine <= high + 0.5)]
    if fine.size:
        best = float(fine[np.argmax(comb(fine, range(4, max_k + 1)))])
    return best


def analyze_bpm(path: str, low: float, high: float) -> float:
    """Calcula el BPM escuchando el archivo (unos 2 minutos del centro de la canción)."""
    duration = float(audio_info(path).get("duration") or 0)
    if duration > _MAX_SECONDS + 20:
        start = min(duration * 0.2, duration - _MAX_SECONDS)
    else:
        start = 0.0
    seconds = min(_MAX_SECONDS, duration - start) if duration else _MAX_SECONDS
    samples = _decode(path, start, seconds)
    return tempo_from_envelope(onset_envelope(samples), low, high)


# ---- todo junto --------------------------------------------------------------------
def find_bpm(path: str, isrc: str = "", bpm_range: tuple[float, float] = DEFAULT_BPM_RANGE) -> dict[str, Any]:
    """{"bpm": 124.0, "source": "deezer" | "analysis"} o BpmError."""
    low, high = normalize_range(*bpm_range)
    from_deezer = deezer_bpm(isrc) if isrc else None
    if from_deezer:
        return {"bpm": tidy_bpm(fold_bpm(from_deezer, low, high)), "source": "deezer"}
    try:
        bpm = analyze_bpm(path, low, high)
    except ImportError as exc:
        raise BpmError("Falta numpy para analizar el audio.") from exc
    return {"bpm": tidy_bpm(fold_bpm(bpm, low, high)), "source": "analysis"}
