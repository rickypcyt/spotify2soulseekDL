import json
from types import SimpleNamespace

import pytest

from backend import external_playlist as ep


@pytest.mark.parametrize(("url", "expected"), [
    ("https://www.youtube.com/playlist?list=PLabc", "youtube"),
    ("https://music.youtube.com/playlist?list=OLAK5uy_x&si=1", "youtube"),
    ("https://www.youtube.com/watch?v=abcdefghijk&list=PLabc", "youtube"),
    ("https://www.youtube.com/watch?v=abcdefghijk", None),
    ("https://soundcloud.com/user/sets/mi-set?si=1", "soundcloud"),
    ("https://soundcloud.com/user/sets/mi-set/s-token", "soundcloud"),
    ("https://soundcloud.com/user/tema?in=user/sets/x", None),
    ("https://on.soundcloud.com/abc", "soundcloud"),
    ("https://open.spotify.com/playlist/37i9dQZF1DXcBWIGoYBM5M", None),
    ("https://evil.com/?u=youtube.com&list=PLabc", None),
    ("--exec=x https://www.youtube.com/playlist?list=PL", None),
    ("daft punk - one more time", None),
])
def test_playlist_source(url, expected):
    assert ep.playlist_source(url) == expected


@pytest.mark.parametrize(("title", "channel", "expected"), [
    ("Daft Punk - One More Time (Official Video)", "Daft Punk", ("Daft Punk", "One More Time")),
    ("Artist - Song [Official Music Video] [4K]", "x", ("Artist", "Song")),
    ("Artist – Song (Extended Mix)", "Label", ("Artist", "Song (Extended Mix)")),
    ("Song (Live Video Mix)", "Artist", ("Artist", "Song (Live Video Mix)")),
    ("One More Time", "Daft Punk - Topic", ("Daft Punk", "One More Time")),
    ("Song - Radio Edit", "Artist - Topic", ("Artist", "Song - Radio Edit")),
    ("Halo", "BeyonceVEVO", ("Beyonce", "Halo")),
    ("(Official Video)", "Canal", ("Canal", "(Official Video)")),
])
def test_split_title(title, channel, expected):
    assert ep.split_title(title, channel) == expected


def test_youtube_playlist(monkeypatch):
    data = {"title": "Mi lista", "entries": [
        {"id": "aaaaaaaaaaa", "title": "A - B (Lyrics)", "channel": "c", "duration": 61.0},
        {"id": "bbbbbbbbbbb", "title": "[Private video]", "channel": None, "duration": None},
        None,
    ]}
    monkeypatch.setattr(ep, "ensure_ytdlp", lambda: "yt-dlp")
    monkeypatch.setattr(ep.subprocess, "run", lambda *a, **k: SimpleNamespace(returncode=0, stdout=json.dumps(data), stderr=""))
    result = ep.load_external_playlist("https://www.youtube.com/playlist?list=PLabc")
    assert result["name"] == "Mi lista"
    assert len(result["tracks"]) == 1
    track = result["tracks"][0]
    assert (track["artists"], track["track_name"], track["search_query"]) == ("A", "B", "A B")
    assert track["duration_ms"] == "61000"
    assert track["source_url"] == "https://www.youtube.com/watch?v=aaaaaaaaaaa"


def test_youtube_playlist_error(monkeypatch):
    monkeypatch.setattr(ep, "ensure_ytdlp", lambda: "yt-dlp")
    monkeypatch.setattr(ep.subprocess, "run", lambda *a, **k: SimpleNamespace(returncode=1, stdout="", stderr="ERROR: does not exist"))
    with pytest.raises(ep.ExternalPlaylistError, match="does not exist"):
        ep.load_external_playlist("https://www.youtube.com/playlist?list=PLabc")


def test_soundcloud_playlist_completes_missing_tracks_in_order(monkeypatch):
    def full(number):
        return {"id": number, "title": f"T{number}", "permalink_url": f"https://soundcloud.com/u/t{number}",
                "user": {"username": "U"}, "duration": 1000 * number}

    total = 120
    calls = []

    def api(endpoint, params):
        calls.append(endpoint)
        if endpoint == "resolve":
            return {"id": 9, "title": "Set", "tracks": [full(1)] + [{"id": n} for n in range(2, total + 1)]}
        ids = [int(n) for n in params["ids"].split(",")]
        assert len(ids) <= 50
        return [full(n) for n in reversed(ids) if n != 7]  # el 7 ya no existe

    monkeypatch.setattr(ep, "_api_get", api)
    result = ep.load_external_playlist("https://soundcloud.com/u/sets/s")
    assert [t["track_name"] for t in result["tracks"]] == [f"T{n}" for n in range(1, total + 1) if n != 7]
    assert result["tracks"][0]["artists"] == "U"
    assert calls == ["resolve", "tracks", "tracks", "tracks"]


def test_short_link_to_single_track_is_rejected(monkeypatch):
    monkeypatch.setattr(ep, "_resolve_short_url", lambda url: "https://soundcloud.com/u/tema")
    with pytest.raises(ep.ExternalPlaylistError, match="no es de una playlist"):
        ep.load_external_playlist("https://on.soundcloud.com/abc")
