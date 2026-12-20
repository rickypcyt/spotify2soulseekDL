"""Datos técnicos (duración, bitrate, frecuencia, bits, canales) y tags principales
(BPM, álbum, año, género…) de un archivo de audio, con caché por (ruta, tamaño, mtime).

Leer las cabeceras es barato, pero diagnostics se pide cada pocos segundos: sin caché
la biblioteca entera se reanalizaría en cada sondeo.
"""

from __future__ import annotations

import os
import threading

from mutagen import File as MutagenFile

from backend.audio_tags import _number_field, bpm_from_audio, tag_field

_cache: dict[tuple[str, int, float], dict[str, float | int | str | None]] = {}
_lock = threading.Lock()
_EMPTY: dict[str, float | int | str | None] = {
    "duration": None,
    "bitrate": None,
    "bpm": None,
    "sample_rate": None,
    "bits_per_sample": None,
    "channels": None,
    "codec": None,
    "album": None,
    "album_artist": None,
    "year": None,
    "genre": None,
    "track_number": None,
    "disc_number": None,
    "label": None,
    "isrc": None,
}


def _int_or_none(value) -> int | None:
    try:
        number = int(value or 0)
    except (TypeError, ValueError):
        return None
    return number or None


def _text(audio, *names: str) -> str | None:
    try:
        return tag_field(audio, *names) or None
    except Exception:
        return None


def _details(audio, info) -> dict[str, int | str | None]:
    """Lo que no es duración/bitrate: formato técnico y tags útiles para la ficha."""
    date = _text(audio, "TDRC", "TYER", "DATE", "date", "YEAR", "©day")
    codec = getattr(info, "codec_description", None) or getattr(info, "codec", None)
    try:
        track = _number_field(audio, "TRCK", "TRACKNUMBER", "tracknumber", "trkn") or None
        disc = _number_field(audio, "TPOS", "DISCNUMBER", "discnumber", "disk") or None
    except Exception:
        track = disc = None
    return {
        "sample_rate": _int_or_none(getattr(info, "sample_rate", None)),
        "bits_per_sample": _int_or_none(getattr(info, "bits_per_sample", None)),
        "channels": _int_or_none(getattr(info, "channels", None)),
        "codec": str(codec) if codec else None,
        "album": _text(audio, "TALB", "ALBUM", "album", "©alb"),
        "album_artist": _text(audio, "TPE2", "ALBUMARTIST", "albumartist", "aART"),
        "year": date[:4] if date and date[:4].isdigit() else date,
        "genre": _text(audio, "TCON", "GENRE", "genre", "©gen"),
        "track_number": track,
        "disc_number": disc,
        "label": _text(audio, "TPUB", "LABEL", "label", "ORGANIZATION", "organization"),
        "isrc": _text(audio, "TSRC", "ISRC", "isrc", "----:com.apple.iTunes:ISRC"),
    }


def audio_info(path: str) -> dict[str, float | int | str | None]:
    try:
        stat = os.stat(path)
    except OSError:
        return dict(_EMPTY)
    key = (path, stat.st_size, stat.st_mtime)
    with _lock:
        cached = _cache.get(key)
    if cached is not None:
        return dict(cached)
    result = dict(_EMPTY)
    try:
        audio = MutagenFile(path)
        info = getattr(audio, "info", None)
        duration = float(getattr(info, "length", 0) or 0)
        if duration > 0:
            bitrate = getattr(info, "bitrate", None) or int(stat.st_size * 8 / duration)
            result = {
                **_details(audio, info),
                "duration": round(duration, 2),
                "bitrate": int(bitrate),
                "bpm": bpm_from_audio(audio),
            }
    except Exception:
        pass
    with _lock:
        _cache[key] = result
    return dict(result)
