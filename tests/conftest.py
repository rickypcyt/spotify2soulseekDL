import os
import tempfile

import pytest

# Antes de importar el backend: su base de datos (DB_PATH) y sus datos se calculan
# al importar. Así ningún test escribe en data/soulseek.db ni en datos reales.
os.environ["SOULSEEK_DATA_DIR"] = tempfile.mkdtemp(prefix="s2s-tests-")


@pytest.fixture(autouse=True)
def isolated_settings_db(tmp_path, monkeypatch):
    """Además, cada test usa su propia base de ajustes (sin estado entre tests)."""
    monkeypatch.setattr("backend.local_config.DB_PATH", tmp_path / "settings-test.db")
