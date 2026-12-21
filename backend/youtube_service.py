import json
import re
import shutil
import subprocess
import sys
import threading
import time
from collections.abc import Callable
from pathlib import Path

import requests

from backend.audio_conversion import AudioConversionError, _ffmpeg_executable, convert_to_dj_aiff
from backend.paths import app_root, exe_dir


class YouTubeServiceError(RuntimeError):
    """Raised when a YouTube download fails."""

YTDLP_DOWNLOAD_URL = "https://github.com/yt-dlp/yt-dlp/releases/latest/download/yt-dlp.exe"


def _is_youtube_url(url: str) -> bool:
    return bool(re.match(r"^(https?://)?(www\.)?(youtube\.com/watch\?|youtu\.be/)", url, re.IGNORECASE))


def _ytdlp_dir() -> Path:
    """Dónde vive el yt-dlp auto-descargado: junto al .exe (actualizable con
    ``yt-dlp -U``) o en vendor/ durante el desarrollo."""
    if getattr(sys, "frozen", False):
        return exe_dir()
    return app_root() / "vendor" / "yt-dlp"


def _find_ytdlp() -> str:
    candidates = [str(_ytdlp_dir() / "yt-dlp.exe")]
    if not getattr(sys, "frozen", False):
        candidates.extend([
            str(Path(sys.executable).parent / "yt-dlp.exe"),
            str(Path(sys.executable).parent / "yt-dlp"),
        ])
    candidates.extend(["yt-dlp", "yt-dlp.exe"])
    for candidate in candidates:
        resolved = shutil.which(candidate) or candidate
        try:
            result = subprocess.run([resolved, "--version"], capture_output=True, check=False, timeout=5)
            if result.returncode == 0:
                return resolved
        except (FileNotFoundError, OSError):
            continue
    raise YouTubeServiceError("No se encontró yt-dlp. Instalalo con: python -m pip install -U yt-dlp")


def _download_ytdlp() -> str | None:
    """Descarga el binario oficial de yt-dlp (mismo patrón que slskd)."""
    if sys.platform != "win32":
        return None
    target = _ytdlp_dir() / "yt-dlp.exe"
    try:
        target.parent.mkdir(parents=True, exist_ok=True)
        response = requests.get(YTDLP_DOWNLOAD_URL, stream=True, timeout=120)
        response.raise_for_status()
        with target.open("wb") as handle:
            for chunk in response.iter_content(chunk_size=1024 * 256):
                if chunk:
                    handle.write(chunk)
        result = subprocess.run([str(target), "--version"], capture_output=True, check=False, timeout=15)
        if result.returncode == 0:
            return str(target)
    except (OSError, requests.RequestException):
        pass
    target.unlink(missing_ok=True)
    return None


def _own_ytdlp() -> Path:
    """El yt-dlp propio de la app (junto al .exe): lo podemos actualizar con -U."""
    return _ytdlp_dir() / "yt-dlp.exe"


def _prefers_own_ytdlp() -> bool:
    # En el programa instalado no se usa un yt-dlp del sistema: suele estar viejo
    # (YouTube responde 403) y en carpetas como C:\Windows no se puede actualizar.
    return getattr(sys, "frozen", False) and sys.platform == "win32"


def ensure_ytdlp() -> str:
    """Localiza yt-dlp y, si no está, descarga el binario oficial una sola vez.

    El programa instalado usa siempre el suyo (lo descarga si falta); el del
    sistema solo si no se pudo descargar."""
    if _prefers_own_ytdlp() and not _own_ytdlp().is_file():
        downloaded = _download_ytdlp()
        if downloaded:
            return downloaded
    try:
        return _find_ytdlp()
    except YouTubeServiceError:
        pass
    downloaded = _download_ytdlp()
    if downloaded:
        return downloaded
    raise YouTubeServiceError(
        "No se encontró yt-dlp y no se pudo descargar automáticamente. "
        "Instalalo con: python -m pip install -U yt-dlp"
    )


