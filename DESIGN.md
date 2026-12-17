# CrateMind — Design System ("Quiet Void")

> **Specification & Visual Truth File (`DESIGN.md`)**  
> Πηγές Αλήθειας: [docs/FEATURES.md](docs/FEATURES.md), [docs/ROADMAP_AND_IDEAS.md](docs/ROADMAP_AND_IDEAS.md), [frontend/src/index.css](frontend/src/index.css), [frontend/src/components/](frontend/src/components/), [frontend/src/lib/](frontend/src/lib/)  
> Τεχνολογικό Stack: React + Tailwind CSS v4 + shadcn/ui + OKLCH Colors + Framer Motion / GSAP

---

## 1. Product Identity & Operating Model

### Ταυτότητα Προϊόντος
- **Όνομα:** `CrateMind`
- **Tagline:** *Local-first personal DJ intelligence layer.*
- **Lead Feature (Κυρίαρχη λειτουργία README):** **DJ Taste Metadata & Memory Crates**. Το CrateMind οργανώνει τη μουσική όχι με βάση άκαμπτους φακέλους, αλλά με βάση την προσωπική DJ αισθητική (ενέργεια, σκοτεινότητα, ρόλος στο set, κατάσταση κομματιού) και ζωντανές ουρές αναθεώρησης (Review Queues).
- **Αρχιτεκτονικά Όρια Ασφάλειας (Strict Non-Destructive):**
  - **Owns taste metadata only:** Δεν αγγίζει beatgrids, cue points ή βάσεις δεδομένων άλλων DJ εφαρμογών (Serato, Rekordbox, Traktor).
  - **Zero file mutation:** Ποτέ δεν διαγράφει, δεν μετονομάζει και δεν τροποποιεί τα πρωτογενή αρχεία ήχου.
  - **Safe outputs:** Τα exports γράφονται αποκλειστικά σε φακέλους εξόδου (M3U8, CSV, JSON backup, Markdown).
  - **Autonomous Backups:** Αυτόματη δημιουργία αντιγράφων ασφαλείας της βάσης SQLite στο `data/backups/` σε κάθε εκκίνηση.

### Το Λειτουργικό Μοντέλο των 3 Ερωτημάτων (The 3 Foundational Questions)
Κάθε οθόνη και στοιχείο διεπαφής του CrateMind απαντά σε τρία θεμελιώδη ερωτήματα για κάθε μουσική εγγραφή:
1. **Τι είναι αυτό; (What is this?)**  
   Ταυτότητα ηχογράφησης/έκδοσης και αποδεικτικά στοιχεία προέλευσης (τοπικό αρχείο, SoundCloud, Spotify, version tokens: remix, extended, live, edit, remaster, DJ mix).
2. **Τι σημαίνει για μένα; (What does it mean to me?)**  
   Προσωπική αξιολόγηση: Likes, DJ αξιολογήσεις γούστου (energy/darkness 1-10), σημειώσεις μετάβασης, ρόλος στο set, ιστορικό ανακαλύψεων και συμμετοχή σε λίστες.
3. **Τι μπορώ να κάνω με αυτό τώρα; (What can I do with it now?)**  
   Άμεση αναπαραγωγή τοπικού αρχείου, άνοιγμα εξωτερικής σελίδας υπηρεσίας, έλεγχος σύγκρισης υποψήφιας ταύτισης, ή εξαγωγή/δημοσίευση επιλεγμένης λίστας.

---

## 2. The Dual-Axis Model: Personal Value vs Public Exposure

Το CrateMind διαχωρίζει ρητά την αξιολόγηση ενός κομματιού σε **δύο ανεξάρτητους άξονες**:
1. **Προσωπική Αξία (Personal Value):**  
   Κατάσταση (`approved`, `weapon`), ενέργεια, σκοτεινότητα, ρόλος στο set, τοπικός αριθμός αναπαραγωγών (`play_count`), ιστορικό live χρήσης (`last_played_at`).
2. **Παρατηρούμενη Δημόσια Έκθεση (Observed Public Exposure):**  
   Πραγματικά μετρικά SoundCloud (`playback_count`, `likes_count`, `reposts_count`), ημερομηνία παρατήρησης και λογαριασμός προέλευσης.

