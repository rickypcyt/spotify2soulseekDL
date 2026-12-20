"""Lectura y escritura de tags y portadas en archivos de audio.

Formatos: MP3, WAV y AIFF (ID3), FLAC, OGG y Opus (Vorbis comments) y M4A/MP4.
"""

from __future__ import annotations

import base64
import os
import re
from collections.abc import Iterator
from contextlib import contextmanager
from typing import Any

from mutagen import File as MutagenFile
from mutagen.aiff import AIFF
from mutagen.flac import FLAC, Picture
from mutagen.id3 import (
    APIC,
    COMM,
    ID3,
    TALB,
    TBPM,
    TCON,
    TDRC,
    TIT2,
    TPE1,
    TPE2,
    TPE4,
    TPOS,
    TPUB,
    TRCK,
    TSRC,
    ID3NoHeaderError,
)
from mutagen.mp4 import MP4, AtomDataType, MP4Cover, MP4FreeForm
from mutagen.wave import WAVE

AUDIO_SUFFIXES = {".mp3", ".flac", ".m4a", ".mp4", ".ogg", ".oga", ".opus", ".aac", ".wav", ".aiff", ".aif"}
_ID3_SUFFIXES = {".mp3", ".wav", ".aiff", ".aif"}
_VORBIS_SUFFIXES = {".flac", ".ogg", ".oga", ".opus"}
_MP4_SUFFIXES = {".m4a", ".mp4"}

# Campos que entiende write_tags(). Los vacíos o None no se escriben (no borran nada).
TAG_FIELDS = (
    "title",
    "artist",
    "album",
    "album_artist",
    "track_number",
    "track_total",
    "disc_number",
    "disc_total",
    "date",
    "isrc",
    "genre",
    "bpm",
    "label",
    "remixer",
    "comment",
)

# «(Fulano Remix)», «- Mengano Edit»… → remixer. No cuentan las versiones sin
# autor («Extended Mix», «Radio Edit», «Original Mix»…).
_REMIX_RE = re.compile(
    r"[(\[\-–—]\s*([^()\[\]]+?)\s+(?:re-?mix|re-?edit|edit|rework|bootleg|flip|refix|remake|dub|vip|mix)\s*[)\]]?\s*$",
    re.IGNORECASE,
)
_NOT_REMIXERS = {
    "original", "extended", "radio", "club", "dub", "vocal", "instrumental", "short", "long", "album",
    "single", "main", "clean", "explicit", "edit", "full", "the", "mixed", "12\"", "7\"",
}


def remixer_from_title(title: str) -> str:
    """Remixer que aparece en el título: «Track (Fulano Remix)» → «Fulano»."""
    match = _REMIX_RE.search(str(title or "").strip())
    if not match:
        return ""
    name = match.group(1).strip(" -–—")
    words = name.lower().split()
    if not words or all(word in _NOT_REMIXERS for word in words):
        return ""
    return name


def _suffix(path: str) -> str:
    return os.path.splitext(path.lower())[1]


def is_audio_path(path: str) -> bool:
    return _suffix(path) in AUDIO_SUFFIXES


def can_write_tags(path: str) -> bool:
    return _suffix(path) in _ID3_SUFFIXES | _VORBIS_SUFFIXES | _MP4_SUFFIXES


def _image_mime(data: bytes, fallback: str = "image/jpeg") -> str:
    if data.startswith(b"\x89PNG"):
        return "image/png"
    if data.startswith(b"GIF8"):
        return "image/gif"
    if data.startswith(b"\xff\xd8\xff"):
        return "image/jpeg"
    if data.startswith(b"RIFF") and data[8:12] == b"WEBP":
        return "image/webp"
    return fallback


# ---- contenedores ----------------------------------------------------------------
@contextmanager
def _id3_tags(path: str) -> Iterator[ID3]:
    """Tags ID3 de un MP3, WAV o AIFF; se guardan al salir del bloque."""
    if _suffix(path) == ".mp3":
        # ID3 directo: abre MP3 aunque mutagen no reconozca bien sus frames de audio.
        try:
            tags = ID3(path)
        except ID3NoHeaderError:
            tags = ID3()
        yield tags
        tags.save(path)
        return
    audio = WAVE(path) if _suffix(path) == ".wav" else AIFF(path)
    if audio.tags is None:
        audio.add_tags()
    yield audio.tags
    audio.save()