def _ffmpeg_location() -> str | None:
    try:
        return _ffmpeg_executable()
    except AudioConversionError:
        return None


DENO_DOWNLOAD_URL = "https://github.com/denoland/deno/releases/latest/download/deno-x86_64-pc-windows-msvc.zip"


def _download_deno() -> str | None:
    """YouTube exige un runtime de JavaScript para resolver los desafíos de
    firma; sin él yt-dlp termina en 403. Se baja deno una sola vez."""
    if sys.platform != "win32":
        return None
    import io
    import zipfile

    target = _ytdlp_dir() / "deno.exe"
    try:
        target.parent.mkdir(parents=True, exist_ok=True)
        response = requests.get(DENO_DOWNLOAD_URL, timeout=180)
        response.raise_for_status()
        with zipfile.ZipFile(io.BytesIO(response.content)) as archive:
            target.write_bytes(archive.read("deno.exe"))
        return str(target)
    except (OSError, KeyError, zipfile.BadZipFile, requests.RequestException):
        target.unlink(missing_ok=True)
        return None


def _find_js_runtime() -> tuple[str, str] | None:
    local_deno = _ytdlp_dir() / "deno.exe"
    if local_deno.is_file():
        return "deno", str(local_deno)
    for runtime, executable in (("deno", "deno"), ("node", "node"), ("bun", "bun"), ("quickjs", "qjs")):
        path = shutil.which(executable)
        if path:
            return runtime, path
    downloaded = _download_deno()
    return ("deno", downloaded) if downloaded else None


def _youtube_options(ytdlp: str) -> list[str]:
    help_result = subprocess.run([ytdlp, "--help"], capture_output=True, text=True, timeout=15, check=False)
    help_text = f"{help_result.stdout}\n{help_result.stderr}"
    options = ["--no-update"]
    found = _find_js_runtime()
    if found:
        runtime, path = found
        if "--js-runtimes" in help_text:
            # Convert Windows backslashes to forward slashes for yt-dlp compatibility
            normalized_path = path.replace("\\", "/")
            options.extend(["--js-runtimes", f"{runtime}:{normalized_path}"])
    if "--remote-components" in help_text:
        options.extend(["--remote-components", "ejs:github"])
    return options


def _update_ytdlp(ytdlp: str) -> bool:
    """Actualiza el yt-dlp que se está usando: self-update si es un binario
    suelto (yt-dlp.exe), pip si es el del venv. Devuelve True si salió bien."""
    is_binary = Path(ytdlp).suffix.lower() == ".exe" and Path(ytdlp).parent != Path(sys.executable).parent
    if is_binary or getattr(sys, "frozen", False):
        commands = [[ytdlp, "-U"]]
    else:
        commands = [[sys.executable, "-m", "pip", "install", "-U", "yt-dlp"], [ytdlp, "-U"]]
    for command in commands:
        try:
            result = subprocess.run(command, capture_output=True, text=True, timeout=300, check=False)
        except (OSError, subprocess.TimeoutExpired):
            continue
        if result.returncode == 0:
            return True
    return False


def _download_error(result: subprocess.CompletedProcess[str]) -> str:
    details = (result.stderr or result.stdout).strip()
    if "HTTP Error 403" in details:
        details += (
            "\nYouTube rechazó la descarga (403) incluso con yt-dlp actualizado. "
            "Suele ser temporal: reintentá en unos minutos o probá otro video."
        )
    return details or "Error desconocido al descargar YouTube"


class DownloadCancelled(RuntimeError):
    """La descarga se canceló desde la interfaz."""


# Progreso por línea: «[dl]bajados|total|índice en la lista|total de la lista».
PROGRESS_PREFIX = "[dl]"
PROGRESS_OPTIONS = [
    "--progress",
    "--newline",
    "--progress-template",
    "download:" + PROGRESS_PREFIX
    + "%(progress.downloaded_bytes)s|%(progress.total_bytes,progress.total_bytes_estimate)s"
    + "|%(info.playlist_index)s|%(info.n_entries)s",
]