### Βασικές Προβολές 2 Αξόνων (Shelf Views)
- **"Υψηλή προσωπική αξία, χαμηλή έκθεση" (Secret Underground Weapons):**  
  Κομμάτια δοκιμασμένα (`status:weapon` ή `approved`), με υψηλό rating αλλά ελάχιστα SoundCloud plays.
- **"Γνώριμες άγκυρες" (Familiar Anchors):**  
  Κομμάτια υψηλής αναγνωρισιμότητας για σταθεροποίηση του dancefloor.
- **"Ξεχασμένα αγαπημένα" (Forgotten Favorites):**  
  `status:approved not_recent:90` (Εγκεκριμένα tracks χωρίς πρόσφατη αναπαραγωγή).
- **"Χωρίς αξιολόγηση" (Not Yet Judged):**  
  `untagged` tracks που περιμένουν στον «Χαρακτηρισμό tracks».

---

## 3. Atmosphere & Visual Vibe: "Quiet Void"

Since 2026-12-03 the look is **Quiet Void**: the calm, type-led surface of current AI desktop apps, applied to a dense DJ tool. It replaces "Psy Void Neon" (indigo void, glass, glow, aurora).

- **Near-neutral surfaces.** Every neutral has chroma under 0.01 and leans to hue 274, so the app is cool grey, not warm beige and not the old saturated indigo. No near-black: the darkest page colour is `oklch(0.195 0.006 274)` (#141518).
- **Opaque panels, hairlines, no glow.** A panel is a fill and a 1 px hairline. Depth on dark is a lighter surface, not a shadow. Only floating layers (menus, popovers, dialogs) blur what is behind them and cast a shadow. The `glow-*` utilities are a 1 px accent ring with no halo.
- **Colour is for meaning.** `cm-cyan` is the one action colour (primary button, focus ring, links, playhead, the 2 px bar of the current row). The other accents keep their fixed meanings (§4). Selection and hover are neutral fills. Neon saturation stays only on live deck state (deck A/B rails, playheads, meters).
- **Type carries the hierarchy** (§5): one scale, sentence case, a serif only on titles.
- **A still background.** The default, «Quiet Void», is three wide colour washes in the app's hues under fixed film grain: CSS only, no canvas and no frame loop. «Quiet Void · Drift» moves the washes a few percent over 150 s; reduced motion and a hidden page hold it still. The WebGL backgrounds remain as choices.
- **Deck hardware never animates** and keeps its own small legends.

---

## 4. Color Tokens & Theme Architecture

Tokens live in `frontend/src/index.css` as `--cm-*` in OKLCH and are mapped to Tailwind utilities (`bg-cm-*`, `text-cm-*`, `border-cm-*`). Two themes on `data-theme`: **Night Void** (`dark`, default) and **Solar Void** (`light`). Use tokens only; never a hex, a Tailwind palette colour (`emerald-400`) or `white`/`black` utilities in UI code.

### Colour palettes

«Ρυθμίσεις» › «Εμφάνιση» › «Χρωματική παλέτα» selects a palette independently of light, dark or system appearance. Quiet Void is the default described below. Copper, Forest and Cobalt override the same tokens in `frontend/src/styles/palettes.css`. The legacy `--cm-cyan` and `--cm-violet` slots carry the action and secondary accents. Use those tokens for UI, and `--cm-deck-a` and `--cm-deck-b` for deck identity. The CrateMind waveform renderer keys its colours by appearance and palette. Musical keys, genre identities and djay frequency colours keep their own scales.

«Προσωπική» (Custom) stores the two sRGB inputs and the automatic pairing switch separately from the active palette. The picker shows the original colours. The action and secondary inks adapt their lightness and chroma to each appearance. The rendered waveform key includes both effective colours so changing a single input repaints paused decks too.

### Surfaces

| Token | Night Void | Solar Void | Use |
|---|---|---|---|
| `cm-bg` | `oklch(0.195 0.006 274)` #141518 | `oklch(0.965 0.004 274)` #f2f3f6 | Page. Must equal `BROWSER_THEME_COLORS` in `lib/theme.ts`. |
| `cm-bg-2` | `oklch(0.22 0.007 274)` | `oklch(0.978 0.003 274)` | Sidebar, rails, in-page side panels. |
| `cm-panel` | `oklch(0.245 0.008 274)` | `oklch(0.992 0.002 274)` | Cards and panels (`glass`). |
| `cm-panel-2` | `oklch(0.275 0.009 274)` | `oklch(1 0 0)` | Raised panels, popovers, dialogs. |
| `cm-well` | `oklch(0.165 0.006 274 / 0.80)` | `oklch(0.945 0.005 274 / 0.85)` | Recessed entry: inputs, selects, tab tracks. |

Each level is about 0.03 lighter than the one under it; a card is never darker than its ground.

### Ink

| Token | Night Void | Solar Void | Contrast on `cm-panel` (measured) |
|---|---|---|---|
| `cm-text` | `oklch(0.95 0.004 274)` | `oklch(0.21 0.012 274)` | 14.0 / 17.3 |
| `cm-muted` | `oklch(0.78 0.008 274)` | `oklch(0.44 0.012 274)` | 8.1 / 7.6 |
| `cm-faint` | `oklch(0.70 0.010 274)` | `oklch(0.51 0.012 274)` | 6.1 / 5.6 (5.5 on `cm-panel-2` dark; 4.6 on a hovered or selected row over a panel) |

### Accents (fixed meanings)

| Token | Night Void | Solar Void | Meaning |
|---|---|---|---|
| `cm-cyan` | `oklch(0.81 0.125 205)` | `oklch(0.48 0.115 232)` | Action, focus, links, playhead, approved. |
| `cm-chartreuse` | `oklch(0.86 0.16 128)` | `oklch(0.48 0.14 135)` | Success, high energy, «banger». |
| `cm-amber` | `oklch(0.83 0.13 78)` | `oklch(0.50 0.115 62)` | Needs review, warning, overplayed. |
| `cm-rose` | `oklch(0.72 0.16 18)` | `oklch(0.50 0.18 18)` | Avoid, destructive, error. |
| `cm-blue` | `oklch(0.73 0.13 252)` | `oklch(0.50 0.19 262)` | Testing. |
| `cm-violet` | `oklch(0.74 0.14 300)` | `oklch(0.50 0.19 300)` | Depth, darkness. |
| `cm-magenta` | `oklch(0.74 0.16 340)` | `oklch(0.50 0.19 345)` | Rare highlight. |
| `accent-foreground` | `oklch(0.195 0.006 274)` | `oklch(0.992 0.002 274)` | Ink on the solid `accent` fill (`cm-violet`). |
| `destructive-foreground` | `oklch(0.195 0.006 274)` | `oklch(0.992 0.002 274)` | Ink on the solid `destructive` fill (`cm-rose`). |

Every accent is AA as text on every surface of its theme (lowest: rose on `cm-panel-2` dark, 5.6). The tinted chip recipe (accent text on the same accent at 12%, 25% border) measures 4.6 or more in both themes (Solar Void: 5.1 on a panel, 4.7 on the page). A status never relies on colour alone: it shows its Greek word.

### Materials, states, elevation

- `glass` = panel at rest (`cm-glass`: the panel colour at 94%, no blur, hairline `cm-border`). `glass-strong` = raised panel. `surface-menu` = floating layer (`cm-overlay` at 92%, blur 20 px, `cm-elev-3`). The names are historical.
- Hairlines: `cm-border` (white 9% / ink 11%) and `cm-border-hi` (17% / 22%). Hover `cm-hover` and selection `cm-selected` are neutral (white 6% and 9% on dark). Focus is `cm-focus` (cyan at 65% / 75%), a 3 px ring.
- Elevation: `cm-elev-1` (none on dark, a 1 px contact shadow on light), `cm-elev-2` (raised), `cm-elev-3` (floating).
- `prefers-reduced-transparency` makes the 94% fills solid; `prefers-contrast: more` firms the hairlines and lifts `cm-faint` to `cm-muted`.
- Radii: `--radius` 10 px. Buttons and inputs 8 (`rounded-md`), a box nested in a panel 10 (`rounded-lg`), menus, panels and cards 14 (`rounded-xl`, `rounded-2xl`), chips and meters fully round.

---

## 5. Typography & Numerics

Three families, each with one job (bundled through Fontsource, no network):

1. **IBM Plex Sans Variable** (`font-sans`): all interface text. Its digits are tabular by default, so counts and columns align without a mono face. Covers Greek.
2. **Literata Variable** (`title-display` utility, `--font-display`): page titles, window titles. Nowhere else. Covers Greek.
3. **JetBrains Mono Variable** (`font-mono`): search tokens as typed, and the deck's numeric readouts (BPM, key, time). The variable build has a real 600.

Geist stays only for the Latin wordmark «CrateMind» (it has no Greek).

One scale, as classes, never `text-[Npx]` (pinned by `frontend/tests/typeScale.test.ts`; deck hardware files are the listed exception):

| Class | Size / line | Use |
|---|---|---|
| `text-legend` | 10 px | Instrument legends only: deck hardware, the transition editor, Gauge rings, the Energy map axes (the files listed in `typeScale.test.ts`). |
| `text-2xs` | 11 / 16 | The floor of the interface: `micro-caption`, chips, keyboard hints. |
| `text-xs` | 12 / 16 | Captions, metadata, table cells, `micro-label`. |
| `text-ui` | 13 / 20 | Dense rows, card titles. |
| `text-sm` | 14 / 20 | Buttons, inputs, navigation, body. |
| `text-base` | 16 / 24 | Panel and empty-state titles. |
| `text-lg` · `text-xl` | 18 · 20 | Window titles · page titles (`title-display`). |
| `text-2xl` · `text-3xl` · `text-4xl` | 24 · 30 · 36 | Numbers on metric cards and the hero. |

- Two caption styles, both sentence case: `micro-label` (12 px medium, a section or group head) and `micro-caption` (11 px medium, a label above a field, a value or a table column). Copy is stored in natural case; tracked capitals are gone except on instrument legends (deck hardware, the transition editor, Gauge and Flow Finder rings) and on file extensions shown as data.
- Weights 400 → 500 → 600. No italics.
- Icons are **Tabler** (outline, stroke 1.5), imported only through `frontend/src/lib/icons.ts`.

---

## 6. Native Shapes: Τα 6 Δομικά Σχήματα της Εφαρμογής

```mermaid
flowchart TD
    subgraph S1["1. Unified Shelf & Availability"]
        US["Local vs Remote-only Spotify/SoundCloud"]
    end
    subgraph S2["2. Review Cockpit"]
        RC["Bento Spotlight + Live Memory Crates"]
    end
    subgraph S3["3. Rapid Queue"]
        RQ["Focused Single Track Keyboard Tagging"]
    end
    subgraph S4["4. Comparison Desk"]
        CD["Match Review: Local vs Provider Candidate"]
    end
    subgraph S5["5. Set Timeline & Curves"]
        ST["Linear Reorder + Δ BPM + Bridge Finder + Curves"]
    end
    subgraph S6["6. Offline Readiness Gate"]
        RG["Pre-gig Checklist: Assets, Unmounted Drives, Exports"]
    end

    S1 --> S2
    S2 --> S3
    S1 --> S4
    S2 --> S5
    S5 --> S6
```

### 1. The Unified Source & Availability Shelf
- **Πολιτική Remote-only:** Ένα κομμάτι Spotify ή SoundCloud που υπάρχει μόνο απομακρυσμένα είναι έγκυρο μέλος του καταλόγου. Δεν είναι χαλασμένο τοπικό αρχείο ούτε απαίτηση άμεσου download.
- **Καταστάσεις Διαθεσιμότητας (`availabilityLabels`):**
  - `LOCAL_PLAYABLE` → **Τοπικό**
  - `LOCAL_AND_REMOTE` → **Τοπικό + πηγές**
  - `LOCAL_MISSING_FILE` → **Τοπική διαδρομή μη διαθέσιμη**
  - `REMOTE_ONLY_SOUNDCLOUD` → **SoundCloud — χωρίς αποδεκτή τοπική σύνδεση**
  - `REMOTE_ONLY_SPOTIFY` → **Spotify — χωρίς αποδεκτή τοπική σύνδεση**
  - `REMOTE_ONLY_BOTH` → **SoundCloud + Spotify — χωρίς αποδεκτή τοπική σύνδεση**
  - `REMOTE_UNRESOLVED` → **Ανεπίλυτη διαθεσιμότητα**
- **Διαγνωστικά Απουσίας Αρχείου (`fileCauseLabels`):**  
  Ρητή διάκριση ανάμεσα σε `root_unmounted` (αποσυνδεδεμένος εξωτερικός δίσκος / απουσία ανεπιβεβαίωτη) και `recorded_path_absent` (διαγραμμένο αρχείο σε προσβάσιμο φάκελο).

### 2. The Review Cockpit & Memory Crates (Dashboard)
- **Bento Grid με `BentoSpotlight`:** Ζωντανές κάρτες ανασκόπησης:
  - *Όπλα* (Flagship: chartreuse glow, trophy icon)
  - *Ξεχασμένα εγκεκριμένα* (`status:approved not_recent:90`)
  - *Εγκεκριμένα που δεν παίχτηκαν* (`status:approved never_played`)
  - *Νέα χωρίς χαρακτηρισμό* (`untagged` → άμεση μετάβαση στον «Χαρακτηρισμό tracks»)
  - *Υποψήφια με μεγάλα breaks* (`break:long`)
  - *Διπλότυπα* (Duplicates review, the Library's «Διπλότυπα» view: `/library?view=duplicates`)

### 3. The Match Review Comparison Desk
- **Μορφή:** Side-by-side γραφείο σύγκρισης ([SoundCloudReviewDrawer.tsx](frontend/src/components/SoundCloudReviewDrawer.tsx)).
- **Στοιχεία:** Τοπικό αρχείο & raw tags vs Υποψήφιος τίτλος/uploader/διάρκεια, διαφορά διάρκειας (`duration delta`), version tokens (remix, extended, live), και λόγοι πρότασης.
- **Ενέργειες:** Γρήγορη αποδοχή (`accept`), απόρριψη (`reject`), παράλειψη (`skip`). Ακρόαση τοπικού ήχου και link στην αυθεντική σελίδα της υπηρεσίας.

### 4. The Drag-and-Drop Set Timeline (Set Builder)
- **Μορφή:** Κάθετη σειριακή χρονική λωρίδα με Framer Motion Reorder ([SetTimeline.tsx](frontend/src/components/SetTimeline.tsx)).
- **Μεταβάσεις:**
  - Δείκτες ζεύγους στη δεξιά άκρη της γραμμής ([PairPills.tsx](frontend/src/components/PairPills.tsx), έως 450 px): `Δ BPM` και τα δύο keys τελευταία. Το χρώμα λέει μόνο την κρίση: `chartreuse` με ✓ ταιριάζουν, `amber` με «!» ρίσκο (άλμα >8 BPM, keys που δεν ταιριάζουν), `rose` με «!» δεν ταιριάζουν (tempo πάνω από το όριο 16%, σημειωμένο clash).
  - Κουμπί **Bridge Finder (Γέφυρα)** ανάμεσα σε δύο tracks.
  - Pair Notes Memory (καταγραφή σημειώσεων επιτυχημένης μετάβασης).
- **Καμπύλες:** SVG sparklines εξέλιξης σε πραγματικό χρόνο για **BPM**, **Ενέργεια** και **Σκοτεινότητα** ([Curve.tsx](frontend/src/components/Curve.tsx)).

### 5. Collection Algebra & Family Browser
- **Πράξεις Συνόλων ([CollectionAlgebra.tsx](frontend/src/components/CollectionAlgebra.tsx)):**
  - `union` → **Ένωση**
  - `intersection` → **Τομή**
  - `difference` → **Αριστερή μείον δεξιά**
  - Επιλογή `exclude_playable` (αφαίρεση όσων παίζουν ήδη τοπικά).
- **Μετρικά Επικάλυψης:** Jaccard % (`% κοινό περιεχόμενο`), κοινές, μόνο αριστερά, μόνο δεξιά.
- **Collection Families:** Διατήρηση snapshot ιστορικού (drafts vs finals), χωρίς αυθαίρετη αντικατάσταση παλαιότερων εκδόσεων.

### 6. The Offline Set Readiness Gate
- **Pre-gig Έλεγχος:** Πριν από κάθε εμφάνιση, η οθόνη ελέγχει:
  - Παρουσία τοπικών αρχείων (έλεγχος mounted δίσκων).
  - Ανεπίλυτες ταυτότητες ή αμφίβολα remixes.
  - Επαλήθευση BPM & key.
  - Ετοιμότητα εξαγωγής (M3U8 / Rekordbox XML / CSV).

---

## 7. Real Terminology & Canonical Schema

*100% αυθεντική ορολογία απευθείας από τον κώδικα:*

### Κατάσταση Κομματιού (Track Status)
| Τιμή (Code) | Ελληνική Ετικέτα | Chip Tone | Σημασία |
|---|---|---|---|
| `unknown` | άγνωστο | `muted` | Χωρίς προσωπική αξιολόγηση |
| `needs_review` | έλεγχος | `amber` | Χρειάζεται ακρόαση / επαλήθευση |
| `testing` | δοκιμή | `blue` | Υπό δοκιμή σε DJ sets |
| `approved` | εγκεκριμένο | `cyan` | Επιβεβαιωμένο για χρήση σε set |
| `weapon` | όπλο | `chartreuse` + glow | Κορυφαίο κομμάτι εγγυημένης αντίδρασης |
| `overplayed` | πολυπαιγμένο | `amber` | Έχει παιχτεί υπερβολικά συχνά |
| `retired` | αποσυρμένο | `muted` | Αρχειοθετημένο / εκτός rotation |
| `avoid` | απόφυγε | `rose` | Ακατάλληλο / απορριφθέν |

### Ρόλοι στο Set (Set Roles)
- `builder` → **χτίσιμο**
- `bridge` → **γέφυρα**
- `peak` → **κορύφωση**
- `reset` → **reset**
- `closer` → **κλείσιμο**
- `afterhours` → **afterhours**
- `afterglow` → **afterglow**

### Διαστάσεις Γούστου (Taste Dimensions)
- **Ενέργεια (`energy`):** Κλίμακα 1–10 (Οπτικοποίηση: Cyan → Chartreuse gradient meter)
- **Ένταση (`intensity`):** Κλίμακα 1–10
- **Σκοτεινότητα (`darkness`):** Κλίμακα 1–10 (Οπτικοποίηση: Blue → Violet gradient meter)
- **Μελωδία (`melody`):** Κλίμακα 1–10
- **Ιδιορρυθμία (`weirdness`):** Κλίμακα 1–10
- **Χάος (`chaos_level`):** Κλίμακα 1–10
- **Mixability (`mixability`):** Κλίμακα 1–5
- **Σιγουριά (`confidence`):** Κλίμακα 1–5

### Υποείδη & Breakdowns (Substyles & Profiles)
- **Substyles:** `prog-psy`, `full-on`, `forest`, `darkpsy`, `hi-tech`, `psycore`, `suomi`, `zenonesque`.
- **Breakdown Profiles:** `no break` (χωρίς break), `short break` (σύντομο break), `long melodic break` (μεγάλο μελωδικό break), `fakeout` (fakeout), `cinematic` (κινηματογραφικό).
- **BPM Jump Tolerance:** `native` (φυσικό), `can_push_up` (ανεβαίνει), `can_push_down` (κατεβαίνει), `do_not_warp` (χωρίς warp), `huge` (μεγάλο).
- **Transition Flags:**
  - `can_cut_into` (δέχεται cut-in)
  - `can_cut_out_of` (βγαίνει με cut-out)
  - `dramatic` (`dramatic_transition_candidate` / δραματική μετάβαση)

### Background Jobs
- `scan` → scan συλλογής
- `fingerprint` → ακουστικό αποτύπωμα (Chromaprint/fpcalc)
- `duplicate_scan` → εντοπισμός διπλοτύπων
- `analyze` → ανάλυση BPM + key (Essentia, ReccoBeats, GetSongBPM, Cyanite)
- `artist_enrich` → εμπλουτισμός καλλιτεχνών

---

## 8. Solar Void (Light Theme)

Solar Void is the same system on cool paper, for sunlit rooms: the token tables in §4 give both themes side by side. Rules that differ from Night Void:

- Panels are white on a light grey page; depth is a soft contact shadow (`cm-elev-1`) and a wider one for raised and floating layers.
- Accents are darkened into ink so they pass AA as text (on their own 12% chips: 5.1 on a panel, 4.7 on the page). Do not use the dark theme's light accents on a light surface.
- The still background's washes have their own light values (`--cm-aurora-static`).
- Switch by `data-theme="dark" | "light"` on `<html>` (`lib/theme.ts`); every colour and shadow token has a value for both, so components never branch on the theme.
