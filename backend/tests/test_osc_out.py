"""«Έξοδος OSC»: the decks' state as OSC 1.0 bundles over UDP to 127.0.0.1 only. Bundles are read back by a small
decoder here; every valid body goes to the port of a throwaway socket the test bound, never to a fixed port."""
from __future__ import annotations

import ast
import json
import re
import socket
import struct
import types
import typing
from pathlib import Path

import pytest

from app.api.osc_out import BAD_REQUEST, OscDeck
from app.services import osc_out

ROOT = Path(__file__).resolve().parents[1]
SERVICE = ROOT / "app" / "services" / "osc_out.py"
ROUTE = ROOT / "app" / "api" / "osc_out.py"
TWINS = Path(__file__).resolve().parent / "fixtures" / "twins" / "osc_out.json"
UNKNOWN = "UNKNOWN: no loopback UDP socket"


@pytest.fixture(autouse=True)
def _fresh_socket():
    osc_out.reset()
    yield
    osc_out.reset()


def _f32(value: float) -> float:
    return struct.unpack(">f", struct.pack(">f", value))[0]


def _read_string(data: bytes, at: int) -> tuple[str, int]:
    end = data.index(b"\0", at)
    text = data[at:end].decode("utf-8")
    size = end - at + 1
    return text, at + size + (-size % 4)


def _decode_message(data: bytes) -> tuple[str, str, list]:
    address, at = _read_string(data, 0)
    tags, at = _read_string(data, at)
    assert tags.startswith(",")
    args = []
    for tag in tags[1:]:
        if tag == "i":
            args.append(struct.unpack(">i", data[at:at + 4])[0])
            at += 4
        elif tag == "f":
            args.append(struct.unpack(">f", data[at:at + 4])[0])
            at += 4
        else:
            text, at = _read_string(data, at)
            args.append(text)
    assert at == len(data)
    return address, tags[1:], args


def _decode_bundle(data: bytes) -> tuple[int, list[bytes]]:
    assert data[:8] == b"#bundle\0"
    timetag = struct.unpack(">Q", data[8:16])[0]
    at, elements = 16, []
    while at < len(data):
        size = struct.unpack(">i", data[at:at + 4])[0]
        elements.append(data[at + 4:at + 4 + size])
        at += 4 + size
    assert at == len(data)
    return timetag, elements


def _listener() -> socket.socket:
    try:
        sock = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
        sock.bind(("127.0.0.1", 0))
    except OSError:
        pytest.skip(UNKNOWN)
    sock.settimeout(2)
    return sock


DECK = {"title": "Ψυχεδέλεια", "artist": "Some Artist", "playing": True, "bpm": 185.0, "key": "3A", "position": 61.5,
        "duration": 420.0, "beat": 1.0, "section": "drop", "gain": 0.5, "loop": False}


def _body(port: int, a=DECK, b=None) -> dict:
    return {"port": port, "decks": {"A": a, "B": b}}


def test_encoder_matches_the_osc_1_0_examples():
    assert osc_out.message("/oscillator/4/frequency", "f", [440.0]).hex() == (
        "2f6f7363696c6c61746f722f342f6672657175656e6379002c66000043dc0000")
    assert osc_out.message("/foo", "iisff", [1000, -1, "hello", 1.234, 5.678]).hex() == (
        "2f666f6f000000002c69697366660000000003e8ffffffff68656c6c6f0000003f9df3b640b5b22d")


def test_strings_are_utf8_and_padded_to_four():
    greek = osc_out._string("Ψυχεδέλεια")
    assert len(greek) % 4 == 0 and greek.endswith(b"\0")
    assert greek.rstrip(b"\0").decode("utf-8") == "Ψυχεδέλεια"
    assert len(osc_out._string("abcd")) == 8
    assert len(osc_out._string("")) == 4
    assert osc_out._string("a\0b") == b"ab\0\0"


