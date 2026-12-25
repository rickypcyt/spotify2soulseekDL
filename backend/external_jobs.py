"""Descargas de YouTube y SoundCloud en segundo plano.

Cada descarga es un trabajo con su propio hilo: la interfaz la lanza, consulta
el progreso cuando quiera (aunque cambie de pestaña o recargue la página) y
puede cancelarla. Al terminar, el archivo pasa de la carpeta temporal a la
carpeta elegida (o a la del origen: «YouTube», «SoundCloud»).
"""

from __future__ import annotations

import os
import threading
import time
import uuid
from pathlib import Path
from typing import TYPE_CHECKING

from backend.library_save import save_preview_file
from backend.soundcloud_service import SoundCloudServiceError, download_soundcloud
from backend.youtube_service import (
    DownloadCancelled,
    YouTubeServiceError,
    download_youtube_audio,
)

if TYPE_CHECKING:
    from backend.runtime import RuntimeState

SOURCES = ("youtube", "soundcloud")
# Sin carpeta elegida, una canción suelta se queda en temporales y la card ofrece
# dónde guardarla. Una playlist (varios archivos) va directa a una carpeta con su nombre.
DEFAULT_FOLDERS = {"youtube": "YouTube", "soundcloud": "SoundCloud"}
MAX_PARALLEL = 3
MAX_FINISHED = 40
# La descarga ocupa el 0–90 % de la barra; la conversión a AIFF y el guardado, el resto.
DOWNLOAD_SHARE = 0.9


