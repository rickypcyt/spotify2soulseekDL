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
    song = folder / "01 - tema.flac"
    song.write_bytes(b"x")

    class Result:
        returncode = 0
        stdout = f"{song}\n"
        stderr = ""

    monkeypatch.setattr(soundcloud_service, "ensure_ytdlp", lambda: "yt-dlp")
    monkeypatch.setattr(soundcloud_service, "_ffmpeg_location", lambda: None)
    monkeypatch.setattr(soundcloud_service.subprocess, "run", lambda *a, **k: Result())
    assert soundcloud_service.download_soundcloud("https://soundcloud.com/a/sets/b", tmp_path) == str(folder)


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
    iss = (root / "packaging" / "installer.iss").read_text(encoding="utf-8")
    assert "PrivilegesRequired=lowest" in iss
    assert "\\ffmpeg.exe" in iss
