import struct
import time
import wave
from types import SimpleNamespace

import pytest

from backend import audio_tags, metadata_service
from backend.metadata_service import MetadataService, title_artist_guesses
from backend.spotify_auth import SpotifyAuthManager, normalize_title

PNG = b"\x89PNG\r\n\x1a\n" + b"0" * 32


# ---- archivos de audio mínimos (sin ffmpeg) -------------------------------------
def make_wav(path):
    with wave.open(str(path), "wb") as wav:
        wav.setnchannels(1)
        wav.setsampwidth(2)
        wav.setframerate(8000)
        wav.writeframes(b"\x00\x00" * 800)


def make_aiff(path):
    rate_80bit = bytes.fromhex("400CFA00000000000000")  # 8000 Hz en coma flotante extendida
    comm = struct.pack(">hLh", 1, 800, 16) + rate_80bit
    ssnd = struct.pack(">LL", 0, 0) + b"\x00\x00" * 800
    body = b"AIFF" + b"COMM" + struct.pack(">L", len(comm)) + comm + b"SSND" + struct.pack(">L", len(ssnd)) + ssnd
    path.write_bytes(b"FORM" + struct.pack(">L", len(body)) + body)


def make_flac(path):
    # Bloque STREAMINFO: 4096/4096 muestras, 8000 Hz, mono, 16 bits, sin frames.
    bits = (8000 << 44) | (0 << 41) | (15 << 36)
    info = struct.pack(">HH", 4096, 4096) + b"\x00" * 6 + bits.to_bytes(8, "big") + b"\x00" * 16
    path.write_bytes(b"fLaC" + bytes([0x80]) + len(info).to_bytes(3, "big") + info)


def make_mp3(path):
    # Un frame MPEG-1 Layer III de 128 kbps / 44,1 kHz repetido.
    frame = b"\xff\xfb\x90\x00" + b"\x00" * 413
    path.write_bytes(frame * 10)


MAKERS = {".wav": make_wav, ".aiff": make_aiff, ".flac": make_flac, ".mp3": make_mp3}

FULL_TAGS = {
    "title": "Get Lucky",
    "artist": "Daft Punk, Pharrell Williams",
    "album": "Random Access Memories",
    "album_artist": "Daft Punk",
    "track_number": 8,
    "track_total": 13,
    "disc_number": 1,
    "date": "2013-05-17",
    "isrc": "USQX91300108",
    "genre": "Electro",
    "bpm": 116,
}


@pytest.mark.parametrize("suffix", sorted(MAKERS))
def test_write_and_read_tags_in_every_format(tmp_path, suffix):
    path = tmp_path / f"song{suffix}"
    MAKERS[suffix](path)
    assert audio_tags.can_write_tags(str(path))

    audio_tags.write_tags(str(path), FULL_TAGS)
    audio_tags.embed_cover(str(path), PNG, "image/png")

    assert audio_tags.read_tags(str(path)) == {
        "title": "Get Lucky",
        "artist": "Daft Punk, Pharrell Williams",
        "album": "Random Access Memories",
        "has_cover": True,
    }
    assert audio_tags.extract_embedded_cover(str(path)) == (PNG, "image/png")


def test_write_tags_keeps_fields_not_given(tmp_path):
    path = tmp_path / "song.flac"
    make_flac(path)
    audio_tags.write_tags(str(path), FULL_TAGS)
    audio_tags.write_tags(str(path), {"title": "Nuevo", "album": ""})  # vacío = no tocar
    assert audio_tags.read_tags(str(path))["title"] == "Nuevo"
    assert audio_tags.read_tags(str(path))["album"] == "Random Access Memories"


def test_track_and_disc_numbers_in_id3(tmp_path):
    from mutagen.id3 import ID3

    path = tmp_path / "song.mp3"
    make_mp3(path)
    audio_tags.write_tags(str(path), FULL_TAGS)
    id3 = ID3(str(path))
    assert str(id3["TRCK"]) == "8/13"
    assert str(id3["TPOS"]) == "1"
    assert str(id3["TSRC"]) == "USQX91300108"
    assert str(id3["TPE2"]) == "Daft Punk"


def test_unknown_field_is_rejected(tmp_path):
    path = tmp_path / "song.wav"
    make_wav(path)
    with pytest.raises(ValueError):
        audio_tags.write_tags(str(path), {"titel": "x"})


def test_aiff_is_audio_and_aac_is_not_writable():
    assert audio_tags.is_audio_path("a/b.AIF")
    assert audio_tags.is_audio_path("a/b.aac")
    assert not audio_tags.can_write_tags("a/b.aac")


# ---- coincidencias con Spotify -------------------------------------------------------
@pytest.mark.parametrize(
    ("a", "b", "same"),
    [
        ("Get Lucky (feat. Pharrell Williams)", "Get Lucky", True),
        ("Hey Jude - Remastered 2015", "Hey Jude", True),
        ("Strobe (Original Mix)", "Strobe", True),
        ("Café del Mar", "Cafe Del Mar", True),
        ("Song - Extended Mix", "Song", False),
        ("Bohemian Rhapsody - Live Aid", "Bohemian Rhapsody", False),
        ("Song - Radio Edit", "Song", False),
    ],
)
def test_normalize_title(a, b, same):
    assert (normalize_title(a) == normalize_title(b)) is same