class ExternalJobManager:
    def __init__(self, state: RuntimeState) -> None:
        self._state = state
        self._lock = threading.Lock()
        self._jobs: dict[str, dict] = {}
        self._cancel: dict[str, threading.Event] = {}
        self._slots = threading.Semaphore(MAX_PARALLEL)

    # --- API pública -----------------------------------------------------

    def start(self, source: str, url: str, folder: str = "", title: str = "", track: dict[str, str] | None = None) -> dict:
        """``track``: datos de la canción si viene de una playlist abierta (track_key,
        track_name, artists, playlist_key), para marcarla como descargada allí."""
        if source not in SOURCES:
            raise ValueError("Origen desconocido")
        job_id = uuid.uuid4().hex[:12]
        job = {
            "id": job_id,
            "source": source,
            "url": url,
            "title": title or url,
            "folder": folder.strip(),
            "track": track or {},
            "status": "queued",  # queued | running | done | error | cancelled
            "stage": "queued",  # queued | download | convert | save
            "percent": 0.0,
            "error": "",
            "rel": None,  # ruta en la carpeta temporal, si quedó ahí
            "saved": [],  # rutas en la biblioteca, si se movió a una carpeta
            "created_at": time.time(),
            "finished_at": None,
        }
        with self._lock:
            self._jobs[job_id] = job
            self._cancel[job_id] = threading.Event()
            self._prune()
        threading.Thread(target=self._run, args=(job_id,), daemon=True, name=f"external-{job_id}").start()
        self._state.logs.add(f"[{source}] descarga en cola: {url}")
        return dict(job)

    def list(self) -> list[dict]:
        with self._lock:
            return [dict(job) for job in sorted(self._jobs.values(), key=lambda j: j["created_at"])]

    def cancel(self, job_id: str) -> bool:
        with self._lock:
            event = self._cancel.get(job_id)
            job = self._jobs.get(job_id)
            if not event or not job or job["status"] not in ("queued", "running"):
                return False
            event.set()
        return True

    def dismiss(self, job_id: str) -> None:
        with self._lock:
            job = self._jobs.get(job_id)
            if job and job["status"] not in ("queued", "running"):
                self._jobs.pop(job_id, None)
                self._cancel.pop(job_id, None)

    # --- Internos --------------------------------------------------------

    def _update(self, job_id: str, **changes) -> None:
        with self._lock:
            job = self._jobs.get(job_id)
            if job:
                job.update(changes)

    def _prune(self) -> None:
        finished = [j for j in self._jobs.values() if j["status"] not in ("queued", "running")]
        finished.sort(key=lambda j: j["finished_at"] or 0)
        for job in finished[: max(0, len(finished) - MAX_FINISHED)]:
            self._jobs.pop(job["id"], None)
            self._cancel.pop(job["id"], None)

    def _progress_callback(self, job_id: str):
        def progress(stage: str, fraction: float | None) -> None:
            if stage == "download" and fraction is not None:
                self._update(job_id, stage="download", percent=round(fraction * DOWNLOAD_SHARE * 100, 1))
            elif stage == "convert":
                extra = (fraction or 0) * (1 - DOWNLOAD_SHARE) * 100
                self._update(job_id, stage="convert", percent=round(DOWNLOAD_SHARE * 100 + extra, 1))

        return progress

    def _run(self, job_id: str) -> None:
        cancel = self._cancel[job_id]
        job = self._jobs[job_id]
        source, url, folder = job["source"], job["url"], job["folder"]
        with self._slots:
            if cancel.is_set():
                self._finish(job_id, status="cancelled")
                return
            self._update(job_id, status="running", stage="download")
            previews = Path(self._state.previews_dir)
            progress = self._progress_callback(job_id)
            try:
                if source == "youtube":
                    output = str(download_youtube_audio(url, previews, progress, cancel))
                else:
                    output = download_soundcloud(url, previews, progress, cancel)
                files = [output] if os.path.isfile(output) else sorted(
                    str(p) for p in Path(output).iterdir() if p.is_file() and p.suffix.lower() in (".aif", ".aiff")
                )
                if cancel.is_set():
                    raise DownloadCancelled("Descarga cancelada")
                if not folder and not os.path.isfile(output):
                    # Una lista va a una carpeta con su nombre (la que creó yt-dlp).
                    folder = Path(output).name or DEFAULT_FOLDERS[source]
                    self._update(job_id, folder=folder)
                if folder:
                    self._update(job_id, stage="save", percent=99.0)
                    # Los datos de la canción solo valen para un tema suelto, no para una lista entera.
                    track = job["track"] if len(files) == 1 else {}
                    saved = [self._save(path, folder, track) for path in files]
                    if not os.path.isfile(output):
                        _remove_empty_dir(output)
                    self._finish(job_id, status="done", saved=saved)
                else:
                    rel = (
                        os.path.relpath(output, self._state.previews_dir).replace("\\", "/")
                        if os.path.isfile(output)
                        else None
                    )
                    self._finish(job_id, status="done", rel=rel, files=len(files))
                self._state.logs.add(f"[{source}] descarga terminada: {url}")
            except DownloadCancelled:
                self._finish(job_id, status="cancelled")
                self._state.logs.add(f"[{source}] descarga cancelada: {url}")
            except (YouTubeServiceError, SoundCloudServiceError) as exc:
                self._finish(job_id, status="error", error=str(exc))
                self._state.logs.add(f"[{source}] error al descargar {url}: {exc}")
            except Exception as exc:  # noqa: BLE001 — el hilo nunca debe morir sin avisar
                self._finish(job_id, status="error", error=str(exc) or exc.__class__.__name__)
                self._state.logs.add(f"[{source}] error inesperado al descargar {url}: {exc}")

    def _save(self, path: str, folder: str, track: dict[str, str]) -> str:
        # Igual que «guardar» desde la tarjeta temporal: los metadatos que dejó yt-dlp se conservan.
        return save_preview_file(self._state, path, folder, **track)

    def _finish(self, job_id: str, **changes) -> None:
        if changes.get("status") == "done":
            changes.setdefault("percent", 100.0)
        self._update(job_id, finished_at=time.time(), **changes)


def _remove_empty_dir(path: str) -> None:
    try:
        if os.path.isdir(path) and not any(Path(path).iterdir()):
            os.rmdir(path)
    except OSError:
        pass
