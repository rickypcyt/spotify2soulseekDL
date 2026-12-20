"""Descargas de SoundCloud (temas sueltos y listas/sets) con yt-dlp."""

from __future__ import annotations

import re
import subprocess
import threading
import time
from pathlib import Path

from backend.audio_conversion import AudioConversionError, convert_to_dj_aiff
from backend.youtube_service import (
    PROGRESS_OPTIONS,
    ProgressCallback,
    YouTubeServiceError,
    _download_error,
    _ffmpeg_location,
    _find_ytdlp,
    _update_ytdlp,
    ensure_ytdlp,
    run_ytdlp_streaming,
    ytdlp_flat_search,
)


class SoundCloudServiceError(RuntimeError):
    """Raised when a SoundCloud URL cannot be downloaded."""


def _is_soundcloud_url(url: str) -> bool:
    return bool(re.match(r"^https?://(www\.)?soundcloud\.com/", url, re.IGNORECASE))


_SHORT_HOSTS = ("on.soundcloud.com", "m.soundcloud.com", "soundcloud.app.goo.gl")


def _resolve_short_url(url: str) -> str:
    """Los links compartidos (on.soundcloud.com/xxx) redirigen a la URL real."""
    url = url.strip()
    host = re.match(r"^https?://([^/]+)/", url + "/", re.IGNORECASE)
    if not host or host.group(1).lower() not in _SHORT_HOSTS:
        return url
    import requests

    try:
        response = requests.get(url, allow_redirects=True, timeout=15, headers={"User-Agent": "Mozilla/5.0"})
        final = response.url.split("?")[0]
        if _is_soundcloud_url(final) and "on.soundcloud.com" not in final:
            return final
    except requests.RequestException:
        pass
    return url


def _is_set_url(url: str) -> bool:
    return "/sets/" in url.lower()


def build_command(ytdlp: str, url: str, output_dir: Path, ffmpeg: str | None) -> list[str]:
    """Comando de yt-dlp. Un set se guarda en una subcarpeta con el nombre de la lista."""
    if _is_set_url(url):
        template = str(output_dir / "%(playlist_title)s" / "%(playlist_index)02d - %(title)s.%(ext)s")
        playlist_flag = "--yes-playlist"
    else:
        template = str(output_dir / "%(title)s.%(ext)s")
        playlist_flag = "--no-playlist"
    command = [ytdlp, "--no-update"]
    if ffmpeg:
        command.extend(["--ffmpeg-location", ffmpeg])
    command.extend([
        # Mejor audio disponible; si el artista habilitó la descarga, el archivo original.
        "-f",
        "bestaudio/best",
        playlist_flag,
        *PROGRESS_OPTIONS,
        "--ignore-errors" if _is_set_url(url) else "--abort-on-error",
        "-x",
        "--embed-metadata",
        "--write-thumbnail",
        "--convert-thumbnails",
        "jpg",
        "--print",
        "after_move:filepath",
        "-o",
        template,
        url,
    ])
    return command


_IGNORED_SUFFIXES = {".jpg", ".jpeg", ".png", ".webp", ".part", ".ytdl"}


def _to_aiff(files: list[Path], progress: ProgressCallback | None = None) -> list[Path]:
    """Pasa cada descarga a AIFF 16 bits / 44,1 kHz (mixers y CDJ)."""
    converted = []
    for index, path in enumerate(files):
        if progress is not None:
            progress("convert", index / len(files) if len(files) > 1 else None)
        try:
            converted.append(convert_to_dj_aiff(path))
        except AudioConversionError as exc:
            raise SoundCloudServiceError(f"No se pudo convertir a AIFF {path.name}: {exc}") from exc
    return converted


def _downloaded_files(stdout: str) -> list[Path]:
    files = []
    for line in stdout.splitlines():
        path = Path(line.strip())
        if line.strip() and path.is_file():
            files.append(path)
    return files


def download_soundcloud(
    url: str,
    output_dir: Path,
    progress: ProgressCallback | None = None,
    cancel: threading.Event | None = None,
) -> str:
    """Descarga un tema (devuelve el archivo) o un set (devuelve su carpeta), en AIFF."""
    url = _resolve_short_url(url)
    if not _is_soundcloud_url(url):
        raise SoundCloudServiceError("La URL no parece ser de SoundCloud.")

    output_dir = Path(output_dir)
    output_dir.mkdir(parents=True, exist_ok=True)
    start_time = time.time()
    try:
        ytdlp = ensure_ytdlp()
    except YouTubeServiceError as exc:
        raise SoundCloudServiceError(str(exc)) from exc
    ffmpeg = _ffmpeg_location()
    timeout = 1800 if _is_set_url(url) else 600

    command = build_command(ytdlp, url, output_dir, ffmpeg)
    try:
        result = run_ytdlp_streaming(command, timeout, progress, cancel)
        if result.returncode != 0 and not _downloaded_files(result.stdout) and _update_ytdlp(ytdlp):
            command[0] = _find_ytdlp()
            result = run_ytdlp_streaming(command, timeout, progress, cancel)
    except subprocess.TimeoutExpired as exc:
        raise SoundCloudServiceError("La descarga de SoundCloud tardó demasiado.") from exc

    files = _downloaded_files(result.stdout)
    if not files:
        if result.returncode != 0:
            raise SoundCloudServiceError(_download_error(result))
        files = [
            p for p in output_dir.rglob("*")
            if p.is_file() and p.stat().st_mtime > start_time and p.suffix.lower() not in _IGNORED_SUFFIXES
        ]
        if not files:
            raise SoundCloudServiceError("No se encontró el archivo descargado.")
    files = _to_aiff(files, progress)
    if _is_set_url(url):
        return str(files[0].parent)
    return str(max(files, key=lambda p: p.stat().st_mtime))


def _artwork(entry: dict) -> str | None:
    thumbnails = entry.get("thumbnails") or []
    by_id = {t.get("id"): t.get("url") for t in thumbnails}
    return by_id.get("t300x300") or by_id.get("crop") or (thumbnails[-1].get("url") if thumbnails else None)


def search_soundcloud(query: str, limit: int = 12) -> list[dict]:
    """Busca temas en SoundCloud con ``scsearch`` de yt-dlp."""
    try:
        entries = ytdlp_flat_search("scsearch", query, limit)
    except YouTubeServiceError as exc:
        raise SoundCloudServiceError(str(exc)) from exc
    results = []
    for entry in entries:
        url = entry.get("webpage_url") or entry.get("url")
        if not url or not _is_soundcloud_url(url):
            continue
        results.append({
            "id": str(entry.get("id") or url),
            "title": entry.get("title") or url,
            "channel": entry.get("uploader") or "",
            "duration": entry.get("duration"),
            "views": entry.get("view_count"),
            "thumbnail": _artwork(entry),
            "url": url,
        })
    return results
