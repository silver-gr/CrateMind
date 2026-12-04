"""names-7: the owner's answers to the pattern questions of owner-decisions.csv, read from decisions of kind
«preference» (scope «pref:…» or «status:…»; the value is the option letter). The engine acts only on the answers
listed in ACTS_ON: any other answer, or none, leaves the engine's default and the question open. A user who has
answered nothing gets the defaults; which answers a user gave is data the caller passes in, never a list here."""
from __future__ import annotations

# scope -> the answers the engine acts on. «A» is the engine's default reading of each question (answering it only
# settles the question); a «B» listed here changes what the engine shows. The one exception is
# pref:streaming_spelling_tie, whose «A» changes the shown spelling of a tied act.
ACTS_ON: dict[str, str] = {
    "status:none": "A",                     # no artist anywhere: «Unknown Artist»
    "pref:lookalike_letters": "A",          # plain letters when a source writes it so, else as written
    "pref:file_credit_over_spotify": "A",   # the file's credit wins over Spotify's extra collaborator
    "pref:whole_credit_folder": "A",        # a pair with no solo evidence: the folder holds the whole pair
    "pref:short_part_capitals": "AB",       # B: capitals in a 1-2 letter part stay as written («VelX»)
    "pref:approved_folder_casing": "B",     # B: the library's most common spelling (the default)
    "pref:alternating_case": "AB",          # B: alternating and other irregular capitals as written («ZaVo»)
    "pref:stylised_capitals": "A",          # A: stylised CamelCase as written («ZinkOphObo»)
    "pref:year_at_title_end": "A",          # A: a year at the end stays in the title
    "pref:release_note_bracket": "A",       # A: the start is the title, the artist the SoundCloud account
    "pref:tag_vs_head": "AB",               # A: the title's artist; B: the tag's
    "pref:remix_only_title": "A",           # A: «X Remix» with X known: X is the artist
    "pref:y_only_capitals": "AB",           # B: a one-word capital name whose only vowel is Y keeps them
    # names-8: six readings the engine already shows; answered A, the owner settled them (no `look` of their own)
    "pref:spelling_without_library_vote": "A",  # C3/C4: a reference spelling, else first capital only
    "pref:album_title_heads": "A",          # S1: the album's shared field is the uploader, the title head the act
    "pref:uploader_as_artist": "A",         # 4b.uploader: the SoundCloud account names the act
    "pref:names_in_title_brackets": "A",    # N28: a name in a remix bracket takes the act's spelling
    "pref:credit_text_from_title": "A",     # D3c: a name-like piece that left the title is kept as a fact
    "pref:soundcloud_publisher": "A",       # N23sc: the SoundCloud publisher names the act
    # names-9: A: two spellings with the same votes: the one Spotify or the SoundCloud publisher writes (C2r), before
    # the track count, and the name is settled. Unanswered: the track count first, and the name stays `look`.
    "pref:streaming_spelling_tie": "A",
    # names-10: who a remix belongs to. A: the original artist stays the artist (the engine's reading since names-1;
    # the remixer is a fact). B: the artist is who made the remix and the original artist is the fact (N32).
    "pref:remix_owner": "AB",
}

# names-8: a reading rule -> the pattern question whose answer A settles it
SETTLES: dict[str, str] = {"4b.uploader": "pref:uploader_as_artist", "N23sc": "pref:soundcloud_publisher"}


def answer(decisions: dict, scope: str) -> str:
    """The answer letter the engine acts on for one pattern question, or '' (unanswered, or an answer it does not act
    on). `decisions` is the (kind, scope) -> Decision index of resolve()."""
    d = decisions.get(("preference", scope))
    v = d.value.strip().upper() if d is not None else ""
    return v if len(v) == 1 and v in ACTS_ON.get(scope, "") else ""


__all__ = ["ACTS_ON", "answer"]