# progress(stage, fraction): stage «download» o «convert»; fraction 0..1 o None.
ProgressCallback = Callable[[str, float | None], None]


def _as_number(raw: str) -> float | None:
    try:
        return float(raw)
    except (TypeError, ValueError):
        return None


def _parse_progress(line: str) -> float | None:
    """Fracción total (0..1) de una línea de progreso; en listas, cuenta los temas ya bajados."""
    parts = line[len(PROGRESS_PREFIX):].split("|")
    if len(parts) < 2:
        return None
    done, total = _as_number(parts[0]), _as_number(parts[1])
    if done is None or not total:
        return None
    fraction = max(0.0, min(1.0, done / total))
    index = _as_number(parts[2]) if len(parts) > 2 else None
    count = _as_number(parts[3]) if len(parts) > 3 else None
    if index and count and count > 1:
        fraction = (index - 1 + fraction) / count
    return fraction


def run_ytdlp_streaming(
    command: list[str],
    timeout: float,
    progress: ProgressCallback | None = None,
    cancel: threading.Event | None = None,
) -> subprocess.CompletedProcess[str]:
    """Corre yt-dlp leyendo su salida línea a línea para informar el progreso.

    Las líneas de progreso no se devuelven; el resto queda en ``stdout``
    (rutas impresas con ``--print`` y mensajes de error)."""
    creationflags = getattr(subprocess, "CREATE_NO_WINDOW", 0)
    process = subprocess.Popen(
        command,
        stdout=subprocess.PIPE,
        stderr=subprocess.STDOUT,
        text=True,
        encoding="utf-8",
        errors="replace",
        creationflags=creationflags,
    )
    deadline = time.monotonic() + timeout
    timed_out = threading.Event()

    def watchdog() -> None:
        while process.poll() is None:
            if cancel is not None and cancel.is_set():
                process.kill()
                return
            if time.monotonic() > deadline:
                timed_out.set()
                process.kill()
                return
            time.sleep(0.3)

    threading.Thread(target=watchdog, daemon=True).start()
    output: list[str] = []
    assert process.stdout is not None
    for raw in process.stdout:
        line = raw.rstrip("\r\n")
        if line.startswith(PROGRESS_PREFIX):
            fraction = _parse_progress(line)
            if progress is not None and fraction is not None:
                progress("download", fraction)
            continue
        output.append(line)
    returncode = process.wait()
    if cancel is not None and cancel.is_set():
        raise DownloadCancelled("Descarga cancelada")
    if timed_out.is_set():
        raise subprocess.TimeoutExpired(command, timeout)
    return subprocess.CompletedProcess(command, returncode, "\n".join(output), "")


def ytdlp_flat_search(search_key: str, query: str, limit: int = 12) -> list[dict]:
    """Busca con yt-dlp (``ytsearchN:``, ``scsearchN:``…) sin API key y devuelve
    las entradas crudas. ``--flat-playlist`` evita resolver cada resultado:
    es rápido y no necesita el runtime de JavaScript."""
    query = query.strip()
    if not query:
        return []
    limit = max(1, min(int(limit), 30))
    ytdlp = ensure_ytdlp()
    command = [
        ytdlp,
        "--no-update",
        "--flat-playlist",
        "--dump-single-json",
        "--no-warnings",
        f"{search_key}{limit}:{query}",
    ]
    try:
        result = subprocess.run(
            command, capture_output=True, text=True, encoding="utf-8", errors="replace", timeout=60, check=False
        )
    except subprocess.TimeoutExpired as exc:
        raise YouTubeServiceError("La búsqueda tardó demasiado.") from exc
    if result.returncode != 0:
        raise YouTubeServiceError((result.stderr or result.stdout).strip() or "Error al buscar")
    try:
        data = json.loads(result.stdout)
    except json.JSONDecodeError as exc:
        raise YouTubeServiceError("Respuesta inválida de yt-dlp") from exc
    return data.get("entries") or []


