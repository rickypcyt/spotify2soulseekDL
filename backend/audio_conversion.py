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
