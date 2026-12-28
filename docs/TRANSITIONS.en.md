# Automix and transitions

[Ελληνικά](TRANSITIONS.md) · **English**

What Automix does, how one track passes to the next inside a set, what you hear in each type of transition, and how you change it with the bars. The app is in Greek, so names in «» are written as the app shows them, with their meaning beside them.

Nothing you read here changes your music files.

## Five words first

- **Bar:** four beats. The “one” is the first beat of a bar.
- **Phrase:** eight bars. The music almost always changes at the start of a phrase.
- **Intro and outro:** the opening and the closing of a track, often without bass.
- **Drop:** the point where the kick and the bass come in at full weight.
- **Window:** the bars the transition lasts, from where the next track starts to where the outgoing one ends.

## What Automix does

Automix carries on from what you are playing. Press «Automix» in the top bar, to the right of the level meter, while a track plays. From then on:

1. **It picks the next track.** It takes the first suggestion for the playing track and loads it on the other deck. It leaves out whatever this mix has already played and whatever was loaded on the decks in the last four hours.
2. **It matches the tempo.** The next track starts at the tempo of the playing one, when the two are within 16%.
3. **It makes the transition** towards the end of the track, with the type «Αυτόματο» (Auto) arrives at.
4. **It carries on.** The new track returns to its own tempo over 8 bars, and Automix looks for the next one.

If you do not want to wait, press «Μίξη τώρα» (Mix now), the upper icon at the right end of the mix strip, at the decks. The transition starts at the next bar.

To stop it, press «Automix» again or load a track yourself onto the deck it prepared. The music keeps playing. If both decks are already playing, Automix does not start. If neither is, it starts the track that is loaded.

### Automix, «Αυτόματη μίξη» or a set mix?

| What you press | What plays | If you move a transition |
|---|---|---|
| «Automix» | The playing track, then suggestions | It holds for this play only |
| «Αυτόματη μίξη…» (Automatic mix) | The tracks of a selection or a crate (from their menu) | It holds for this play only |
| «Αυτόματη μίξη από εδώ…» (Automatic mix from here) | The track you chose (from its menu), then suggestions | It holds for this play only |
| «Αναπαραγωγή ως μίξη» (Play as a mix) | Your set, with the transitions you tuned | It is saved in the set |

In Automix you do not choose the type of a transition. If you liked how it flowed, find it in «Ιστορικό» (History), save it as a set and tune each transition there.

## How transitions work in a set

Between every two tracks of a set there is one transition. You see it as a small label between their rows: it names the type, and a click on it opens «Επεξεργασία μετάβασης» (Edit transition). When the pointer is over its row, a ▶ that plays it appears beside it.

