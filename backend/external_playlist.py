"""Playlists de YouTube y sets de SoundCloud como lista de canciones.

Solo se leen los datos (no se descarga nada): el resultado tiene el mismo formato
que una playlist de Spotify más ``source`` y ``source_url``, el enlace de cada tema,
para poder buscarlo en Soulseek o bajarlo directamente con yt-dlp.
"""

from __future__ import annotations

import json
import re
import subprocess
from urllib.parse import parse_qs, urlsplit

import requests

from backend.soundcloud_service import (
    SoundCloudServiceError,
    _api_get,
    _artwork_300,
    _resolve_short_url,
)
from backend.youtube_service import YouTubeServiceError, ensure_ytdlp

MAX_TRACKS = 1000
_SOUNDCLOUD_BATCH = 50
_YOUTUBE_HOSTS = {"youtube.com", "www.youtube.com", "m.youtube.com", "music.youtube.com", "youtu.be"}
_SOUNDCLOUD_HOSTS = {"soundcloud.com", "www.soundcloud.com", "m.soundcloud.com"}
_SOUNDCLOUD_SHORT_HOSTS = {"on.soundcloud.com", "soundcloud.app.goo.gl"}


class ExternalPlaylistError(RuntimeError):
    """La playlist no se pudo leer."""


def playlist_source(url: str) -> str | None:
    """«youtube» o «soundcloud» si el enlace puede ser una playlist; si no, None."""
    try:
        parts = urlsplit(url.strip())
        host = (parts.hostname or "").lower()
    except ValueError:
        return None
    if parts.scheme not in ("http", "https"):
        return None
    if host in _YOUTUBE_HOSTS and parse_qs(parts.query).get("list"):
        return "youtube"
    if host in _SOUNDCLOUD_SHORT_HOSTS:
        return "soundcloud"  # hasta resolverlo no se sabe si es un set o un tema
    path = [part for part in parts.path.split("/") if part]
    if host in _SOUNDCLOUD_HOSTS and len(path) >= 3 and path[1].lower() == "sets":
        return "soundcloud"
    return None


def load_external_playlist(url: str) -> dict:
    """Devuelve ``{"name", "tracks", "source"}``."""
    source = playlist_source(url)
    if source == "youtube":
        name, tracks = _load_youtube(url)
    elif source == "soundcloud":
        name, tracks = _load_soundcloud(url)
    else:
        raise ExternalPlaylistError("El enlace no es una playlist de YouTube ni de SoundCloud.")
    if not tracks:
        raise ExternalPlaylistError("La playlist está vacía o es privada.")
    return {"name": name, "tracks": tracks, "source": source}


# ---- títulos ------------------------------------------------------------------
# «(Official Video)», «[Official Music Video 4K]», «(Lyrics)»… estorban al buscar.
# Lo que identifica la versión («(Extended Mix)», «(Live)», «(X Remix)») se conserva.
_NOISE = re.compile(
    r"\s*[(\[]\s*(?:the\s+)?(?:official|oficial|video|videoclip|audio|lyrics?|letra|visuali[sz]er|hd|hq|4k|m/?v"
    r"|free\s+(?:download|dl))"
    r"(?:\s+(?:official|oficial|music|lyrics?|video|videoclip|clip|audio|visuali[sz]er|hd|hq|4k|con|letra))*\s*[)\]]",
    re.IGNORECASE,
)
_DASH = re.compile(r"\s+[-–—]\s+")


def split_title(title: str, channel: str) -> tuple[str, str]:
    """(artista, canción) a partir del título y del canal que lo subió."""
    clean = re.sub(r"\s+", " ", _NOISE.sub("", title)).strip() or title.strip()
    if channel.endswith(" - Topic"):
        # Canales automáticos de YouTube Music: el título es solo la canción.
        return channel.removesuffix(" - Topic").strip(), clean
    parts = _DASH.split(clean, maxsplit=1)
    if len(parts) == 2 and all(part.strip() for part in parts):
        return parts[0].strip(), parts[1].strip()
    artist = re.sub(r"VEVO$", "", channel).strip()
    return artist, clean


def _track(*, artists: str, title: str, seconds: float | None, cover: str, source: str, url: str, album: str = "") -> dict:
    return {
        "track_name": title,
        "artists": artists,
        "album": album,
        "duration_ms": str(round(seconds * 1000)) if seconds else "",
        "spotify_url": "",
        "spotify_preview": "",
        "search_query": re.sub(r"\s+", " ", f"{artists.replace(',', ' ')} {title}").strip(),
        "cover_url": cover,
        "source": source,
        "source_url": url,
    }


