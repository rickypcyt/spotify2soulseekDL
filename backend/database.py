"""Per-user local SQLite storage for non-secret application data."""

from __future__ import annotations

import json
import sqlite3
import threading
from collections.abc import Callable, Iterator
from contextlib import contextmanager
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import Any

from backend.paths import data_dir

SERVICE_DIR = data_dir()
DB_PATH = SERVICE_DIR / "soulseek.db"

SEARCH_CACHE_TTL_DAYS = 7
URL_HISTORY_LIMIT = 20
APP_LOGS_LIMIT = 500
WAVEFORMS_LIMIT = 5000  # ~20 KB cada una: unos 100 MB como mucho


# ---- connection & schema ---------------------------------------------------
def _open(db_path: Path) -> sqlite3.Connection:
    db_path.parent.mkdir(parents=True, exist_ok=True)
    connection = sqlite3.connect(db_path, timeout=10)
    connection.row_factory = sqlite3.Row
    connection.execute("PRAGMA foreign_keys = ON")
    # Con WAL, NORMAL sigue siendo seguro ante cierres de la app y evita un fsync por commit.
    connection.execute("PRAGMA synchronous = NORMAL")
    return connection


_ready_lock = threading.Lock()
_ready_paths: set[Path] = set()


def _ensure_schema(db_path: Path) -> None:
    """Crea/migra el esquema una sola vez por proceso (o si el archivo desaparece)."""
    key = Path(db_path).resolve()
    if key in _ready_paths and key.exists():
        return
    initialize_database(db_path=db_path)


@contextmanager
def _connect(db_path: Path = DB_PATH) -> Iterator[sqlite3.Connection]:
    """Conexión de corta vida: commit al salir sin error, rollback si falla, y siempre se cierra."""
    _ensure_schema(db_path)
    connection = _open(db_path)
    try:
        with connection:
            yield connection
    finally:
        connection.close()


def _now() -> str:
    return datetime.now(timezone.utc).isoformat()


def _column_exists(connection: sqlite3.Connection, table: str, column: str) -> bool:
    return any(row["name"] == column for row in connection.execute(f"PRAGMA table_info({table})"))


def _add_column(connection: sqlite3.Connection, table: str, column: str, definition: str) -> None:
    if not _column_exists(connection, table, column):
        connection.execute(f"ALTER TABLE {table} ADD COLUMN {column} {definition}")


def _migration_1_baseline(connection: sqlite3.Connection) -> None:
    """Esquema base. Las bases antiguas (user_version 0) ya pueden tener estas tablas."""
    statements = [
        """CREATE TABLE IF NOT EXISTS metadata (
            key TEXT PRIMARY KEY,
            value TEXT NOT NULL
        )""",
        """CREATE TABLE IF NOT EXISTS settings (
            key TEXT PRIMARY KEY,
            value TEXT NOT NULL,
            updated_at TEXT NOT NULL
        )""",
        """CREATE TABLE IF NOT EXISTS library_tracks (
            track_key TEXT PRIMARY KEY,
            track_name TEXT NOT NULL,
            artists TEXT NOT NULL,
            path TEXT NOT NULL,
            cover_url TEXT NOT NULL DEFAULT '',
            bpm REAL,
            downloaded_at TEXT NOT NULL
        )""",
        """CREATE TABLE IF NOT EXISTS downloads (
            download_id TEXT PRIMARY KEY,
            playlist_key TEXT NOT NULL DEFAULT '',
            track_key TEXT NOT NULL,
            username TEXT NOT NULL,
            filename TEXT NOT NULL,
            size INTEGER NOT NULL DEFAULT 0,
            path TEXT,
            state TEXT NOT NULL,
            started_at TEXT NOT NULL,
            completed_at TEXT
        )""",
        """CREATE TABLE IF NOT EXISTS playlist_track_status (
            playlist_key TEXT NOT NULL,
            track_key TEXT NOT NULL,
            downloaded INTEGER NOT NULL DEFAULT 0 CHECK(downloaded IN (0, 1)),
            ignored INTEGER NOT NULL DEFAULT 0 CHECK(ignored IN (0, 1)),
            updated_at TEXT NOT NULL,
            PRIMARY KEY (playlist_key, track_key)
        )""",
        """CREATE TABLE IF NOT EXISTS app_logs (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            message TEXT NOT NULL,
            created_at TEXT NOT NULL
        )""",
        """CREATE TABLE IF NOT EXISTS last_playlist (
            id INTEGER PRIMARY KEY CHECK(id = 1),
            data TEXT NOT NULL,
            updated_at TEXT NOT NULL
        )""",
        """CREATE TABLE IF NOT EXISTS url_history (
            url TEXT PRIMARY KEY,
            name TEXT NOT NULL,
            updated_at TEXT NOT NULL
        )""",
        """CREATE TABLE IF NOT EXISTS search_cache (
            playlist_url TEXT NOT NULL,
            search_data TEXT NOT NULL,
            saved_at TEXT NOT NULL,
            PRIMARY KEY (playlist_url)
        )""",
        """CREATE TABLE IF NOT EXISTS output_folder_prefs (
            playlist_url TEXT PRIMARY KEY,
            folder_name TEXT NOT NULL,
            updated_at TEXT NOT NULL
        )""",
        """CREATE TABLE IF NOT EXISTS search_preferences (
            id INTEGER PRIMARY KEY CHECK(id = 1),
            pick_mode TEXT NOT NULL,
            format_pref TEXT NOT NULL,
            format_filters TEXT NOT NULL DEFAULT '["mp3", "wav", "aiff", "flac"]',
            updated_at TEXT NOT NULL
        )""",
        """CREATE TABLE IF NOT EXISTS playlist_snapshots (
            playlist_key TEXT PRIMARY KEY,
            data TEXT NOT NULL,
            updated_at TEXT NOT NULL
        )""",
    ]
    for statement in statements:
        connection.execute(statement)
    # Columnas añadidas en versiones antiguas de la app, antes de existir user_version.
    _add_column(connection, "playlist_track_status", "ignored", "INTEGER NOT NULL DEFAULT 0 CHECK(ignored IN (0, 1))")
    _add_column(connection, "library_tracks", "cover_url", "TEXT NOT NULL DEFAULT ''")
    _add_column(connection, "library_tracks", "bpm", "REAL")
    _add_column(
        connection,
        "search_preferences",
        "format_filters",
        "TEXT NOT NULL DEFAULT '[\"mp3\", \"wav\", \"aiff\", \"flac\"]'",
    )