def test_long_names_are_cut_on_a_character_boundary():
    raw = osc_out._string("λ" * 400)
    text = raw.rstrip(b"\0")
    assert len(text) <= osc_out.TEXT_BYTES
    assert text.decode("utf-8") == "λ" * (len(text) // 2)
    assert len(raw) % 4 == 0


def test_bundle_layout():
    data = osc_out.deck_bundle("a", DECK)
    timetag, elements = _decode_bundle(data)
    assert timetag == 1
    assert len(elements) == 12
    at = 16
    for element in elements:
        assert struct.unpack(">i", data[at:at + 4])[0] == len(element)
        at += 4 + len(element)
    names = [_decode_message(e)[0] for e in elements]
    assert names == [f"/cratemind/deck/a/{name}" for name, _tag in osc_out.ADDRESSES]


def test_route_sends_one_bundle_per_deck_to_loopback(client):
    listener = _listener()
    try:
        port = listener.getsockname()[1]
        response = client.post("/api/osc-out", json=_body(port))
        assert response.status_code == 200
        assert response.json() == {"sent": 2}
        datagrams = [listener.recvfrom(65536)[0] for _ in range(2)]
    finally:
        listener.close()
    decoded = {}
    for data in datagrams:
        timetag, elements = _decode_bundle(data)
        assert timetag == 1
        messages = [_decode_message(e) for e in elements]
        letter = messages[0][0].split("/")[3]
        decoded[letter] = messages
    assert set(decoded) == {"a", "b"}
    expected_a = {"loaded": 1, "title": DECK["title"], "artist": DECK["artist"], "playing": 1, "bpm": _f32(185.0),
                  "key": "3A", "position": _f32(61.5), "duration": _f32(420.0), "beat": _f32(1.0), "section": "drop",
                  "gain": _f32(0.5), "loop": 0}
    expected_b = {"loaded": 0, "title": "", "artist": "", "playing": 0, "bpm": 0.0, "key": "", "position": 0.0,
                  "duration": 0.0, "beat": -1.0, "section": "", "gain": 0.0, "loop": 0}
    for letter, expected in (("a", expected_a), ("b", expected_b)):
        messages = decoded[letter]
        assert [m[0] for m in messages] == [f"/cratemind/deck/{letter}/{n}" for n, _t in osc_out.ADDRESSES]
        assert [m[1] for m in messages] == [t for _n, t in osc_out.ADDRESSES]
        assert {m[0].rsplit("/", 1)[1]: m[2][0] for m in messages} == expected


def test_no_listener_is_not_an_error(client):
    listener = _listener()
    port = listener.getsockname()[1]
    listener.close()
    response = client.post("/api/osc-out", json=_body(port))
    assert response.status_code == 200


def test_request_is_refused_outside_its_shape(client):
    refused = [
        _body(80), _body(70000), dict(_body(9000), host="10.0.0.2"),
        _body(9000, a=dict(DECK, section="chorus")), _body(9000, a=dict(DECK, title="a" * 501)),
        {"port": 9000, "decks": {"A": DECK}}, _body(9000, a=dict(DECK, playing=1)),
    ]
    for body in refused:
        response = client.post("/api/osc-out", json=body)
        assert response.status_code == 422, body
        assert response.json() == {"detail": BAD_REQUEST}
    deck = json.dumps(DECK)
    raw = [
        '{"port": 9000.0, "decks": {"A": ' + deck + ', "B": null}}',
        '{"port": 9000, "decks": {"A": ' + deck.replace('"bpm": 185.0', '"bpm": NaN') + ', "B": null}}',
        '{"port": 9000, "decks": {"A": ' + deck.replace('"position": 61.5', '"position": Infinity') + ', "B": null}}',
        '{"port": 9000, "decks": {"A": ' + deck.replace('"gain": 0.5', '"gain": -Infinity') + ', "B": null}}',
        '{"port": 9000, "decks": {"A": ' + deck.replace('"bpm": 185.0', '"bpm": 1e400') + ', "B": null}}',
        '{"port": 9000, "decks": {"A": ' + deck.replace('"key": "3A"', '"key": "\\ud83d"') + ', "B": null}}',
        '{"port": true, "decks": {"A": null, "B": null}}',
        "[NaN]",
        "null",
    ]
    for text in raw:
        assert text != '{"port": 9000, "decks": {"A": ' + deck + ', "B": null}}'
        response = client.post("/api/osc-out", content=text, headers={"content-type": "application/json"})
        assert response.status_code == 422, text
        assert response.json() == {"detail": BAD_REQUEST}


def test_only_ever_loopback(client, monkeypatch):
    destinations = []

    class Fake:
        def __init__(self, *_args, **_kwargs):
            pass

        def setblocking(self, _flag):
            pass

        def close(self):
            pass

        def sendto(self, data, destination):
            destinations.append(destination)
            return len(data)

    monkeypatch.setattr(osc_out, "socket", types.SimpleNamespace(
        socket=Fake, AF_INET=socket.AF_INET, SOCK_DGRAM=socket.SOCK_DGRAM))
    ports = [1024, 9000, 12345, 65535]
    for port in ports:
        response = client.post("/api/osc-out", json=_body(port, b=DECK))
        assert response.json() == {"sent": 2}
    assert destinations == [("127.0.0.1", port) for port in ports for _ in range(2)]
    for path in (SERVICE, ROUTE):
        text = path.read_text(encoding="utf-8")
        assert set(re.findall(r"\b\d{1,3}(?:\.\d{1,3}){3}\b", text)) <= {"127.0.0.1"}
        for word in ("connect(", "bind(", "SO_BROADCAST", "AF_INET6", "localhost", "gethostby"):
            assert word not in text, (path.name, word)


def _imports(path: Path) -> tuple[set[str], list[ast.Call]]:
    tree = ast.parse(path.read_text(encoding="utf-8"))
    names: set[str] = set()
    calls = []
    for node in ast.walk(tree):
        if isinstance(node, ast.Import):
            names |= {alias.name for alias in node.names}
        elif isinstance(node, ast.ImportFrom):
            names.add("." * node.level + (node.module or ""))
        elif isinstance(node, ast.Call) and isinstance(node.func, ast.Name) and node.func.id == "open":
            calls.append(node)
    return names, calls


def test_nothing_touches_the_catalog_or_files():
    service, service_opens = _imports(SERVICE)
    route, route_opens = _imports(ROUTE)
    assert service == {"__future__", "socket", "struct", "threading"}
    assert route == {"__future__", "typing", "fastapi", "pydantic", "..services"}
    assert "osc_out" in ROUTE.read_text(encoding="utf-8").split("from ..services import ", 1)[1].split("\n", 1)[0]
    assert service_opens == [] and route_opens == []


def test_the_route_is_not_a_dataset_operation(client):
    from app.app_factory import NO_DATASET_WRITES
    from app.services.dataset_access import maintenance_coordinator

    assert NO_DATASET_WRITES == {"/api/osc-out"}
    listener = _listener()
    try:
        port = listener.getsockname()[1]
        with maintenance_coordinator.enter_maintenance(timeout_s=2):
            sent = client.post("/api/osc-out", json=_body(port))
            busy = client.post("/api/now-playing", json={})
    finally:
        listener.close()
    assert sent.status_code == 200
    assert busy.status_code == 409
    assert busy.json()["code"] == "dataset_busy"


def test_the_frontend_bodies_are_accepted(client):
    cases = json.loads(TWINS.read_text(encoding="utf-8"))["cases"]
    decks = [case["deck"] for case in cases if case["deck"] is not None]
    assert decks
    listener = _listener()
    try:
        port = listener.getsockname()[1]
        for deck in decks:
            response = client.post("/api/osc-out", json=_body(port, a=deck))
            assert response.status_code == 200, deck
    finally:
        listener.close()
    assert set(typing.get_args(OscDeck.model_fields["section"].annotation)) == set(osc_out.SECTIONS)
