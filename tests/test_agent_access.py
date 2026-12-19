import pytest

from backend.agent_access import DEFAULT_WEB_URL, _origin_of
from backend.app import create_app
from backend.backend_config import BackendSettings
from backend.runtime import RuntimeState

WEB_ORIGIN = _origin_of(DEFAULT_WEB_URL)
CROSS = {"Origin": WEB_ORIGIN, "Sec-Fetch-Site": "cross-site"}


@pytest.fixture()
def client_state(tmp_path, monkeypatch):
    monkeypatch.delenv("SOULSEEK_AUTO_PAIR", raising=False)
    monkeypatch.delenv("SOULSEEK_HOST", raising=False)
    (tmp_path / "data").mkdir()
    state = RuntimeState(BackendSettings.from_environment(script_dir=tmp_path))
    app, state = create_app(state)
    return app.test_client(), state


def test_token_is_persisted(client_state, tmp_path):
    _, state = client_state
    assert len(state.agent_token) >= 32
    assert (tmp_path / "data" / "agent_token").read_text(encoding="utf-8") == state.agent_token


def test_same_origin_requests_need_no_token(client_state):
    client, _ = client_state
    res = client.get("/api/agent/ping", headers={"Sec-Fetch-Site": "same-origin"})
    assert res.status_code == 200
    assert res.get_json()["app"] == "spotify2soulseek"


def test_same_origin_post_behind_dev_proxy_needs_no_token(client_state):
    # Vite (changeOrigin) reescribe Host a 127.0.0.1:5000 pero el Origin sigue siendo el de Vite.
    client, _ = client_state
    res = client.post(
        "/api/preview_audio",
        json={},
        headers={"Origin": "http://localhost:5317", "Sec-Fetch-Site": "same-origin"},
    )
    assert res.status_code != 401


def test_cross_site_without_token_is_rejected(client_state):
    client, _ = client_state
    res = client.get("/api/storage/history", headers=CROSS)
    assert res.status_code == 401
    assert res.get_json()["code"] == "agent_unauthorized"
    assert res.headers["Access-Control-Allow-Origin"] == WEB_ORIGIN


def test_cross_site_with_token_header_or_query_passes_guard(client_state):
    client, state = client_state
    res = client.get("/api/agent/ping", headers={**CROSS, "X-Agent-Token": state.agent_token})
    assert res.get_json()["paired"] is True
    res = client.get(f"/api/agent/ping?agent_token={state.agent_token}", headers=CROSS)
    assert res.get_json()["paired"] is True


def test_media_request_without_origin_needs_token(client_state):
    client, state = client_state
    headers = {"Sec-Fetch-Site": "cross-site"}
    assert client.get("/api/storage/history", headers=headers).status_code == 401
    ok = client.get(f"/api/storage/history?agent_token={state.agent_token}", headers=headers)
    assert ok.status_code != 401


def test_unknown_origin_is_rejected_even_with_token(client_state):
    client, state = client_state
    res = client.get(
        "/api/agent/ping",
        headers={"Origin": "https://evil.example", "Sec-Fetch-Site": "cross-site", "X-Agent-Token": state.agent_token},
    )
    assert res.status_code == 403
    assert "Access-Control-Allow-Origin" not in res.headers


def test_preflight_allows_private_network(client_state):
    client, _ = client_state
    res = client.options(
        "/api/storage/history",
        headers={**CROSS, "Access-Control-Request-Method": "POST", "Access-Control-Request-Private-Network": "true"},
    )
    assert res.status_code == 204
    assert res.headers["Access-Control-Allow-Private-Network"] == "true"
    assert "X-Agent-Token" in res.headers["Access-Control-Allow-Headers"]


def test_dns_rebinding_host_is_rejected(client_state):
    client, _ = client_state
    res = client.get("/api/agent/ping", headers={"Host": "attacker.example:5000"})
    assert res.status_code == 403


def test_pair_requires_confirmation(client_state, monkeypatch):
    client, state = client_state
    monkeypatch.setattr("backend.agent_access._ask_pair_dialog", lambda origin: False)
    assert client.post("/api/agent/pair", headers=CROSS).status_code == 403
    monkeypatch.setattr("backend.agent_access._ask_pair_dialog", lambda origin: True)
    res = client.post("/api/agent/pair", headers=CROSS)
    assert res.status_code == 200
    assert res.get_json()["token"] == state.agent_token


def test_ping_reports_protocol_version(client_state):
    client, _ = client_state
    data = client.get("/api/agent/ping", headers=CROSS).get_json()
    assert data["api"] >= 1


def test_release_serves_local_interface(client_state, monkeypatch, tmp_path):
    client, state = client_state
    dist = tmp_path / "dist"
    dist.mkdir()
    (dist / "index.html").write_text("<html>ui</html>", encoding="utf-8")
    monkeypatch.setattr("backend.paths.is_frozen", lambda: True)
    object.__setattr__(state.settings, "dist_dir", dist)
    res = client.get("/library")
    assert res.status_code == 200
    assert b"ui" in res.data


def test_autostart_unavailable_outside_packaged_app(client_state):
    client, _ = client_state
    data = client.get("/api/app/autostart").get_json()
    assert data == {"available": False, "enabled": False}


def test_focus_without_window_reports_false(client_state):
    client, _ = client_state
    assert client.post("/api/app/focus").get_json() == {"ok": False}


def test_release_redirect_rejects_foreign_host(client_state, monkeypatch):
    client, _ = client_state
    monkeypatch.setattr("backend.paths.is_frozen", lambda: True)
    res = client.get("/", headers={"Host": "attacker.example:5000"})
    assert res.status_code == 403


def test_blank_slskd_path_does_not_erase_saved_one(client_state, tmp_path):
    client, state = client_state
    exe = tmp_path / "slskd.exe"
    exe.write_bytes(b"x")
    state.config_store.update({"slskd_path": str(exe)})
    state.slskd.start_from_config = lambda *a, **k: False  # no lanzar procesos en el test
    res = client.post("/api/config", json={"slskd_path": "", "downloads_dir": str(tmp_path)})
    assert res.status_code == 200
    assert state.config_store.get()["slskd_path"] == str(exe)


def test_restart_needs_packaged_app(client_state):
    client, _ = client_state
    res = client.post("/api/app/restart", headers={"Sec-Fetch-Site": "same-origin"})
    assert res.status_code == 400


def test_update_check_is_cached(client_state, monkeypatch):
    client, _ = client_state
    calls = []

    def fake_check(timeout=10.0):
        calls.append(1)
        return {"current": "1.0.0", "latest": "9.9.9", "update_available": True, "download_url": "x", "release_url": ""}

    monkeypatch.setattr("backend.routes.update.check_latest_release", fake_check)
    for _ in range(3):
        assert client.get("/api/update/check").get_json()["update_available"] is True
    assert len(calls) == 1
    client.get("/api/update/check?force=1")
    assert len(calls) == 2


def test_restart_slskd_reports_failure(client_state, monkeypatch):
    client, state = client_state
    monkeypatch.setattr(state.slskd, "ensure_available", lambda wait_seconds=8: False)
    res = client.post("/api/slskd/restart")
    assert res.status_code == 502
    assert res.get_json()["ok"] is False