def search_youtube(query: str, limit: int = 12) -> list[dict]:
    """Busca videos en YouTube: primero leyendo la página de resultados (~1-2 s) y,
    si YouTube cambia su formato o falla, con yt-dlp (~8-10 s: arranca un proceso)."""
    query = query.strip()
    if not query:
        return []
    key = (query.lower(), limit)
    cached = _search_cache.get(key)
    if cached and time.monotonic() - cached[0] < _SEARCH_CACHE_TTL:
        return cached[1]
    try:
        results = _search_youtube_page(query, limit)
    except Exception:
        results = []
    if not results:
        results = _search_youtube_ytdlp(query, limit)
    with _search_cache_lock:
        _search_cache[key] = (time.monotonic(), results)
        while len(_search_cache) > 200:
            _search_cache.pop(next(iter(_search_cache)))
    return results


_SEARCH_CACHE_TTL = 6 * 3600
_search_cache: dict[tuple[str, int], tuple[float, list[dict]]] = {}
_search_cache_lock = threading.Lock()
_INITIAL_DATA_RE = re.compile(r"(?:var ytInitialData|window\[\"ytInitialData\"\])\s*=\s*(\{.*?\});\s*</script>", re.S)


def _duration_seconds(text: str | None) -> int | None:
    if not text or not re.fullmatch(r"\d+(?::\d{1,2}){0,2}", text.strip()):
        return None
    seconds = 0
    for part in text.strip().split(":"):
        seconds = seconds * 60 + int(part)
    return seconds


def _search_youtube_page(query: str, limit: int) -> list[dict]:
    """Resultados desde el HTML de youtube.com/results (el JSON ``ytInitialData``)."""
    response = requests.get(
        "https://www.youtube.com/results",
        params={"search_query": query, "hl": "es"},
        headers={
            "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 "
                          "(KHTML, like Gecko) Chrome/130.0 Safari/537.36",
            "Accept-Language": "es,en;q=0.8",
        },
        cookies={"CONSENT": "YES+1"},
        timeout=10,
    )
    response.raise_for_status()
    match = _INITIAL_DATA_RE.search(response.text)
    if not match:
        return []
    data = json.loads(match.group(1))
    renderers: list[dict] = []

    def walk(node) -> None:
        if len(renderers) >= limit:
            return
        if isinstance(node, dict):
            video = node.get("videoRenderer")
            if isinstance(video, dict) and video.get("videoId"):
                renderers.append(video)
                return
            for value in node.values():
                walk(value)
        elif isinstance(node, list):
            for value in node:
                walk(value)

    walk(data)
    results = []
    for video in renderers:
        video_id = video["videoId"]
        title_runs = (video.get("title") or {}).get("runs") or [{}]
        owner_runs = ((video.get("ownerText") or video.get("longBylineText") or {}).get("runs")) or [{}]
        views_text = str((video.get("viewCountText") or {}).get("simpleText") or "")
        views_digits = re.sub(r"\D", "", views_text)
        results.append({
            "id": video_id,
            "title": "".join(run.get("text", "") for run in title_runs) or video_id,
            "channel": owner_runs[0].get("text", ""),
            "duration": _duration_seconds((video.get("lengthText") or {}).get("simpleText")),
            "views": int(views_digits) if views_digits else None,
            "thumbnail": f"https://i.ytimg.com/vi/{video_id}/hqdefault.jpg",
            "url": f"https://www.youtube.com/watch?v={video_id}",
        })
    return results


