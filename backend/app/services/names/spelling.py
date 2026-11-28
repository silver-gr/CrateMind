"""Layer 5: one spelling per act under the `first_capital` preference (H, N5, C2, C3, C4, N2).

Votes are the acts read in phase P0 from raw artist fields and title heads, never shown or decided values: one vote
per album group, one per track outside a group. Ties: more tracks, Spotify count, SoundCloud publisher count, fewer
capitals, code point order."""
from __future__ import annotations

import re
import unicodedata
from collections import Counter
from dataclasses import dataclass, field, replace

from .text import skeleton

KEEP_FIXED = {"DJ": "DJ", "MC": "MC", "VIP": "VIP", "EP": "EP", "UK": "UK", "USA": "USA", "NZ": "NZ", "FX": "FX",
              "BPM": "BPM", "DNB": "DnB"}
ROMAN = {"II", "III", "IV", "V", "VI", "VII", "VIII", "IX", "X", "XI", "XII", "XIII", "XIV", "XV", "XVI", "XVII",
         "XVIII", "XIX", "XX"}
PARTICLES = {"van", "von", "de", "der", "den", "del", "della", "di", "da", "du", "la", "le", "el", "y"}
DOTTED_RE = re.compile(r"^(?:[A-Za-z]\.)+[A-Za-z]?\.?$")
CAMEL_RE = re.compile(r"^(?:[A-Z][a-z]+){2,}$")
CAMEL_PART_RE = re.compile(r"[A-Z][a-z]+")
JOIN_WORDS = {"x", "and", "vs", "vs.", "v/s", "feat", "feat.", "ft", "ft.", "featuring", "with", "meets", "b2b", "w/", "&"}
QUALIFIER_TOKEN_RE = re.compile(r"^[(\[][A-Z]{1,3}[)\]]$")
VOWELS = set("aeiouyAEIOUYáéíóúýàèìòùäëïöüÿâêîôûãõåæøœ")
LOOKALIKE_CHARS = set("ΔΛØø∆Ʌλδə") | set("ค๒ςє๔Ŧﻮђเןкɭ๓ภ๏קợгรՇยשฬאץչ")
JOIN_CHARS = "-'.~/_+’&"  # names-7: «&» glued inside one name («Reyo&Kjavo»)


def _letters(w: str) -> list[str]:
    return [c for c in w if c.isalpha()]


def _is_latin(w: str) -> bool:
    return all("LATIN" in unicodedata.name(c, "LATIN") for c in _letters(w))


def _is_greek(w: str) -> bool:
    ls = _letters(w)
    return bool(ls) and all("GREEK" in unicodedata.name(c, "") for c in ls)


@dataclass(frozen=True)
class Style:
    """names-7: the casing answers (prefs.py) choose() reads. The defaults are the engine's own for a user who has
    answered nothing: a short capital part and alternating capitals are flattened, stylised CamelCase is kept, Y
    counts as a vowel, and each of these shapes is one owner question (its doubt is listed)."""
    short_part: bool = False   # pref:short_part_capitals B: «VelX», «QDorna» as written
    alternating: bool = False  # pref:alternating_case B: «ZaVo», «KoRu» and other irregular capitals as written
    y_only: bool = False       # pref:y_only_capitals B: «YMBQ» keeps its capitals
    asked: str = "U5c U5s U5l"  # the shape questions still open: short part, stylised, look-alike letters
    streaming_tie: bool = False  # names-9: pref:streaming_spelling_tie A: a vote tie goes to the streaming spelling

    @property
    def as_written(self) -> bool:
        """names-8: the owner's answers keep capitals the artist put inside a word (stylised answered, short part B or
        alternating B): a tie between two spellings keeps the styled one, and a word that starts with one small letter
        before a capital («vRonta») stays as written."""
        return self.short_part or self.alternating or "U5s" not in self.asked


DEFAULT_STYLE = Style()


