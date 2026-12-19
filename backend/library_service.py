"""Library track bookkeeping and playlist-name helpers.

Wraps the per-user SQLite database access for library tracks plus the small
helpers that read the playlist name produced by the CSV converter.
"""

from __future__ import annotations

import os
from typing import TYPE_CHECKING
from urllib.parse import quote

from mutagen import File as MutagenFile

# Reexportados: las rutas los importan desde aquí.
from backend.audio_tags import (  # noqa: F401
    embed_cover,
    extract_embedded_cover,
    is_audio_path,
    write_audio_metadata,
    write_bpm,
)
from backend.database import (
    clear_downloaded_status_for_path as _clear_downloaded_status,
)
from backend.database import (
    move_library_path as _move_database_path,
)
from backend.database import (
    register_library_track as _register_database_track,
)
from backend.database import (
    remove_library_paths as _remove_database_paths,
)
from backend.database import update_library_bpm as _update_database_bpm
from backend.database import update_library_metadata_by_path as _update_database_metadata

if TYPE_CHECKING:
    from backend.runtime import RuntimeState


class LibraryService:
    def __init__(self, state: RuntimeState) -> None:
        self.state = state
        # (root, rel) -> (size, mtime_ns, title, artist, album). Evita re-parsear
        # tags con mutagen en cada llamada a index() (el frontend la pide ~cada 2s).
        self._tag_cache: dict[tuple[str, str], tuple[int, int, str, str, str]] = {}

    def playlist_name(self) -> str:
        path = self.state.settings.playlist_name_file
        if not os.path.exists(path):
            return ""
        try:
            with open(path, "r", encoding="utf-8") as f:
                return f.read().strip()
        except Exception:
            return ""

    def _get_field(self, audio, *names) -> str:
        if audio is None:
            return ""
        for name in names:
            try:
                value = audio.get(name)
                if value is None:
                    continue
                if hasattr(value, "text"):
                    value = value.text
                if isinstance(value, list):
                    value = value[0] if value else ""
                text = str(value).strip()
                if text:
                    return text
            except Exception:
                continue
        return ""

    def index(self) -> dict[str, dict[str, str]]:
        root = self.state.current_downloads_dir
        index: dict[str, dict[str, str]] = {}
        if not os.path.isdir(root):
            return index
        seen: set[tuple[str, str]] = set()
        for directory, _, names in os.walk(root):
            for name in names:
                full = os.path.join(directory, name)
                rel = os.path.relpath(full, root).replace("\\", "/")
                if rel.split("/")[0].lower() in {"temp", ".incomplete"} or not is_audio_path(rel):
                    continue
                key = (root, rel)
                seen.add(key)
                try:
                    stat = os.stat(full)
                except OSError:
                    continue
                cached = self._tag_cache.get(key)
                if cached and cached[0] == stat.st_size and cached[1] == stat.st_mtime_ns:
                    title, artist, album = cached[2], cached[3], cached[4]
                else:
                    try:
                        audio = MutagenFile(full)
                        title = self._get_field(audio, "TIT2", "TITLE", "\xa9nam")
                        artist = self._get_field(audio, "TPE1", "ARTIST", "\xa9ART")
                        album = self._get_field(audio, "TALB", "ALBUM", "\xa9alb")
                    except Exception:
                        title = ""
                        artist = ""
                        album = ""
                    if not title:
                        title = os.path.splitext(name)[0]
                    self._tag_cache[key] = (stat.st_size, stat.st_mtime_ns, title, artist, album)
                cover_url = f"/api/library/cover?path={quote(rel, safe='')}"
                index[f"file:{rel}"] = {
                    "track_key": f"file:{rel}",
                    "track_name": title,
                    "artists": artist,
                    "album": album,
                    "path": rel,
                    "cover_url": cover_url,
                    "cover_source_url": "",
                }
        # Limpiar entradas de archivos borrados/movidos de esta raíz.
        for key in [k for k in self._tag_cache if k[0] == root and k not in seen]:
            del self._tag_cache[key]
        return index

    def register_track(self, track_key, track_name, artists, path, cover_url="") -> None:
        _register_database_track(track_key, track_name, artists, path, cover_url)

    def move_path(self, old_path: str, new_path: str) -> None:
        _move_database_path(old_path, new_path)

    def update_bpm(self, track_key: str, bpm: float) -> None:
        _update_database_bpm(track_key, bpm)

    def update_metadata(self, path: str, track_name: str, artists: str) -> None:
        _update_database_metadata(path, track_name, artists)

    def remove_paths(self, path: str) -> None:
        _remove_database_paths(path)

    def clear_downloaded_status(self, path: str) -> None:
        _clear_downloaded_status(path)