def _migration_2_indexes(connection: sqlite3.Connection) -> None:
    # Las actualizaciones, movimientos y borrados de la biblioteca filtran por ruta.
    connection.execute("CREATE INDEX IF NOT EXISTS idx_library_tracks_path ON library_tracks(path)")


def _migration_3_drop_last_playlist(connection: sqlite3.Connection) -> None:
    # Las pestañas (playlist_snapshots) sustituyeron a "la última playlist abierta".
    connection.execute("DROP TABLE IF EXISTS last_playlist")


def _remote_folder(remote_path: str) -> str:
    """Carpeta remota de una ruta de Soulseek (sin el nombre del archivo)."""
    text = str(remote_path or "")
    cut = max(text.rfind("\\"), text.rfind("/"))
    return text[:cut] if cut > 0 else ""


def _migration_4_track_sources(connection: sqlite3.Connection) -> None:
    """Origen en Soulseek de cada canción descargada: usuario y ruta remota.

    Sirve para descubrir música en las carpetas de otros. Se conserva aunque el
    archivo se borre de la biblioteca (``path`` queda vacío).
    """
    connection.execute(
        """CREATE TABLE IF NOT EXISTS track_sources (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            username TEXT NOT NULL,
            remote_path TEXT NOT NULL,
            remote_folder TEXT NOT NULL DEFAULT '',
            size INTEGER NOT NULL DEFAULT 0,
            extension TEXT NOT NULL DEFAULT '',
            bitrate INTEGER,
            path TEXT NOT NULL DEFAULT '',
            track_key TEXT NOT NULL DEFAULT '',
            track_name TEXT NOT NULL DEFAULT '',
            artists TEXT NOT NULL DEFAULT '',
            playlist_key TEXT NOT NULL DEFAULT '',
            kind TEXT NOT NULL DEFAULT 'download',
            downloaded_at TEXT NOT NULL,
            UNIQUE(username, remote_path)
        )"""
    )
    connection.execute("CREATE INDEX IF NOT EXISTS idx_track_sources_path ON track_sources(path)")
    connection.execute("CREATE INDEX IF NOT EXISTS idx_track_sources_folder ON track_sources(username, remote_folder)")
    # Rescata los orígenes que ya estaban en el historial de descargas.
    rows = connection.execute(
        "SELECT d.username, d.filename, d.size, d.path, d.track_key, d.playlist_key, "
        "COALESCE(d.completed_at, d.started_at) AS at, l.track_name, l.artists "
        "FROM downloads d LEFT JOIN library_tracks l ON l.track_key = d.track_key "
        "WHERE d.state = 'completed' AND d.username <> '' AND d.filename <> ''"
    ).fetchall()
    for row in rows:
        connection.execute(
            "INSERT OR IGNORE INTO track_sources(username, remote_path, remote_folder, size, extension, path, "
            "track_key, track_name, artists, playlist_key, kind, downloaded_at) "
            "VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'download', ?)",
            (
                row["username"], row["filename"], _remote_folder(row["filename"]), int(row["size"] or 0),
                _extension_of(row["filename"]), row["path"] or "", row["track_key"] or "",
                row["track_name"] or "", row["artists"] or "", row["playlist_key"] or "", row["at"] or _now(),
            ),
        )


def _extension_of(remote_path: str) -> str:
    name = str(remote_path or "").replace("\\", "/").rsplit("/", 1)[-1]
    return name.rsplit(".", 1)[-1].lower() if "." in name else ""


def _migration_5_waveforms(connection: sqlite3.Connection) -> None:
    """Ondas del reproductor ya analizadas, para no volver a calcularlas.

    ``data`` es opaco para el backend: lo genera y lo lee el frontend. ``version``
    cambia cuando cambia el análisis, y las ondas viejas se ignoran.
    """
    connection.execute(
        """CREATE TABLE IF NOT EXISTS waveforms (
            key TEXT PRIMARY KEY,
            version INTEGER NOT NULL,
            data BLOB NOT NULL,
            used_at TEXT NOT NULL
        )"""
    )
    connection.execute("CREATE INDEX IF NOT EXISTS idx_waveforms_used_at ON waveforms(used_at)")