def styled(word: str, style: Style) -> bool:
    """names-7: a word whose capitals the owner's answers keep as written: a short capital part («VelX», «QDorna»;
    pref:short_part_capitals B) or other irregular capitals («ZaVo», «KoRu», «ZaKaPSyQ»; pref:alternating_case B).
    Clean and stylised CamelCase have their own rules, and a word in capitals only is no styling («VELMO» → «Velmo»)."""
    ls = _letters(word)
    if not ls or not _is_latin(word) or not any(c.islower() for c in ls) or sum(c.isupper() for c in ls) < 2 \
            or camel(word) or any(ch.isdigit() for ch in word):
        return False
    return style.short_part if short_part(word) else style.alternating


def prefix_styled(word: str) -> bool:
    """names-8: one small letter, then a capital and small letters («vRonta», «eXolo»): styling the artist chose, kept as
    written when the owner's answers keep capitals inside a word (Style.as_written)."""
    return bool(re.fullmatch(r"[a-z][A-Z][a-z][A-Za-z]*", word)) and any(c in VOWELS for c in word[1:])


def inner_capitals(spelling: str) -> int:
    """names-8: capitals inside a word that also has small letters (not the first letter of a word or of a joined
    piece): «VelX» 1, «SaroFenta» 1, «Velx» 0, «VELX» 0."""
    n = 0
    for w in spelling.split(" "):
        if not any(c.islower() for c in w):
            continue
        first = True
        for c in w:
            if c in JOIN_CHARS or c.isspace():
                first = True
                continue
            if not c.isalpha():
                continue
            if c.isupper() and not first:
                n += 1
            first = False
    return n


def _first_up(word: str) -> str:
    i = next((i for i, c in enumerate(word) if c.isalpha()), None)
    return word if i is None else word[:i] + word[i].upper() + word[i + 1:]


def keep_token(word: str, index: int, one_word: bool, mixed: bool = False, style: Style = DEFAULT_STYLE) -> str | None:
    """N2: the kept form of a keep-token, or None. Tested per joiner-separated piece, so «AC/DC» is kept. `mixed`:
    the name is not written all in capitals (owner's answer 4, 2026-11-27: a 2-3 letter capital word inside a longer
    name keeps its capitals, «KRV MoonTides», «QX Music»; «ALL OF NINE» is all capitals and becomes «All Of Nine»)."""
    core = word
    if QUALIFIER_TOKEN_RE.match(core):
        return core
    if DOTTED_RE.match(core) and len(_letters(core)) >= 1 and "." in core:
        return core.upper() if core.upper() == core or core.lower() == core else core
    if any(ch.isdigit() for ch in core):
        return core
    up = core.upper()
    if up in KEEP_FIXED:
        return KEEP_FIXED[up]
    if index > 0 and up in ROMAN:
        return up
    ls = _letters(core)
    if mixed and not one_word and ls and _is_latin(core) and 2 <= len(ls) <= 3 and core.isupper() and core.isalpha():
        return core
    if one_word and ls and _is_latin(core):
        # names-7: pref:y_only_capitals B: a one-word name in capitals whose only vowel is Y keeps them («YMBQ»)
        vowels = VOWELS - {"y", "Y"} if style.y_only and core.isupper() else VOWELS
        if not any(c in vowels for c in ls):
            # names-4: a name with no vowel keeps its letters but never starts in lower case («kdd» → «Kdd»)
            return core.upper() if core.isupper() else core[:1].upper() + core[1:]
        if all(c.isupper() for c in ls) and len(ls) <= 3:
            return core
    pieces = [p for p in re.split(r"[/]", core) if p]
    if len(pieces) > 1 and all(p.upper() == p and len(_letters(p)) <= 3 for p in pieces):
        return core  # «AC/DC»
    return None


def camel(word: str) -> bool:
    """Clean CamelCase («BionicForm», «PsyToHigh», «RaRoot»): two or more parts, each a capital and lower-case letters
    with a vowel (Y counts), at least one part of 3 letters or more. «DoHm» (a part without a vowel), «RiDDeN» and
    names made only of 2-letter parts («ZaVo», «ZoHuWaBoRu», alternating case) are not."""
    if not CAMEL_RE.match(word):
        return False
    parts = CAMEL_PART_RE.findall(word)
    return all(any(c in VOWELS for c in p) for p in parts) and any(len(p) >= 3 for p in parts)