@contextmanager
def _vorbis(path: str) -> Iterator[Any]:
    audio = FLAC(path) if _suffix(path) == ".flac" else MutagenFile(path)
    if audio is None:
        raise ValueError("No se pudo abrir el archivo de audio")
    if audio.tags is None:
        audio.add_tags()
    yield audio
    audio.save()


@contextmanager
def _mp4(path: str) -> Iterator[MP4]:
    audio = MP4(path)
    if audio.tags is None:
        audio.add_tags()
    yield audio
    audio.save()


# ---- escritura ---------------------------------------------------------------------
def _clean(tags: dict[str, Any]) -> dict[str, Any]:
    unknown = set(tags) - set(TAG_FIELDS)
    if unknown:
        raise ValueError(f"Campos de tag desconocidos: {sorted(unknown)}")
    return {key: value for key, value in tags.items() if value not in (None, "", 0)}


def _int(value: Any) -> int:
    try:
        return int(value)
    except (TypeError, ValueError):
        return 0


def _pair(number: Any, total: Any) -> str:
    number, total = _int(number), _int(total)
    return f"{number}/{total}" if total else str(number)


def _bpm_text(value: Any) -> str:
    return str(round(float(value), 2))


def write_tags(path: str, tags: dict[str, Any]) -> None:
    """Escribe los campos dados (ver TAG_FIELDS). Los que no se pasan se dejan como estaban."""
    tags = _clean(tags)
    if not tags:
        return
    suffix = _suffix(path)

    if suffix in _ID3_SUFFIXES:
        frames = {
            "title": lambda v: TIT2(encoding=3, text=str(v)),
            "artist": lambda v: TPE1(encoding=3, text=str(v)),
            "album": lambda v: TALB(encoding=3, text=str(v)),
            "album_artist": lambda v: TPE2(encoding=3, text=str(v)),
            "date": lambda v: TDRC(encoding=3, text=str(v)),
            "isrc": lambda v: TSRC(encoding=3, text=str(v)),
            "genre": lambda v: TCON(encoding=3, text=str(v)),
            "bpm": lambda v: TBPM(encoding=3, text=_bpm_text(v)),
            "label": lambda v: TPUB(encoding=3, text=str(v)),
            "remixer": lambda v: TPE4(encoding=3, text=str(v)),
        }
        with _id3_tags(path) as id3:
            for field, build in frames.items():
                if field in tags:
                    frame = build(tags[field])
                    id3.delall(frame.FrameID)
                    id3.add(frame)
            if "comment" in tags:
                # Solo el comentario «normal» (sin descripción), el que muestran rekordbox
                # y compañía; los internos con descripción (iTunNORM…) se respetan.
                for frame in list(id3.getall("COMM")):
                    if not frame.desc:
                        del id3[frame.HashKey]
                id3.add(COMM(encoding=3, lang="eng", desc="", text=str(tags["comment"])))
            if "track_number" in tags:
                id3.delall("TRCK")
                id3.add(TRCK(encoding=3, text=_pair(tags["track_number"], tags.get("track_total"))))
            if "disc_number" in tags:
                id3.delall("TPOS")
                id3.add(TPOS(encoding=3, text=_pair(tags["disc_number"], tags.get("disc_total"))))
        return

    if suffix in _VORBIS_SUFFIXES:
        keys = {
            "title": "TITLE",
            "artist": "ARTIST",
            "album": "ALBUM",
            "album_artist": "ALBUMARTIST",
            "track_number": "TRACKNUMBER",
            "track_total": "TRACKTOTAL",
            "disc_number": "DISCNUMBER",
            "disc_total": "DISCTOTAL",
            "date": "DATE",
            "isrc": "ISRC",
            "genre": "GENRE",
            "bpm": "BPM",
            "label": "LABEL",
            "remixer": "REMIXER",
            "comment": "COMMENT",
        }
        with _vorbis(path) as audio:
            for field, key in keys.items():
                if field in tags:
                    value = _bpm_text(tags[field]) if field == "bpm" else str(tags[field])
                    audio[key] = [value]
        return

    if suffix in _MP4_SUFFIXES:
        keys = {
            "title": "\xa9nam",
            "artist": "\xa9ART",
            "album": "\xa9alb",
            "album_artist": "aART",
            "date": "\xa9day",
            "genre": "\xa9gen",
            "comment": "\xa9cmt",
        }
        with _mp4(path) as audio:
            for field, key in keys.items():
                if field in tags:
                    audio[key] = [str(tags[field])]
            if "track_number" in tags:
                audio["trkn"] = [(_int(tags["track_number"]), _int(tags.get("track_total")))]
            if "disc_number" in tags:
                audio["disk"] = [(_int(tags["disc_number"]), _int(tags.get("disc_total")))]
            if "isrc" in tags:
                audio["----:com.apple.iTunes:ISRC"] = [MP4FreeForm(str(tags["isrc"]).encode("utf-8"))]
            for field, name in (("label", "LABEL"), ("remixer", "REMIXER")):
                if field in tags:
                    audio[f"----:com.apple.iTunes:{name}"] = [MP4FreeForm(str(tags[field]).encode("utf-8"))]
            if "bpm" in tags:
                audio["tmpo"] = [int(round(float(tags["bpm"])))]
        return

    raise ValueError("Formato de audio no compatible para editar metadata")