def _migration_6_min_bitrate(connection: sqlite3.Connection) -> None:
    # Mínimo de kbps para los resultados de Soulseek (0 = sin mínimo).
    _add_column(connection, "search_preferences", "min_bitrate", "INTEGER NOT NULL DEFAULT 0")


# Para cambiar el esquema, añade una función al final; nunca edites ni reordenes las existentes.
_MIGRATIONS: list[Callable[[sqlite3.Connection], None]] = [
    _migration_1_baseline,
    _migration_2_indexes,
    _migration_3_drop_last_playlist,
    _migration_4_track_sources,
    _migration_5_waveforms,
    _migration_6_min_bitrate,
]
SCHEMA_VERSION = len(_MIGRATIONS)


def _apply_migrations(connection: sqlite3.Connection) -> None:
    current = connection.execute("PRAGMA user_version").fetchone()[0]
    if current >= SCHEMA_VERSION:
        return
    # BEGIN IMMEDIATE: la migración es atómica y otro proceso no puede migrar a la vez.
    connection.execute("BEGIN IMMEDIATE")
    try:
        current = connection.execute("PRAGMA user_version").fetchone()[0]
        for version in range(current + 1, SCHEMA_VERSION + 1):
            _MIGRATIONS[version - 1](connection)
            connection.execute(f"PRAGMA user_version = {version}")
        connection.execute("COMMIT")
    except Exception:
        connection.execute("ROLLBACK")
        raise


def _purge_expired_search_cache(connection: sqlite3.Connection) -> None:
    cutoff = (datetime.now(timezone.utc) - timedelta(days=SEARCH_CACHE_TTL_DAYS)).isoformat()
    connection.execute("DELETE FROM search_cache WHERE saved_at < ?", (cutoff,))


def initialize_database(legacy_root: Path | None = None, db_path: Path = DB_PATH) -> None:
    db_path = Path(db_path)
    connection = _open(db_path)
    try:
        connection.isolation_level = None  # transacciones manuales en las migraciones
        connection.execute("PRAGMA journal_mode = WAL")
        _apply_migrations(connection)
        connection.isolation_level = ""
        with connection:
            _purge_expired_search_cache(connection)
            if legacy_root is not None:
                _migrate_legacy_json(connection, Path(legacy_root))
    finally:
        connection.close()
    with _ready_lock:
        _ready_paths.add(db_path.resolve())


def _migrate_legacy_json(connection: sqlite3.Connection, legacy_root: Path) -> None:
    """Importa una sola vez los JSON que usaban las primeras versiones de la app."""
    migrated = connection.execute(
        "SELECT value FROM metadata WHERE key = 'legacy_json_migrated'"
    ).fetchone()
    if migrated:
        return

    config_path = legacy_root / "web_config.json"
    if config_path.exists():
        try:
            public = json.loads(config_path.read_text(encoding="utf-8"))
            for key, value in public.items():
                if key == "soulseek_username" or key.endswith("_configured"):
                    continue
                connection.execute(
                    "INSERT OR IGNORE INTO settings(key, value, updated_at) VALUES (?, ?, ?)",
                    (key, str(value), _now()),
                )
        except (OSError, json.JSONDecodeError):
            pass

    index_path = legacy_root / "web_library_index.json"
    if index_path.exists():
        try:
            index = json.loads(index_path.read_text(encoding="utf-8"))
            for track_key, item in index.items():
                connection.execute(
                    "INSERT OR IGNORE INTO library_tracks(track_key, track_name, artists, path, downloaded_at) VALUES (?, ?, ?, ?, ?)",
                    (
                        str(track_key),
                        str(item.get("track_name", "")),
                        str(item.get("artists", "")),
                        str(item.get("path", "")),
                        _now(),
                    ),
                )
        except (OSError, json.JSONDecodeError):
            pass

    logs_path = legacy_root / "web_logs.json"
    if logs_path.exists():
        try:
            logs = json.loads(logs_path.read_text(encoding="utf-8"))
            for message in logs[-APP_LOGS_LIMIT:]:
                connection.execute(
                    "INSERT INTO app_logs(message, created_at) VALUES (?, ?)",
                    (str(message), _now()),
                )
        except (OSError, json.JSONDecodeError):
            pass

    connection.execute(
        "INSERT INTO metadata(key, value) VALUES ('legacy_json_migrated', ?)",
        (_now(),),
    )


def _like_prefix(prefix: str) -> str:
    """Patrón LIKE para "empieza por prefix", tratando % y _ del nombre como texto literal."""
    escaped = prefix.replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_")
    return f"{escaped}%"


def _normalize_rel_path(path: str) -> str:
    return str(path).replace("\\", "/").rstrip("/")


# ---- settings ----------------------------------------------------------------
def get_settings(db_path: Path = DB_PATH) -> dict[str, str]:
    with _connect(db_path) as connection:
        rows = connection.execute("SELECT key, value FROM settings").fetchall()
    return {row["key"]: row["value"] for row in rows}


