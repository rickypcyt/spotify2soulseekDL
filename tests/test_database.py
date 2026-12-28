import sqlite3

import pytest

from backend import database as db


@pytest.fixture
def path(tmp_path):
    return tmp_path / "test.db"


def _rows(path, sql, params=()):
    connection = sqlite3.connect(path)
    try:
        return connection.execute(sql, params).fetchall()
    finally:
        connection.close()


def _library_paths(path):
    return sorted(item["path"] for item in db.get_library_index(path).values())


# ---- esquema y migraciones ---------------------------------------------------
def test_new_database_reaches_latest_schema(path):
    db.initialize_database(db_path=path)
    assert _rows(path, "PRAGMA user_version")[0][0] == db.SCHEMA_VERSION
    tables = {name for (name,) in _rows(path, "SELECT name FROM sqlite_master WHERE type = 'table'")}
    assert "library_tracks" in tables
    assert "last_playlist" not in tables


def test_migrates_pre_versioning_database_keeping_data(path):
    # Base como las crearon versiones antiguas: sin user_version y sin columnas añadidas después.
    connection = sqlite3.connect(path)
    connection.executescript(
        """
        CREATE TABLE settings (key TEXT PRIMARY KEY, value TEXT NOT NULL, updated_at TEXT NOT NULL);
        CREATE TABLE library_tracks (
            track_key TEXT PRIMARY KEY, track_name TEXT NOT NULL, artists TEXT NOT NULL,
            path TEXT NOT NULL, downloaded_at TEXT NOT NULL
        );
        CREATE TABLE last_playlist (id INTEGER PRIMARY KEY, data TEXT NOT NULL, updated_at TEXT NOT NULL);
        INSERT INTO settings VALUES ('provider', 'slskd', '2024-01-01');
        INSERT INTO library_tracks VALUES ('k', 'Song', 'Artist', 'a/song.mp3', '2024-01-01');
        """
    )
    connection.close()

    db.initialize_database(db_path=path)

    assert _rows(path, "PRAGMA user_version")[0][0] == db.SCHEMA_VERSION
    assert db.get_settings(path) == {"provider": "slskd"}
    assert db.get_library_index(path)["k"] == {
        "track_key": "k",
        "track_name": "Song",
        "artists": "Artist",
        "path": "a/song.mp3",
        "cover_url": "",
        "bpm": None,
    }
    assert not _rows(path, "SELECT name FROM sqlite_master WHERE name = 'last_playlist'")


def test_initialize_is_idempotent(path):
    db.initialize_database(db_path=path)
    db.update_settings({"a": 1}, path)
    db.initialize_database(db_path=path)
    assert db.get_settings(path) == {"a": "1"}


def test_failed_operation_rolls_back(path):
    db.update_settings({"a": 1}, path)
    with pytest.raises(RuntimeError), db._connect(path) as connection:
        connection.execute("DELETE FROM settings")
        raise RuntimeError
    assert db.get_settings(path) == {"a": "1"}


def test_recreates_schema_if_file_is_deleted(path):
    db.update_settings({"a": 1}, path)
    path.unlink()
    assert db.get_settings(path) == {}


def test_expired_search_cache_is_purged_on_start(path):
    db.save_search_cache("fresh", [{"q": 1}], path)
    with db._connect(path) as connection:
        connection.execute("INSERT INTO search_cache VALUES ('old', '{}', '2000-01-01T00:00:00+00:00')")
    db.initialize_database(db_path=path)
    assert [url for (url,) in _rows(path, "SELECT playlist_url FROM search_cache")] == ["fresh"]
    assert db.load_search_cache("fresh", path) == [{"q": 1}]


# ---- biblioteca --------------------------------------------------------------
def test_downloaded_at_keeps_first_download_date(path):
    db.register_library_track("k", "Song", "Artist", "a/song.mp3", db_path=path)
    first = _rows(path, "SELECT downloaded_at FROM library_tracks")[0][0]

    db.update_library_bpm("k", 128, path)
    db.update_library_metadata_by_path("a/song.mp3", "New", "Name", path)
    db.move_library_path("a/song.mp3", "b/song.mp3", path)
    db.register_library_track("k", "New", "Name", "b/song.mp3", db_path=path)

    assert _rows(path, "SELECT downloaded_at, bpm, path FROM library_tracks") == [(first, 128.0, "b/song.mp3")]


def test_update_library_bpm_by_path(path):
    db.register_library_track("k", "Song", "Artist", "a/song.mp3", db_path=path)
    db.update_library_bpm_by_path("a\song.mp3", 174.0, path)
    db.update_library_bpm_by_path("otra/cancion.mp3", 90.0, path)  # no registrada: no hace nada
    assert _rows(path, "SELECT bpm FROM library_tracks") == [(174.0,)]


