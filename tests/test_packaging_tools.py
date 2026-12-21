from pathlib import Path

from backend import soundcloud_service
from backend.soundcloud_service import build_command


def test_soundcloud_track_uses_single_file_template(tmp_path):
    command = build_command("yt-dlp", "https://soundcloud.com/artist/song", tmp_path, "ffmpeg.exe")
    assert "--no-playlist" in command
    assert command[command.index("--ffmpeg-location") + 1] == "ffmpeg.exe"
    template = command[command.index("-o") + 1]
    assert template == str(tmp_path / "%(title)s.%(ext)s")


def test_soundcloud_set_downloads_into_playlist_folder(tmp_path):
    command = build_command("yt-dlp", "https://soundcloud.com/artist/sets/mix", tmp_path, None)
    assert "--yes-playlist" in command
    assert "--ignore-errors" in command
    assert "--ffmpeg-location" not in command
    template = command[command.index("-o") + 1]
    assert "%(playlist_title)s" in template


def test_soundcloud_set_returns_folder(tmp_path, monkeypatch):
    folder = tmp_path / "Mi set"
    folder.mkdir()
    song = folder / "01 - tema.opus"
    song.write_bytes(b"x")

    class Result:
        returncode = 0
        stdout = f"{song}\n"
        stderr = ""

    converted = []

    def fake_convert(path):
        converted.append(path)
        return path.with_suffix(".aiff")

    monkeypatch.setattr(soundcloud_service, "ensure_ytdlp", lambda: "yt-dlp")
    monkeypatch.setattr(soundcloud_service, "_ffmpeg_location", lambda: None)
    monkeypatch.setattr(soundcloud_service, "run_ytdlp_streaming", lambda *a, **k: Result())
    monkeypatch.setattr(soundcloud_service, "convert_to_dj_aiff", fake_convert)
    assert soundcloud_service.download_soundcloud("https://soundcloud.com/a/sets/b", tmp_path) == str(folder)
    assert converted == [song]


def test_soundcloud_keeps_original_audio_for_aiff_conversion(tmp_path):
    command = build_command("yt-dlp", "https://soundcloud.com/artist/song", tmp_path, None)
    assert command[command.index("-f") + 1] == "bestaudio/best"
    assert "--audio-format" not in command
    assert "--embed-metadata" in command


def test_ffmpeg_prefers_downloaded_copy(tmp_path, monkeypatch):
    from backend import audio_conversion

    (tmp_path / "ffmpeg.exe").write_bytes(b"x")
    monkeypatch.setattr(audio_conversion.shutil, "which", lambda _name: None)
    monkeypatch.setattr(audio_conversion, "tools_dir", lambda: tmp_path)
    assert audio_conversion._ffmpeg_executable() == str(tmp_path / "ffmpeg.exe")


def test_autostart_command_runs_in_background():
    from backend import desktop

    assert desktop._autostart_command().endswith(f" {desktop.BACKGROUND_FLAG}")


def test_installer_and_spec_do_not_bundle_heavy_tools():
    root = Path(__file__).resolve().parent.parent
    spec = (root / "packaging" / "soulseek.spec").read_text(encoding="utf-8")
    assert "lucidadl\", \"playwright" not in spec.split("excludes")[0]
    assert "console=False" in spec
    assert "frontend/dist" in spec  # la ventana carga la interfaz empaquetada
    iss = (root / "packaging" / "installer.iss").read_text(encoding="utf-8")
    assert "PrivilegesRequired=lowest" in iss
    assert "\\ffmpeg.exe" in iss


def test_url_protocol_registration_points_to_current_exe(monkeypatch):
    import sys
    import types

    from backend import desktop

    written = {}

    class Key:
        def __init__(self, path):
            self.path = path

        def __enter__(self):
            return self

        def __exit__(self, *exc):
            return False

    fake = types.SimpleNamespace(
        HKEY_CURRENT_USER="HKCU",
        REG_SZ=1,
        CreateKey=lambda root, path: Key(path),
        SetValueEx=lambda key, name, _r, _t, value: written.__setitem__((key.path, name), value),
    )
    monkeypatch.setitem(sys.modules, "winreg", fake)
    monkeypatch.setattr(desktop.os, "name", "nt")
    monkeypatch.setattr(desktop.sys, "executable", r"C:\Apps\s2s\spotify2soulseek.exe")
    desktop.register_url_protocol()

    base = r"Software\Classes\spotify2soulseek"
    assert written[(base, "URL Protocol")] == ""
    command = written[(base + r"\shell\open\command", "")]
    assert command == r'"C:\Apps\s2s\spotify2soulseek.exe" --from-web "%1"'