def update_settings(values: dict[str, Any], db_path: Path = DB_PATH) -> None:
    now = _now()
    with _connect(db_path) as connection:
        connection.executemany(
            "INSERT INTO settings(key, value, updated_at) VALUES (?, ?, ?) "
            "ON CONFLICT(key) DO UPDATE SET value=excluded.value, updated_at=excluded.updated_at",
            [(key, str(value), now) for key, value in values.items()],
        )


# ---- library -----------------------------------------------------------------
def get_library_index(db_path: Path = DB_PATH) -> dict[str, dict[str, str]]:
    with _connect(db_path) as connection:
        rows = connection.execute("SELECT * FROM library_tracks").fetchall()
    return {
        row["track_key"]: {
            "track_key": row["track_key"],
            "track_name": row["track_name"],
            "artists": row["artists"],
            "path": row["path"],
            "cover_url": row["cover_url"],
            "bpm": row["bpm"],
        }
        for row in rows
    }


def get_library_track_by_path(path: str, db_path: Path = DB_PATH) -> dict[str, Any] | None:
    """La canción registrada para un archivo (la que se descargó para él), si la hay."""
    path = _normalize_rel_path(path)
    if not path:
        return None
    with _connect(db_path) as connection:
        row = connection.execute(
            "SELECT * FROM library_tracks WHERE path = ? ORDER BY downloaded_at DESC LIMIT 1",
            (path,),
        ).fetchone()
    return dict(row) if row else None


def get_playlist_track_statuses(playlist_key: str, db_path: Path = DB_PATH) -> dict[str, dict[str, bool]]:
    with _connect(db_path) as connection:
        rows = connection.execute(
            "SELECT track_key, downloaded, ignored FROM playlist_track_status WHERE playlist_key = ?",
            (str(playlist_key),),
        ).fetchall()
    return {
        row["track_key"]: {"downloaded": bool(row["downloaded"]), "ignored": bool(row["ignored"])}
        for row in rows
    }


# downloaded_at es la fecha de la primera descarga: editar tags, calcular el BPM,
# renombrar o mover el archivo no la cambian.
def update_library_metadata_by_path(path: str, track_name: str, artists: str, db_path: Path = DB_PATH) -> None:
    with _connect(db_path) as connection:
        connection.execute(
            "UPDATE library_tracks SET track_name = ?, artists = ? WHERE path = ?",
            (str(track_name), str(artists), str(path)),
        )


def update_library_bpm(track_key: str, bpm: float, db_path: Path = DB_PATH) -> None:
    with _connect(db_path) as connection:
        connection.execute(
            "UPDATE library_tracks SET bpm = ? WHERE track_key = ?",
            (float(bpm), str(track_key)),
        )


def update_library_bpm_by_path(path: str, bpm: float, db_path: Path = DB_PATH) -> None:
    """BPM del archivo en la biblioteca (si está registrado; si no, basta con el tag)."""
    path = _normalize_rel_path(path)
    if not path:
        return
    with _connect(db_path) as connection:
        connection.execute("UPDATE library_tracks SET bpm = ? WHERE path = ?", (float(bpm), path))


def _flag(value: bool | None) -> int | None:
    return None if value is None else (1 if value else 0)


def _set_status(
    connection: sqlite3.Connection,
    playlist_key: str,
    track_key: str,
    downloaded: bool | None,
    ignored: bool | None,
) -> dict[str, bool]:
    if not playlist_key or not track_key:
        raise ValueError("Falta playlist_key o track_key")
    dl, ign = _flag(downloaded), _flag(ignored)
    # None en downloaded o ignored = conservar el valor guardado (0 si la fila es nueva).
    row = connection.execute(
        "INSERT INTO playlist_track_status(playlist_key, track_key, downloaded, ignored, updated_at) "
        "VALUES (?, ?, COALESCE(?, 0), COALESCE(?, 0), ?) "
        "ON CONFLICT(playlist_key, track_key) DO UPDATE SET "
        "downloaded = COALESCE(?, playlist_track_status.downloaded), "
        "ignored = COALESCE(?, playlist_track_status.ignored), "
        "updated_at = excluded.updated_at "
        "RETURNING downloaded, ignored",
        (str(playlist_key), str(track_key), dl, ign, _now(), dl, ign),
    ).fetchone()
    return {"downloaded": bool(row["downloaded"]), "ignored": bool(row["ignored"])}


def set_playlist_track_status(
    playlist_key: str,
    track_key: str,
    downloaded: bool | None,
    ignored: bool | None = None,
    db_path: Path = DB_PATH,
) -> dict[str, bool]:
    """Guarda el estado de una canción y devuelve el resultado.

    downloaded=None o ignored=None conservan el valor que ya tuviera.
    """
    with _connect(db_path) as connection:
        return _set_status(connection, playlist_key, track_key, downloaded, ignored)


def _register_track(
    connection: sqlite3.Connection,
    track_key: str,
    track_name: str,
    artists: str,
    path: str,
    cover_url: str = "",
) -> None:
    connection.execute(
        "INSERT INTO library_tracks(track_key, track_name, artists, path, cover_url, downloaded_at) VALUES (?, ?, ?, ?, ?, ?) "
        "ON CONFLICT(track_key) DO UPDATE SET track_name=excluded.track_name, artists=excluded.artists, "
        "path=excluded.path, cover_url=excluded.cover_url",
        (str(track_key), str(track_name or ""), str(artists or ""), str(path), str(cover_url or ""), _now()),
    )


