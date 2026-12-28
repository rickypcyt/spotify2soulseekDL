from types import SimpleNamespace

from backend.app import create_app
from backend.backend_config import BackendSettings
from backend.fs_utils import safe_folder_path
from backend.library_save import save_preview_file
from backend.runtime import RuntimeState


def test_safe_folder_path_keeps_levels_and_never_escapes():
    assert safe_folder_path("House/Deep") == "House/Deep"
    assert safe_folder_path("House\\Deep: 2026/") == "House/Deep_ 2026"
    assert safe_folder_path("../../etc") == "etc"
    assert safe_folder_path(" / .. ") == "sin_nombre"


def test_create_and_list_nested_folder(tmp_path, monkeypatch):
    (tmp_path / "data").mkdir()
    app, state = create_app(RuntimeState(BackendSettings.from_environment(script_dir=tmp_path)))
    library = tmp_path / "lib"
    library.mkdir()
    monkeypatch.setattr(state, "current_downloads_dir", str(library))
    monkeypatch.setattr(state.slskd, "active_transfers", lambda: [])
    monkeypatch.setattr(state.slskd, "server_state", lambda: {})
    client = app.test_client()

    created = client.post("/api/library/folder", json={"folder_name": "House/Deep/2026"})
    assert created.get_json() == {"ok": True, "folder": "House/Deep/2026"}
    assert client.post("/api/library/folder", json={"folder_name": "../fuera"}).status_code == 400
    listed = client.get("/api/diagnostics").get_json()["download_directories"]
    assert listed == ["House", "House/Deep", "House/Deep/2026"]


def test_save_into_nested_folder_but_playlist_name_is_one_level(tmp_path, monkeypatch):
    monkeypatch.setattr("backend.library_save.record_completed_download", lambda *a, **k: None)
    state = SimpleNamespace(
        current_downloads_dir=str(tmp_path / "lib"),
        library=SimpleNamespace(playlist_name=lambda: "AC/DC"),
        metadata=SimpleNamespace(tag_download_async=lambda *a: None),
        logs=SimpleNamespace(add=lambda *a: None),
    )
    for folder, expected in (("House/Deep", "House/Deep/a.mp3"), ("", "AC_DC/a.mp3")):
        preview = tmp_path / "a.mp3"
        preview.write_bytes(b"x")
        assert save_preview_file(state, str(preview), folder) == expected
        assert (tmp_path / "lib" / expected).is_file()


def test_move_folder_into_another_and_back_out(tmp_path, monkeypatch):
    (tmp_path / "data").mkdir()
    app, state = create_app(RuntimeState(BackendSettings.from_environment(script_dir=tmp_path)))
    library = tmp_path / "lib"
    (library / "Deep" / "sub").mkdir(parents=True)
    (library / "Deep" / "sub" / "a.mp3").write_bytes(b"x")
    (library / "House").mkdir()
    monkeypatch.setattr(state, "current_downloads_dir", str(library))
    moves = []
    monkeypatch.setattr(state.library, "move_path", lambda old, new: moves.append((old, new)))
    client = app.test_client()

    def move(source, target):
        return client.post("/api/library/folder/rename", json={"folder_name": source, "new_name": target})

    assert move("Deep", "House/Deep").get_json() == {"ok": True, "folder": "House/Deep"}
    assert (library / "House" / "Deep" / "sub" / "a.mp3").is_file()
    assert move("House", "House/Deep/House").status_code == 400
    assert move("House/Deep", "Deep").get_json() == {"ok": True, "folder": "Deep"}
    assert (library / "Deep" / "sub" / "a.mp3").is_file()
    assert moves == [("Deep", "House/Deep"), ("House/Deep", "Deep")]
    # Nunca se mezcla con otra carpeta del mismo nombre.
    (library / "House" / "Deep").mkdir()
    assert move("Deep", "House/Deep").status_code == 409
