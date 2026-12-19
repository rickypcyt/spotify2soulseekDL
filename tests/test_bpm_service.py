import numpy as np
import pytest

from backend import bpm_service
from backend.bpm_service import fold_bpm, normalize_range, onset_envelope, tempo_from_envelope, tidy_bpm

SR = bpm_service._SR


def _drum_loop(bpm: float, seconds: float = 60.0, pattern: str = "four", seed: int = 0) -> np.ndarray:
    """Bombo, caja y charles sintéticos con un poco de ruido de fondo."""
    rng = np.random.default_rng(seed)
    n = int(seconds * SR)
    out = rng.normal(0, 0.02, n)
    beat = 60.0 / bpm
    t = np.arange(int(0.15 * SR)) / SR
    kick = np.sin(2 * np.pi * (50 + 80 * np.exp(-t * 30)) * t) * np.exp(-t * 18)
    snare = rng.normal(0, 1, t.size) * np.exp(-t * 25) * 0.6
    hat = rng.normal(0, 1, t.size) * np.exp(-t * 80) * 0.25

    def place(sound, time):
        start = int(time * SR)
        if start >= n:
            return
        end = min(n, start + sound.size)
        out[start:end] += sound[: end - start]

    beats = int(seconds / beat)
    for i in range(beats):
        time = i * beat
        if pattern == "four":  # house/techno: bombo en cada tiempo, charles a contratiempo
            place(kick, time)
            place(hat, time + beat / 2)
            if i % 2 == 1:
                place(snare, time)
        elif pattern == "breakbeat":  # dnb: bombo en 1 y 3½, caja en 2 y 4 (de un compás de 4)
            step = i % 4
            if step == 0:
                place(kick, time)
            if step == 2:
                place(kick, time + beat / 2)
            if step in (1, 3):
                place(snare, time)
            place(hat, time)
            place(hat, time + beat / 2)
        elif pattern == "hiphop":  # bombo en 1 y 3, caja en 2 y 4, charles en corcheas
            if i % 2 == 0:
                place(kick, time)
            else:
                place(snare, time)
            place(hat, time)
            place(hat, time + beat / 2)
    return out


@pytest.mark.parametrize(
    ("bpm", "pattern", "bpm_range"),
    [
        (124.0, "four", (70, 180)),
        (128.0, "four", (70, 180)),
        (122.5, "four", (70, 180)),
        (140.0, "four", (70, 180)),
        (90.0, "hiphop", (70, 180)),
        (174.0, "breakbeat", (100, 200)),
    ],
)
def test_tempo_from_synthetic_loops(bpm, pattern, bpm_range):
    envelope = onset_envelope(_drum_loop(bpm, pattern=pattern))
    found = tidy_bpm(tempo_from_envelope(envelope, *bpm_range))
    assert found == pytest.approx(bpm, abs=0.3)


def test_fold_bpm_moves_by_octaves_only_when_needed():
    assert fold_bpm(87.0, 100, 200) == 174.0
    assert fold_bpm(87.0, 70, 180) == 87.0
    assert fold_bpm(248.0, 70, 180) == 124.0
    assert fold_bpm(62.0, 70, 180) == 124.0


def test_tidy_bpm_snaps_near_integers():
    assert tidy_bpm(123.9) == 124.0
    assert tidy_bpm(122.5) == 122.5


def test_normalize_range_rejects_narrow_or_invalid_ranges():
    assert normalize_range(160, 180) == bpm_service.DEFAULT_BPM_RANGE
    assert normalize_range("x", 10) == bpm_service.DEFAULT_BPM_RANGE
    assert normalize_range(60, 120) == (60.0, 120.0)


def test_deezer_ignores_invalid_isrc(monkeypatch):
    called = []
    monkeypatch.setattr(bpm_service.requests, "get", lambda *a, **k: called.append(a))
    assert bpm_service.deezer_bpm("not an isrc/../x") is None
    assert called == []


def test_find_bpm_prefers_deezer_and_folds(monkeypatch):
    monkeypatch.setattr(bpm_service, "deezer_bpm", lambda isrc: 87.0)
    monkeypatch.setattr(bpm_service, "analyze_bpm", lambda *a: pytest.fail("no debería analizar"))
    assert bpm_service.find_bpm("x.mp3", "USRC17607839", (100, 200)) == {"bpm": 174.0, "source": "deezer"}


def test_find_bpm_falls_back_to_analysis(monkeypatch):
    monkeypatch.setattr(bpm_service, "deezer_bpm", lambda isrc: None)
    monkeypatch.setattr(bpm_service, "analyze_bpm", lambda path, lo, hi: 127.96)
    assert bpm_service.find_bpm("x.mp3", "USRC17607839") == {"bpm": 128.0, "source": "analysis"}
