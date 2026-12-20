"""Etiquetado automático: tags completos y portada desde Spotify.

- Cada descarga terminada se etiqueta en segundo plano (tag_download_async).
- "Arreglar metadatos" recorre la biblioteca y completa los archivos a los que les
  falta título, artista, álbum o portada (start_fix_library / fix_status).
- BPM: tras etiquetar cada descarga se calcula si el archivo no lo trae (Deezer por
  ISRC o análisis del audio, ver bpm_service), y "Calcular BPM" hace lo mismo con
  toda la biblioteca (start_bpm_scan / bpm_scan_status).
"""

from __future__ import annotations

import os
import re
import threading
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timezone
from typing import TYPE_CHECKING, Any
from urllib.parse import urlparse

import requests

from backend.audio_tags import (
    TAG_FIELDS,
    can_write_tags,
    embed_cover,
    is_audio_path,
    read_bpm,
    read_isrc,
    read_tags,
    remixer_from_title,
    write_bpm,
    write_tags,
)
from backend.bpm_service import BpmError, find_bpm, normalize_range
from backend.database import get_library_track_by_path, register_library_track

if TYPE_CHECKING:
    from backend.runtime import RuntimeState

_MAX_COVER_BYTES = 10 * 1024 * 1024
_COVER_MIMES = {"image/jpeg", "image/png", "image/gif", "image/webp"}
_SKIP_DIRS = {"temp", ".incomplete"}
_MAX_LISTED = 200  # archivos sin coincidencia que se devuelven a la interfaz
_SOURCE_LABELS = {"deezer": "Deezer", "analysis": "análisis del audio", "tags": "tags"}


def is_spotify_id(value: str) -> bool:
    return bool(value) and len(value) == 22 and value.isalnum()


def download_cover(url: str) -> tuple[bytes, str]:
    """Descarga una portada del CDN de imágenes de Spotify (y solo de ahí)."""
    host = urlparse(url).hostname or ""
    if urlparse(url).scheme != "https" or not any(
        host == domain or host.endswith("." + domain) for domain in ("scdn.co", "spotifycdn.com")
    ):
        raise ValueError("La portada debe proceder de un dominio de imágenes de Spotify")
    response = requests.get(url, timeout=20)
    response.raise_for_status()
    data = response.content
    if len(data) > _MAX_COVER_BYTES:
        raise ValueError("La portada es demasiado grande")
    mime = response.headers.get("Content-Type", "").split(";", 1)[0].lower()
    if mime not in _COVER_MIMES:
        raise ValueError("La respuesta no contiene una imagen válida")
    return data, mime


def _now() -> str:
    return datetime.now(timezone.utc).isoformat()


def title_artist_guesses(rel: str, tags: dict[str, Any]) -> list[tuple[str, str]]:
    """Parejas (título, artista) para buscar en Spotify: primero los tags y luego el nombre del archivo."""
    guesses: list[tuple[str, str]] = []
    if tags.get("title") and tags.get("artist"):
        guesses.append((tags["title"], tags["artist"]))
    stem = os.path.splitext(os.path.basename(rel))[0].replace("_", " ")
    stem = re.sub(r"^\s*\d{1,3}\s*[-.)]\s*", "", stem)  # "01 - " o "01. " de número de pista
    parts = [part.strip() for part in re.split(r"\s+-\s+", stem, maxsplit=1)]
    if len(parts) == 2 and all(parts):
        # La app nombra "Título - Artista"; en Soulseek suele ser "Artista - Título".
        guesses += [(parts[0], parts[1]), (parts[1], parts[0])]
    unique: list[tuple[str, str]] = []
    for guess in guesses:
        if guess not in unique:
            unique.append(guess)
    return unique


