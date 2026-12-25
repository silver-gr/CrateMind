"""YouTube's part of a pull: the four calls of the YouTube Data API v3 (all GET, one unit each) and what their answers
hold. `live_pull.Pull` sends them and decides everything else.

Plan `.omc/plans/2026-12-22-connections-pull-and-compare.md` §5. An answer is taken only with the fields it must have:
anything else is `Odd`, so that a cut or changed answer never empties a list.
"""
from __future__ import annotations

import re
from collections.abc import Iterator

from .live_pull import Odd, field, key_of, need
from .live_shapes import likes_key
from .oauth import Account

API = "https://www.googleapis.com/youtube/v3/"
PAGE = 50                        # the most that a page, or one question about videos, may hold
MUSIC = "10"                     # videoCategories: Music
_TOPIC = " - Topic"              # the channels YouTube makes for a performer
_LENGTH = re.compile(r"P(?:(\d{1,9})W)?(?:(\d{1,9})D)?(?:T(?:(\d{1,9})H)?(?:(\d{1,9})M)?(?:(\d{1,9})S)?)?")
_HIDDEN = {"Private video": "private", "Deleted video": "deleted"}   # the title of an entry he may not see


def _items(data: dict) -> list:
    """The resources of a page. An answer without any may leave `items` out, and then it says that there are none."""
    if "items" not in data and need(int, data, "pageInfo", "totalResults") == 0:
        return []
    return need(list, data, "items")


def length_ms(text) -> int | None:
    """An ISO 8601 length (`PT7M13S`); None for `P0D` (a live stream), for none and for another shape."""
    parts = _LENGTH.fullmatch(text) if isinstance(text, str) else None
    if parts is None:
        return None
    weeks, days, hours, minutes, seconds = (int(part or 0) for part in parts.groups())
    return ((((weeks * 7 + days) * 24 + hours) * 60 + minutes) * 60 + seconds) * 1000 or None


def _video(video_id: str, title: str, uploader) -> dict:
    uploader = uploader if isinstance(uploader, str) and uploader else None
    artist = uploader.removesuffix(_TOPIC) if uploader and uploader.endswith(_TOPIC) else None
    return {"key": key_of("youtube", "video", video_id), "title": title, "uploader": uploader, "artist": artist,
            "url": f"https://www.youtube.com/watch?v={video_id}"}


class Reader:
    """live_pull.Reader for YouTube."""
    units, spacing = True, 0
    details_at_once = PAGE
    likes_list = {"key": likes_key("youtube"), "name": "Likes", "url": "https://www.youtube.com/playlist?list=LL"}

    def __init__(self, ask):
        self._ask, self._likes = ask, ""

    def account(self) -> Account | None:
        items = _items(self._ask(API + "channels", {"part": "id,snippet,contentDetails", "mine": "true"}))
        if not items:
            return None
        self._likes = field(items[0], "contentDetails", "relatedPlaylists", "likes") or ""   # for a run with Likes only
        return Account(need(str, items[0], "id"), need(str, items[0], "snippet", "title"))

    def likes(self) -> list[dict]:
        """One request: how many there are and which is the first say whether they changed."""
        if not self._likes:
            raise Odd
        data = self._ask(API + "playlistItems", self._entries(self._likes), on_list=True)
        first = next((need(str, item, "contentDetails", "videoId") for item in _items(data)), "")
        total = need(int, data, "pageInfo", "totalResults")
        return [{**self.likes_list, "seen_count": total, "seen_mark": f"{total}:{first}"}]

    def playlists(self) -> list[dict]:
        found = []
        for items in self._pages("playlists", {"part": "snippet,contentDetails", "mine": "true", "maxResults": PAGE}):
            for item in items:
                remote_id, count = need(str, item, "id"), need(int, item, "contentDetails", "itemCount")
                found.append({"key": key_of("youtube", "playlist", remote_id), "name": need(str, item, "snippet", "title"),
                              "url": f"https://www.youtube.com/playlist?list={remote_id}", "seen_count": count,
                              "seen_mark": f"{count}:{need(str, item, 'etag')}"})
        return found

    def entries(self, key: str) -> Iterator[list[tuple[str, dict | None]]]:
        remote_id = self._likes if key == self.likes_list["key"] else key.rsplit(":", 1)[1]
        for items in self._pages("playlistItems", self._entries(remote_id), on_list=True):
            yield [self._entry(item) for item in items]

    def details(self, keys: list[str]) -> tuple[list[dict], list[str]]:
        """`videos.list` leaves out an id it will not talk about: asked, and its length stays unknown."""
        ids = ",".join(key.rsplit(":", 1)[1] for key in keys)
        found = {}
        for item in _items(self._ask(API + "videos", {"part": "snippet,contentDetails", "id": ids})):
            category, about = field(item, "snippet", "categoryId"), field(item, "snippet", "description")
            video = _video(need(str, item, "id"), need(str, item, "snippet", "title"), field(item, "snippet", "channelTitle"))
            music = category == MUSIC or video["artist"] is not None or str(about).startswith("Provided to YouTube by")
            found[video["key"]] = {**video, "music": 1 if music else 0 if category else None,
                                   "duration_ms": length_ms(field(item, "contentDetails", "duration"))}
        return [found[key] for key in keys if key in found], [key for key in keys if key not in found]

    @staticmethod
    def _entries(remote_id: str) -> dict:
        return {"part": "snippet,contentDetails", "playlistId": remote_id, "maxResults": PAGE}

    @staticmethod
    def _entry(item) -> tuple[str, dict | None]:
        video_id, title = need(str, item, "contentDetails", "videoId"), need(str, item, "snippet", "title")
        uploader = field(item, "snippet", "videoOwnerChannelTitle")   # `channelTitle` is the owner of the playlist
        if not uploader and title in _HIDDEN:
            return _HIDDEN[title], None
        return "ok", _video(video_id, title, uploader)

    def _pages(self, what: str, params: dict, on_list: bool = False) -> Iterator[list]:
        seen, cursor = set(), None
        while True:
            data = self._ask(API + what, {**params, **({"pageToken": cursor} if cursor else {})}, on_list)
            yield _items(data)
            cursor = data.get("nextPageToken")
            if cursor is None:
                return
            if not isinstance(cursor, str) or not cursor or cursor in seen:   # it would go round for ever
                raise Odd
            seen.add(cursor)
