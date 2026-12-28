"""Memoria de archivos movidos o renombrados.

El reproductor sigue pidiendo rangos a la URL con la que empezó la canción. Si el archivo
se mueve mientras suena, esa ruta deja de existir y cada salto (seek) daría 404. Aquí se
anota a dónde fue cada archivo (o carpeta) para que el stream lo siga encontrando.
"""

from __future__ import annotations

import threading
from collections import OrderedDict

_LIMIT = 500
_MAX_HOPS = 16


def _norm(rel: str) -> str:
    return rel.replace("\\", "/").strip("/")


class MovedFiles:
    def __init__(self) -> None:
        self._lock = threading.Lock()
        self._files: OrderedDict[tuple[str, str], str] = OrderedDict()
        self._folders: OrderedDict[str, str] = OrderedDict()

    def clear(self) -> None:
        with self._lock:
            self._files.clear()
            self._folders.clear()

    def record_file(self, source_dir: str, old_rel: str, new_rel: str) -> None:
        """Un archivo de `source_dir` (downloads/previews) ahora está en downloads/new_rel."""
        old, new = _norm(old_rel), _norm(new_rel)
        if not old or not new or (source_dir == "downloads" and old.lower() == new.lower()):
            return
        with self._lock:
            key = (source_dir, old.lower())
            self._files.pop(key, None)
            self._files[key] = new
            while len(self._files) > _LIMIT:
                self._files.popitem(last=False)

    def record_folder(self, old_rel: str, new_rel: str) -> None:
        """Una carpeta de downloads se renombró o movió."""
        old, new = _norm(old_rel), _norm(new_rel)
        if not old or not new or old.lower() == new.lower():
            return
        with self._lock:
            # Si vuelve a un sitio donde ya estuvo, aquel aviso caduca: seguirlo sería dar vueltas.
            place, seen = new.lower(), set()
            while place in self._folders and place not in seen:
                seen.add(place)
                place = self._folders[place].lower()
                if place == old.lower():
                    self._folders.pop(new.lower())
                    break
            self._folders.pop(old.lower(), None)
            self._folders[old.lower()] = new
            while len(self._folders) > _LIMIT:
                self._folders.popitem(last=False)

    def resolve(self, source_dir: str, rel: str) -> str | None:
        """Ruta actual (relativa a downloads) de un archivo que ya no está donde estaba."""
        current_dir, current = source_dir, _norm(rel)
        found = None
        with self._lock:
            for _ in range(_MAX_HOPS):
                target = self._files.get((current_dir, current.lower()))
                if target is None and current_dir == "downloads":
                    lowered = current.lower()
                    # El prefijo más largo gana (subcarpetas renombradas dentro de otras).
                    best = None
                    for old_prefix in self._folders:
                        if lowered.startswith(old_prefix + "/") and (best is None or len(old_prefix) > len(best)):
                            best = old_prefix
                    if best is not None:
                        target = self._folders[best] + current[len(best):]
                if target is None or (current_dir == "downloads" and target == current):
                    break
                current_dir, current = "downloads", target
                found = current
        return found
