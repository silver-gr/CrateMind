---
paths:
  - "backend/app/services/library_lists.py"
  - "backend/tests/test_library_lists.py"
  - "frontend/src/lib/importedLists.ts"
  - "frontend/src/components/library/LibraryLists.tsx"
  - "frontend/src/components/library/LikesStrip.tsx"
  - "frontend/src/pages/ImportedLists.tsx"
  - "frontend/tests/importedLists.test.tsx"
---

# «Λίστες» and «Λίστες και Likes»: the imported lists beside the set

The owner, 2026-12-22: "I want to go find out some dope playlist I made 2,5 years ago on SoundCloud to rediscover some cool af tracks... if that not on the library/set split acccessible easily, then then what we doing... samew with spotify playlist, maybe the likes grouped by year/month if possible / make the data visible useful in the main surface". So this lives in the Library, not in «Πηγές», and answers «what did I like then», not «is this list in order».

- **Backend (`services/library_lists.py`; `GET /api/identity/lists`, `GET /api/identity/list?id=`; `tests/test_library_lists.py`).** Reads the identity library alone, no file-system call. The rules (which lists, a list's day, `older`, one Likes list per service, what counts as a file) are in its docstring. A SoundCloud list's `created_at` sits in the September snapshot, so an imported list takes it from the list it continues (`supersedes_collection_ids`, followed to the end). Spotify gives no creation date: the earliest `added_at` stands in (`made` false, the page says «πρώτη προσθήκη»), and 1970 means unknown.
- **`older`** exists for the owner's transfer accounts: on a copy of his library (counts only, 2026-12-22) 367 of 751 lists, nearly all "made" on two days of 2026. They are folded at the tab's bottom, never dropped, and a search covers them.
- **Never live data.** What a live connection pulled stays out of here (`live-connections.md`: 30 days, two pages only); a test pins that no file here names it.
- **The tab** (`LibraryLists.tsx`, `LibraryPanelTab` "lists", second in the row): Likes per service with their years, then the years of the playlists, only the newest open at first; what he opens stays open for the session. Numbers are «with a file / all».
- **The view** (`pages/ImportedLists.tsx`, `LibraryViewId` "lists", first after the table in both profiles, `/lists` and ⌘K): the address holds `list` and `when` (a year or a month), which stay when another view or the table shows, so a return is to the same list. A pick adds a step back; a month replaces the address. Without a list it shows every service's month strip. `onShowLists` gives it a «Λίστες» button whenever the tab is not on screen (hidden, another tab, or folded for the set).
- **Rows:** a track with a file is the Library's own `Track` (from `blankList()`, read once when the page opened on a search), so the drag, `playRouted`, the «+» (`dropOnSet`) and the track menu are the table's. One without a file opens on its service, on that service's own hosts only. J / K and the controller's knob do not walk this list.
- **`LikesStrip`:** one 8 px bar per month, 40 px for the fullest, the lit part with a file. Bars are pointer targets with a native `title`; the keyboard has the year buttons.
- **Whole pixels:** a row is 45 px and a month's head 37 px, one more than their content, because the hairline inside a 44 px row centred every text on half a pixel. Measured in WebKit at 1x at 2300 x 1240, 2301 x 1241, 1440 x 900 and 1441 x 901: every box of the two surfaces is whole but the shared `KeyPill`'s own width (as in the table) and inline digits.
- **Speed** on that copy: the overview 0.2 s warm (1.5 s cold), 4,886 Likes 2.6 s cold with their display names, a playlist under 0.2 s.
- Not checked: the packaged Mac app, WebView2, a list with YouTube entries, a pointer drag in WebKit (the drop was tested in Chromium with drag events, the same as from the table).