def test_title_artist_guesses():
    assert title_artist_guesses("x/01 - Daft Punk - Get Lucky.mp3", {}) == [
        ("Daft Punk", "Get Lucky"),
        ("Get Lucky", "Daft Punk"),
    ]
    assert title_artist_guesses("x/Song.mp3", {"title": "T", "artist": "A"}) == [("T", "A")]
    assert title_artist_guesses("x/sin_separador.mp3", {}) == []


def _manager_with_search(items):
    manager = SpotifyAuthManager.__new__(SpotifyAuthManager)
    fake = SimpleNamespace(search=lambda **_: {"tracks": {"items": items}})
    manager._app_client = lambda: fake
    return manager


def test_find_track_id_requires_title_and_artist_match():
    items = [
        {"id": "wrongversion000000000a", "name": "Get Lucky - Extended Mix", "artists": [{"name": "Daft Punk"}]},
        {"id": "otherartist0000000000a", "name": "Get Lucky", "artists": [{"name": "Someone Else"}]},
        {"id": "rightone00000000000000", "name": "Get Lucky (feat. Pharrell Williams)", "artists": [{"name": "Daft Punk"}]},
    ]
    manager = _manager_with_search(items)
    assert manager.find_track_id("Get Lucky", "Daft Punk") == "rightone00000000000000"
    assert manager.find_track_id("Get Lucky", "Nobody") == ""
    assert manager.find_track_id("", "Daft Punk") == ""


# ---- servicio ------------------------------------------------------------------------
SPOTIFY_ID = "2Foc5Q5nqNiosCNqttzHof"


class FakeSpotify:
    def __init__(self, found=SPOTIFY_ID):
        self.found = found
        self.searches = []

    def get_full_track_metadata(self, track_key):
        assert track_key == SPOTIFY_ID
        return {
            **{k: v for k, v in FULL_TAGS.items() if k != "bpm"},
            "track_key": SPOTIFY_ID,
            "track_name": "Get Lucky",
            "artists": "Daft Punk Pharrell Williams",
            "cover_url": "https://i.scdn.co/image/abc",
        }

    def find_track_id(self, title, artist):
        self.searches.append((title, artist))
        return self.found


@pytest.fixture
def service(tmp_path, monkeypatch):
    registered = []
    monkeypatch.setattr(metadata_service, "download_cover", lambda url: (PNG, "image/png"))
    monkeypatch.setattr(metadata_service, "register_library_track", lambda *args: registered.append(args))
    monkeypatch.setattr(metadata_service, "get_library_track_by_path", lambda rel: None)
    logs = []
    state = SimpleNamespace(
        current_downloads_dir=str(tmp_path),
        spotify_auth=FakeSpotify(),
        logs=SimpleNamespace(add=logs.append),
    )
    svc = MetadataService(state)
    svc.registered = registered
    svc.log_lines = logs
    return svc


def run_fix(service):
    service.start_fix_library()
    deadline = time.monotonic() + 10
    while service.fix_status()["running"] and time.monotonic() < deadline:
        time.sleep(0.01)
    return service.fix_status()


def test_apply_writes_everything_and_links_file(service, tmp_path):
    path = tmp_path / "Get Lucky - Daft Punk.flac"
    make_flac(path)
    result = service.apply(str(path), path.name, SPOTIFY_ID)
    assert result["cover_embedded"] is True
    assert audio_tags.read_tags(str(path))["album"] == "Random Access Memories"
    assert service.registered[0][0] == SPOTIFY_ID


def test_apply_keeps_existing_cover(service, tmp_path):
    path = tmp_path / "song.wav"
    make_wav(path)
    own = b"\xff\xd8\xff" + b"1" * 20
    audio_tags.embed_cover(str(path), own, "image/jpeg")
    result = service.apply(str(path), path.name, SPOTIFY_ID)
    assert result["cover_embedded"] is False
    assert audio_tags.extract_embedded_cover(str(path))[0] == own


def test_apply_falls_back_to_download_names_without_id(service, tmp_path):
    path = tmp_path / "song.mp3"
    make_mp3(path)
    service.apply(str(path), path.name, "file:song.mp3", {"track_name": "T", "artists": "A"})
    assert audio_tags.read_tags(str(path))["title"] == "T"
    assert service.registered == []


def test_fix_library_counts_and_skips(service, tmp_path):
    make_flac(tmp_path / "Daft Punk - Get Lucky.flac")  # sin tags: se arregla
    complete = tmp_path / "completa.wav"
    make_wav(complete)
    audio_tags.write_tags(str(complete), {"title": "T", "artist": "A", "album": "B"})
    audio_tags.embed_cover(str(complete), PNG, "image/png")
    (tmp_path / "temp").mkdir()
    make_wav(tmp_path / "temp" / "ignorada.wav")  # carpeta de previews: no se toca
    (tmp_path / "notas.txt").write_text("x")

    status = run_fix(service)
    assert status["total"] == 2
    assert (status["fixed"], status["already_ok"], status["no_match"], status["errors"]) == (1, 1, 0, 0)
    assert audio_tags.read_tags(str(tmp_path / "Daft Punk - Get Lucky.flac"))["title"] == "Get Lucky"
    assert service.state.spotify_auth.searches[0] == ("Daft Punk", "Get Lucky")


def test_fix_library_reports_files_without_match(service, tmp_path):
    service.state.spotify_auth.found = ""
    make_mp3(tmp_path / "Artista - Desconocida.mp3")
    status = run_fix(service)
    assert status["no_match"] == 1
    assert status["no_match_files"] == ["Artista - Desconocida.mp3"]
