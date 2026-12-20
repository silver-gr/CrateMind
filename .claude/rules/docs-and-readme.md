---
paths:
  - "docs/FIRST_STEPS.md"
  - "docs/FEATURES.md"
  - "docs/images/**"
  - "docs/SEARCH_SYNTAX.md"
  - "backend/tests/test_search_docs_twin.py"
  - "docs/COMPATIBILITY.md"
  - "docs/PRIVACY.md"
  - "SECURITY.md"
  - ".github/ISSUE_TEMPLATE/problem.md"
  - "docs/LOUDNESS_GUIDE.md"
---

# README, «Πρώτα βήματα» and the two-language docs

**README and «Πρώτα βήματα»** (since 2026-12-06, the 1.0 docs): `README.md` is the Greek page for a DJ who has never seen the app, kept short (the owner's makeover of 2026-12-20: "more concise", details and outdated notes out): a centred header (the icon in a `<picture>` that follows the reader's light or dark theme, `docs/images/icon-light.png` and `icon-dark.png`; the tagline, the hero picture, badges, section links), a two-column «Δυνατότητες» table, the data-safety promise, install on Mac and Windows as one table with a short «### Ενημερώσεις» (the heading and its words are pinned by `frontend/tests/updateTwins.test.ts`; the full update behaviour is in `docs/FEATURES.md` › «Desktop και web»), the first ten minutes, a captioned «Εικόνες» table, honest limits (what it is not belongs there too), the docs table, «Βοήθεια» with GitHub Issues, and the licence. A detail belongs in `docs/FEATURES.md` or `docs/FIRST_STEPS.md`, with a link from the README. `docs/FIRST_STEPS.md` («Πρώτα βήματα») walks a new user through the app, from the first folder to backups. `docs/FEATURES.md` holds the long feature and «Γνωστά όρια» list that the README used to carry. A change to a feature, a Greek label or a limit they name updates them in the same commit, and they never promise what main does not have. The README's pictures are the owner's own screenshots of 2026-12-08 (originals in `media-assets/feature-show-case-v1.0/`, untracked), as JPEG in `docs/images/`; a new one is his to take, and until he does the README says under them that they show version 1.0. `docs/SEARCH_SYNTAX.md` is the full search-syntax reference (English) and the one compared with `search.py` (`tests/test_search_docs_twin.py`). There is no `docs/README.md` any more (retired on 2026-12-08): the user workflow is `docs/FIRST_STEPS.md`, and the README's «Για προγραμματιστές» holds the developer start. **Two languages** (since 2026-12-08, the owner's): the nine user-facing documents (`README.md`, `docs/FIRST_STEPS.md`, `docs/FEATURES.md`, `docs/COMPATIBILITY.md`, `docs/PRIVACY.md`, `SECURITY.md` and `.github/ISSUE_TEMPLATE/problem.md`, written in Greek; `docs/LOUDNESS_GUIDE.md` and `docs/SEARCH_SYNTAX.md`, written in English) exist in Greek and English: the original keeps its name and language, its translation is `NAME.en.md` (from Greek) or `NAME.el.md` (from English) beside it, and each file of a pair links to the other at the top (right under the title in `docs/FIRST_STEPS.md` and `docs/SEARCH_SYNTAX.md`, which the app and `test_search_docs_twin.py` read from their title; inside an HTML comment, as a «new issue» address, in the two issue templates, so that it stays out of the issue), with the app's Greek labels kept in «» and glossed in the English files. A change to either version of a pair updates the other in the same commit.