def stylised(spelling: str) -> bool:
    """CamelCase that may be styling rather than two joined words: three or more parts, or a part of fewer than 3
    letters («ZinkOphObo», «OkEna», «SolaBreeZe»; «VelvetCore», «TooTune» are not)."""
    for w in spelling.split(" "):
        if camel(w):
            parts = CAMEL_PART_RE.findall(w)
            if len(parts) >= 3 or any(len(p) < 3 for p in parts):
                return True
    return False


def short_part(word: str) -> bool:
    """names-5: a word written with capitals inside it whose parts are one of 3 or more letters and one of 1-2 letters
    («VelX», «QDorna», «RiverUP», «KsMurky», «KiiRaTo»): taste decides whether the capitals stay. Names made only of
    2-letter parts (alternating case: «ZaVo», «KaDDoN») are not this shape."""
    if any(c.isdigit() for c in word) or not any(c.islower() for c in word) or sum(c.isupper() for c in word) < 2:
        return False
    if CAMEL_RE.match(word):
        return False  # clean or alternating CamelCase has its own rules (C2/N2s, the alternating-case question)
    parts = re.findall(r"[A-Z][a-z]*|[a-z]+", word)
    return any(len(p) >= 3 for p in parts) and any(len(p) <= 2 for p in parts)


def _capitalised(word: str) -> bool:
    """First letter upper, the rest lower, except the letter after a joiner (- ' . ~ / _ + &), which may be either."""
    seen_first = False
    after_join = False
    for c in word:
        if c in JOIN_CHARS:
            after_join = True
            continue
        if not c.isalpha():
            continue
        if c.upper() == c.lower():  # an uncased letter (CJK, Devanagari)
            seen_first = True
            after_join = False
            continue
        if not seen_first:
            if not c.isupper():
                return False
            seen_first = True
        elif after_join:
            pass
        elif not c.islower():
            return False
        after_join = False
    return True


def acceptable(spelling: str, lower_particles: frozenset[str] = frozenset(), style: Style = DEFAULT_STYLE) -> bool:
    words = [w for w in spelling.split(" ") if w]
    if not words or not any(_letters(w) for w in words):
        return False
    if any(c in LOOKALIKE_CHARS for c in spelling):
        return False
    one = sum(1 for w in words if not QUALIFIER_TOKEN_RE.match(w)) == 1
    mixed = any(c.islower() for c in spelling)
    for i, w in enumerate(words):
        if not _letters(w):
            continue
        kept = keep_token(w, i, one, mixed, style)
        if kept is not None:
            if kept != w:
                return False
            continue
        if i > 0 and w in PARTICLES and w in lower_particles:
            continue
        if camel(w) or (styled(w, style) and _first_up(w) == w):
            continue
        if style.as_written and prefix_styled(w):
            continue  # names-8: «vRonta» as written
        if not _capitalised(w):
            return False
    return True


def _word_ok(w: str, i: int, one: bool, mixed: bool = False, style: Style = DEFAULT_STYLE) -> bool:
    """A word that C4 leaves as written: a CamelCase or capitalised word."""
    if keep_token(w, i, one, mixed, style) is not None:
        return False
    return camel(w) or (_capitalised(w) and _letters(w)[:1] != [] and _letters(w)[0].isupper())


def _cap_piece(p: str, lower_first: bool) -> str:
    i = next((i for i, c in enumerate(p) if c.isalpha()), None)
    if i is None:
        return p
    first = p[i].lower() if lower_first else p[i].upper()
    return p[:i] + first + p[i + 1:].lower()


def _greek_lower(s: str) -> str:
    out = []
    for c in s:
        lc = c.lower()
        if c != lc and c.isupper():
            lc = "".join(x for x in unicodedata.normalize("NFD", lc) if unicodedata.category(x) != "Mn")
        out.append(lc)
    return "".join(out)