class MetadataService:
    def __init__(self, state: RuntimeState) -> None:
        self.state = state
        # Un solo hilo: las descargas se etiquetan de una en una, sin competir por el archivo.
        self._executor = ThreadPoolExecutor(max_workers=1, thread_name_prefix="tagger")
        self._job_lock = threading.Lock()
        self._cancel = threading.Event()
        self._job: dict[str, Any] = {"running": False}
        self._bpm_cancel = threading.Event()
        self._bpm_job: dict[str, Any] = {"running": False}

    # ---- un archivo ------------------------------------------------------------------
    def apply(
        self,
        full_path: str,
        rel: str,
        track_key: str = "",
        fallback: dict[str, Any] | None = None,
        replace_cover: bool = False,
    ) -> dict[str, Any]:
        """Escribe los tags y la portada de un archivo.

        Con un ID de Spotify usa todos sus datos; si no lo hay (o Spotify falla y hay
        fallback) escribe solo título, artista y álbum del fallback. La portada se
        incrusta si el archivo no tiene una, o siempre con replace_cover.
        """
        if not can_write_tags(full_path):
            raise ValueError("Formato de audio no compatible para editar metadata")
        metadata: dict[str, Any] | None = None
        if is_spotify_id(track_key):
            try:
                metadata = self.state.spotify_auth.get_full_track_metadata(track_key)
            except Exception:
                if not fallback:
                    raise
        if metadata is None:
            fallback = fallback or {}
            metadata = {
                "track_key": track_key,
                "track_name": fallback.get("track_name", ""),
                "artists": fallback.get("artists", ""),
                "cover_url": fallback.get("cover_url", ""),
                "title": fallback.get("track_name", ""),
                "artist": fallback.get("artists", ""),
                "album": fallback.get("album", ""),
                "remixer": remixer_from_title(fallback.get("track_name", "")),
            }
        tags = {field: metadata[field] for field in TAG_FIELDS if metadata.get(field)}
        if not tags.get("title"):
            raise ValueError("No hay datos con los que etiquetar el archivo")
        write_tags(full_path, tags)

        cover_embedded = False
        cover_url = str(metadata.get("cover_url") or "")
        if cover_url and (replace_cover or not read_tags(full_path)["has_cover"]):
            try:
                data, mime = download_cover(cover_url)
                embed_cover(full_path, data, mime)
                cover_embedded = True
            except (requests.RequestException, OSError, ValueError) as exc:
                self.state.logs.add(f"[metadata] portada no incrustada en {rel}: {exc}")

        if is_spotify_id(str(metadata.get("track_key") or "")):
            # Queda vinculado: la próxima vez no hace falta buscarlo.
            register_library_track(
                metadata["track_key"], metadata["track_name"], metadata["artists"], rel, cover_url
            )
        return {
            "track_key": metadata.get("track_key", ""),
            "track_name": metadata.get("track_name", ""),
            "artists": metadata.get("artists", ""),
            "album": metadata.get("album", ""),
            "cover_url": cover_url,
            "cover_embedded": cover_embedded,
            "isrc": str(metadata.get("isrc") or ""),
        }

    def linked_track_key(self, rel: str) -> str:
        row = get_library_track_by_path(rel)
        key = str((row or {}).get("track_key") or "")
        return key if is_spotify_id(key) else ""

    def find_track_key(self, rel: str, tags: dict[str, Any]) -> str:
        """ID vinculado al archivo o, si no hay, una coincidencia segura en Spotify."""
        linked = self.linked_track_key(rel)
        if linked:
            return linked
        for title, artist in title_artist_guesses(rel, tags):
            found = self.state.spotify_auth.find_track_id(title, artist)
            if found:
                return found
        return ""

    # ---- después de cada descarga ------------------------------------------------
    def tag_download_async(self, full_path: str, rel: str, track_key: str, fallback: dict[str, Any]) -> None:
        self._executor.submit(self._tag_download, full_path, rel, track_key, fallback)

    def _tag_download(self, full_path: str, rel: str, track_key: str, fallback: dict[str, Any]) -> None:
        if not os.path.isfile(full_path) or not can_write_tags(full_path):
            return
        isrc = ""
        if is_spotify_id(track_key) or fallback.get("track_name"):
            try:
                result = self.apply(full_path, rel, track_key, fallback)
                isrc = result["isrc"]
                cover = " + portada" if result["cover_embedded"] else ""
                self.state.logs.add(f"[metadata] etiquetado{cover}: {rel}")
            except Exception as exc:
                self.state.logs.add(f"[metadata] no se pudo etiquetar {rel}: {exc}")
        try:
            found = self.detect_bpm(full_path, rel, isrc)
            if found["source"] != "tags":
                self.state.logs.add(f"[bpm] {found['bpm']} ({_SOURCE_LABELS[found['source']]}): {rel}")
        except Exception as exc:
            self.state.logs.add(f"[bpm] no se pudo calcular el BPM de {rel}: {exc}")

    # ---- BPM ---------------------------------------------------------------------------
    def bpm_range(self) -> tuple[float, float]:
        config = self.state.config_store.get()
        return normalize_range(config.get("bpm_min"), config.get("bpm_max"))

    def detect_bpm(self, full_path: str, rel: str, isrc: str = "", force: bool = False) -> dict[str, Any]:
        """BPM del archivo: el de sus tags (salvo force), o Deezer / análisis, y lo guarda.

        Devuelve {"bpm": 124.0, "source": "tags" | "deezer" | "analysis"}.
        """
        if not force:
            existing = read_bpm(full_path)
            if existing:
                return {"bpm": existing, "source": "tags"}
        found = find_bpm(full_path, isrc or read_isrc(full_path), self.bpm_range())
        write_bpm(full_path, found["bpm"])
        self.state.library.update_bpm(rel, found["bpm"])
        return found

    def bpm_scan_status(self) -> dict[str, Any]:
        with self._job_lock:
            return dict(self._bpm_job)

    def start_bpm_scan(self) -> dict[str, Any]:
        with self._job_lock:
            if self._bpm_job.get("running"):
                return dict(self._bpm_job)
            self._bpm_cancel.clear()
            self._bpm_job = {
                "running": True,
                "cancelled": False,
                "total": 0,
                "processed": 0,
                "found": 0,
                "from_deezer": 0,
                "from_analysis": 0,
                "already_ok": 0,
                "unsupported": 0,
                "errors": 0,
                "current": "",
                "started_at": _now(),
                "finished_at": None,
            }
        threading.Thread(target=self._run_bpm_scan, name="bpm-scan", daemon=True).start()
        return self.bpm_scan_status()

    def cancel_bpm_scan(self) -> dict[str, Any]:
        self._bpm_cancel.set()
        return self.bpm_scan_status()

    def _bpm_count(self, *fields: str) -> None:
        with self._job_lock:
            for field in fields:
                self._bpm_job[field] += 1
            self._bpm_job["processed"] += 1

    def _run_bpm_scan(self) -> None:
        root = self.state.current_downloads_dir
        try:
            files = self._library_files(root) if os.path.isdir(root) else []
            with self._job_lock:
                self._bpm_job["total"] = len(files)
            for rel in files:
                if self._bpm_cancel.is_set():
                    break
                with self._job_lock:
                    self._bpm_job["current"] = rel
                full = os.path.join(root, rel)
                try:
                    if not can_write_tags(full):
                        self._bpm_count("unsupported")
                        continue
                    found = self.detect_bpm(full, rel)
                    if found["source"] == "tags":
                        self._bpm_count("already_ok")
                    else:
                        self._bpm_count("found", f"from_{found['source']}")
                except (BpmError, OSError, ValueError) as exc:
                    self._bpm_count("errors")
                    self.state.logs.add(f"[bpm] {rel}: {exc}")
                except Exception as exc:
                    self._bpm_count("errors")
                    self.state.logs.add(f"[bpm] error inesperado en {rel}: {exc}")
        finally:
            with self._job_lock:
                self._bpm_job.update(
                    running=False,
                    current="",
                    cancelled=self._bpm_cancel.is_set(),
                    finished_at=_now(),
                )
                summary = dict(self._bpm_job)
            self.state.logs.add(
                f"[bpm] biblioteca revisada: {summary['found']} calculados "
                f"({summary['from_deezer']} de Deezer, {summary['from_analysis']} por análisis), "
                f"{summary['already_ok']} ya tenían BPM, {summary['errors']} errores"
            )

    # ---- arreglar toda la biblioteca ---------------------------------------------
    def fix_status(self) -> dict[str, Any]:
        with self._job_lock:
            return dict(self._job, no_match_files=list(self._job.get("no_match_files", [])))

    def start_fix_library(self) -> dict[str, Any]:
        with self._job_lock:
            if self._job.get("running"):
                return dict(self._job)
            self._cancel.clear()
            self._job = {
                "running": True,
                "cancelled": False,
                "total": 0,
                "processed": 0,
                "fixed": 0,
                "already_ok": 0,
                "no_match": 0,
                "unsupported": 0,
                "errors": 0,
                "current": "",
                "no_match_files": [],
                "started_at": _now(),
                "finished_at": None,
            }
        threading.Thread(target=self._run_fix, name="metadata-fix", daemon=True).start()
        return self.fix_status()

    def cancel_fix(self) -> dict[str, Any]:
        self._cancel.set()
        return self.fix_status()

    def _library_files(self, root: str) -> list[str]:
        files: list[str] = []
        for directory, dirnames, names in os.walk(root):
            if os.path.normpath(directory) == os.path.normpath(root):
                dirnames[:] = [d for d in dirnames if d.lower() not in _SKIP_DIRS]
            for name in names:
                if is_audio_path(name):
                    files.append(os.path.relpath(os.path.join(directory, name), root).replace("\\", "/"))
        return sorted(files)

    def _count(self, field: str, rel: str | None = None) -> None:
        with self._job_lock:
            self._job[field] += 1
            self._job["processed"] += 1
            if rel and field == "no_match" and len(self._job["no_match_files"]) < _MAX_LISTED:
                self._job["no_match_files"].append(rel)

    def _run_fix(self) -> None:
        root = self.state.current_downloads_dir
        try:
            files = self._library_files(root) if os.path.isdir(root) else []
            with self._job_lock:
                self._job["total"] = len(files)
            for rel in files:
                if self._cancel.is_set():
                    break
                with self._job_lock:
                    self._job["current"] = rel
                full = os.path.join(root, rel)
                try:
                    if not can_write_tags(full):
                        self._count("unsupported")
                        continue
                    tags = read_tags(full)
                    if tags["title"] and tags["artist"] and tags["album"] and tags["has_cover"]:
                        self._count("already_ok")
                        continue
                    track_key = self.find_track_key(rel, tags)
                    if not track_key:
                        self._count("no_match", rel)
                        continue
                    self.apply(full, rel, track_key)
                    self._count("fixed")
                except RuntimeError as exc:
                    # Sin credenciales de Spotify no tiene sentido seguir archivo por archivo.
                    if "Configura Spotify" in str(exc):
                        self.state.logs.add(f"[metadata] {exc}")
                        with self._job_lock:
                            self._job["error"] = str(exc)
                        break
                    self._count("errors")
                    self.state.logs.add(f"[metadata] error en {rel}: {exc}")
                except Exception as exc:
                    self._count("errors")
                    self.state.logs.add(f"[metadata] error en {rel}: {exc}")
        finally:
            with self._job_lock:
                self._job.update(
                    running=False,
                    current="",
                    cancelled=self._cancel.is_set(),
                    finished_at=_now(),
                )
                summary = dict(self._job)
            self.state.logs.add(
                f"[metadata] biblioteca revisada: {summary['fixed']} arreglados, "
                f"{summary['already_ok']} ya completos, {summary['no_match']} sin coincidencia, "
                f"{summary['errors']} errores"
            )
