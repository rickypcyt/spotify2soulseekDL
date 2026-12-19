import sqlite3

from backend import database as db


def _source(**extra):
    return {"username": "pepe", "filename": r"@@music\Artist\Album\01 Song.flac", "size": 1234, "bitrate": 0, **extra}


def test_completed_download_records_source(tmp_path):
    path = tmp_path / "t.db"
    db.record_completed_download(
        "Mi playlist/01 Song.flac", track_key="abc", track_name="Song", artists="Artist",
        playlist_key="pl", source=_source(), db_path=path,
    )
    source = db.source_for_path("Mi playlist/01 Song.flac", db_path=path)
    assert source["username"] == "pepe"
    assert source["remote_folder"] == r"@@music\Artist\Album"
    assert source["extension"] == "flac"
    assert source["track_name"] == "Song"
    assert source["bitrate"] is None


def test_source_survives_delete_and_follows_move(tmp_path):
    path = tmp_path / "t.db"
    db.record_completed_download("A/song.flac", track_key="k", source=_source(), db_path=path)
    db.move_library_path("A", "B", db_path=path)
    assert db.source_for_path("B/song.flac", db_path=path)["username"] == "pepe"
    db.remove_library_paths("B", db_path=path)
    assert db.source_for_path("B/song.flac", db_path=path) is None
    remaining = db.list_track_sources(db_path=path)
    assert len(remaining) == 1 and remaining[0]["in_library"] is False


def test_source_without_track_key_is_kept(tmp_path):
    path = tmp_path / "t.db"
    db.record_completed_download("A/x.mp3", source=_source(filename=r"u\x.mp3", kind="preview"), db_path=path)
    assert db.list_track_sources(db_path=path)[0]["kind"] == "preview"


def test_source_folders_groups_by_folder(tmp_path):
    path = tmp_path / "t.db"
    for n in range(3):
        db.record_completed_download(f"A/{n}.flac", source=_source(filename="@@m\\Dub\\" + f"{n}.flac"), db_path=path)
    db.record_completed_download("A/z.flac", source=_source(filename=r"@@m\Other\z.flac"), db_path=path)
    folders = db.source_folders(db_path=path)
    assert folders[0]["remote_folder"] == r"@@m\Dub" and folders[0]["tracks"] == 3


def test_migration_backfills_from_download_history(tmp_path):
    path = tmp_path / "t.db"
    db.initialize_database(db_path=path)
    with sqlite3.connect(path) as connection:
        connection.execute("DROP TABLE track_sources")
        connection.execute("PRAGMA user_version = 3")
        connection.execute(
            "INSERT INTO downloads(download_id, track_key, username, filename, size, path, state, started_at, completed_at) "
            r"VALUES ('d1', 'k', 'ana', 'share\Jazz\a.flac', 10, 'P/a.flac', 'completed', 'x', 'y')"
        )
    db._ready_paths.clear()
    source = db.source_for_path("P/a.flac", db_path=path)
    assert source["username"] == "ana" and source["remote_folder"] == r"share\Jazz"
