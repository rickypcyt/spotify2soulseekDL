from __future__ import annotations

import hashlib
import io
import re
import shutil
import subprocess
import sys
import threading
import zipfile
from pathlib import Path

import requests

from backend.paths import app_root, exe_dir, is_frozen


class AudioConversionError(RuntimeError):
    """Raised when an audio conversion cannot be completed."""


# ffmpeg no va en el exe: se descarga la primera vez que hace falta (YouTube,
# SoundCloud o convertir a FLAC). Se toma el binario del wheel oficial de
# imageio-ffmpeg en PyPI (un único ffmpeg.exe estático) y se verifica su SHA-256.
FFMPEG_PYPI_JSON = "https://pypi.org/pypi/imageio-ffmpeg/json"
_download_lock = threading.Lock()


def tools_dir() -> Path:
    """Herramientas descargadas: junto al exe, o vendor/ en desarrollo."""
    return exe_dir() if is_frozen() else app_root() / "vendor" / "tools"


def _download_ffmpeg() -> str | None:
    if sys.platform != "win32":
        return None
    target = tools_dir() / "ffmpeg.exe"
    with _download_lock:
        if target.is_file():
            return str(target)
        print("[ffmpeg] Descargando ffmpeg (solo la primera vez)...")
        try:
            meta = requests.get(FFMPEG_PYPI_JSON, timeout=30).json()
            wheel = next(u for u in meta["urls"] if u["filename"].endswith("-win_amd64.whl"))
            response = requests.get(wheel["url"], timeout=600)
            response.raise_for_status()
            if hashlib.sha256(response.content).hexdigest() != wheel["digests"]["sha256"]:
                print("[ffmpeg] La descarga no coincide con el hash publicado; se descarta.")
                return None
            with zipfile.ZipFile(io.BytesIO(response.content)) as archive:
                member = next(n for n in archive.namelist() if re.search(r"/binaries/ffmpeg[^/]*\.exe$", n))
                target.parent.mkdir(parents=True, exist_ok=True)
                partial = target.with_suffix(".part")
                partial.write_bytes(archive.read(member))
                partial.replace(target)
        except (OSError, ValueError, KeyError, StopIteration, zipfile.BadZipFile, requests.RequestException) as exc:
            print(f"[ffmpeg] No se pudo descargar ffmpeg: {exc}")
            return None
        print(f"[ffmpeg] Listo: {target}")
        return str(target)


def _ffmpeg_executable() -> str:
    executable = shutil.which("ffmpeg")
    if executable:
        return executable
    local = tools_dir() / "ffmpeg.exe"
    if local.is_file():
        return str(local)
    if not is_frozen():
        try:  # desarrollo: imageio-ffmpeg instalado en el venv
            from imageio_ffmpeg import get_ffmpeg_exe

            return get_ffmpeg_exe()
        except (ImportError, RuntimeError):
            pass
    downloaded = _download_ffmpeg()
    if downloaded:
        return downloaded
    raise AudioConversionError(
        "No se encontró ffmpeg y no se pudo descargar automáticamente. Revisa tu conexión e inténtalo de nuevo."
    )


def ffmpeg_executable() -> str:
    """Ruta de ffmpeg (lo descarga la primera vez si hace falta)."""
    return _ffmpeg_executable()


def convert_to_flac(source: str | Path) -> Path:
    source_path = Path(source)
    if source_path.suffix.lower() not in {".m4a", ".mp4"}:
        raise AudioConversionError("Solo se pueden convertir archivos M4A o MP4.")
    if not source_path.is_file():
        raise AudioConversionError("El archivo de origen no existe.")

    destination = source_path.with_suffix(".flac")
    if destination.exists():
        raise AudioConversionError(f"Ya existe el archivo FLAC: {destination.name}")

    temporary = destination.with_name(f"{destination.stem}.part.flac")
    command = [
        _ffmpeg_executable(),
        "-hide_banner",
        "-loglevel",
        "error",
        "-i",
        str(source_path),
        "-map_metadata",
        "0",
        "-map",
        "0:a:0",
        "-map",
        "0:v?",
        "-c:a",
        "flac",
        "-c:v",
        "copy",
        "-y",
        str(temporary),
    ]
    try:
        result = subprocess.run(command, capture_output=True, text=True, timeout=1800, check=False)
    except subprocess.TimeoutExpired as exc:
        temporary.unlink(missing_ok=True)
        raise AudioConversionError("La conversión tardó demasiado.") from exc
    if result.returncode != 0:
        temporary.unlink(missing_ok=True)
        raise AudioConversionError(result.stderr.strip() or "ffmpeg no pudo convertir el archivo.")

    temporary.replace(destination)
    return destination


_THUMBNAIL_SUFFIXES = (".jpg", ".jpeg", ".png", ".webp")


def _sidecar_thumbnail(source: Path) -> Path | None:
    """Miniatura que yt-dlp deja junto al audio (--write-thumbnail)."""
    for suffix in _THUMBNAIL_SUFFIXES:
        candidate = source.with_suffix(suffix)
        if candidate.is_file():
            return candidate
    return None


