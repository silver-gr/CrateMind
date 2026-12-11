"""«Έξοδος OSC»: the decks' state as OSC 1.0 bundles over UDP to this computer only (api/osc_out.py).

Hand-encoded with the standard library. One datagram per deck per send, each a bundle (timetag 1, "immediately")
of twelve messages /cratemind/deck/{a|b}/<name>. The destination is always LOOPBACK; nothing else is addressed.
No catalog, no file, no thread of its own."""
from __future__ import annotations

import socket
import struct
import threading

LOOPBACK = "127.0.0.1"
PORT_MIN = 1024
PORT_MAX = 65535
TEXT_MAX = 500
KEY_MAX = 12
BPM_MAX = 999
SECONDS_MAX = 86400
TEXT_BYTES = 256
SECTIONS = ("", "intro", "buildup", "main", "drop", "break", "outro")
ADDRESSES = (
    ("loaded", "i"), ("title", "s"), ("artist", "s"), ("playing", "i"), ("bpm", "f"), ("key", "s"),
    ("position", "f"), ("duration", "f"), ("beat", "f"), ("section", "s"), ("gain", "f"), ("loop", "i"),
)

_lock = threading.Lock()
_sock: socket.socket | None = None


def _string(text: str) -> bytes:
    """An OSC string: UTF-8 without NULs, at most TEXT_BYTES bytes cut on a character boundary, one NUL, then NULs
    to a multiple of 4."""
    raw = text.replace("\0", "").encode("utf-8", "ignore")
    raw = raw[:TEXT_BYTES].decode("utf-8", "ignore").encode("utf-8") + b"\0"
    return raw + b"\0" * (-len(raw) % 4)


def message(address: str, tags: str, args) -> bytes:
    out = _string(address) + _string("," + tags)
    for tag, value in zip(tags, args):
        if tag == "i":
            out += struct.pack(">i", value)
        elif tag == "f":
            out += struct.pack(">f", value)
        else:
            out += _string(value)
    return out


def bundle(messages) -> bytes:
    out = b"#bundle\0" + struct.pack(">Q", 1)
    for item in messages:
        out += struct.pack(">i", len(item)) + item
    return out


def deck_bundle(letter: str, deck: dict | None) -> bytes:
    """All twelve messages of one deck, in ADDRESSES order; an empty deck sends loaded 0, empty strings, zeros and
    beat -1."""
    if deck is None:
        values = {"loaded": 0, "title": "", "artist": "", "playing": 0, "bpm": 0.0, "key": "", "position": 0.0,
                  "duration": 0.0, "beat": -1.0, "section": "", "gain": 0.0, "loop": 0}
    else:
        values = {"loaded": 1, "title": deck["title"], "artist": deck["artist"], "playing": int(bool(deck["playing"])),
                  "bpm": float(deck["bpm"]), "key": deck["key"], "position": float(deck["position"]),
                  "duration": float(deck["duration"]), "beat": float(deck["beat"]), "section": deck["section"],
                  "gain": float(deck["gain"]), "loop": int(bool(deck["loop"]))}
    return bundle(message(f"/cratemind/deck/{letter}/{name}", tag, [values[name]]) for name, tag in ADDRESSES)


def send(port: int, decks: dict[str, dict | None]) -> int:
    """Hand deck a's then deck b's bundle to the system for LOOPBACK:port. Never raises: an OSError (nobody listening
    is the normal case) drops the socket and the next letter makes a new one. Returns the datagrams handed over."""
    global _sock
    sent = 0
    with _lock:
        for letter in ("a", "b"):
            try:
                if _sock is None:
                    _sock = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
                    _sock.setblocking(False)
                _sock.sendto(deck_bundle(letter, decks[letter]), (LOOPBACK, port))
                sent += 1
            except OSError:
                if _sock is not None:
                    try:
                        _sock.close()
                    except OSError:
                        pass
                _sock = None
    return sent


def reset() -> None:
    """Close and forget the socket (tests)."""
    global _sock
    with _lock:
        if _sock is not None:
            _sock.close()
        _sock = None
