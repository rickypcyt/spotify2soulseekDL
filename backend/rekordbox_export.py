"""Exportar la biblioteca a un rekordbox.xml (colección + playlists).

Solo lo básico: tags (título, artista, álbum, sello, remixer, género, año,
comentario…) y la estructura de carpetas como playlists. BPM, beatgrid, tono y
formas de onda los calcula rekordbox al analizar, así que no se mandan.

Cada carpeta con canciones es una playlist; si además tiene subcarpetas, pasa a
ser una carpeta de rekordbox con una playlist de sus canciones sueltas dentro.
Todo cuelga de una carpeta raíz para no mezclarse con lo que ya hay en rekordbox.

En rekordbox: Preferencias → Avanzado → Base de datos → rekordbox xml → elegir
este archivo. Luego aparece «rekordbox xml» en el árbol y se importa desde ahí.
"""

from __future__ import annotations

import os
import time
import xml.etree.ElementTree as ET
from dataclasses import dataclass, field
from typing import Any
from urllib.parse import quote

from backend.audio_info import audio_info

XML_NAME = "rekordbox.xml"
ROOT_FOLDER = "spotify2soulseek"
LOOSE_PLAYLIST = "Canciones sueltas"

# Lo que rekordbox importa (OGG, Opus y AAC sueltos no).
_KINDS = {
    ".mp3": "MP3 File",
    ".wav": "WAV File",
    ".aif": "AIFF File",
    ".aiff": "AIFF File",
    ".flac": "FLAC File",
    ".m4a": "M4A File",
    ".mp4": "M4A File",
}
_SKIPPED_DIRS = {"temp", ".incomplete"}


@dataclass
class _Folder:
    name: str
    tracks: list[int] = field(default_factory=list)
    children: dict[str, _Folder] = field(default_factory=dict)


def location_url(full_path: str) -> str:
    """Ruta como la quiere rekordbox: file://localhost/C:/Música/a%20b.mp3"""
    path = os.path.abspath(full_path).replace("\\", "/")
    if not path.startswith("/"):
        path = "/" + path
    return "file://localhost" + quote(path, safe="/:")


def _text(value: Any) -> str:
    return "" if value is None else str(value).strip()


def _track_attrs(track_id: int, full: str, name: str, info: dict[str, Any], created: float) -> dict[str, str]:
    suffix = os.path.splitext(name)[1].lower()
    duration = round(float(info.get("duration") or 0))
    bitrate = int(info.get("bitrate") or 0) // 1000
    attrs = {
        "TrackID": str(track_id),
        "Name": _text(info.get("title")) or os.path.splitext(name)[0],
        "Artist": _text(info.get("artist")),
        "Composer": _text(info.get("composer")),
        "Album": _text(info.get("album")),
        "Genre": _text(info.get("genre")),
        "Kind": _KINDS[suffix],
        "Size": str(os.path.getsize(full)),
        "TotalTime": str(duration),
        "DiscNumber": _text(info.get("disc_number")) or "0",
        "TrackNumber": _text(info.get("track_number")) or "0",
        "Year": _text(info.get("year")),
        "DateAdded": time.strftime("%Y-%m-%d", time.localtime(created)),
        "BitRate": str(bitrate),
        "SampleRate": _text(info.get("sample_rate")),
        "Comments": _text(info.get("comment")),
        "Remixer": _text(info.get("remixer")),
        "Label": _text(info.get("label")),
        "Location": location_url(full),
    }
    return {key: value for key, value in attrs.items() if value != ""}


def _add_playlist(parent: ET.Element, name: str, track_ids: list[int]) -> None:
    node = ET.SubElement(parent, "NODE", {"Name": name, "Type": "1", "KeyType": "0", "Entries": str(len(track_ids))})
    for track_id in track_ids:
        ET.SubElement(node, "TRACK", {"Key": str(track_id)})


