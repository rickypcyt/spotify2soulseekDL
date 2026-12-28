"""Mover un archivo de la carpeta temporal (previews) a una carpeta de la biblioteca."""

from __future__ import annotations

import os
from typing import TYPE_CHECKING

from backend.database import record_completed_download
from backend.fs_utils import move_file_with_retry, remove_file_with_retry, safe_dirname, safe_folder_path

if TYPE_CHECKING:
    from backend.runtime import RuntimeState


def save_preview_file(
    state: RuntimeState,
    preview_file: str,
    folder_name: str,
    *,
    track_key: str = "",
    track_name: str = "",
    artists: str = "",
    cover_url: str = "",
    playlist_key: str = "",
    source: dict | None = None,
) -> str:
    """Mueve ``preview_file`` a ``<biblioteca>/<folder_name>/`` (admite subcarpetas), lo registra y lo
    etiqueta. Devuelve la ruta relativa a la biblioteca."""
    # El nombre de una playlist es un solo nivel: su «/» no crea subcarpetas.
    folder = safe_folder_path(folder_name or safe_dirname(state.library.playlist_name()))
    target_dir = os.path.join(state.current_downloads_dir, folder)
    os.makedirs(target_dir, exist_ok=True)
    destination = os.path.join(target_dir, os.path.basename(preview_file))
    if os.path.abspath(preview_file) != os.path.abspath(destination):
        if os.path.exists(destination):
            remove_file_with_retry(preview_file)
        else:
            move_file_with_retry(preview_file, destination)
    saved_path = os.path.relpath(destination, state.current_downloads_dir).replace("\\", "/")
    record_completed_download(
        saved_path,
        track_key=track_key,
        track_name=track_name,
        artists=artists,
        cover_url=cover_url,
        playlist_key=playlist_key,
        source=source,
    )
    state.metadata.tag_download_async(
        destination,
        saved_path,
        track_key,
        {"track_name": track_name, "artists": artists, "cover_url": cover_url},
    )
    state.logs.add(f"[library] preview guardado en {saved_path}")
    return saved_path