def generate(spelling: str, style: Style = DEFAULT_STYLE) -> str:
    """C4: each space-separated word gets a capital first letter and the rest lower; lower after a hyphen or an
    apostrophe; keep-tokens stay; a word that is already clean (CamelCase, capitalised) and a join word written in
    lower case («x», «and») stay as written; non-Latin words as written, except Greek, whose capitals lose their
    accents when lowered. names-7: a word the owner's casing answers keep (`styled`) keeps its capitals and only gets a
    capital first letter («kiiRaTo» → «KiiRaTo»)."""
    words = spelling.split(" ")
    one = sum(1 for w in words if w and not QUALIFIER_TOKEN_RE.match(w)) == 1
    mixed = any(c.islower() for c in spelling)
    out = []
    for i, w in enumerate(words):
        if not _letters(w) or (i > 0 and w in JOIN_WORDS):
            out.append(w)
            continue
        kept = keep_token(w, i, one, mixed, style)
        if kept is not None:
            out.append(kept)
            continue
        if styled(w, style):
            out.append(_first_up(w))
            continue
        if style.as_written and prefix_styled(w):
            out.append(w)  # names-8: «vRonta» as written
            continue
        if _is_latin(w) and _word_ok(w, i, one, mixed, style):
            out.append(w)  # already clean: a CamelCase or capitalised word, a lower-case join word
            continue
        if _is_greek(w):
            j = next(j for j, c in enumerate(w) if c.isalpha())
            out.append(w[:j] + w[j].upper() + _greek_lower(w[j + 1:]))
            continue
        if not _is_latin(w):
            out.append(w)
            continue
        pieces = re.split(r"([-'’~/+.&])", w)
        res = []
        lower_next = False
        for p in pieces:
            if p in ("-", "'", "’"):
                res.append(p)
                lower_next = True
            elif p in ("~", "/", "+", ".", "&"):
                res.append(p)
                lower_next = False
            else:
                res.append(_cap_piece(p, lower_next and bool(res)))
                lower_next = False
        out.append("".join(res))
    return " ".join(out)


def capitals(s: str) -> int:
    return sum(1 for c in s if c.isupper())


@dataclass
class Votes:
    units: dict[str, set[str]] = field(default_factory=dict)   # spelling -> vote units
    tracks: Counter = field(default_factory=Counter)            # spelling -> tracks
    # names-8: spelling -> tracks whose decided credit writes it (an album-name head, a remix bracket): no vote, only
    # the tie-break between spellings no artist field or title head writes
    mentions: Counter = field(default_factory=Counter)

    def add(self, spelling: str, unit: str, track_id: int) -> None:
        self.units.setdefault(spelling, set()).add(unit)
        self.tracks[spelling] += 1

    def seen(self, spelling: str) -> None:
        self.units.setdefault(spelling, set())
        self.mentions[spelling] += 1


@dataclass
class Choice:
    spelling: str
    rule: str
    status: str  # sure | look
    doubt: str = ""  # U5 | U7 | ''
    evidence: str = ""
    tie: bool = False  # names-9: a vote tie the streaming-spelling answer decides (answered or not)


def short_capitals(spelling: str) -> bool:
    """Owner's answer 3 (2026-11-27): a one-word name of up to 3 letters written all in capitals reads as initials
    («ATB», «GMS») and keeps them."""
    ls = _letters(spelling)
    return " " not in spelling.strip() and 1 <= len(ls) <= 3 and all(c.isupper() for c in ls) and _is_latin(spelling)


def _plain_first(s: str, style: Style) -> tuple:
    """The last tie-break: fewer capitals; names-8: under answers that keep capitals inside a word (Style.as_written),
    the spelling with capitals inside a word first («SaroFenta» 1 : «Sarofenta» 1 → «SaroFenta»), then fewer capitals."""
    return ((-inner_capitals(s), capitals(s)) if style.as_written else (capitals(s),))