# ---- YouTube --------------------------------------------------------------------
def _load_youtube(url: str) -> tuple[str, list[dict]]:
    try:
        command = [
            ensure_ytdlp(),
            "--no-update",
            "--flat-playlist",
            "--yes-playlist",
            "--playlist-end",
            str(MAX_TRACKS),
            "--dump-single-json",
            "--no-warnings",
            "--",
            url.strip(),
        ]
        result = subprocess.run(
            command, capture_output=True, text=True, encoding="utf-8", errors="replace", timeout=180, check=False
        )
    except YouTubeServiceError as exc:
        raise ExternalPlaylistError(str(exc)) from exc
    except subprocess.TimeoutExpired as exc:
        raise ExternalPlaylistError("YouTube tardó demasiado en devolver la playlist.") from exc
    if result.returncode != 0:
        detail = (result.stderr or result.stdout).strip().splitlines()
        raise ExternalPlaylistError(
            f"No se pudo leer la playlist de YouTube (¿es privada?). {detail[-1] if detail else ''}".strip()
        )
    try:
        data = json.loads(result.stdout)
    except json.JSONDecodeError as exc:
        raise ExternalPlaylistError("Respuesta inválida de yt-dlp") from exc
    return str(data.get("title") or "Playlist de YouTube"), youtube_tracks(data.get("entries") or [])


def youtube_tracks(entries: list[dict]) -> list[dict]:
    tracks = []
    for entry in entries:
        video_id = (entry or {}).get("id")
        title = str((entry or {}).get("title") or "").strip()
        # Los videos borrados o privados siguen en la lista, sin nada que buscar.
        if not video_id or not title or title in ("[Private video]", "[Deleted video]"):
            continue
        artists, name = split_title(title, str(entry.get("channel") or entry.get("uploader") or ""))
        tracks.append(_track(
            artists=artists,
            title=name,
            seconds=entry.get("duration"),
            cover=f"https://i.ytimg.com/vi/{video_id}/mqdefault.jpg",
            source="youtube",
            url=f"https://www.youtube.com/watch?v={video_id}",
        ))
    return tracks


# ---- SoundCloud -------------------------------------------------------------------
def _load_soundcloud(url: str) -> tuple[str, list[dict]]:
    url = _resolve_short_url(url)
    if playlist_source(url) != "soundcloud" or urlsplit(url).hostname in _SOUNDCLOUD_SHORT_HOSTS:
        raise ExternalPlaylistError("El enlace de SoundCloud no es de una playlist ni de un álbum.")
    try:
        playlist = _api_get("resolve", {"url": url})
        items = _complete_items(playlist)
    except SoundCloudServiceError as exc:
        raise ExternalPlaylistError(str(exc)) from exc
    except requests.RequestException as exc:
        status = exc.response.status_code if exc.response is not None else None
        raise ExternalPlaylistError(
            "La playlist de SoundCloud no existe o es privada." if status == 404
            else "No se pudo leer la playlist de SoundCloud. Prueba de nuevo en un momento."
        ) from exc
    return str(playlist.get("title") or "Playlist de SoundCloud"), soundcloud_tracks(items)


def _complete_items(playlist: dict) -> list[dict]:
    """SoundCloud solo da completos los primeros temas; del resto, únicamente el id."""
    items = (playlist.get("tracks") or [])[:MAX_TRACKS]
    missing = [str(item["id"]) for item in items if item.get("id") and not item.get("title")]
    params = {}
    if playlist.get("secret_token"):
        params = {"playlistId": playlist.get("id"), "playlistSecretToken": playlist["secret_token"]}
    found: dict[str, dict] = {}
    for start in range(0, len(missing), _SOUNDCLOUD_BATCH):
        batch = _api_get("tracks", {"ids": ",".join(missing[start:start + _SOUNDCLOUD_BATCH]), **params})
        found.update({str(item.get("id")): item for item in batch})
    # La API no respeta el orden pedido: se mantiene el de la playlist.
    return [item if item.get("title") else found.get(str(item.get("id")), {}) for item in items]


def soundcloud_tracks(items: list[dict]) -> list[dict]:
    tracks = []
    for item in items:
        title, url = str(item.get("title") or "").strip(), item.get("permalink_url")
        if not title or not url:
            continue
        user = item.get("user") or {}
        publisher = item.get("publisher_metadata") or {}
        artists, name = split_title(title, str(publisher.get("artist") or user.get("username") or ""))
        tracks.append(_track(
            artists=artists,
            title=name,
            seconds=(item.get("full_duration") or item.get("duration") or 0) / 1000,
            cover=_artwork_300(item.get("artwork_url") or user.get("avatar_url")) or "",
            source="soundcloud",
            url=url,
            album=str(publisher.get("album_title") or ""),
        ))
    return tracks