<!-- images -->
![Three rows of a set, with the transition's label under each: «Αυτόματο · Αλλαγή μπάσου», «Έξοδος με echo», «Αυτόματο · Αλλαγή μπάσου»](images/transitions/set-rows.webp)

Under each track, its transition to the next one. The lightning bolt means «Αυτόματο» (Auto). At the right, how much the BPM and the key change.
<!-- /images -->

As long as you leave it alone it is «Αυτόματο» (Auto), and the app works it out. Once you save one of your own, it is kept for this pair in this set and always plays as you left it.

Every transition has three points:

1. **The entry**, `[`: the next track starts here. It usually comes in without bass, under the groove.
2. **The change:** the bass passes from one track to the other. This is what makes or breaks a transition. It sounds natural when it falls on the start of a phrase in both tracks.
3. **The exit**, `]`: by here the outgoing track has gone.

<!-- images -->
![The two waveforms of a 16-bar transition: the outgoing track above in green, the next one below in orange, and the bass change in the middle](images/transitions/three-points.webp)

An «Αλλαγή μπάσου» (Bass swap) of 16 bars. The outgoing track is green, the next one orange. In the middle, at «Πρώτο drop» (First drop), the yellow bass line falls in one and rises in the other. At the very top, the brackets `[` and `]` on the parts of the two tracks.
<!-- /images -->

### «Χρονισμός από τη δομή» (Timing from the structure)

This is one switch for all transitions, off at first. You will find it in «Επεξεργασία μετάβασης» and in the «Αυτόματη μίξη» window.

- **Off:** «Αυτόματο» counts its bars back from the end of the track, and the next track plays from its beginning.
- **On:** the change falls on the last phrase before the outgoing bass stops, and the next track's bass comes in exactly there.

If you have run «Ανάλυση» (Analysis) on your tracks, turn it on. It counts for Automix too. The types you pick by hand read the structure even while it is off.

## How «Αυτόματο» (Auto) chooses

It is not AI. It is a fixed rule, and it tells you its reason when you hover over the transition's label.

| The two tracks | Type | Length |
|---|---|---|
| The keys fit | «Αλλαγή μπάσου» (Bass swap) | 16, 24 or 48 bars, from the BPM |
| The keys clash or are missing | «Αλλαγή μπάσου» (Bass swap) | 8 bars |
| The tempos are more than 16% apart | «Έξοδος με echo» (Echo out) | 8 bars |
| A BPM is missing | «Ξεθώριασμα» (Fade) | 4 bars |

The length comes from the BPM of the outgoing track: 16 bars under 125, 48 from 125 to 143, 24 from 143 to 173, and 16 from there up. Progressive has long intros, hi-tech short ones.

Two details. In the «DJ» profile, two tracks whose melody is «υφή» (texture) count as keys that fit. And when the tempos are more than 16% apart but one track's profile allows a cut, «Κοφτό στο «1»» (Cut on the one) plays instead of the echo.

## The types of transition

A type you pick goes to its own place, with the length in the table. If the next track's intro is short, it may go in with fewer bars.

| Type | Bars | When the change comes |
|---|---|---|
| «Αλλαγή μπάσου» (Bass swap) | 16 to 48 | Inside the window, within 1 beat |
| «Ταξίδι» (Journey) | 32 | In the middle, with a breath without bass |
| «Πρίμα πρώτα» (Highs first) | 16 | On the last beat |
| «Ξένο drop» (Borrowed drop) | 8 | At the end, on the drop |
| «Κοφτό στο «1»» (Cut on the one) | 2 | At the end, after 1 beat of silence |
| «Ηρεμία και drop» (Lull and drop) | 4 | At the end, after 1 beat of silence |
| «Έξοδος με echo» (Echo out) | 8 | In the middle, with a cut |
| «Ξεθώριασμα» (Fade) | 4 | Little by little, over the whole window |
| «Απόηχος» (Afterglow) | 8 | In the middle |
| «Χωρίς μετάβαση» (No transition) | 0 | At the end of the track, with a cut |

Under each type the editor writes what it makes of the two tracks in front of you: «Προτείνεται» (suggested), «Ταιριάζει» (fits), «Γίνεται» (will do), «Όχι εδώ» (not here) or «Άγνωστο» (unknown). The card beside them says why, with the number it measured. «Άγνωστο» usually means that a track's structure is missing: run «Ανάλυση · μόνο νέα» (Analysis, new only).

<!-- images -->
![The types of transition in five columns, with the verdict under each name](images/transitions/types.webp)

![The advice card for «Αλλαγή μπάσου»: suggested here, where, what to listen for, when not](images/transitions/card.webp)

**How to read the drawings below.** Above (A) the outgoing track, below (B) the next one. Each track has three strips: highs, mids and, the strongest, the bass. The thicker, the louder. The yellow line is the change, and the white brackets are the entry and the exit. The volume and EQ are the curves the app plays; the music of the two tracks is schematic.
<!-- /images -->

### «Αλλαγή μπάσου» (Bass swap)

<!-- images -->
![48 bars: B rises without bass for 32 bars, the bass passes from A to B at the line of the change, and A fades over 16 bars](images/transitions/bass-swap.svg)
<!-- /images -->

The basic type. The next track rises without bass under the groove. On the phrase line the basses change hands within one beat, and then the outgoing track fades. You only ever hear one bass.

- **It fits** when the next track has at least 8 bars without bass at its start.
- **Leave it** when the next track has bass from its first bar.
- When the keys clash it goes in with 8 bars, so that the melodies do not tangle for long.

### «Ταξίδι» (Journey)

<!-- images -->
![32 bars: the bass of A closes in the middle, A fades, and the bass of B arrives 16 bars later](images/transitions/journey.svg)
<!-- /images -->

The calmest type. The outgoing bass closes, its outro fades by itself, and the next track's intro is heard clearly underneath. The new bass comes later. That gap is its breath, not a mistake.

- **It fits** when the next track has 16 bars of intro or more, and the outgoing one at least 4 bars of outro.
- **Leave it** when you want bass without a break.

### «Πρίμα πρώτα» (Highs first)

<!-- images -->
![16 bars: the highs change first, then the mids, and the bass at the end](images/transitions/top-first.svg)
<!-- /images -->

The two tracks change band by band. First the cymbals, then the melodies, and on the last beat the bass.

- **It fits** when the keys fit and the next track has 16 bars of intro.
- **Leave it** when the keys clash: here the melodies play together.

### «Ξένο drop» (Borrowed drop)

<!-- images -->
![8 bars: A builds by itself, and at the end the whole of B comes in](images/transitions/borrowed-drop.svg)
<!-- /images -->

The outgoing track builds towards its last drop. Where you expect it, the next track lands instead. Until that moment the next track is not heard at all.

- **It fits** when the outgoing track has a drop in its second half.
- **Leave it** when it has none: the change will fall on an ordinary phrase.

### «Κοφτό στο «1»» (Cut on the one)

<!-- images -->
![2 bars: the bass of A goes, one beat of silence follows, and the whole of B comes in](images/transitions/cut-on-one.svg)
<!-- /images -->

The bass goes for two beats, the last of them is silence, and on the “one” the whole of the next track comes in. It should sound like a decision, not like a mistake.

- **It fits** from 145 BPM up.
- **Leave it** under 143 BPM, where it sounds abrupt.

### «Ηρεμία και drop» (Lull and drop)

<!-- images -->
![4 bars: the bass of A thins out, one beat of silence follows, and the whole of B comes in](images/transitions/short-lull.svg)
<!-- /images -->

For four bars the groove thins out. One beat of silence follows, and then the full weight of the next track.

- **It fits** when the next track opens with a build-up and a drop.
- **Leave it** when the next track comes in softly: the pause will sound like a hole.

### «Έξοδος με echo» (Echo out)

<!-- images -->
![8 bars: A is cut in the middle, its echo dies away, and B plays in full](images/transitions/echo-tail.svg)
<!-- /images -->

For the difficult pairs. The outgoing track is cut, and its echo dies away over the next one. Each track plays at its own tempo.

- **It fits** when the tempos are more than 8% apart or the keys clash.
- **Leave it** when everything fits: you would be cutting a flow that could have held.

### «Ξεθώριασμα» (Fade) and «Απόηχος» (Afterglow)

The two simple types. «Ξεθώριασμα» lowers one track and raises the other, with no EQ. It suits passages without bass. If both tracks have bass there, it will turn muddy. «Απόηχος» does the same but swaps the basses in the middle, and it will do for any pair.

<!-- images -->
**«Ξεθώριασμα» (Fade)**

![Fade, 4 bars: A goes down and B comes up, with the bass of both together](images/transitions/fade.svg)

**«Απόηχος» (Afterglow)**

![Afterglow, 8 bars: the same, with the basses swapped in the middle](images/transitions/afterglow.svg)
<!-- /images -->

### «Χωρίς μετάβαση» (No transition)

The next track comes in as soon as the playing one ends, with no overlap.

## Change it with the bars

Click a transition's label to open «Επεξεργασία μετάβασης» (Edit transition). At the top are the two whole tracks, in the middle the two waveforms, and between them the bar of the window. Press Space or ▶ whenever you want to listen: it starts 4 bars before the window.

<!-- images -->
![The whole «Επεξεργασία μετάβασης» window: the two tracks at the top, the waveforms with the bar of the window in the middle, and the types, the advice and the settings below](images/transitions/editor.webp)

Here the set is already playing this transition, which is why the header reads «Κλείδωσε» (Locked). Click the picture to see it large.
<!-- /images -->

### How many bars it lasts

«Διάρκεια» (Length) goes from 1 to 64 bars. Drag the number or type it, press −1 / +1, drag an end of the bar, or press `[` and `]` on the waveforms.

In every type except «Ξεθώριασμα» and «Απόηχος», the change stays on its phrase and the start moves. In «Αλλαγή μπάσου» (Bass swap) the bars are shared like this:

| Length | Before the change | After the change |
|---|---|---|
| 8 bars | 4 | 4 |
| 16 bars | 8 | 8 |
| 24 bars | 16 | 8 |
| 32 bars | 16 | 16 |
| 48 bars | 32 | 16 |
| 64 bars | 40 | 24 |

In «Ταξίδι» (Journey), from 24 bars up, the outro always keeps 16 bars after the change, so whatever you add goes to the next track's intro. In «Πρίμα πρώτα», «Ξένο drop», «Κοφτό στο «1»» and «Ηρεμία και drop» the change is at the end, so more bars simply mean an earlier start.

### Where it falls

| What you want | Mouse | Keys |
|---|---|---|
| The whole transition earlier or later | Drag the bar, or «Παράθυρο» (Window) | ← → for 1 beat, with Shift for 1 bar |
| The next track from another point | «Είσοδος» (Entry) | Alt + ← → for 1 beat, Alt + Shift for 1 bar |

Move by 8 bars, or a multiple of 8. That way the phrases of the two tracks keep starting together. If they stop doing so, the flag «Εκτός φράσης» (Off the phrase) appears.

### The brackets, also while it plays

On the two whole tracks at the top of the editor, `]` shows where the outgoing track ends and `[` where the next one starts. Drag a bracket and it snaps to the edges of the parts (Groove, Break, Drop). The length does not change.

You will find the same brackets on the mix strip, at the decks, while a mix or Automix plays. You can move them live, up to 10 seconds before the transition begins.

### The coloured bars: volume, EQ, filter

<!-- images -->
![The editor's «Ρυθμίσεις» (Settings): volume, EQ, filter and loop, each row with its coloured bar](images/transitions/settings.webp)
<!-- /images -->

In the editor's «Ρυθμίσεις» (Settings) each row has a bar in the colour of its curve on the waveforms: blue for «Ένταση» (Volume), amber for «EQ», magenta for «Φίλτρο» (Filter). Choose a ready-made shape, or draw your own:

1. Press on the line for a new point, on a bar or a half-bar.
2. Drag it up or down for its value, right or left for its place.
3. A double-click removes it. A right-click on the line inserts a ready-made one-bar shape.

From the moment you change something here, the type reads «Προσαρμογή» (Custom).

### Saving and going back

«Αποθήκευση» (Save) keeps the transition for this set. `⌘Z` (`Ctrl+Z` on Windows) goes one step back, and «Επαναφορά σε Αυτόματο» (Reset to Auto) deletes your own transition. If the set is playing at that moment, the header reads «Κλειδώνει σε 1:24» (Locks in 1:24): until then you are in time to hear the change in this mix.

## If something does not sound right

| What you hear | What to try |
|---|---|
| The bass turns muddy | «Αλλαγή μπάσου» (Bass swap), or fewer bars |
| The melodies fight | 8 bars, or «Έξοδος με echo» (Echo out) |
| The change comes too soon | More bars, if the next track's intro is long enough |
| The change comes at the wrong moment | «Χρονισμός από τη δομή» (Timing from the structure), or drag the brackets to another part |
| The kicks do not fall together | Check the beatgrid and DOWNBEAT on the deck |
| A long gap without bass | In «Ταξίδι» (Journey) it is on purpose. Otherwise try «Αλλαγή μπάσου» (Bass swap) |

## Limits

- Without a beatgrid on one of the two tracks, the transition becomes a cut.
- When the tempos are more than 16% apart they are not matched, and each track plays at its own.
- The older types («Ανάμειξη», «Κύμα», «Λιώσιμο» and others) are no longer offered, but the transitions you saved with them play as before.

Every button and every exception, in detail: [All features › Set mix](FEATURES.en.md#set-mix).
