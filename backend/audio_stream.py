"""Servir audio a <audio>: AIFF se entrega como WAV al vuelo, sin convertir.

Chromium/WebView2 no reproduce AIFF, pero un AIFF sin comprimir es PCM igual que un
WAV: solo cambian la cabecera y el orden de bytes de cada muestra. Así que se sirve
una cabecera WAV seguida de las muestras del AIFF con los bytes girados, leyendo solo
el trozo que pide cada petición Range. Suena al instante y se puede saltar a cualquier
punto, sin esperar a que ffmpeg convierta la canción entera ni ocupar disco.

Los AIFF comprimidos (AIFC con códecs raros) y el resto de formatos que el navegador
no sabe leer siguen pasando por ``playable_path`` (copia FLAC en caché).
"""

from __future__ import annotations

import os
import struct
from dataclasses import dataclass

from flask import Response

from backend.audio_conversion import playable_path
from backend.fs_utils import audio_mimetype, parse_range, serve_file_range

AIFF_SUFFIXES = {".aiff", ".aif", ".aifc"}

_STREAM_CHUNK = 256 * 1024
_WAV_HEADER_SIZE = 44
_WAVE_FORMAT_PCM = 1
_WAVE_FORMAT_IEEE_FLOAT = 3

# Compresión AIFC → (orden de bytes de las muestras, ¿coma flotante?)
_AIFC_CODECS = {
    b"NONE": ("big", False),
    b"twos": ("big", False),
    b"sowt": ("little", False),
    b"fl32": ("big", True),
    b"FL32": ("big", True),
    b"fl64": ("big", True),
    b"FL64": ("big", True),
}

# Muestras de 8 bits: AIFF las guarda con signo y WAV sin signo.
_SIGNED_TO_UNSIGNED = bytes((value ^ 0x80) for value in range(256))


@dataclass(frozen=True)
class AiffLayout:
    channels: int
    sample_rate: int
    width: int  # bytes por muestra
    byte_order: str  # "big" | "little"
    is_float: bool
    data_offset: int  # dónde empiezan las muestras dentro del archivo
    data_size: int  # bytes de muestras (múltiplo de channels * width)

    @property
    def wav_header(self) -> bytes:
        block_align = self.channels * self.width
        fmt = _WAVE_FORMAT_IEEE_FLOAT if self.is_float else _WAVE_FORMAT_PCM
        return b"".join((
            b"RIFF", struct.pack("<I", 36 + self.data_size), b"WAVE",
            b"fmt ", struct.pack("<IHHIIHH", 16, fmt, self.channels, self.sample_rate,
                                 self.sample_rate * block_align, block_align, self.width * 8),
            b"data", struct.pack("<I", self.data_size),
        ))

    @property
    def total_size(self) -> int:
        return _WAV_HEADER_SIZE + self.data_size


def _extended_to_float(raw: bytes) -> float:
    """Número de 80 bits (IEEE 754 extendido) con el que AIFF guarda la frecuencia."""
    exponent, mantissa = struct.unpack(">HQ", raw)
    sign = -1 if exponent & 0x8000 else 1
    exponent &= 0x7FFF
    if exponent == 0 and mantissa == 0:
        return 0.0
    return sign * mantissa * 2.0 ** (exponent - 16383 - 63)


