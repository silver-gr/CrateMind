"""Spotify's part of a pull: the four calls of its Web API (all GET, one a second) and what their answers hold.
`live_pull.Pull` sends them and decides everything else.

Plan `.omc/plans/2026-12-22-connections-pull-and-compare.md` §8. As in youtube.py, an answer is taken only with the
fields it must have. An entry carries everything about its track, so there is nothing to ask for afterwards.

`market` is never sent. With it Spotify puts a playable copy in the place of a track, and since February 2026 it does
not promise to say of which (`linked_from`): the entry would lose the id by which the imported library knows it. The
price is that `is_playable` may be missing, and a track he cannot play there then counts like any other.
"""
from __future__ import annotations

from collections.abc import Iterator

from .live_pull import Odd, field, key_of, need
from .live_shapes import isrc, likes_key
from .oauth import Account

API = "https://api.spotify.com/v1/"
WEB = "https://open.spotify.com/"
PAGE, ENTRIES = 50, 100          # the most that a page of lists or Likes, and one of a playlist, may hold


def _text(value) -> str | None:
    return value if isinstance(value, str) and value else None


def _item(what) -> dict:
    """A track or an episode; any other kind has no key."""
    kind, own, title = need(str, what, "type"), need(str, what, "id"), need(str, what, "name")
    original = _text(field(what, "linked_from", "id")) or own   # what the list itself holds; `own` is what plays
    artists = need(list, what, "artists") if kind == "track" else []
    length = field(what, "duration_ms")
    return {"key": key_of("spotify", kind, original), "alt_key": key_of("spotify", kind, own) if own != original else None,
            "title": title, "artist": ", ".join(filter(None, (_text(field(artist, "name")) for artist in artists))) or None,
            "album": _text(field(what, "album", "name")), "duration_ms": length if type(length) is int else None,
            "isrc": isrc(field(what, "external_ids", "isrc")), "url": f"{WEB}{kind}/{original}"}


class Reader:
    """live_pull.Reader for Spotify."""
    units, spacing = False, 1
    details_at_once = 0
    likes_list = {"key": likes_key("spotify"), "name": "Likes", "url": WEB + "collection/tracks"}

    def __init__(self, ask):
        self._ask = ask

    def account(self) -> Account:
        """`account_id` never changes, which `id` may."""
        me = self._ask(API + "me", {})
        return Account(need(str, me, "account_id"), _text(field(me, "display_name")))

    def likes(self) -> list[dict]:
        """One request: how many there are, which is the first and since when say whether they changed."""
        data, first = self._ask(API + "me/tracks", {"limit": 1}), ""
        total, rows = need(int, data, "total"), need(list, data, "items")
        if rows:
            _, item = self._entry(rows[0])
            first = f"{item and item['key']}:{field(rows[0], 'added_at')}"
        return [{**self.likes_list, "seen_count": total, "seen_mark": f"{total}:{first}"}]

    def playlists(self) -> list[dict]:
        found = []
        for rows in self._pages("me/playlists", {"limit": PAGE}):
            for row in rows:
                remote_id, count = need(str, row, "id"), field(row, "items", "total")
                found.append({"key": key_of("spotify", "playlist", remote_id), "name": need(str, row, "name"),
                              "url": f"{WEB}playlist/{remote_id}", "seen_count": count if type(count) is int else None,
                              "seen_mark": need(str, row, "snapshot_id")})
        return found

    def entries(self, key: str) -> Iterator[list[tuple[str, dict | None]]]:
        if key == self.likes_list["key"]:   # a refusal here is about the permission, not about one list
            pages = self._pages("me/tracks", {"limit": PAGE})
        else:
            pages = self._pages(f"playlists/{key.rsplit(':', 1)[1]}/items",
                                {"limit": ENTRIES, "additional_types": "track,episode"}, on_list=True)
        for rows in pages:
            yield [self._entry(row) for row in rows]

    @staticmethod
    def _entry(row) -> tuple[str, dict | None]:
        """What an entry holds is its `item`, or its `track`: the older name, and the only one that the Likes have."""
        if not isinstance(row, dict) or not row.keys() & {"item", "track"}:
            raise Odd
        what = next((row[name] for name in ("item", "track") if row.get(name) is not None), None)
        if field(row, "is_local") or field(what, "is_local"):
            return "local", None
        if what is None or isinstance(what, dict) and "id" in what and what["id"] is None:   # it names nothing
            return "empty", None
        item = _item(what)
        if field(what, "is_playable") is False:
            return "unplayable", item
        return "episode" if what["type"] == "episode" else "ok", item

    def _pages(self, what: str, params: dict, on_list: bool = False) -> Iterator[list]:
        """Each page gives the address of the next one. Only `next: null` is the end, never a short page."""
        url, seen = API + what, set()
        while url is not None:
            if not isinstance(url, str) or not url.startswith(API) or url in seen:   # elsewhere, or round for ever
                raise Odd
            seen.add(url)
            data = self._ask(url, params, on_list)
            if "next" not in data:
                raise Odd
            yield need(list, data, "items")
            url, params = data["next"], {}