def _search_youtube_ytdlp(query: str, limit: int) -> list[dict]:
    entries = ytdlp_flat_search("ytsearch", query, limit)
    results = []
    for entry in entries:
        video_id = entry.get("id")
        if not video_id or entry.get("ie_key", "Youtube") != "Youtube":
            continue
        thumbnails = entry.get("thumbnails") or []
        thumbnail = thumbnails[-1].get("url") if thumbnails else f"https://i.ytimg.com/vi/{video_id}/hqdefault.jpg"
        results.append({
            "id": video_id,
            "title": entry.get("title") or video_id,
            "channel": entry.get("channel") or entry.get("uploader") or "",
            "duration": entry.get("duration"),
            "views": entry.get("view_count"),
            "thumbnail": thumbnail,
            "url": f"https://www.youtube.com/watch?v={video_id}",
        })
    return results


_IGNORED_SUFFIXES = {".jpg", ".jpeg", ".png", ".webp", ".part", ".ytdl"}


def _finalize_aiff(path: Path) -> Path:
    try:
        return convert_to_dj_aiff(path)
    except AudioConversionError as exc:
        raise YouTubeServiceError(f"No se pudo convertir a AIFF: {exc}") from exc


def download_youtube_audio(
    url: str,
    output_dir: Path,
    progress: ProgressCallback | None = None,
    cancel: threading.Event | None = None,
) -> Path:
    """Descarga el mejor audio del video y lo deja en AIFF 16 bits / 44,1 kHz
    (compatible con cualquier mixer o CDJ), con metadatos y portada."""
    if not _is_youtube_url(url):
        raise YouTubeServiceError("La URL no parece ser de YouTube.")

    output_dir = Path(output_dir)
    output_dir.mkdir(parents=True, exist_ok=True)
    start_time = time.time()
    ytdlp = ensure_ytdlp()
    template = str(output_dir / "%(title)s.%(ext)s")
    ffmpeg = _ffmpeg_location()

    def build_command(binary: str) -> list[str]:
        command = [
            binary,
            *_youtube_options(binary),
        ]
        if ffmpeg:
            command.extend(["--ffmpeg-location", ffmpeg])
        command.extend([
            # Mejor audio disponible (normalmente Opus 251 ~160 kbps), sin recodificar:
            # la única conversión es la final a AIFF.
            "-f",
            "bestaudio/best",
            "--no-playlist",
            *PROGRESS_OPTIONS,
            "-x",
            "--embed-metadata",
            "--write-thumbnail",
            "--convert-thumbnails",
            "jpg",
            "--print",
            "after_move:filepath",
            "-o",
            template,
            url,
        ])
        return command

    def run(command: list[str]) -> subprocess.CompletedProcess[str]:
        try:
            return run_ytdlp_streaming(command, 600, progress, cancel)
        except subprocess.TimeoutExpired as exc:
            raise YouTubeServiceError("La descarga de YouTube tardó demasiado.") from exc

    result = run(build_command(ytdlp))
    # YouTube cambia seguido y un yt-dlp viejo falla con 403: actualizar
    # y reintentar una vez antes de rendirse. Si el que falló no se puede
    # actualizar (uno del sistema), se baja el último propio.
    if result.returncode != 0:
        if _update_ytdlp(ytdlp):
            ytdlp = _find_ytdlp()
            result = run(build_command(ytdlp))
        elif Path(ytdlp) != _own_ytdlp() and (fresh := _download_ytdlp()):
            ytdlp = fresh
            result = run(build_command(ytdlp))
    if result.returncode != 0:
        raise YouTubeServiceError(_download_error(result))

    if progress is not None:
        progress("convert", None)
    printed_paths = [Path(line.strip()) for line in result.stdout.splitlines() if line.strip()]
    for target_path in reversed(printed_paths):
        if target_path.is_file():
            return _finalize_aiff(target_path)

    files = [
        p for p in output_dir.iterdir()
        if p.is_file() and p.stat().st_mtime > start_time and p.suffix.lower() not in _IGNORED_SUFFIXES
    ]
    if not files:
        raise YouTubeServiceError("No se encontró el archivo descargado")
    return _finalize_aiff(max(files, key=lambda p: p.stat().st_mtime))
