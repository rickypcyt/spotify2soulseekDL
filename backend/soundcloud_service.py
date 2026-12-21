"""Descargas de SoundCloud (temas sueltos y listas/sets) con yt-dlp."""

from __future__ import annotations

import re
import subprocess
from concurrent.futures import ThreadPoolExecutor
from urllib.parse import urlsplit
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


# Páginas de un perfil que son listas de temas (soundcloud.com/<usuario>/<página>).
_PROFILE_PAGES = {"tracks", "albums", "sets", "reposts", "likes", "spotlight", "popular-tracks"}


def is_collection_url(url: str) -> bool:
    """True si el enlace es una lista de temas: un set/álbum, un perfil o una de
    sus páginas (tracks, likes…), una emisora o los relacionados de un tema.
    Solo mira la ruta: «tema?in=usuario/sets/x» sigue siendo un tema suelto."""
    path = urlsplit(url.strip()).path
    parts = [part for part in path.split("/") if part]
    if not parts:
        return False
    if parts[0].lower() == "stations" or len(parts) == 1:
        return True
    second = parts[1].lower()
    if second in _PROFILE_PAGES:
        return True
    return len(parts) >= 3 and parts[2].lower() in ("albums", "sets", "recommended")


def build_command(ytdlp: str, url: str, output_dir: Path, ffmpeg: str | None) -> list[str]:
    """Comando de yt-dlp. Una lista se guarda en una subcarpeta con su nombre."""
    if is_collection_url(url):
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
        "--ignore-errors" if is_collection_url(url) else "--abort-on-error",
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
    """Descarga un tema (devuelve el archivo) o una lista (devuelve su carpeta), en AIFF."""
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
    # Una lista puede tener cientos de temas: el límite solo corta descargas colgadas.
    timeout = 4 * 3600 if is_collection_url(url) else 600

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
    if is_collection_url(url):
        return str(files[0].parent)
    return str(max(files, key=lambda p: p.stat().st_mtime))


def _artwork(entry: dict) -> str | None:
    thumbnails = entry.get("thumbnails") or []
    by_id = {t.get("id"): t.get("url") for t in thumbnails}
    return by_id.get("t300x300") or by_id.get("crop") or (thumbnails[-1].get("url") if thumbnails else None)


def search_soundcloud(query: str, limit: int = 12, playlist_limit: int = 6) -> list[dict]:
    """Busca temas y playlists. Si falla la de playlists, quedan los temas."""
    with ThreadPoolExecutor(max_workers=2) as pool:
        playlists = pool.submit(_safe_playlist_search, query, playlist_limit)
        tracks = search_soundcloud_tracks(query, limit)
        return tracks + playlists.result()


def search_soundcloud_tracks(query: str, limit: int = 12) -> list[dict]:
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
            "kind": "track",
        })
    return results


# yt-dlp solo busca temas («scsearch»): las playlists se buscan en la API web de
# SoundCloud con el client_id público que usa su propia página, como hace yt-dlp.
_API_V2 = "https://api-v2.soundcloud.com/"
_HEADERS = {"User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko)"}
_client_id: str | None = None
_client_id_lock = threading.Lock()


def _fetch_client_id() -> str:
    import requests

    page = requests.get("https://soundcloud.com/", headers=_HEADERS, timeout=15).text
    for src in reversed(re.findall(r'<script[^>]+src="([^"]+)"', page)):
        try:
            script = requests.get(src, headers=_HEADERS, timeout=15).text
        except requests.RequestException:
            continue
        match = re.search(r'client_id\s*:\s*"([0-9a-zA-Z]{32})"', script)
        if match:
            return match.group(1)
    raise SoundCloudServiceError("No se pudo obtener el client_id de SoundCloud.")


def _api_get(endpoint: str, params: dict) -> dict:
    import requests

    global _client_id
    for attempt in range(2):
        with _client_id_lock:
            if not _client_id:
                _client_id = _fetch_client_id()
            client_id = _client_id
        response = requests.get(
            _API_V2 + endpoint, params={**params, "client_id": client_id}, headers=_HEADERS, timeout=15
        )
        if response.status_code in (401, 403) and attempt == 0:
            with _client_id_lock:
                _client_id = None  # caducó: se vuelve a sacar de la web
            continue
        response.raise_for_status()
        return response.json()
    raise SoundCloudServiceError("SoundCloud rechazó la búsqueda.")


def _artwork_300(url: str | None) -> str | None:
    return url.replace("-large.", "-t300x300.") if url else None


def search_soundcloud_playlists(query: str, limit: int = 6) -> list[dict]:
    """Playlists y álbumes públicos que coinciden con la búsqueda."""
    query = query.strip()
    if not query:
        return []
    data = _api_get("search/playlists", {"q": query, "limit": max(1, min(int(limit), 30))})
    results = []
    for item in data.get("collection") or []:
        url = item.get("permalink_url")
        if not url or not item.get("track_count"):
            continue
        user = item.get("user") or {}
        results.append({
            "id": str(item.get("id") or url),
            "title": item.get("title") or url,
            "channel": user.get("username") or "",
            "duration": (item.get("duration") or 0) / 1000 or None,
            "views": None,
            "thumbnail": _artwork_300(item.get("artwork_url") or user.get("avatar_url")),
            "url": url,
            "kind": "album" if item.get("is_album") else "playlist",
            "track_count": item.get("track_count"),
        })
    return results


def _safe_playlist_search(query: str, limit: int) -> list[dict]:
    try:
        return search_soundcloud_playlists(query, limit)
    except Exception:  # noqa: BLE001 — sin playlists, la búsqueda de temas sigue valiendo
        return []