def aiff_layout(path: str) -> AiffLayout | None:
    """Lee la estructura de un AIFF/AIFC servible como WAV; None si no lo es."""
    try:
        size = os.path.getsize(path)
        with open(path, "rb") as f:
            head = f.read(12)
            if len(head) < 12 or head[:4] != b"FORM" or head[8:12] not in (b"AIFF", b"AIFC"):
                return None
            is_aifc = head[8:12] == b"AIFC"
            comm = None
            ssnd = None  # (inicio de las muestras, bytes disponibles)
            position = 12
            while position + 8 <= size and (comm is None or ssnd is None):
                f.seek(position)
                chunk_id, chunk_size = struct.unpack(">4sI", f.read(8))
                body = position + 8
                if chunk_id == b"COMM":
                    comm = f.read(min(chunk_size, 64))
                elif chunk_id == b"SSND":
                    offset, _block = struct.unpack(">II", f.read(8))
                    start = body + 8 + offset
                    ssnd = (start, max(0, min(body + chunk_size, size) - start))
                position = body + chunk_size + (chunk_size & 1)
    except (OSError, struct.error):
        return None
    if comm is None or ssnd is None or len(comm) < 18:
        return None

    channels, frames, bits = struct.unpack(">hIh", comm[:8])
    sample_rate = round(_extended_to_float(comm[8:18]))
    byte_order, is_float = "big", False
    if is_aifc:
        codec = comm[18:22]
        if codec not in _AIFC_CODECS:
            return None
        byte_order, is_float = _AIFC_CODECS[codec]
        if is_float:
            bits = 64 if codec.lower() == b"fl64" else 32
    width = (bits + 7) // 8
    if channels <= 0 or sample_rate <= 0 or width not in (1, 2, 3, 4, 8) or (is_float and width not in (4, 8)):
        return None
    if width == 8 and not is_float:
        return None
    block_align = channels * width
    start, available = ssnd
    data_size = min(frames * block_align, available)
    data_size -= data_size % block_align
    if data_size <= 0 or data_size > 0xFFFFFFFF - 36:
        return None
    return AiffLayout(channels, sample_rate, width, byte_order, is_float, start, data_size)


def _to_wav_samples(chunk: bytes, layout: AiffLayout) -> bytes:
    """Muestras AIFF (alineadas a ``width``) → muestras WAV (little-endian)."""
    width = layout.width
    if width == 1:
        return chunk.translate(_SIGNED_TO_UNSIGNED)
    if layout.byte_order == "little":
        return chunk
    out = bytearray(len(chunk))
    for index in range(width):
        out[index::width] = chunk[width - 1 - index::width]
    return bytes(out)


def _iter_wav(path: str, layout: AiffLayout, start: int, length: int):
    end = start + length  # exclusivo, en coordenadas del WAV virtual
    header = layout.wav_header
    if start < _WAV_HEADER_SIZE:
        yield header[start:min(end, _WAV_HEADER_SIZE)]
        start = _WAV_HEADER_SIZE
    width = layout.width
    chunk_size = _STREAM_CHUNK - _STREAM_CHUNK % width
    position = start - _WAV_HEADER_SIZE  # dentro de los datos
    stop = end - _WAV_HEADER_SIZE
    while position < stop:
        aligned = position - position % width
        to_read = min(chunk_size, stop - aligned)
        to_read += (-to_read) % width  # muestra entera para poder girarla
        try:
            with open(path, "rb") as f:
                f.seek(layout.data_offset + aligned)
                raw = f.read(to_read)
        except OSError:
            return
        raw = raw[:len(raw) - len(raw) % width]
        if not raw:
            return
        samples = _to_wav_samples(raw, layout)[position - aligned:stop - aligned]
        if not samples:
            return
        position += len(samples)
        yield samples


def serve_aiff_as_wav(path: str, layout: AiffLayout) -> Response:
    total = layout.total_size
    parsed = parse_range(total)
    if isinstance(parsed, Response):
        return parsed
    start, end, status = parsed
    length = end - start + 1
    headers = {"Accept-Ranges": "bytes", "Content-Length": str(length)}
    if status == 206:
        headers["Content-Range"] = f"bytes {start}-{end}/{total}"
    return Response(_iter_wav(path, layout, start, length), status=status, mimetype="audio/wav",
                    headers=headers, direct_passthrough=True)


def serve_audio(path: str) -> Response:
    """Responde con el audio listo para <audio>. Lanza AudioConversionError si no se puede."""
    if os.path.splitext(path)[1].lower() in AIFF_SUFFIXES:
        layout = aiff_layout(path)
        if layout:
            return serve_aiff_as_wav(path, layout)
    playable = str(playable_path(path))
    return serve_file_range(playable, audio_mimetype(playable))
