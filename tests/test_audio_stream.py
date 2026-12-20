import io
import math
import random
import struct
import wave

import pytest
from flask import Flask

from backend.audio_stream import aiff_layout, serve_aiff_as_wav


def _extended(value: float) -> bytes:
    exponent = math.frexp(value)[1]
    mantissa = int(value * 2 ** (64 - exponent))
    return struct.pack(">HQ", 16383 + exponent - 1, mantissa)


def _chunk(chunk_id: bytes, body: bytes) -> bytes:
    pad = b"\0" if len(body) & 1 else b""
    return chunk_id + struct.pack(">I", len(body)) + body + pad


def _write_aiff(path, samples_be: bytes, channels: int, bits: int, rate: int = 44100, codec: bytes | None = None):
    width = (bits + 7) // 8
    frames = len(samples_be) // (channels * width)
    comm = struct.pack(">hIh", channels, frames, bits) + _extended(rate)
    kind = b"AIFF"
    if codec:
        kind = b"AIFC"
        comm += codec + b"\x00"  # nombre pascal vacío (+ relleno)
    chunks = _chunk(b"COMM", comm) + _chunk(b"ID3 ", b"x" * 33) + _chunk(b"SSND", struct.pack(">II", 0, 0) + samples_be)
    if codec:
        chunks = _chunk(b"FVER", struct.pack(">I", 0xA2805140)) + chunks
    path.write_bytes(b"FORM" + struct.pack(">I", 4 + len(chunks)) + kind + chunks)


def _fetch(app, path, layout, range_header=None):
    headers = {"Range": range_header} if range_header else {}
    with app.test_request_context(headers=headers):
        response = serve_aiff_as_wav(str(path), layout)
        return response.status_code, b"".join(response.response), response.headers


@pytest.mark.parametrize("bits,channels,codec", [
    (16, 2, None), (24, 2, None), (8, 1, None), (32, 2, None), (16, 2, b"sowt"), (16, 2, b"NONE"),
])
def test_aiff_served_as_wav(tmp_path, bits, channels, codec):
    rng = random.Random(bits * 10 + channels)
    width = bits // 8
    frames = 70001
    raw = bytes(rng.getrandbits(8) for _ in range(frames * channels * width))
    source = tmp_path / "song.aiff"
    _write_aiff(source, raw, channels, bits, codec=codec)
    layout = aiff_layout(str(source))
    assert layout and layout.sample_rate == 44100 and layout.channels == channels

    # Lo esperado: las mismas muestras en little-endian (8 bits: sin signo).
    if width == 1:
        expected = bytes(b ^ 0x80 for b in raw)
    elif codec == b"sowt":
        expected = raw
    else:
        expected = b"".join(raw[i:i + width][::-1] for i in range(0, len(raw), width))

    app = Flask(__name__)
    status, body, headers = _fetch(app, source, layout)
    assert status == 200 and int(headers["Content-Length"]) == len(body)
    with wave.open(io.BytesIO(body)) as wav:
        assert (wav.getnchannels(), wav.getsampwidth(), wav.getframerate(), wav.getnframes()) == (channels, width, 44100, frames)
        assert wav.readframes(frames) == expected

    for start, end in [(0, 10), (3, 50), (43, 44), (44, 44), (45, 300000), (len(body) - 7, len(body) - 1), (99999, 262144 * 2 + 5)]:
        status, part, headers = _fetch(app, source, layout, f"bytes={start}-{end}")
        if start >= len(body):
            assert status == 416
            continue
        assert status == 206
        assert part == body[start:end + 1]
        assert headers["Content-Range"] == f"bytes {start}-{min(end, len(body) - 1)}/{len(body)}"
    status, part, _ = _fetch(app, source, layout, "bytes=1000-")
    assert status == 206 and part == body[1000:]


def test_float_aifc(tmp_path):
    values = [0.0, 0.5, -0.25, 1.0]
    source = tmp_path / "f.aifc"
    _write_aiff(source, struct.pack(">4f", *values), 1, 32, codec=b"fl32")
    layout = aiff_layout(str(source))
    assert layout.is_float and layout.width == 4
    _, body, _ = _fetch(Flask(__name__), source, layout)
    assert body[20:22] == struct.pack("<H", 3)
    assert struct.unpack("<4f", body[44:]) == tuple(values)


def test_unknown_codec_falls_back(tmp_path):
    source = tmp_path / "c.aifc"
    _write_aiff(source, b"\0" * 64, 1, 16, codec=b"ima4")
    assert aiff_layout(str(source)) is None
    assert aiff_layout(str(tmp_path / "missing.aiff")) is None
