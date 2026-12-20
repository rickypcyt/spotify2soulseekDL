"""Búsqueda en Bandcamp (endpoint interno de autocompletado de bandcamp.com).

Bandcamp no tiene API pública y su CDN responde con un "Client Challenge" a los
clientes HTTP normales, así que la petición sale con curl_cffi imitando a Chrome.
Solo se busca: las páginas de tema siguen bloqueando la descarga automática, de
modo que la app muestra el reproductor oficial y enlaza a Bandcamp para comprar.
"""

from __future__ import annotations

import re

SEARCH_URL = "https://bandcamp.com/api/bcsearch_public_api/1/autocomplete_elastic"


class BandcampServiceError(RuntimeError):
    """Raised when Bandcamp search fails."""


def _is_bandcamp_url(url: str) -> bool:
    return bool(re.match(r"^https://[\w.-]+\.bandcamp\.com/|^https://[\w.-]+/(track|album)/", url or "", re.IGNORECASE))


def _post(payload: dict) -> dict:
    try:
        from curl_cffi import requests as cffi_requests
    except ImportError as exc:  # pragma: no cover - depende del entorno
        raise BandcampServiceError("Falta la dependencia curl_cffi para buscar en Bandcamp.") from exc
    try:
        response = cffi_requests.post(SEARCH_URL, json=payload, impersonate="chrome", timeout=15)
    except Exception as exc:  # curl_cffi lanza sus propias excepciones de red
        raise BandcampServiceError(f"No se pudo conectar con Bandcamp: {exc}") from exc
    if response.status_code != 200:
        raise BandcampServiceError(f"Bandcamp respondió {response.status_code}.")
    try:
        return response.json()
    except ValueError as exc:
        raise BandcampServiceError("Bandcamp bloqueó la búsqueda (respuesta no válida). Prueba más tarde.") from exc


def parse_results(data: dict, limit: int) -> list[dict]:
    results = []
    for item in (data.get("auto") or {}).get("results") or []:
        kind = item.get("type")
        url = item.get("item_url_path") or ""
        if kind not in ("t", "a") or not item.get("id") or not _is_bandcamp_url(url):
            continue
        album = item.get("album_name") if kind == "t" else None
        results.append({
            "id": f"{kind}{item['id']}",
            "bandcamp_id": item["id"],
            "kind": "track" if kind == "t" else "album",
            "title": item.get("name") or url,
            "channel": " · ".join(filter(None, [item.get("band_name"), album])),
            "duration": None,
            "views": None,
            "thumbnail": item.get("img"),
            "url": url,
        })
        if len(results) >= limit:
            break
    return results


def _search(query: str, search_filter: str, limit: int) -> list[dict]:
    data = _post({"search_text": query, "search_filter": search_filter, "full_page": False, "fan_id": None})
    return parse_results(data, limit)


def search_bandcamp(query: str, track_limit: int = 15, album_limit: int = 5) -> list[dict]:
    """Busca en Bandcamp: primero temas y después algunos álbumes."""
    tracks = _search(query, "t", track_limit)
    try:
        albums = _search(query, "a", album_limit)
    except BandcampServiceError:
        albums = []
    return tracks + albums