def _rank(spellings: list[str], votes: Votes, spotify: Counter, publisher: Counter,
          style: Style = DEFAULT_STYLE) -> list[str]:
    # names-6: on a tie of vote units the owner's answer 3 decides before the track count and «fewer capitals»: the
    # short capital spelling («QOR» 2 : «Qor» 2 → «QOR»); names-8: then the tracks that write each spelling anywhere;
    # names-9: under pref:streaming_spelling_tie A, Spotify and the SoundCloud publisher decide before the track count
    def middle(s: str) -> tuple:
        streams = (-spotify.get(s, 0), -publisher.get(s, 0))
        return (*streams, -votes.tracks.get(s, 0)) if style.streaming_tie else (-votes.tracks.get(s, 0), *streams)
    return sorted(spellings, key=lambda s: (-len(votes.units.get(s, ())), not short_capitals(s), *middle(s),
                                            -votes.mentions.get(s, 0), *_plain_first(s, style), s))


def choose(votes: Votes, spotify: Counter, publisher: Counter, decided: str | None = None,
           style: Style = DEFAULT_STYLE) -> Choice:
    """The chosen spelling of one act key."""
    if decided:
        return Choice(decided, "H", "sure", evidence="απόφαση")
    spellings = sorted(votes.units)
    if not spellings:
        spellings = sorted(set(spotify) | set(publisher))
    lower_particles = frozenset(w for s in list(spotify) + list(publisher) + list(votes.units) for w in s.split(" ")[1:]
                                if w in PARTICLES)
    # N5: one skeleton (spaces, hyphens, accents; case ignored) per act
    skel_units: dict[str, set[str]] = {}
    skel_tracks: Counter = Counter()
    for s in spellings:
        sk = skeleton(s)
        skel_units.setdefault(sk, set()).update(votes.units.get(s, set()))
        skel_tracks[sk] += votes.tracks.get(s, 0)
    # names-8: a tie of votes, tracks and Spotify goes to the SoundCloud publisher's skeleton, then to the one more
    # tracks write anywhere, before code point order («Moru» never wins over «Möru» by the order of its letters)
    skels = sorted(skel_units, key=lambda k: (-len(skel_units[k]), -skel_tracks[k],
                                              -sum(spotify.get(s, 0) for s in spellings if skeleton(s) == k),
                                              -sum(publisher.get(s, 0) for s in spellings if skeleton(s) == k),
                                              -sum(votes.mentions.get(s, 0) for s in spellings if skeleton(s) == k), k))
    top = skels[0]
    doubt = ""
    total = sum(len(u) for u in skel_units.values())
    if len(skels) > 1 and total and len(skel_units[top]) < 2 / 3 * total:
        doubt = "U7"
    in_skel = [s for s in spellings if skeleton(s) == top]
    ok = [s for s in in_skel if acceptable(s, lower_particles, style)]
    if not ok and len(skels) > 1:
        # the leading skeleton has no acceptable spelling: the best acceptable one of the others, never `sure`
        ok = [s for s in spellings if acceptable(s, lower_particles, style)]
        doubt = doubt or ("U7" if ok else "")
    if ok:
        ranked = _rank(ok, votes, spotify, publisher, style)
        best = ranked[0]
        status, ev = "sure", f"{len(votes.units.get(best, ()))} ψήφοι"
        if stylised(best) and len(votes.units.get(best, ())) < 2 and not spotify.get(best) and not publisher.get(best) \
                and "U5s" in style.asked:
            # names-4: capitals inside a word with no second source for them («ZinkOphObo», «OkEna»): kept as
            # written, listed once (pattern question «as written or first capital only»)
            return Choice(best, "C2" if votes.units.get(best) else "C3", "look", "U5s", ev)
        rule = "C2"
        # names-9: a tie of votes that Spotify or the SoundCloud publisher decides once the owner says so
        # (pref:streaming_spelling_tie A). Unanswered, the track count decides first, as before, and the act is
        # only marked for the question.
        first, second = (_rank(ok, votes, spotify, publisher, replace(style, streaming_tie=True)) + [""])[:2]
        clear = bool(second) and len(votes.units.get(first, ())) == len(votes.units.get(second, ())) \
            and short_capitals(first) == short_capitals(second) \
            and (spotify.get(first, 0), publisher.get(first, 0)) > (spotify.get(second, 0), publisher.get(second, 0))
        # the answer also decides when it only moves the first place (the two orders differ only after the votes, so
        # a different first spelling has the same votes and more streaming): two streaming spellings then still tie
        # with each other, and the name stays `look`
        tie = bool(votes.units.get(first)) and (
            clear or first != _rank(ok, votes, spotify, publisher, replace(style, streaming_tie=False))[0])
        if tie and style.streaming_tie:
            settled = clear and not doubt
            return Choice(best, "N5" if doubt else "C2r", "sure" if settled else "look", doubt, ev, tie=True)
        if len(ranked) > 1:
            a, b = len(votes.units.get(best, ())), len(votes.units.get(ranked[1], ()))
            if a == b or a < 2 * b:
                status = "look"
            if a == b and short_capitals(best) and not short_capitals(ranked[1]):
                rule = "C2k"  # names-6: the tie went to the short capital spelling (owner's answer 3)
            elif a == b and votes.units.get(best) and _rank(ok, votes, spotify, publisher)[0] != best:
                rule = "C2s"  # names-8: the tie went to the capitals the artist put inside the word (owner's answers)
        if not votes.units.get(best):
            status = "look"
            if not doubt:
                # names-4: no library vote for this spelling: it came from a reference (C3) or was generated (C4);
                # names-8: or it is written so by the act's tracks outside the artist field (C2t, an album-name head)
                src = "C3" if (spotify.get(best) or publisher.get(best)) else (
                    "C2t" if votes.mentions.get(best) else "C4")
                return Choice(best, src, "look", "", "publisher" if publisher.get(best) and not spotify.get(best) else (
                    f"{votes.mentions[best]} κομμάτια" if src == "C2t" else ""))
        return Choice(best, "N5" if doubt else rule, "look" if doubt else status, doubt, ev, tie=tie)
    refs = [s for s in sorted(set(spotify) | set(publisher)) if acceptable(s, lower_particles, style)
            and skeleton(s) == top]
    if refs:
        best = sorted(refs, key=lambda s: (-spotify.get(s, 0), -publisher.get(s, 0), s))[0]
        return Choice(best, "C3", "look", doubt, "publisher" if publisher.get(best) and not spotify.get(best) else "")
    source = _rank(in_skel, votes, spotify, publisher, style)[0] if in_skel else spellings[0]
    look_alike = any(c in LOOKALIKE_CHARS for c in source)
    if look_alike:
        # kept as written; names-4: a word that starts in lower case still gets its capital («bill lee» → «Bill Lee»)
        fixed = " ".join(re.sub(r"(^|(?<=[/~+]))([^\W\d_])", lambda m: m.group(1) + m.group(2).upper(), w)
                         if w and w not in JOIN_WORDS else w for w in source.split(" "))
        # names-7: pref:lookalike_letters answered: kept as written is the owner's answer, no longer a question
        return Choice(fixed, "C4", "look", "U5" if "U5l" in style.asked else "", "look-alike")
    gen = generate(source, style)
    words = [w for w in source.split(" ") if _letters(w)]
    if any(short_part(w) and g != w for w, g in zip(source.split(" "), gen.split(" "))) and "U5c" in style.asked:
        return Choice(gen, "C4", "look", "U5c")  # names-5: capitals in a short part, one owner question
    if any(camel(w) and stylised(w) for w in words) and "U5s" in style.asked:
        return Choice(gen, "C4", "look", "U5s")  # names-5: a stylised CamelCase word C4 keeps as written
    joined = len(words) == 1 and len(_letters(words[0])) >= 7 and (words[0].isupper() or words[0].islower())
    return Choice(gen, "C4", "look", doubt or ("U5" if joined and gen != source else ""))
