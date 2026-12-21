# -*- mode: python ; coding: utf-8 -*-
r"""PyInstaller spec for the Spotify → Soulseek desktop app.

Build with:  pyinstaller packaging/soulseek.spec
Or via:      .\build.ps1
"""

import os

from PyInstaller.utils.hooks import collect_all, collect_submodules

# SPEC is injected by PyInstaller: path of this spec file.
# The repo root is one level up from packaging/.
try:
    ROOT = os.path.dirname(os.path.dirname(os.path.abspath(SPEC)))
except NameError:
    ROOT = os.getcwd()

datas = []
binaries = []
hiddenimports = []

# --- Third-party packages with dynamic imports / plugins ---
for pkg in ("keyring", "spotipy", "mutagen", "requests", "curl_cffi", "send2trash"):
    d, b, h = collect_all(pkg)
    datas += d
    binaries += b
    hiddenimports += h

# Flask and its dependencies
for pkg in ("flask", "jinja2", "werkzeug", "click", "itsdangerous", "markupsafe"):
    d, b, h = collect_all(pkg)
    datas += d
    binaries += b
    hiddenimports += h

# Ventana del programa: pywebview (WebView2) carga su backend y pythonnet en
# tiempo de ejecución; se recogen enteros para que no falte nada.
for pkg in ("webview", "clr_loader", "pythonnet"):
    d, b, h = collect_all(pkg)
    datas += d
    binaries += b
    hiddenimports += h
hiddenimports += ["clr"]

# Ensure all backend submodules are collected
hiddenimports += collect_submodules("backend")

# slskd y ffmpeg NO van en el exe: se descargan la primera vez que hacen falta
# (backend/bootstrap.py y backend/audio_conversion.py). Así el instalador pesa poco.

# --- Interfaz (build de React): la carga la ventana del programa ---
datas += [(os.path.join(ROOT, "frontend", "dist"), "frontend/dist")]

a = Analysis(
    [os.path.join(ROOT, "backend", "spotify_web.py")],
    pathex=[ROOT],
    binaries=binaries,
    datas=datas,
    hiddenimports=hiddenimports,
    hookspath=[],
    runtime_hooks=[],
    excludes=["pytest", "ruff", "tests", "imageio_ffmpeg", "lucidadl", "playwright", "yt_dlp"],
    noarchive=False,
)

pyz = PYZ(a.pure)

# Carpeta (onedir) en vez de un solo .exe: arranca en segundos porque no hay que
# descomprimir ~150 MB en una carpeta temporal en cada inicio, y el antivirus no
# reescanea todo cada vez. Sin UPX: reduce falsos positivos de antivirus.
exe = EXE(
    pyz,
    a.scripts,
    [],
    exclude_binaries=True,
    name="spotify2soulseek",
    debug=False,
    bootloader_ignore_signals=False,
    strip=False,
    upx=False,
    console=False,  # sin consola: el programa es su ventana (pywebview)
    disable_windowed_traceback=False,
    target_arch=None,
    codesign_identity=None,
    entitlements_file=None,
    icon=os.path.join(ROOT, "packaging", "icon.ico"),
)

coll = COLLECT(
    exe,
    a.binaries,
    a.datas,
    strip=False,
    upx=False,
    upx_exclude=[],
    name="spotify2soulseek",
)
