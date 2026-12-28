"""Library folder/move, delete and cleanup endpoints."""

from __future__ import annotations

import os
import re
import shutil
from typing import TYPE_CHECKING, Any
from urllib.parse import urlparse

import requests
from flask import Blueprint, Response, jsonify, request

from backend.audio_conversion import AudioConversionError, convert_to_flac
from backend.fs_utils import (
    move_file_with_retry,
    remove_file_with_retry,
    safe_dirname,
    safe_folder_path,
    safe_join,
    trash_with_retry,
)
from backend.audio_tags import is_audio_path, read_tag_details, read_tags
from backend.database import list_track_sources, source_folders, source_for_path
from backend.library_service import embed_cover, extract_embedded_cover, write_audio_metadata, write_bpm
from backend.rekordbox_export import export_rekordbox_xml

if TYPE_CHECKING:
    from backend.runtime import RuntimeState


def create_blueprint(state: RuntimeState) -> Blueprint:
    bp = Blueprint("library", __name__)

    def _best_library_entry(rel: str) -> dict:
        entries = [item for item in state.library.index().values() if item.get("path") == rel]
        if not entries:
            return {}

        def _score(item):
            tk = str(item.get("track_key", ""))
            is_spotify = len(tk) == 22 and ":" not in tk
            has_name = bool(str(item.get("track_name", "")).strip())
            has_artists = bool(str(item.get("artists", "")).strip())
            return (is_spotify, has_name, has_artists)

        return max(entries, key=_score)

    def metadata_for_file(rel: str) -> dict[str, str]:
        linked = state.metadata.linked_track_key(rel)
        if linked:
            try:
                return state.spotify_auth.get_full_track_metadata(linked)
            except Exception as exc:
                state.logs.add(f"[metadata] Spotify no respondió para {rel}, se usan los datos locales: {exc}")
        entry = _best_library_entry(rel)
        track_name = str(entry.get("track_name", "")).strip()
        artists = str(entry.get("artists", "")).strip()
        track_key = str(entry.get("track_key", "")).strip()
        album = ""
        cover_url = ""
        if track_key and len(track_key) == 22 and ":" not in track_key:
            try:
                spotify = state.spotify_auth.get_track_metadata(track_key)
                album = spotify.get("album", "")
                cover_url = spotify.get("cover_url", "")
            except Exception:
                pass
        if track_name or artists:
            return {"track_key": track_key, "track_name": track_name, "artists": artists, "album": album, "cover_url": cover_url}
        stem = os.path.splitext(os.path.basename(rel))[0].replace("_", " ")
        query = " ".join(part for part in re.split(r"\s+-\s+", stem, maxsplit=1) if part).strip()
        return state.spotify_auth.search_track_metadata(query)

    # ---- orígenes en Soulseek (usuario + carpeta remota de cada descarga) ----
    @bp.route("/api/library/source")
    def api_library_source():
        """Origen de un archivo de la biblioteca: ?path=Playlist/cancion.flac"""
        rel = request.args.get("path", "").strip()
        if not rel:
            return jsonify({"error": "Falta path"}), 400
        return jsonify({"source": source_for_path(rel)})

    @bp.route("/api/library/sources")
    def api_library_sources():
        """Todos los orígenes guardados, del más reciente al más antiguo."""
        limit = min(max(request.args.get("limit", 2000, type=int), 1), 10000)
        return jsonify({"sources": list_track_sources(limit)})

    @bp.route("/api/library/source-folders")
    def api_library_source_folders():
        """Carpetas remotas de las que has descargado, ordenadas por cuántas canciones salieron de cada una."""
        limit = min(max(request.args.get("limit", 500, type=int), 1), 5000)
        return jsonify({"folders": source_folders(limit)})

    @bp.route("/api/library/index")
    def api_library_index():
        """Endpoint ligero: solo el índice de la biblioteca desde SQLite."""
        try:
            return jsonify({"library_index": state.library.index()})
        except Exception as exc:
            return jsonify({"error": str(exc)}), 500

    @bp.route("/api/library/rekordbox/export", methods=["POST"])
    def api_export_rekordbox():
        """Escribe rekordbox.xml en la raíz de la biblioteca (siempre el mismo archivo,
        así en rekordbox se elige una vez y basta con volver a exportar)."""
        try:
            result = export_rekordbox_xml(state.current_downloads_dir)
        except FileNotFoundError as exc:
            return jsonify({"error": str(exc)}), 404
        except OSError as exc:
            state.logs.add(f"[rekordbox] error exportando XML: {exc}")
            return jsonify({"error": f"No se pudo escribir el XML: {exc}"}), 500
        state.logs.add(
            f"[rekordbox] XML exportado: {result['tracks']} canciones, {result['playlists']} playlists → {result['path']}"
        )
        return jsonify({"ok": True, **result})

    @bp.route("/api/library/convert-flac", methods=["POST"])
    def api_library_convert_flac():
        data = request.get_json() or {}
        rel = str(data.get("path", "")).strip().lstrip("/\\")
        if not rel:
            return jsonify({"error": "Falta path"}), 400
        try:
            source = safe_join(state.current_downloads_dir, rel)
            destination = convert_to_flac(source)
            return jsonify({
                "ok": True,
                "path": os.path.relpath(destination, state.current_downloads_dir).replace("\\", "/"),
            })
        except ValueError:
            return jsonify({"error": "Path inválido"}), 403
        except AudioConversionError as exc:
            return jsonify({"error": str(exc)}), 400

    @bp.route("/api/library/cover")
    def api_library_cover():
        rel = str(request.args.get("path", "")).strip().lstrip("/\\")
        dir_key = str(request.args.get("dir", "downloads")).strip()
        if not rel:
            return jsonify({"error": "Falta path"}), 400
        if dir_key not in {"downloads", "previews"}:
            return jsonify({"error": "Directorio inválido"}), 400
        base_dir = state.current_downloads_dir if dir_key == "downloads" else state.previews_dir
        try:
            full = safe_join(base_dir, rel)
        except ValueError:
            return jsonify({"error": "Path inválido"}), 403
        if not os.path.isfile(full):
            return jsonify({"error": "El archivo no existe"}), 404
        cover = extract_embedded_cover(full)
        if not cover:
            return jsonify({"error": "El archivo no contiene portada embebida"}), 404
        data, mime = cover
        return Response(data, mimetype=mime, headers={"Cache-Control": "public, max-age=3600"})

    @bp.route("/api/library/cover/embed", methods=["POST"])
    def api_embed_library_cover():
        data = request.get_json() or {}
        rel = str(data.get("path", "")).strip().lstrip("/\\")
        cover_url = str(data.get("cover_url", "")).strip()
        dir_key = str(data.get("dir", "downloads")).strip()
        if not rel or not cover_url:
            return jsonify({"error": "Falta el archivo o la URL de portada"}), 400
        if dir_key not in {"downloads", "previews"}:
            return jsonify({"error": "Directorio inválido"}), 400
        base_dir = state.current_downloads_dir if dir_key == "downloads" else state.previews_dir
        parsed = urlparse(cover_url)
        if parsed.scheme != "https" or not parsed.hostname or not (
            parsed.hostname == "scdn.co" or parsed.hostname.endswith(".scdn.co")
            or parsed.hostname == "spotifycdn.com" or parsed.hostname.endswith(".spotifycdn.com")
        ):
            return jsonify({"error": "La portada debe proceder de un dominio de imágenes de Spotify"}), 400
        try:
            full = safe_join(base_dir, rel)
        except ValueError:
            return jsonify({"error": "Path inválido"}), 403
        if not os.path.isfile(full):
            return jsonify({"error": "El archivo no existe"}), 404
        try:
            response = requests.get(cover_url, timeout=20)
            response.raise_for_status()
            image = response.content
            if len(image) > 10 * 1024 * 1024:
                return jsonify({"error": "La portada es demasiado grande"}), 413
            mime = response.headers.get("Content-Type", "").split(";", 1)[0].lower()
            if mime not in {"image/jpeg", "image/png", "image/gif", "image/webp"}:
                return jsonify({"error": "La respuesta no contiene una imagen válida"}), 400
            embed_cover(full, image, mime)
            state.logs.add(f"[library] portada embebida: {rel}")
            return jsonify({"ok": True, "path": rel})
        except requests.RequestException as exc:
            return jsonify({"error": f"No se pudo descargar la portada: {exc}"}), 502
        except (OSError, ValueError) as exc:
            state.logs.add(f"[library] error al insertar portada: {exc}")
            return jsonify({"error": str(exc)}), 400

    @bp.route("/api/library/cover/candidates", methods=["POST"])
    def api_cover_candidates():
        """Lista portadas candidatas para que el usuario elija antes de incrustar."""
        data = request.get_json() or {}
        rel = str(data.get("path", "")).strip().lstrip("/\\")
        dir_key = str(data.get("dir", "downloads")).strip()
        custom_query = str(data.get("query", "")).strip()
        if not rel:
            return jsonify({"error": "Falta el archivo"}), 400
        if dir_key not in {"downloads", "previews"}:
            return jsonify({"error": "Directorio inválido"}), 400
        base_dir = state.current_downloads_dir if dir_key == "downloads" else state.previews_dir
        try:
            full = safe_join(base_dir, rel)
        except ValueError:
            return jsonify({"error": "Path inválido"}), 403
        if not os.path.isfile(full):
            return jsonify({"error": "El archivo no existe"}), 404

        entry = _best_library_entry(rel) if dir_key == "downloads" else {}
        track_name = str(entry.get("track_name", "")).strip()
        artists = str(entry.get("artists", "")).strip()
        if track_name or artists:
            default_query = f"{track_name} {artists}".strip()
        else:
            stem = os.path.splitext(os.path.basename(rel))[0].replace("_", " ")
            default_query = re.sub(r"\s+-\s+", " ", stem).strip()
        query = custom_query or default_query

        try:
            candidates = state.spotify_auth.search_cover_candidates(query) if query else []
            # Si el archivo ya está vinculado a una canción de Spotify, esa portada va primero.
            track_key = str(entry.get("track_key", "")).strip()
            if not custom_query and len(track_key) == 22 and ":" not in track_key:
                try:
                    linked = state.spotify_auth.get_track_metadata(track_key)
                    linked_url = linked.get("cover_url", "")
                    if linked_url:
                        candidates = [c for c in candidates if c["cover_url"] != linked_url]
                        candidates.insert(0, {
                            "track_name": track_name,
                            "artists": artists,
                            "album": linked.get("album", ""),
                            "year": "",
                            "cover_url": linked_url,
                            "thumb_url": linked_url,
                            "linked": True,
                        })
                except Exception:
                    pass
            return jsonify({"ok": True, "query": query, "candidates": candidates})
        except RuntimeError as exc:
            return jsonify({"error": str(exc)}), 400
        except Exception as exc:
            state.logs.add(f"[library] error buscando portadas candidatas: {exc}")
            return jsonify({"error": f"No se pudo consultar Spotify: {exc}"}), 502

    @bp.route("/api/library/cover/search-embed", methods=["POST"])
    def api_search_and_embed_library_cover():
        data = request.get_json() or {}
        rel = str(data.get("path", "")).strip().lstrip("/\\")
        dir_key = str(data.get("dir", "downloads")).strip()
        if not rel:
            return jsonify({"error": "Falta el archivo"}), 400
        if dir_key not in {"downloads", "previews"}:
            return jsonify({"error": "Directorio inválido"}), 400
        base_dir = state.current_downloads_dir if dir_key == "downloads" else state.previews_dir
        try:
            full = safe_join(base_dir, rel)
        except ValueError:
            return jsonify({"error": "Path inválido"}), 403
        if not os.path.isfile(full):
            return jsonify({"error": "El archivo no existe"}), 404
        try:
            metadata = metadata_for_file(rel)
            cover_url = metadata.get("cover_url") or state.spotify_auth.search_cover(metadata["track_name"], metadata["artists"])
            response = requests.get(cover_url, timeout=20)
            response.raise_for_status()
            image = response.content
            mime = response.headers.get("Content-Type", "").split(";", 1)[0].lower()
            if len(image) > 10 * 1024 * 1024:
                return jsonify({"error": "La portada es demasiado grande"}), 413
            if mime not in {"image/jpeg", "image/png", "image/gif", "image/webp"}:
                return jsonify({"error": "La respuesta no contiene una imagen válida"}), 400
            embed_cover(full, image, mime)
            state.logs.add(f"[library] portada encontrada y embebida: {rel}")
            return jsonify({"ok": True, "path": rel, "cover_url": cover_url})
        except requests.RequestException as exc:
            return jsonify({"error": f"No se pudo descargar la portada: {exc}"}), 502
        except (OSError, RuntimeError, ValueError) as exc:
            state.logs.add(f"[library] error buscando portada: {exc}")
            return jsonify({"error": str(exc)}), 400

    @bp.route("/api/library/metadata", methods=["POST"])
    def api_update_library_metadata():
        data = request.get_json() or {}
        rel = str(data.get("path", "")).strip().lstrip("/\\")
        track_name = str(data.get("track_name", "")).strip()
        artists = str(data.get("artists", "")).strip()
        if not rel or not track_name:
            return jsonify({"error": "Falta path o nombre"}), 400
        try:
            full = safe_join(state.current_downloads_dir, rel)
        except ValueError:
            return jsonify({"error": "Path inválido"}), 403
        if not os.path.isfile(full):
            return jsonify({"error": "El archivo no existe"}), 404
        try:
            write_audio_metadata(full, track_name, artists)
            state.library.update_metadata(rel, track_name, artists)
            state.logs.add(f"[library] metadata actualizada: {rel}")
            return jsonify({"ok": True, "path": rel, "track_name": track_name, "artists": artists})
        except (OSError, ValueError) as exc:
            state.logs.add(f"[library] error actualizando metadata: {exc}")
            return jsonify({"error": str(exc)}), 400

    def _metadata_target() -> tuple[str, str]:
        """(ruta relativa, ruta completa) del archivo pedido; ValueError/FileNotFoundError si no vale."""
        data = request.get_json() or {}
        rel = str(data.get("path", "")).strip().lstrip("/\\")
        if not rel:
            raise ValueError("Falta el archivo")
        full = safe_join(state.current_downloads_dir, rel)
        if not os.path.isfile(full):
            raise FileNotFoundError("El archivo no existe")
        return rel, full

    def _resolve_track_key(rel: str, full: str) -> str:
        """ID de Spotify del archivo: el vinculado, una coincidencia segura o el mejor resultado."""
        tags = read_tags(full)
        track_key = state.metadata.find_track_key(rel, tags)
        if track_key:
            return track_key
        # Sin coincidencia segura: el mejor resultado de Spotify, como hacía este botón.
        entry = _best_library_entry(rel)
        query = " ".join(filter(None, [
            tags.get("artist") or str(entry.get("artists", "")).strip(),
            tags.get("title") or str(entry.get("track_name", "")).strip(),
        ]))
        if not query:
            query = os.path.splitext(os.path.basename(rel))[0].replace("_", " ")
        return state.spotify_auth.search_track_metadata(query)["track_key"]

    @bp.route("/api/library/metadata/preview", methods=["POST"])
    def api_preview_library_metadata():
        """Busca la canción en Spotify sin tocar el archivo: tags actuales y propuestos."""
        try:
            rel, full = _metadata_target()
        except FileNotFoundError as exc:
            return jsonify({"error": str(exc)}), 404
        except ValueError as exc:
            return jsonify({"error": str(exc)}), 400
        try:
            track_key = _resolve_track_key(rel, full)
            proposed = state.spotify_auth.get_full_track_metadata(track_key)
            before = read_tag_details(full)
            after = {
                "title": proposed.get("title", ""),
                "artist": proposed.get("artist", ""),
                "album": proposed.get("album", ""),
                "album_artist": proposed.get("album_artist", ""),
                "track_number": str(proposed.get("track_number") or ""),
                "date": proposed.get("date", ""),
                "genre": proposed.get("genre", ""),
                "isrc": proposed.get("isrc", ""),
                "label": proposed.get("label", ""),
                "remixer": proposed.get("remixer", ""),
            }
            return jsonify({
                "ok": True,
                "path": rel,
                "track_key": track_key,
                "spotify_url": f"https://open.spotify.com/track/{track_key}",
                "before": before,
                "after": after,
                "cover_url": proposed.get("cover_url", ""),
            })
        except (OSError, RuntimeError, ValueError) as exc:
            state.logs.add(f"[library] error buscando metadata Spotify: {exc}")
            return jsonify({"error": str(exc)}), 400

    @bp.route("/api/library/metadata/search", methods=["POST"])
    def api_search_library_metadata():
        """Escribe la metadata de Spotify. Con ``track_key`` (aceptado en la vista
        previa) usa esa canción; sin él la busca, como antes."""
        try:
            rel, full = _metadata_target()
        except FileNotFoundError as exc:
            return jsonify({"error": str(exc)}), 404
        except ValueError as exc:
            return jsonify({"error": str(exc)}), 400
        data = request.get_json() or {}
        try:
            track_key = str(data.get("track_key") or "").strip() or _resolve_track_key(rel, full)
            metadata = state.metadata.apply(full, rel, track_key, replace_cover=bool(data.get("replace_cover")))
            state.logs.add(f"[library] metadata Spotify guardada: {rel}")
            return jsonify({"ok": True, "path": rel, **metadata})
        except (OSError, RuntimeError, ValueError) as exc:
            state.logs.add(f"[library] error buscando metadata Spotify: {exc}")
            return jsonify({"error": str(exc)}), 400

    @bp.route("/api/library/metadata/fix", methods=["GET", "POST", "DELETE"])
    def api_fix_library_metadata():
        """GET: progreso. POST: empieza a revisar toda la biblioteca. DELETE: lo detiene."""
        if request.method == "POST":
            return jsonify(state.metadata.start_fix_library()), 202
        if request.method == "DELETE":
            return jsonify(state.metadata.cancel_fix())
        return jsonify(state.metadata.fix_status())

    def _library_file(rel: str) -> tuple[str | None, tuple[Any, int] | None]:
        """Ruta completa de un archivo de la biblioteca, o la respuesta de error."""
        rel = rel.strip().lstrip("/\\")
        if not rel:
            return None, (jsonify({"error": "Falta el archivo"}), 400)
        try:
            full = safe_join(state.current_downloads_dir, rel)
        except ValueError:
            return None, (jsonify({"error": "Path inválido"}), 403)
        if not os.path.isfile(full):
            return None, (jsonify({"error": "El archivo no existe"}), 404)
        return full, None

    @bp.route("/api/library/bpm/sync", methods=["POST"])
    def api_sync_library_bpm():
        """Calcula el BPM (Deezer por ISRC o análisis del audio) y lo guarda en el archivo."""
        data = request.get_json() or {}
        rel = str(data.get("path", "")).strip().lstrip("/\\")
        full, error = _library_file(rel)
        if error:
            return error
        try:
            linked = state.metadata.linked_track_key(rel)
            isrc = ""
            if linked:
                try:
                    isrc = str(state.spotify_auth.get_full_track_metadata(linked).get("isrc") or "")
                except Exception:
                    pass  # sin Spotify se usa el ISRC del archivo o se analiza el audio
            found = state.metadata.detect_bpm(full, rel, isrc, force=True)
            state.logs.add(f"[library] BPM {found['bpm']} ({found['source']}) guardado: {rel}")
            return jsonify({"ok": True, "path": rel, **found})
        except (OSError, RuntimeError, ValueError) as exc:
            state.logs.add(f"[library] error calculando BPM: {exc}")
            return jsonify({"error": str(exc)}), 400

    @bp.route("/api/library/bpm", methods=["POST"])
    def api_update_library_bpm():
        """Guarda un BPM escrito a mano (o el actual ×2 / ÷2)."""
        data = request.get_json() or {}
        rel = str(data.get("path", "")).strip().lstrip("/\\")
        try:
            bpm = round(float(data.get("bpm")), 2)
            if not 30 <= bpm <= 300:
                raise ValueError
        except (TypeError, ValueError):
            return jsonify({"error": "BPM inválido (entre 30 y 300)"}), 400
        full, error = _library_file(rel)
        if error:
            return error
        try:
            write_bpm(full, bpm)
            state.library.update_bpm(rel, bpm)
            state.logs.add(f"[library] BPM {bpm} guardado manualmente: {rel}")
            return jsonify({"ok": True, "path": rel, "bpm": bpm, "source": "manual"})
        except (OSError, RuntimeError, ValueError) as exc:
            state.logs.add(f"[library] error guardando BPM manual: {exc}")
            return jsonify({"error": str(exc)}), 400

    @bp.route("/api/library/bpm/scan", methods=["GET", "POST", "DELETE"])
    def api_scan_library_bpm():
        """GET: progreso. POST: calcula el BPM de los archivos que no lo tienen. DELETE: lo detiene."""
        if request.method == "POST":
            return jsonify(state.metadata.start_bpm_scan()), 202
        if request.method == "DELETE":
            return jsonify(state.metadata.cancel_bpm_scan())
        return jsonify(state.metadata.bpm_scan_status())

    @bp.route("/api/library/folder", methods=["POST"])
    def api_library_folder():
        data = request.get_json() or {}
        folder_name = str(data.get("folder_name", "")).strip().strip("/\\")
        if not folder_name:
            return jsonify({"error": "Falta el nombre de la carpeta"}), 400
        try:
            safe_join(state.current_downloads_dir, folder_name)
        except ValueError:
            return jsonify({"error": "Nombre de carpeta inválido"}), 400
        folder_name = safe_folder_path(folder_name)
        folder = safe_join(state.current_downloads_dir, folder_name)
        try:
            os.makedirs(folder, exist_ok=True)
            state.logs.add(f"[library] carpeta creada: {folder_name}")
            return jsonify({"ok": True, "folder": folder_name})
        except Exception as exc:
            return jsonify({"error": str(exc)}), 500

    @bp.route("/api/library/folder/rename", methods=["POST"])
    def api_library_folder_rename():
        """Renombra (o mueve) una playlist/carpeta y actualiza las rutas en la BD."""
        data = request.get_json() or {}
        folder_name = str(data.get("folder_name", "")).strip().strip("/\\")
        new_name = str(data.get("new_name", "")).strip().strip("/\\")
        if not folder_name or not new_name:
            return jsonify({"error": "Faltan el nombre actual y el nuevo"}), 400
        first_part = folder_name.replace("\\", "/").split("/")[0].lower()
        new_first = new_name.replace("\\", "/").split("/")[0].lower()
        if first_part in {"temp", ".incomplete"} or new_first in {"temp", ".incomplete"}:
            return jsonify({"error": "Esa carpeta es del sistema"}), 400
        try:
            source = safe_join(state.current_downloads_dir, folder_name)
            destination = safe_join(state.current_downloads_dir, new_name)
        except ValueError:
            return jsonify({"error": "Nombre de carpeta inválido"}), 400
        if os.path.abspath(source) == os.path.abspath(state.current_downloads_dir):
            return jsonify({"error": "No se puede renombrar la carpeta principal"}), 400
        if not os.path.isdir(source):
            return jsonify({"error": "La carpeta ya no existe"}), 404
        old_norm = folder_name.replace("\\", "/").rstrip("/")
        new_norm = new_name.replace("\\", "/").rstrip("/")
        if new_norm == old_norm:
            return jsonify({"ok": True, "folder": old_norm})
        if new_norm == old_norm or new_norm.startswith(old_norm + "/"):
            return jsonify({"error": "No se puede mover una carpeta dentro de sí misma"}), 400
        if os.path.exists(destination):
            return jsonify({"error": "Ya existe una playlist con ese nombre"}), 409
        try:
            os.makedirs(os.path.dirname(destination), exist_ok=True)
            os.rename(source, destination)
        except OSError as exc:
            return jsonify({"error": str(exc)}), 500
        state.library.move_path(old_norm, new_norm)
        state.moved.record_folder(old_norm, new_norm)
        state.logs.add(f"[library] playlist renombrada: {old_norm} -> {new_norm}")
        return jsonify({"ok": True, "folder": new_norm})

    @bp.route("/api/library/folder/delete", methods=["POST"])
    def api_library_folder_delete():
        """Elimina una playlist. Vacía: solo la carpeta. Con `recursive`: todo el contenido."""
        data = request.get_json() or {}
        folder_name = str(data.get("folder_name", "")).strip().strip("/\\")
        recursive = bool(data.get("recursive"))
        if not folder_name:
            return jsonify({"error": "Falta el nombre de la carpeta"}), 400
        first_part = folder_name.replace("\\", "/").split("/")[0].lower()
        if first_part in {"temp", ".incomplete"}:
            return jsonify({"error": "Esa carpeta es del sistema"}), 400
        try:
            folder = safe_join(state.current_downloads_dir, folder_name)
        except ValueError:
            return jsonify({"error": "Nombre de carpeta inválido"}), 400
        if os.path.abspath(folder) == os.path.abspath(state.current_downloads_dir):
            return jsonify({"error": "No se puede eliminar la carpeta principal"}), 400
        if not os.path.isdir(folder):
            return jsonify({"error": "La carpeta ya no existe"}), 404
        if not recursive:
            # «Vacía» para la app = sin audio. Puede quedar basura (cover.jpg,
            # desktop.ini, Thumbs.db, .nfo…) que os.rmdir no deja borrar.
            audio_left = [
                name for _, _, names in os.walk(folder) for name in names if is_audio_path(name)
            ]
            if audio_left:
                return jsonify({
                    "error": f"La carpeta tiene {len(audio_left)} canción(es): bórralas o muévelas primero",
                }), 409
        try:
            trash_with_retry(folder)
            if recursive:
                state.library.clear_downloaded_status(folder_name.replace("\\", "/"))
                state.library.remove_paths(folder_name.replace("\\", "/"))
        except OSError as exc:
            state.logs.add(f"[library] no se pudo eliminar la carpeta {folder_name}: {exc}")
            return jsonify({"error": f"No se pudo eliminar la carpeta: {exc.strerror or exc}"}), 409
        state.logs.add(f"[library] carpeta eliminada: {folder_name}{' (recursivo)' if recursive else ''}")
        return jsonify({"ok": True, "folder": folder_name.replace("\\", "/")})

    @bp.route("/api/library/rename", methods=["POST"])
    def api_library_rename():
        data = request.get_json() or {}
        rel = str(data.get("path", "")).strip().lstrip("/\\")
        if not rel:
            return jsonify({"error": "Falta path"}), 400
        try:
            source = safe_join(state.current_downloads_dir, rel)
        except ValueError:
            return jsonify({"error": "Path inválido"}), 403
        if not os.path.isfile(source):
            return jsonify({"error": "El archivo no existe"}), 404
        try:
            metadata = metadata_for_file(rel)
        except RuntimeError as exc:
            return jsonify({"error": str(exc)}), 400
        track_name = metadata["track_name"]
        artists = metadata["artists"]
        extension = os.path.splitext(source)[1]
        filename = safe_dirname(f"{track_name} - {artists}") + extension
        destination = os.path.join(os.path.dirname(source), filename)
        new_rel = os.path.relpath(destination, state.current_downloads_dir).replace("\\", "/")
        if os.path.abspath(source) == os.path.abspath(destination):
            return jsonify({"ok": True, "path": new_rel})
        if os.path.exists(destination):
            return jsonify({"error": f"Ya existe un archivo con el nombre {filename}"}), 409
        try:
            move_file_with_retry(source, destination)
            try:
                write_audio_metadata(destination, track_name, artists, metadata.get("album", ""))
            except ValueError as exc:
                state.logs.add(f"[library] metadata no escrita en rename: {exc}")
            state.library.move_path(rel, new_rel)
            state.moved.record_file("downloads", rel, new_rel)
            state.library.register_track(
                metadata["track_key"],
                metadata["track_name"],
                metadata["artists"],
                new_rel,
                metadata.get("cover_url", ""),
            )
            state.logs.add(f"[library] archivo renombrado: {rel} -> {new_rel}")
            return jsonify({"ok": True, "path": new_rel})
        except Exception as exc:
            state.logs.add(f"[library] error al renombrar archivo: {exc}")
            return jsonify({"error": str(exc)}), 500

    @bp.route("/api/library/rename/preview", methods=["POST"])
    def api_library_rename_preview():
        data = request.get_json() or {}
        rel = str(data.get("path", "")).strip().lstrip("/\\")
        if not rel:
            return jsonify({"error": "Falta path"}), 400
        try:
            source = safe_join(state.current_downloads_dir, rel)
        except ValueError:
            return jsonify({"error": "Path inválido"}), 403
        if not os.path.isfile(source):
            return jsonify({"error": "El archivo no existe"}), 404
        try:
            metadata = metadata_for_file(rel)
        except RuntimeError as exc:
            return jsonify({"error": str(exc)}), 400
        track_name = metadata["track_name"]
        artists = metadata["artists"]
        extension = os.path.splitext(source)[1]
        filename = safe_dirname(f"{track_name} - {artists}") + extension
        destination = os.path.join(os.path.dirname(source), filename)
        new_rel = os.path.relpath(destination, state.current_downloads_dir).replace("\\", "/")
        if os.path.abspath(source) == os.path.abspath(destination):
            return jsonify({"ok": True, "path": new_rel, "filename": os.path.basename(destination), "track_name": track_name, "artists": artists, "album": metadata.get("album", "")})
        if os.path.exists(destination):
            return jsonify({"error": f"Ya existe un archivo con el nombre {filename}"}), 409
        return jsonify({"ok": True, "path": new_rel, "filename": os.path.basename(destination), "track_name": track_name, "artists": artists, "album": metadata.get("album", "")})

    @bp.route("/api/library/move", methods=["POST"])
    def api_library_move():
        data = request.get_json() or {}
        source_dir = str(data.get("source_dir", "")).strip()
        source_path = str(data.get("source_path", "")).strip()
        target_folder = str(data.get("target_folder", "")).strip().strip("/\\")
        if source_dir not in {"downloads", "previews"} or not source_path:
            return jsonify({"error": "Origen o archivo inválido"}), 400
        source_base = state.current_downloads_dir if source_dir == "downloads" else state.previews_dir
        try:
            source = safe_join(source_base, source_path)
            target_dir = safe_join(state.current_downloads_dir, target_folder)
        except ValueError:
            return jsonify({"error": "Ruta inválida"}), 403
        if not os.path.isfile(source):
            return jsonify({"error": "El archivo de origen no existe"}), 404
        os.makedirs(target_dir, exist_ok=True)
        destination = os.path.join(target_dir, os.path.basename(source))
        if os.path.abspath(source) == os.path.abspath(destination):
            return jsonify({"ok": True, "path": os.path.relpath(destination, state.current_downloads_dir).replace("\\", "/")})
        try:
            if os.path.exists(destination):
                remove_file_with_retry(source)
                if source_dir == "downloads":
                    state.library.remove_paths(source_path.replace("\\", "/"))
                new_path = os.path.relpath(destination, state.current_downloads_dir).replace("\\", "/")
                state.moved.record_file(source_dir, source_path, new_path)
                state.logs.add(f"[library] duplicado evitado; se conservó {new_path}")
                return jsonify({"ok": True, "path": new_path, "deduplicated": True})
            move_file_with_retry(source, destination)
            new_path = os.path.relpath(destination, state.current_downloads_dir).replace("\\", "/")
            if source_dir == "downloads":
                old_path = source_path.replace("\\", "/")
                state.library.move_path(old_path, new_path)
            state.moved.record_file(source_dir, source_path, new_path)
            state.logs.add(f"[library] archivo movido a {new_path}")
            return jsonify({"ok": True, "path": new_path})
        except Exception as exc:
            state.logs.add(f"[library] error al mover archivo: {exc}")
            return jsonify({"error": str(exc)}), 500

    @bp.route("/api/delete", methods=["POST"])
    def api_delete():
        data = request.get_json() or {}
        rel = data.get("path", "").strip().lstrip("/")
        dir_key = data.get("dir", "previews")
        if not rel:
            return jsonify({"error": "Falta path"}), 400
        if dir_key not in {"downloads", "previews"}:
            return jsonify({"error": "Directorio inválido"}), 400
        base = state.current_downloads_dir if dir_key == "downloads" else state.previews_dir
        try:
            full = safe_join(base, rel)
        except ValueError:
            return jsonify({"error": "Path inválido"}), 403
        try:
            if not os.path.exists(full):
                return jsonify({"error": "El archivo ya no existe"}), 404
            if dir_key == "downloads":
                # Biblioteca: a la Papelera, para poder recuperarlo.
                trash_with_retry(full)
            elif os.path.isdir(full):
                shutil.rmtree(full)
            else:
                remove_file_with_retry(full)
            if dir_key == "downloads":
                state.library.clear_downloaded_status(rel)
                state.library.remove_paths(rel)
            return jsonify({"ok": True})
        except Exception as e:
            return jsonify({"error": str(e)}), 500

    @bp.route("/api/cleanup", methods=["POST"])
    def api_cleanup():
        try:
            removed = []
            previews_dir = state.previews_dir
            if os.path.isdir(previews_dir):
                for root, _, names in os.walk(previews_dir):
                    for n in names:
                        if n.endswith((".processing", ".failed")):
                            continue
                        full = os.path.join(root, n)
                        try:
                            if os.path.isfile(full):
                                os.remove(full)
                                removed.append(os.path.relpath(full, previews_dir).replace("\\", "/"))
                        except Exception:
                            pass
            inc_dir = os.path.join(previews_dir, ".incomplete")
            if os.path.isdir(inc_dir):
                try:
                    shutil.rmtree(inc_dir)
                    removed.append(".incomplete/")
                except Exception:
                    pass
            return jsonify({"removed": removed})
        except Exception as e:
            return jsonify({"error": str(e)}), 500

    return bp
