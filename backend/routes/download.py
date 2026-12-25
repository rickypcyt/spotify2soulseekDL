"""Download, cancel and CSV/txt export endpoints."""

from __future__ import annotations

import csv
import os
import uuid
from typing import TYPE_CHECKING

from flask import Blueprint, abort, jsonify, request, send_file

from backend.bandcamp_service import BandcampServiceError, search_bandcamp
from backend.database import register_download
from backend.external_jobs import ExternalJobManager
from backend.soundcloud_service import SoundCloudServiceError, search_soundcloud
from backend.youtube_service import YouTubeServiceError, search_youtube

if TYPE_CHECKING:
    from backend.runtime import RuntimeState


def create_blueprint(state: RuntimeState) -> Blueprint:
    bp = Blueprint("download", __name__)
    external_jobs = ExternalJobManager(state)

    @bp.route("/api/download", methods=["POST"])
    def api_download():
        data = request.get_json() or {}
        username = data.get("username", "").strip()
        filename = data.get("filename", "").strip()
        size = data.get("size", 0)
        folder_name = str(data.get("folder_name", "")).strip()
        playlist_key = str(data.get("playlist_key", "")).strip()
        track_key = str(data.get("track_key", "")).strip()
        track_name = str(data.get("track_name", "")).strip()
        artists = str(data.get("artists", "")).strip()
        cover_url = str(data.get("cover_url", "")).strip()
        if not username or not filename:
            return jsonify({"error": "falta username o filename"}), 400
        download_id = str(uuid.uuid4())
        body, status = state.slskd.enqueue_transfer(username, filename, size, label="download")
        if status == 200 and body.get("ok"):
            download_key = (username, filename)
            register_download(download_id, playlist_key, track_key, username, filename, size)
            state.slskd.pending_folders[download_key] = folder_name
            state.slskd.pending_metadata[download_key] = {
                "download_id": download_id,
                "playlist_key": playlist_key,
                "track_key": track_key,
                "track_name": track_name,
                "artists": artists,
                "cover_url": cover_url,
                "size": size,
                "bitrate": data.get("bitrate"),
            }
            # Se mueve a su carpeta al terminar aunque la interfaz deje de consultar.
            state.slskd.watch_download(username, filename)
        return jsonify(body), status

    @bp.route("/api/download/status")
    def api_download_status():
        username = request.args.get("username", "").strip()
        filename = request.args.get("filename", "").strip()
        requested_folder = request.args.get("folder_name", "").strip()
        if not username or not filename:
            return jsonify({"state": "missing"}), 200
        try:
            return jsonify(
                state.slskd.download_status(
                    username, filename, requested_folder, state.library.playlist_name()
                )
            )
        except Exception as e:
            state.logs.add(f"[slskd] download status error: {e}")
            return jsonify({"state": "error"}), 200

    @bp.route("/api/cancel", methods=["POST"])
    def api_cancel():
        data = request.get_json() or {}
        username = data.get("username", "").strip()
        filename = data.get("filename", "").strip()
        if not username or not filename:
            return jsonify({"error": "falta username o filename"}), 400
        body, status = state.slskd.cancel_transfer(username, filename)
        return jsonify(body), status

    @bp.route("/api/download/csv")
    def api_download_csv():
        csv_path = str(state.settings.csv_output)
        if not os.path.exists(csv_path):
            abort(404)
        return send_file(csv_path, as_attachment=True, download_name="spotify_output.csv")

    @bp.route("/api/download/soulseek")
    def api_download_soulseek():
        csv_path = str(state.settings.csv_output)
        if not os.path.exists(csv_path):
            abort(404)
        txt_path = os.path.join(str(state.settings.script_dir), "web_soulseek_searches.txt")
        with open(csv_path, newline="", encoding="utf-8") as f:
            rows = list(csv.DictReader(f))
        with open(txt_path, "w", encoding="utf-8") as f:
            f.writelines(row["search_query"] + "\n" for row in rows)
        return send_file(txt_path, as_attachment=True, download_name="soulseek_searches.txt")

    @bp.route("/api/youtube/search")
    def api_youtube_search():
        query = request.args.get("q", "").strip()
        if not query:
            return jsonify({"ok": True, "results": []})
        try:
            return jsonify({"ok": True, "results": search_youtube(query)})
        except YouTubeServiceError as e:
            return jsonify({"ok": False, "error": str(e)}), 500

    @bp.route("/api/soundcloud/search")
    def api_soundcloud_search():
        query = request.args.get("q", "").strip()
        if not query:
            return jsonify({"ok": True, "results": []})
        try:
            return jsonify({"ok": True, "results": search_soundcloud(query)})
        except SoundCloudServiceError as e:
            return jsonify({"ok": False, "error": str(e)}), 500

    # Bandcamp: solo búsqueda (su CDN bloquea la descarga automática).
    @bp.route("/api/bandcamp/search")
    def api_bandcamp_search():
        query = request.args.get("q", "").strip()
        if not query:
            return jsonify({"ok": True, "results": []})
        try:
            return jsonify({"ok": True, "results": search_bandcamp(query)})
        except BandcampServiceError as e:
            return jsonify({"ok": False, "error": str(e)}), 500

    # Descargas de YouTube/SoundCloud: se lanzan en segundo plano y la interfaz
    # consulta el progreso con /api/external/jobs.
    @bp.route("/api/<source>/download", methods=["POST"])
    def api_external_download(source: str):
        if source not in ("youtube", "soundcloud"):
            abort(404)
        data = request.get_json() or {}
        url = str(data.get("url", "")).strip()
        if not url:
            return jsonify({"error": "falta url"}), 400
        folder = str(data.get("folder", "")).strip()
        if folder.replace("\\", "/").split("/")[0].lower() in ("temp", ".incomplete") or ".." in folder:
            return jsonify({"error": "Carpeta de destino no válida"}), 400
        raw_track = data.get("track")
        track = {
            key: str(raw_track.get(key) or "").strip()
            for key in ("track_key", "track_name", "artists", "playlist_key")
        } if isinstance(raw_track, dict) else None
        job = external_jobs.start(source, url, folder=folder, title=str(data.get("title", "")).strip(), track=track)
        return jsonify({"ok": True, "job": job})

    @bp.route("/api/external/jobs")
    def api_external_jobs():
        return jsonify({"ok": True, "jobs": external_jobs.list()})

    @bp.route("/api/external/jobs/<job_id>/cancel", methods=["POST"])
    def api_external_job_cancel(job_id: str):
        return jsonify({"ok": external_jobs.cancel(job_id)})

    @bp.route("/api/external/jobs/<job_id>", methods=["DELETE"])
    def api_external_job_dismiss(job_id: str):
        external_jobs.dismiss(job_id)
        return jsonify({"ok": True})

    return bp