def register_library_track(track_key: str, track_name: str, artists: str, path: str, cover_url: str = "", db_path: Path = DB_PATH) -> None:
    if not track_key:
        return
    with _connect(db_path) as connection:
        _register_track(connection, track_key, track_name, artists, path, cover_url)


def remove_library_paths(path: str, db_path: Path = DB_PATH) -> None:
    """Quita de la biblioteca un archivo, o una carpeta con todo su contenido."""
    path = _normalize_rel_path(path)
    if not path:
        return
    with _connect(db_path) as connection:
        connection.execute(
            "DELETE FROM library_tracks WHERE path = ? OR path LIKE ? ESCAPE '\\'",
            (path, _like_prefix(path + "/")),
        )
        # El origen en Soulseek se conserva (sirve para descubrir música); solo pierde la ruta local.
        connection.execute(
            "UPDATE track_sources SET path = '' WHERE path = ? OR path LIKE ? ESCAPE '\\'",
            (path, _like_prefix(path + "/")),
        )


def move_library_path(old_path: str, new_path: str, db_path: Path = DB_PATH) -> None:
    """Actualiza la ruta de un archivo, o la de una carpeta y todo lo que contiene."""
    old_path = _normalize_rel_path(old_path)
    new_path = _normalize_rel_path(new_path)
    if not old_path or not new_path or old_path == new_path:
        return
    with _connect(db_path) as connection:
        connection.execute(
            "UPDATE library_tracks SET path = ? WHERE path = ?",
            (new_path, old_path),
        )
        old_prefix = old_path + "/"
        connection.execute(
            "UPDATE library_tracks SET path = ? || substr(path, ?) WHERE path LIKE ? ESCAPE '\\'",
            (new_path + "/", len(old_prefix) + 1, _like_prefix(old_prefix)),
        )
        connection.execute("UPDATE track_sources SET path = ? WHERE path = ?", (new_path, old_path))
        connection.execute(
            "UPDATE track_sources SET path = ? || substr(path, ?) WHERE path LIKE ? ESCAPE '\\'",
            (new_path + "/", len(old_prefix) + 1, _like_prefix(old_prefix)),
        )


def clear_downloaded_status_for_path(path: str, db_path: Path = DB_PATH) -> None:
    """Marca como pendientes las canciones de playlists cuya biblioteca estaba en `path`.

    Debe llamarse ANTES de borrar las filas de library_tracks: necesita leer
    el track_key (ID de Spotify) asociado a cada archivo eliminado.
    """
    path = _normalize_rel_path(path)
    if not path:
        return
    with _connect(db_path) as connection:
        rows = connection.execute(
            "SELECT track_key FROM library_tracks WHERE path = ? OR path LIKE ? ESCAPE '\\'",
            (path, _like_prefix(path + "/")),
        ).fetchall()
        for row in rows:
            track_key = str(row["track_key"] or "")
            if not track_key:
                continue
            connection.execute(
                "UPDATE playlist_track_status SET downloaded = 0, updated_at = ? "
                "WHERE track_key = ? AND downloaded = 1",
                (_now(), track_key),
            )


# ---- downloads -----------------------------------------------------------------
def register_download(
    download_id: str,
    playlist_key: str,
    track_key: str,
    username: str,
    filename: str,
    size: int,
    db_path: Path = DB_PATH,
) -> None:
    if not download_id or not track_key:
        return
    with _connect(db_path) as connection:
        connection.execute(
            "INSERT INTO downloads(download_id, playlist_key, track_key, username, filename, size, state, started_at) "
            "VALUES (?, ?, ?, ?, ?, ?, 'queued', ?)",
            (download_id, playlist_key or "", track_key, username, filename, int(size or 0), _now()),
        )


def _complete_download(connection: sqlite3.Connection, download_id: str, path: str, state: str) -> None:
    connection.execute(
        "UPDATE downloads SET path = ?, state = ?, completed_at = ? WHERE download_id = ?",
        (path, state, _now(), download_id),
    )


def complete_download(download_id: str, path: str, state: str = "completed", db_path: Path = DB_PATH) -> None:
    if not download_id:
        return
    with _connect(db_path) as connection:
        _complete_download(connection, download_id, path, state)


def record_completed_download(
    path: str,
    download_id: str = "",
    track_key: str = "",
    track_name: str = "",
    artists: str = "",
    cover_url: str = "",
    playlist_key: str = "",
    source: dict[str, Any] | None = None,
    db_path: Path = DB_PATH,
) -> None:
    """Todo lo que se guarda al terminar una descarga, en una sola transacción.

    Cierra el registro de la descarga, guarda su origen en Soulseek (``source``:
    username, filename, size, bitrate, kind), añade la canción a la biblioteca y
    la marca como descargada en su playlist. O se guarda todo, o nada.
    """
    with _connect(db_path) as connection:
        if download_id:
            _complete_download(connection, download_id, path, "completed")
        if source and source.get("username") and source.get("filename"):
            _record_source(
                connection, source, path,
                track_key=track_key, track_name=track_name, artists=artists, playlist_key=playlist_key,
            )
        if track_key:
            _register_track(connection, track_key, track_name, artists, path, cover_url)
            if playlist_key:
                _set_status(connection, playlist_key, track_key, downloaded=True, ignored=None)