def _add_folder(parent: ET.Element, folder: _Folder) -> None:
    """Carpeta de la biblioteca → playlist, o carpeta de rekordbox si tiene subcarpetas."""
    children = sorted(folder.children.values(), key=lambda item: item.name.casefold())
    if not children:
        _add_playlist(parent, folder.name, folder.tracks)
        return
    node = ET.SubElement(parent, "NODE", {"Type": "0", "Name": folder.name})
    if folder.tracks:
        _add_playlist(node, folder.name, folder.tracks)
    for child in children:
        _add_folder(node, child)
    node.set("Count", str(len(node)))


def build_rekordbox_xml(library_root: str) -> tuple[ET.ElementTree, dict[str, int]]:
    """Recorre la biblioteca y arma el XML. Devuelve (árbol, resumen)."""
    entries: list[tuple[float, str, str, str]] = []  # (creada, carpeta rel, nombre, ruta completa)
    skipped = 0
    for directory, dirs, names in os.walk(library_root):
        rel_dir = os.path.relpath(directory, library_root).replace("\\", "/")
        rel_dir = "" if rel_dir == "." else rel_dir
        if not rel_dir:
            dirs[:] = [d for d in dirs if d.lower() not in _SKIPPED_DIRS]
        for name in names:
            suffix = os.path.splitext(name)[1].lower()
            if suffix not in _KINDS:
                if suffix in {".ogg", ".oga", ".opus", ".aac"}:
                    skipped += 1
                continue
            full = os.path.join(directory, name)
            try:
                created = os.stat(full).st_ctime
            except OSError:
                continue
            entries.append((created, rel_dir, name, full))
    # Mismo orden que la biblioteca de la app: por fecha de llegada y luego nombre.
    entries.sort(key=lambda entry: (entry[0], entry[2].casefold()))

    dj = ET.Element("DJ_PLAYLISTS", {"Version": "1.0.0"})
    ET.SubElement(dj, "PRODUCT", {"Name": ROOT_FOLDER, "Version": "1", "Company": ""})
    collection = ET.SubElement(dj, "COLLECTION", {"Entries": str(len(entries))})
    root_folder = _Folder(ROOT_FOLDER)
    loose: list[int] = []
    for track_id, (created, rel_dir, name, full) in enumerate(entries, start=1):
        ET.SubElement(collection, "TRACK", _track_attrs(track_id, full, name, audio_info(full), created))
        if not rel_dir:
            loose.append(track_id)
            continue
        folder = root_folder
        for part in rel_dir.split("/"):
            folder = folder.children.setdefault(part, _Folder(part))
        folder.tracks.append(track_id)

    playlists = ET.SubElement(dj, "PLAYLISTS")
    root_node = ET.SubElement(playlists, "NODE", {"Type": "0", "Name": "ROOT"})
    app_node = ET.SubElement(root_node, "NODE", {"Type": "0", "Name": ROOT_FOLDER})
    if loose:
        _add_playlist(app_node, LOOSE_PLAYLIST, loose)
    for child in sorted(root_folder.children.values(), key=lambda item: item.name.casefold()):
        _add_folder(app_node, child)
    app_node.set("Count", str(len(app_node)))
    root_node.set("Count", "1")

    playlist_count = sum(1 for node in dj.iter("NODE") if node.get("Type") == "1")
    tree = ET.ElementTree(dj)
    ET.indent(tree, space="  ")
    return tree, {"tracks": len(entries), "playlists": playlist_count, "skipped": skipped}


def export_rekordbox_xml(library_root: str, destination: str | None = None) -> dict[str, Any]:
    """Escribe el XML (por defecto rekordbox.xml en la raíz de la biblioteca)."""
    if not os.path.isdir(library_root):
        raise FileNotFoundError("La carpeta de la biblioteca no existe")
    tree, summary = build_rekordbox_xml(library_root)
    path = destination or os.path.join(library_root, XML_NAME)
    temp = f"{path}.tmp"
    tree.write(temp, encoding="UTF-8", xml_declaration=True)
    os.replace(temp, path)  # nunca un XML a medias si rekordbox lo está leyendo
    return {"path": path, **summary}
