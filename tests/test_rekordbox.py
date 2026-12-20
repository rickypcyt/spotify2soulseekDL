import xml.etree.ElementTree as ET

import pytest
from mutagen import File as MutagenFile

from backend import audio_tags
from backend.audio_info import _comment
from backend.rekordbox_export import export_rekordbox_xml, location_url
from tests.test_metadata import MAKERS, make_mp3, make_wav

DJ_TAGS = {"title": "Track", "artist": "Artista", "label": "Sello X", "remixer": "Fulano", "comment": "8A energía 7"}


@pytest.mark.parametrize("suffix", sorted(MAKERS))
def test_label_remixer_comment_roundtrip(tmp_path, suffix):
    path = tmp_path / f"song{suffix}"
    MAKERS[suffix](path)
    audio_tags.write_tags(str(path), DJ_TAGS)
    details = audio_tags.read_tag_details(str(path))
    assert (details["label"], details["remixer"]) == ("Sello X", "Fulano")
    assert _comment(MutagenFile(str(path))) == "8A energía 7"
    # Reescribir el comentario lo sustituye (no se acumulan).
    audio_tags.write_tags(str(path), {"comment": "otro"})
    assert _comment(MutagenFile(str(path))) == "otro"


@pytest.mark.parametrize(
    ("title", "remixer"),
    [
        ("Song (Fulano Remix)", "Fulano"),
        ("Song - Mengano & Zutano Remix", "Mengano & Zutano"),
        ("Song [Peggy Gou Edit]", "Peggy Gou"),
        ("Song (Extended Mix)", ""),
        ("Song (Original Mix)", ""),
        ("Song - Radio Edit", ""),
        ("Song", ""),
    ],
)
def test_remixer_from_title(title, remixer):
    assert audio_tags.remixer_from_title(title) == remixer


def test_export_builds_collection_and_playlists(tmp_path):
    (tmp_path / "House" / "Deep").mkdir(parents=True)
    (tmp_path / "Techno").mkdir()
    (tmp_path / "temp").mkdir()
    make_mp3(tmp_path / "suelta.mp3")
    make_mp3(tmp_path / "House" / "a b.mp3")
    make_wav(tmp_path / "House" / "Deep" / "c.wav")
    make_mp3(tmp_path / "Techno" / "d.mp3")
    make_mp3(tmp_path / "temp" / "preview.mp3")
    (tmp_path / "Techno" / "x.opus").write_bytes(b"no")
    audio_tags.write_tags(str(tmp_path / "Techno" / "d.mp3"), DJ_TAGS)

    result = export_rekordbox_xml(str(tmp_path))
    assert result["tracks"] == 4
    assert result["skipped"] == 1

    root = ET.parse(result["path"]).getroot()
    tracks = {t.get("Location"): t for t in root.find("COLLECTION")}
    d = tracks[location_url(str(tmp_path / "Techno" / "d.mp3"))]
    assert (d.get("Name"), d.get("Artist"), d.get("Label"), d.get("Remixer")) == ("Track", "Artista", "Sello X", "Fulano")
    assert d.get("Kind") == "MP3 File"
    assert "%20" in location_url(str(tmp_path / "House" / "a b.mp3"))

    app = root.find("PLAYLISTS/NODE/NODE")
    names = [(n.get("Name"), n.get("Type")) for n in app]
    assert names == [("Canciones sueltas", "1"), ("House", "0"), ("Techno", "1")]
    house = app[1]
    assert [(n.get("Name"), n.get("Type")) for n in house] == [("House", "1"), ("Deep", "1")]
    assert house[0].get("Entries") == "1"