# ---- orígenes en Soulseek ----------------------------------------------------------
def _record_source(
    connection: sqlite3.Connection,
    source: dict[str, Any],
    path: str,
    track_key: str = "",
    track_name: str = "",
    artists: str = "",
    playlist_key: str = "",
) -> None:
    remote_path = str(source["filename"])
    bitrate = source.get("bitrate")
    connection.execute(
        "INSERT INTO track_sources(username, remote_path, remote_folder, size, extension, bitrate, path, "
        "track_key, track_name, artists, playlist_key, kind, downloaded_at) "
        "VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) "
        "ON CONFLICT(username, remote_path) DO UPDATE SET path=excluded.path, downloaded_at=excluded.downloaded_at, "
        "track_key=CASE WHEN excluded.track_key <> '' THEN excluded.track_key ELSE track_sources.track_key END, "
        "track_name=CASE WHEN excluded.track_name <> '' THEN excluded.track_name ELSE track_sources.track_name END, "
        "artists=CASE WHEN excluded.artists <> '' THEN excluded.artists ELSE track_sources.artists END, "
        "playlist_key=CASE WHEN excluded.playlist_key <> '' THEN excluded.playlist_key ELSE track_sources.playlist_key END, "
        "bitrate=COALESCE(excluded.bitrate, track_sources.bitrate)",
        (
            str(source["username"]), remote_path, _remote_folder(remote_path), int(source.get("size") or 0),
            _extension_of(remote_path), int(bitrate) if isinstance(bitrate, (int, float)) and bitrate > 0 else None,
            _normalize_rel_path(path) if path else "", str(track_key or ""), str(track_name or ""),
            str(artists or ""), str(playlist_key or ""), str(source.get("kind") or "download"), _now(),
        ),
    )


def record_track_source(source: dict[str, Any], path: str = "", db_path: Path = DB_PATH, **track: str) -> None:
    """Guarda el origen de un archivo descargado (usuario + ruta remota de Soulseek)."""
    if not source.get("username") or not source.get("filename"):
        return
    with _connect(db_path) as connection:
        _record_source(connection, source, path, **track)


def _source_row(row: sqlite3.Row) -> dict[str, Any]:
    return {
        "username": row["username"],
        "remote_path": row["remote_path"],
        "remote_folder": row["remote_folder"],
        "size": row["size"],
        "extension": row["extension"],
        "bitrate": row["bitrate"],
        "path": row["path"],
        "in_library": bool(row["path"]),
        "track_key": row["track_key"],
        "track_name": row["track_name"],
        "artists": row["artists"],
        "playlist_key": row["playlist_key"],
        "kind": row["kind"],
        "downloaded_at": row["downloaded_at"],
    }


def source_for_path(path: str, db_path: Path = DB_PATH) -> dict[str, Any] | None:
    """Origen en Soulseek de un archivo de la biblioteca, si se conoce."""
    path = _normalize_rel_path(path)
    if not path:
        return None
    with _connect(db_path) as connection:
        row = connection.execute(
            "SELECT * FROM track_sources WHERE path = ? ORDER BY downloaded_at DESC LIMIT 1", (path,)
        ).fetchone()
    return _source_row(row) if row else None


def list_track_sources(limit: int = 2000, db_path: Path = DB_PATH) -> list[dict[str, Any]]:
    """Todos los orígenes guardados, del más reciente al más antiguo."""
    with _connect(db_path) as connection:
        rows = connection.execute(
            "SELECT * FROM track_sources ORDER BY downloaded_at DESC LIMIT ?", (int(limit),)
        ).fetchall()
    return [_source_row(row) for row in rows]


def source_folders(limit: int = 500, db_path: Path = DB_PATH) -> list[dict[str, Any]]:
    """Carpetas remotas de las que has descargado, con cuántas canciones y la última fecha:
    las que más se repiten suelen ser las de gente con gustos parecidos a los tuyos."""
    with _connect(db_path) as connection:
        rows = connection.execute(
            "SELECT username, remote_folder, COUNT(*) AS tracks, MAX(downloaded_at) AS last_at, "
            "GROUP_CONCAT(CASE WHEN track_name <> '' THEN track_name || ' — ' || artists END, '\n') AS names "
            "FROM track_sources GROUP BY username, remote_folder "
            "ORDER BY tracks DESC, last_at DESC LIMIT ?",
            (int(limit),),
        ).fetchall()
    return [
        {
            "username": row["username"],
            "remote_folder": row["remote_folder"],
            "tracks": row["tracks"],
            "last_at": row["last_at"],
            "track_names": [name for name in str(row["names"] or "").split("\n") if name][:20],
        }
        for row in rows
    ]