def convert_to_dj_aiff(source: str | Path) -> Path:
    """Convierte una descarga (Opus, AAC, MP3, WAV…) a AIFF 16 bits / 44,1 kHz para
    mixers y CDJ: remuestreo soxr con dither, metadatos y portada en ID3.

    Borra el original y su miniatura al terminar; devuelve la ruta del .aiff."""
    source_path = Path(source)
    if not source_path.is_file():
        raise AudioConversionError("El archivo de origen no existe.")
    if source_path.suffix.lower() in {".aiff", ".aif"}:
        return source_path

    destination = source_path.with_suffix(".aiff")
    temporary = destination.with_name(f"{destination.stem}.part.aiff")
    thumbnail = _sidecar_thumbnail(source_path)

    def build(resampler: str) -> list[str]:
        command = [_ffmpeg_executable(), "-hide_banner", "-loglevel", "error", "-i", str(source_path)]
        if thumbnail:
            command.extend(["-i", str(thumbnail)])
        command.extend([
            "-map", "0:a:0",
            # Metadatos: globales (M4A/MP3) y del stream de audio (Opus/Ogg los guarda ahí).
            "-map_metadata", "0",
            "-map_metadata:g", "0:s:a:0",
        ])
        if thumbnail:
            command.extend(["-map", "1:v:0", "-c:v", "mjpeg", "-disposition:v", "attached_pic"])
        command.extend([
            "-af", f"aresample={resampler}osf=s16:dither_method=triangular",
            "-ar", "44100",
            "-c:a", "pcm_s16be",
            "-write_id3v2", "1",
            "-id3v2_version", "3",
            "-y", str(temporary),
        ])
        return command

    result = None
    # soxr da el mejor remuestreo; si este ffmpeg no lo trae, el resampler por defecto.
    for resampler in ("resampler=soxr:precision=28:", ""):
        try:
            result = subprocess.run(build(resampler), capture_output=True, text=True, timeout=1800, check=False)
        except subprocess.TimeoutExpired as exc:
            temporary.unlink(missing_ok=True)
            raise AudioConversionError("La conversión a AIFF tardó demasiado.") from exc
        if result.returncode == 0:
            break
        temporary.unlink(missing_ok=True)
    if result is None or result.returncode != 0:
        raise AudioConversionError((result.stderr.strip() if result else "") or "ffmpeg no pudo convertir a AIFF.")

    temporary.replace(destination)
    source_path.unlink(missing_ok=True)
    if thumbnail:
        thumbnail.unlink(missing_ok=True)
    return destination


# Formatos que Chromium/WebView2 no sabe reproducir en <audio>. Para escucharlos
# (preview o biblioteca) se sirve una copia FLAC; el archivo original no se toca.
BROWSER_UNPLAYABLE = {".aiff", ".aif", ".aifc", ".wma", ".ape", ".wv"}
_PLAYBACK_CACHE_MAX_FILES = 30
# Un candado por archivo: varias peticiones Range de la misma canción esperan a una
# sola conversión, pero convertir una canción no bloquea a las demás.
_playback_locks: dict[str, threading.Lock] = {}
_playback_locks_guard = threading.Lock()


def _playback_cache_dir() -> Path:
    from backend.paths import data_dir

    directory = data_dir() / "playback_cache"
    directory.mkdir(parents=True, exist_ok=True)
    return directory


def _prune_playback_cache(directory: Path, keep: Path) -> None:
    files = sorted(directory.glob("*.flac"), key=lambda p: p.stat().st_mtime, reverse=True)
    for old in files[_PLAYBACK_CACHE_MAX_FILES:]:
        if old != keep:
            old.unlink(missing_ok=True)


def playable_path(source: str | Path) -> Path:
    """Ruta que el navegador puede reproducir: el propio archivo, o una copia FLAC en caché."""
    source_path = Path(source)
    if source_path.suffix.lower() not in BROWSER_UNPLAYABLE:
        return source_path
    stat = source_path.stat()
    key = hashlib.sha1(f"{source_path.resolve()}|{stat.st_size}|{stat.st_mtime_ns}".encode("utf-8")).hexdigest()
    directory = _playback_cache_dir()
    destination = directory / f"{key}.flac"
    with _playback_locks_guard:
        lock = _playback_locks.setdefault(key, threading.Lock())
    with lock:
        if destination.is_file():
            destination.touch()
            return destination
        temporary = directory / f"{key}.part.flac"
        command = [
            _ffmpeg_executable(),
            "-hide_banner", "-loglevel", "error",
            "-i", str(source_path),
            "-map", "0:a:0",
            "-c:a", "flac",
            "-y", str(temporary),
        ]
        try:
            result = subprocess.run(command, capture_output=True, text=True, timeout=600, check=False)
        except subprocess.TimeoutExpired as exc:
            temporary.unlink(missing_ok=True)
            raise AudioConversionError("La conversión para reproducir tardó demasiado.") from exc
        if result.returncode != 0:
            temporary.unlink(missing_ok=True)
            raise AudioConversionError(result.stderr.strip() or "ffmpeg no pudo preparar el audio.")
        temporary.replace(destination)
        _prune_playback_cache(directory, destination)
        return destination