def test_move_folder_updates_its_contents_only(path):
    db.register_library_track("1", "", "", "folder_x/a.mp3", db_path=path)
    db.register_library_track("2", "", "", "folder_x/sub/b.mp3", db_path=path)
    db.register_library_track("3", "", "", "folderXx/c.mp3", db_path=path)
    db.move_library_path("folder_x", "renamed", path)
    assert _library_paths(path) == ["folderXx/c.mp3", "renamed/a.mp3", "renamed/sub/b.mp3"]


def test_remove_folder_treats_wildcards_literally(path):
    db.register_library_track("1", "", "", "folder_x/a.mp3", db_path=path)
    db.register_library_track("2", "", "", "folderXx/b.mp3", db_path=path)
    db.register_library_track("3", "", "", "50%/c.mp3", db_path=path)
    db.register_library_track("4", "", "", "50abc/d.mp3", db_path=path)
    db.remove_library_paths("folder_x", path)
    db.remove_library_paths("50%\\", path)  # barra de Windows al final
    assert _library_paths(path) == ["50abc/d.mp3", "folderXx/b.mp3"]


# ---- estados de playlist -----------------------------------------------------
def test_status_none_keeps_saved_value(path):
    assert db.set_playlist_track_status("p", "t", False, True, path) == {"downloaded": False, "ignored": True}
    assert db.set_playlist_track_status("p", "t", True, None, path) == {"downloaded": True, "ignored": True}
    assert db.set_playlist_track_status("p", "t", None, False, path) == {"downloaded": True, "ignored": False}
    assert db.get_playlist_track_statuses("p", path) == {"t": {"downloaded": True, "ignored": False}}


def test_status_requires_keys(path):
    with pytest.raises(ValueError):
        db.set_playlist_track_status("", "t", True, db_path=path)


def test_record_completed_download_saves_everything(path):
    db.register_download("d1", "p", "k", "user", "remote/song.mp3", 123, path)
    db.set_playlist_track_status("p", "k", False, True, path)

    db.record_completed_download(
        "a/song.mp3",
        download_id="d1",
        track_key="k",
        track_name="Song",
        artists="Artist",
        playlist_key="p",
        db_path=path,
    )

    assert _rows(path, "SELECT state, path FROM downloads") == [("completed", "a/song.mp3")]
    assert db.get_library_index(path)["k"]["path"] == "a/song.mp3"
    assert db.get_playlist_track_statuses("p", path) == {"k": {"downloaded": True, "ignored": True}}


def test_record_completed_download_is_atomic(path):
    db.register_download("d1", "p", "k", "user", "remote/song.mp3", 123, path)
    db.initialize_database(db_path=path)
    # Un trigger hace fallar el último paso (el estado de la playlist).
    with db._connect(path) as connection:
        connection.execute(
            "CREATE TRIGGER fail BEFORE INSERT ON playlist_track_status BEGIN SELECT RAISE(ABORT, 'boom'); END"
        )
    with pytest.raises(sqlite3.IntegrityError):
        db.record_completed_download("a/song.mp3", download_id="d1", track_key="k", playlist_key="p", db_path=path)
    assert _rows(path, "SELECT state FROM downloads") == [("queued",)]
    assert db.get_library_index(path) == {}


# ---- historial, logs y preferencias -------------------------------------------
def test_url_history_keeps_order_and_limit(path):
    entries = [{"url": f"u{i}", "name": str(i)} for i in range(25)]
    db.save_url_history(entries, path)
    history = db.load_url_history(path)
    assert [item["url"] for item in history] == [f"u{i}" for i in range(db.URL_HISTORY_LIMIT)]
    assert _rows(path, "SELECT COUNT(*) FROM url_history")[0][0] == db.URL_HISTORY_LIMIT

    db.save_url_history([{"url": "u5", "name": "5"}, {"url": "u0", "name": "0"}], path)
    assert [item["url"] for item in db.load_url_history(path)] == ["u5", "u0"]


def test_append_log_trims_old_lines(path):
    for i in range(30):
        db.append_log(f"line {i}", keep=10, db_path=path)
    assert db.load_logs(100, path) == [f"line {i}" for i in range(20, 30)]


def test_search_prefs_defaults_and_roundtrip(path):
    assert db.load_search_prefs(path) == {
        "pickMode": "quality",
        "formatPref": "any",
        "formatFilters": ["mp3", "wav", "aiff", "flac"],
        "minBitrate": 0,
    }
    db.save_search_prefs("speed", "flac", ["flac"], path, min_bitrate=256)
    assert db.load_search_prefs(path) == {
        "pickMode": "speed", "formatPref": "flac", "formatFilters": ["flac"], "minBitrate": 256,
    }