# ---- logs ------------------------------------------------------------------------
def load_logs(limit: int = 200, db_path: Path = DB_PATH) -> list[str]:
    with _connect(db_path) as connection:
        rows = connection.execute(
            "SELECT message FROM app_logs ORDER BY id DESC LIMIT ?", (limit,)
        ).fetchall()
    return [row["message"] for row in reversed(rows)]


def append_log(message: str, keep: int = APP_LOGS_LIMIT, db_path: Path = DB_PATH) -> None:
    """Añade una línea y borra las más antiguas para no guardar más de `keep`."""
    with _connect(db_path) as connection:
        connection.execute(
            "INSERT INTO app_logs(message, created_at) VALUES (?, ?)",
            (str(message), _now()),
        )
        connection.execute(
            "DELETE FROM app_logs WHERE id <= (SELECT id FROM app_logs ORDER BY id DESC LIMIT 1 OFFSET ?)",
            (int(keep),),
        )


# ---- generic metadata ------------------------------------------------------
def get_metadata_value(key: str, default: Any = None, db_path: Path = DB_PATH) -> Any:
    with _connect(db_path) as connection:
        row = connection.execute("SELECT value FROM metadata WHERE key = ?", (str(key),)).fetchone()
    if not row:
        return default
    try:
        return json.loads(row["value"])
    except (json.JSONDecodeError, TypeError):
        return default


def set_metadata_value(key: str, value: Any, db_path: Path = DB_PATH) -> None:
    with _connect(db_path) as connection:
        connection.execute(
            "INSERT INTO metadata(key, value) VALUES (?, ?) "
            "ON CONFLICT(key) DO UPDATE SET value=excluded.value",
            (str(key), json.dumps(value)),
        )


# ---- ondas del reproductor -------------------------------------------------
def load_waveform(key: str, version: int, db_path: Path = DB_PATH) -> bytes | None:
    with _connect(db_path) as connection:
        row = connection.execute(
            "SELECT data FROM waveforms WHERE key = ? AND version = ?", (str(key), int(version))
        ).fetchone()
        if not row:
            return None
        connection.execute("UPDATE waveforms SET used_at = ? WHERE key = ?", (_now(), str(key)))
    return bytes(row["data"])


def save_waveform(key: str, version: int, data: bytes, keep: int = WAVEFORMS_LIMIT, db_path: Path = DB_PATH) -> None:
    with _connect(db_path) as connection:
        connection.execute(
            "INSERT INTO waveforms(key, version, data, used_at) VALUES (?, ?, ?, ?) "
            "ON CONFLICT(key) DO UPDATE SET version=excluded.version, data=excluded.data, used_at=excluded.used_at",
            (str(key), int(version), sqlite3.Binary(data), _now()),
        )
        # Se quedan las más usadas recientemente.
        connection.execute(
            "DELETE FROM waveforms WHERE key NOT IN (SELECT key FROM waveforms ORDER BY used_at DESC LIMIT ?)",
            (int(keep),),
        )


# ---- playlist snapshots (pestañas abiertas) ---------------------------------
def load_playlist_snapshot(playlist_key: str, db_path: Path = DB_PATH) -> dict[str, Any]:
    if not playlist_key:
        return {}
    with _connect(db_path) as connection:
        row = connection.execute(
            "SELECT data FROM playlist_snapshots WHERE playlist_key = ?",
            (str(playlist_key),),
        ).fetchone()
    if not row:
        return {}
    try:
        return json.loads(row["data"])
    except (json.JSONDecodeError, TypeError):
        return {}


def save_playlist_snapshot(playlist_key: str, data: dict[str, Any], db_path: Path = DB_PATH) -> None:
    if not playlist_key:
        return
    with _connect(db_path) as connection:
        connection.execute(
            "INSERT INTO playlist_snapshots(playlist_key, data, updated_at) VALUES (?, ?, ?) "
            "ON CONFLICT(playlist_key) DO UPDATE SET data=excluded.data, updated_at=excluded.updated_at",
            (str(playlist_key), json.dumps(data), _now()),
        )


def delete_playlist_snapshot(playlist_key: str, db_path: Path = DB_PATH) -> None:
    if not playlist_key:
        return
    with _connect(db_path) as connection:
        connection.execute(
            "DELETE FROM playlist_snapshots WHERE playlist_key = ?",
            (str(playlist_key),),
        )


# ---- url history ------------------------------------------------------------
def load_url_history(db_path: Path = DB_PATH) -> list[dict[str, str]]:
    with _connect(db_path) as connection:
        rows = connection.execute(
            "SELECT url, name FROM url_history ORDER BY updated_at DESC LIMIT ?",
            (URL_HISTORY_LIMIT,),
        ).fetchall()
    return [{"url": row["url"], "name": row["name"]} for row in rows]


def save_url_history(entries: list[dict[str, str]], db_path: Path = DB_PATH) -> None:
    """Sustituye el historial por `entries` (la más reciente primero) y conserva ese orden."""
    base = datetime.now(timezone.utc)
    rows = []
    seen: set[str] = set()
    for entry in entries:
        url = entry.get("url")
        if not url or url in seen:
            continue
        seen.add(url)
        # Un instante distinto por fila, para que ORDER BY updated_at devuelva el mismo orden.
        stamp = (base - timedelta(milliseconds=len(rows))).isoformat()
        rows.append((url, entry.get("name") or "", stamp))
        if len(rows) >= URL_HISTORY_LIMIT:
            break
    with _connect(db_path) as connection:
        connection.execute("DELETE FROM url_history")
        connection.executemany(
            "INSERT INTO url_history(url, name, updated_at) VALUES (?, ?, ?)",
            rows,
        )