def write_audio_metadata(path: str, track_name: str, artists: str, album: str = "") -> None:
    write_tags(path, {"title": track_name, "artist": artists, "album": album})


def write_bpm(path: str, bpm: float) -> None:
    if _suffix(path) not in _ID3_SUFFIXES | _VORBIS_SUFFIXES | _MP4_SUFFIXES:
        raise ValueError("Formato de audio no compatible para insertar BPM")
    write_tags(path, {"bpm": float(bpm)})


def _picture(data: bytes, mime: str) -> Picture:
    picture = Picture()
    picture.type = 3  # portada frontal
    picture.mime = mime
    picture.desc = "Cover"
    picture.data = data
    return picture


def embed_cover(path: str, data: bytes, mime: str) -> None:
    suffix = _suffix(path)
    if suffix in _ID3_SUFFIXES:
        with _id3_tags(path) as id3:
            id3.delall("APIC")
            id3.add(APIC(encoding=3, mime=mime, type=3, desc="Cover", data=data))
        return
    if suffix == ".flac":
        audio = FLAC(path)
        audio.clear_pictures()
        audio.add_picture(_picture(data, mime))
        audio.save()
        return
    if suffix in _MP4_SUFFIXES:
        with _mp4(path) as audio:
            image_format = AtomDataType.PNG if mime == "image/png" else AtomDataType.JPEG
            audio["covr"] = [MP4Cover(data, imageformat=image_format)]
        return
    if suffix in _VORBIS_SUFFIXES:
        with _vorbis(path) as audio:
            encoded = base64.b64encode(_picture(data, mime).write()).decode("ascii")
            audio["metadata_block_picture"] = [encoded]
        return
    raise ValueError("Formato de audio no compatible para insertar portada")


# ---- lectura ---------------------------------------------------------------------
def extract_embedded_cover(path: str) -> tuple[bytes, str] | None:
    try:
        audio = MutagenFile(path)
    except Exception:
        return None
    if audio is None:
        return None

    pictures = getattr(audio, "pictures", None) or []
    if pictures:
        picture = pictures[0]
        data = bytes(picture.data)
        if data:
            return data, picture.mime or _image_mime(data)

    tags = getattr(audio, "tags", None)
    if not tags:
        return None

    apic_tags = tags.getall("APIC") if hasattr(tags, "getall") else []
    if apic_tags:
        picture = apic_tags[0]
        data = bytes(picture.data)
        if data:
            return data, picture.mime or _image_mime(data)

    metadata_picture = tags.get("metadata_block_picture")
    if metadata_picture:
        encoded = metadata_picture[0] if isinstance(metadata_picture, list) else metadata_picture
        try:
            picture = Picture(base64.b64decode(encoded))
            data = bytes(picture.data)
            if data:
                return data, picture.mime or _image_mime(data)
        except Exception:
            pass

    covers = tags.get("covr")
    if covers:
        data = bytes(covers[0])
        if data:
            return data, _image_mime(data)

    return None