def test_launch_from_web_does_not_open_browser(monkeypatch):
    from backend import desktop

    monkeypatch.setattr(desktop.sys, "argv", ["app.exe", "--from-web", "spotify2soulseek://open"])
    assert desktop.launched_quietly()
    monkeypatch.setattr(desktop.sys, "argv", ["app.exe", "spotify2soulseek://open"])
    assert desktop.launched_quietly()
    monkeypatch.setattr(desktop.sys, "argv", ["app.exe"])
    assert not desktop.launched_quietly()


def test_app_mode_file(tmp_path, monkeypatch):
    from backend import desktop

    monkeypatch.delenv("SOULSEEK_MODE", raising=False)
    monkeypatch.setattr(desktop, "_mode_path", lambda: tmp_path / "mode.txt")
    assert desktop.app_mode() == "window"
    desktop.set_app_mode("server")
    assert (tmp_path / "mode.txt").read_text(encoding="utf-8") == "server"
    assert desktop.app_mode() == "server"
    desktop.set_app_mode("window")
    assert not (tmp_path / "mode.txt").exists()
    (tmp_path / "mode.txt").write_text("cualquier-cosa", encoding="utf-8")
    assert desktop.app_mode() == "window"


def test_soundcloud_collection_urls():
    from backend.soundcloud_service import is_collection_url

    for url in (
        "https://soundcloud.com/artist/sets/mix",
        "https://soundcloud.com/artist/sets/mix/s-SECRET",
        "https://soundcloud.com/artist",
        "https://soundcloud.com/artist/",
        "https://soundcloud.com/artist/tracks",
        "https://soundcloud.com/artist/albums",
        "https://soundcloud.com/artist/likes",
        "https://soundcloud.com/artist/reposts",
        "https://soundcloud.com/artist/popular-tracks",
        "https://soundcloud.com/artist/song/recommended",
        "https://soundcloud.com/stations/track/artist/song",
    ):
        assert is_collection_url(url), url
    for url in (
        "https://soundcloud.com/artist/song",
        "https://soundcloud.com/artist/song?in=artist/sets/mix",
        "https://soundcloud.com/artist/song/s-SECRET",
    ):
        assert not is_collection_url(url), url


def test_soundcloud_profile_downloads_as_playlist(tmp_path):
    command = build_command("yt-dlp", "https://soundcloud.com/artist/likes", tmp_path, None)
    assert "--yes-playlist" in command
    assert "%(playlist_title)s" in command[command.index("-o") + 1]


def test_soundcloud_search_includes_playlists(monkeypatch):
    monkeypatch.setattr(soundcloud_service, "ytdlp_flat_search", lambda *a: [
        {"id": 1, "title": "Tema", "webpage_url": "https://soundcloud.com/a/tema", "uploader": "A"},
    ])
    monkeypatch.setattr(soundcloud_service, "_api_get", lambda endpoint, params: {"collection": [
        {
            "id": 7, "title": "Mi set", "permalink_url": "https://soundcloud.com/a/sets/mi-set",
            "track_count": 12, "duration": 3_600_000, "is_album": False,
            "artwork_url": "https://i1.sndcdn.com/artworks-x-large.jpg", "user": {"username": "A"},
        },
        {"id": 8, "title": "Vacío", "permalink_url": "https://soundcloud.com/a/sets/vacio", "track_count": 0},
    ]})
    results = soundcloud_service.search_soundcloud("algo")
    assert [r["kind"] for r in results] == ["track", "playlist"]
    playlist = results[1]
    assert playlist["track_count"] == 12
    assert playlist["duration"] == 3600
    assert playlist["thumbnail"].endswith("-t300x300.jpg")


def test_soundcloud_search_survives_playlist_errors(monkeypatch):
    monkeypatch.setattr(soundcloud_service, "ytdlp_flat_search", lambda *a: [])

    def boom(*_a):
        raise RuntimeError("sin red")

    monkeypatch.setattr(soundcloud_service, "_api_get", boom)
    assert soundcloud_service.search_soundcloud("algo") == []