def clear_url_history(db_path: Path = DB_PATH) -> None:
    with _connect(db_path) as connection:
        connection.execute("DELETE FROM url_history")


# ---- search cache ----------------------------------------------------------
def load_search_cache(playlist_url: str, db_path: Path = DB_PATH) -> list[dict[str, Any]]:
    if not playlist_url:
        return []
    with _connect(db_path) as connection:
        row = connection.execute(
            "SELECT search_data, saved_at FROM search_cache WHERE playlist_url = ?",
            (playlist_url,),
        ).fetchone()
    if not row:
        return []
    try:
        if _is_cache_expired(row["saved_at"]):
            return []
        return json.loads(row["search_data"]).get("searches", [])
    except (json.JSONDecodeError, TypeError, AttributeError):
        return []


def save_search_cache(playlist_url: str, searches: list[dict[str, Any]], db_path: Path = DB_PATH) -> None:
    if not playlist_url:
        return
    now = _now()
    cacheable = json.dumps({"savedAt": now, "searches": searches})
    with _connect(db_path) as connection:
        connection.execute(
            "INSERT INTO search_cache(playlist_url, search_data, saved_at) VALUES (?, ?, ?) "
            "ON CONFLICT(playlist_url) DO UPDATE SET search_data=excluded.search_data, saved_at=excluded.saved_at",
            (playlist_url, cacheable, now),
        )


def _is_cache_expired(saved_at: str, ttl_days: int = SEARCH_CACHE_TTL_DAYS) -> bool:
    try:
        saved = datetime.fromisoformat(saved_at)
        if saved.tzinfo is None:
            saved = saved.replace(tzinfo=timezone.utc)
        age = datetime.now(timezone.utc) - saved
        return age.days >= ttl_days
    except (ValueError, TypeError):
        return True


# ---- output folder preferences ---------------------------------------------
def load_output_folder_prefs(db_path: Path = DB_PATH) -> dict[str, str]:
    with _connect(db_path) as connection:
        rows = connection.execute("SELECT playlist_url, folder_name FROM output_folder_prefs").fetchall()
    return {row["playlist_url"]: row["folder_name"] for row in rows}


def get_output_folder_pref(playlist_url: str, db_path: Path = DB_PATH) -> str | None:
    if not playlist_url:
        return None
    with _connect(db_path) as connection:
        row = connection.execute(
            "SELECT folder_name FROM output_folder_prefs WHERE playlist_url = ?",
            (playlist_url,),
        ).fetchone()
    return row["folder_name"] if row else None


def set_output_folder_pref(playlist_url: str, folder_name: str, db_path: Path = DB_PATH) -> None:
    if not playlist_url:
        return
    with _connect(db_path) as connection:
        connection.execute(
            "INSERT INTO output_folder_prefs(playlist_url, folder_name, updated_at) VALUES (?, ?, ?) "
            "ON CONFLICT(playlist_url) DO UPDATE SET folder_name=excluded.folder_name, updated_at=excluded.updated_at",
            (playlist_url, folder_name or "", _now()),
        )


# ---- search preferences ----------------------------------------------------
DEFAULT_FORMAT_FILTERS = ["mp3", "wav", "aiff", "flac"]


def load_search_prefs(db_path: Path = DB_PATH) -> dict[str, Any]:
    with _connect(db_path) as connection:
        row = connection.execute(
            "SELECT pick_mode, format_pref, format_filters, min_bitrate FROM search_preferences WHERE id = 1"
        ).fetchone()
    if not row:
        return {"pickMode": "quality", "formatPref": "any", "formatFilters": list(DEFAULT_FORMAT_FILTERS), "minBitrate": 0}
    try:
        format_filters = json.loads(row["format_filters"] or "[]")
    except (TypeError, json.JSONDecodeError):
        format_filters = list(DEFAULT_FORMAT_FILTERS)
    return {
        "pickMode": row["pick_mode"],
        "formatPref": row["format_pref"],
        "formatFilters": format_filters,
        "minBitrate": row["min_bitrate"],
    }


def save_search_prefs(
    pick_mode: str,
    format_pref: str,
    format_filters: list[str] | None = None,
    db_path: Path = DB_PATH,
    *,
    min_bitrate: int = 0,
) -> None:
    filters = format_filters if format_filters is not None else DEFAULT_FORMAT_FILTERS
    with _connect(db_path) as connection:
        connection.execute(
            "INSERT INTO search_preferences(id, pick_mode, format_pref, format_filters, min_bitrate, updated_at) VALUES (1, ?, ?, ?, ?, ?) "
            "ON CONFLICT(id) DO UPDATE SET pick_mode=excluded.pick_mode, format_pref=excluded.format_pref, format_filters=excluded.format_filters, min_bitrate=excluded.min_bitrate, updated_at=excluded.updated_at",
            (pick_mode, format_pref, json.dumps(filters), min_bitrate, _now()),
        )