def tag_field(audio: Any, *names: str) -> str:
    """Primer valor no vacío entre varios nombres de tag (ID3, Vorbis o MP4)."""
    tags = getattr(audio, "tags", None)
    if tags is None:
        return ""
    for name in names:
        try:
            value = tags.get(name)
        except Exception:
            continue
        if value is None:
            continue
        if hasattr(value, "text"):
            value = value.text
        if isinstance(value, list):
            value = value[0] if value else ""
        if isinstance(value, bytes):  # MP4 freeform (----:com.apple.iTunes:ISRC)
            value = value.decode("utf-8", "replace")
        text = str(value).strip()
        if text:
            return text
    return ""


_BPM_TAGS = ("TBPM", "BPM", "bpm", "tmpo")
_ISRC_TAGS = ("TSRC", "ISRC", "isrc", "----:com.apple.iTunes:ISRC")


def parse_bpm(text: Any) -> float | None:
    """BPM de un tag ("124", "123,5"); 0 o valores absurdos cuentan como sin BPM."""
    try:
        value = float(str(text).strip().replace(",", "."))
    except (TypeError, ValueError):
        return None
    return value if 30 <= value <= 300 else None


def bpm_from_audio(audio: Any) -> float | None:
    """BPM guardado en los tags de un archivo ya abierto con mutagen."""
    return parse_bpm(tag_field(audio, *_BPM_TAGS))


def _open(path: str) -> Any:
    try:
        return MutagenFile(path)
    except Exception:
        return None


def read_bpm(path: str) -> float | None:
    return bpm_from_audio(_open(path))


def read_isrc(path: str) -> str:
    return tag_field(_open(path), *_ISRC_TAGS).upper().replace("-", "")


def _number_field(audio: Any, *names: str) -> str:
    """Número de pista o disco: «3», «3/12» o el par (3, 12) de MP4 → «3»."""
    tags = getattr(audio, "tags", None)
    for name in names:
        try:
            value = tags.get(name) if tags is not None else None
        except Exception:
            continue
        if isinstance(value, list) and value and isinstance(value[0], tuple):
            number = value[0][0] if value[0] else 0
            return str(number) if number else ""
    text = tag_field(audio, *names)
    return text.split("/")[0].strip()


def read_tag_details(path: str) -> dict[str, Any]:
    """Los tags que la app escribe, tal como están ahora en el archivo (para comparar)."""
    audio = _open(path)
    return {
        "title": tag_field(audio, "TIT2", "TITLE", "title", "©nam"),
        "artist": tag_field(audio, "TPE1", "ARTIST", "artist", "©ART"),
        "album": tag_field(audio, "TALB", "ALBUM", "album", "©alb"),
        "album_artist": tag_field(audio, "TPE2", "ALBUMARTIST", "albumartist", "aART"),
        "track_number": _number_field(audio, "TRCK", "TRACKNUMBER", "tracknumber", "trkn"),
        "date": tag_field(audio, "TDRC", "DATE", "date", "©day"),
        "genre": tag_field(audio, "TCON", "GENRE", "genre", "©gen"),
        "isrc": tag_field(audio, *_ISRC_TAGS),
        "label": tag_field(audio, "TPUB", "LABEL", "label", "ORGANIZATION", "----:com.apple.iTunes:LABEL"),
        "remixer": tag_field(audio, "TPE4", "REMIXER", "remixer", "MIXARTIST", "----:com.apple.iTunes:REMIXER"),
        "has_cover": extract_embedded_cover(path) is not None,
    }


def read_tags(path: str) -> dict[str, Any]:
    """Resumen de lo que ya tiene el archivo: título, artista, álbum y si lleva portada."""
    try:
        audio = MutagenFile(path)
    except Exception:
        audio = None
    return {
        "title": tag_field(audio, "TIT2", "TITLE", "title", "\xa9nam"),
        "artist": tag_field(audio, "TPE1", "ARTIST", "artist", "\xa9ART"),
        "album": tag_field(audio, "TALB", "ALBUM", "album", "\xa9alb"),
        "has_cover": extract_embedded_cover(path) is not None,
    }
