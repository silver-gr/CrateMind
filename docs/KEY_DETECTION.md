# Key detection

CrateMind estimates each track's musical key from the audio. The code is `backend/app/services/key_detect.py` (librosa's constant-Q transform, NumPy for the rest). It runs in «Ανάλυση BPM + Key», writes only `tracks.key_analyzed`, its confidence and `key_analyzed_method`, and never writes to audio files, tags or DJ apps. Since 2026-12-15 the same analysis also runs KeyNet, a small neural network (`backend/app/services/key_keynet.py`, see «KeyNet, a fourth analysis»), which writes only `tracks.key_keynet` and `tracks.key_keynet_method`.

## Which key a track shows

A key picked by hand wins over everything, with no mark (since 2026-12-06, the owner's decision: `tracks.key_manual`, a Camelot code, written only by the pencil beside the key pill in the track card, `POST /api/tracks/{id}/key`, and removed by «Επαναφορά key», `DELETE`; no scan, analysis or import writes or clears it, and it is never written into the file). It counts fully in the recommender, and a pick can change the length of an «Αυτόματο» transition into or out of that track (8 bars when the keys clash), unless that transition was saved with a window of its own: it then keeps what was saved. Then a key tag in the file wins, with no mark. Otherwise up to four analyses have a key: CrateMind's own (`tracks.key_analyzed`), djay's (`tracks.key_djay`, read from djay's database, so djay 6's too, and kept in step with the djay rows on import, on removal and at start-up), Traktor's (`tracks.key_traktor`, read by «Εισαγωγή από Traktor · key» from a private copy of Traktor's `collection.nml`) and KeyNet's (`tracks.key_keynet`, since 2026-12-15). KeyNet counts only next to CrateMind's own key: on a track without one it is ignored. CrateMind's own key is *sure* when its confidence is at least 0.7 and its method's confidence was measured (`CALIBRATED_KEY_METHODS`).

1. Two or more analyses agree (same Camelot code, whatever the notation): the key most of them share, with no mark. With four analyses, three that agree beat two, and a 2-2 tie goes to the pair that holds CrateMind's own key. So a key djay and Traktor agree on wins over a different own key, sure or not, unless KeyNet sides with the own key.
2. Nothing agrees, neither djay nor Traktor has a key, and CrateMind's own key is not sure: KeyNet's key, with the uncertain mark, in place of CrateMind's. In every other case where nothing agrees, KeyNet changes nothing and the steps below look at the other three.
3. All three differ: Traktor's key, with the uncertain mark.
4. Two analyses differ: CrateMind's key when it is sure, else the app's key (Traktor's between djay and Traktor), with the mark.
5. One analysis alone: its key, with the mark only when it is CrateMind's and not sure.

The rule lives in `services/musical_key.py` (`resolve_key`; the SQL function `cratemind_key` behind `key:` and the key sort calls it) and `frontend/src/lib/camelot.ts` (`resolveKey`, `shownKey`, `uncertainKey`; every view reads a track's key through them, never the tag field itself); both read `backend/tests/fixtures/twins/key_vectors.json`. The recommender counts a key without the mark fully, a marked key of CrateMind's by its confidence, a marked djay or Traktor key by `APP_KEY_WEIGHT` (0.4) and a marked KeyNet key by `KEYNET_KEY_WEIGHT` (0.5, a heuristic set near how often those keys were right, not a fitted weight; see below). The track card's tooltip names the analyses that agree (for example «Συμφωνούν CrateMind και KeyNet»), or says that none agree and whose key is shown. The CSV's «Πηγή key» names them the same way (`analyzed+keynet`), and «Αρμονία» counts the KeyNet keys shown in CrateMind's place («Από KeyNet») once there is one.

**Why two of three (2026-12-01).** On 471 GiantSteps+ excerpts labelled by people (`.omc/research/traktor-key-2026-12-01/agreement_rule.py`), the order below scored 75.8%, this rule 79.0%, and the keys it shows without the mark were right on 83.0%. A sure own key placed before the vote scored 77.3%: two apps that agree are right more often than a confident own key that differs from them. Where all three differ (36 excerpts), Traktor was right on 11, CrateMind on 8 and djay on 7.

Before 2026-12-01 the order was: the tag, CrateMind's own key when sure, djay's key, CrateMind's own key at any confidence (the only key with the mark). KeyNet joined as a fourth analysis on 2026-12-15 (see «KeyNet, a fourth analysis»).

**Why 0.7.** djay and CrateMind were compared on tracks with a known key (2026-11-18). Where the two give different keys:

| | Our confidence 0.7 and up | Below 0.7 |
|---|---|---|
| GiantSteps+, labelled by people | ours right 41, djay 17 (of 73) | djay right 24, ours 21 (of 69) |
| Library, where Traktor and Serato agree | ours right 58, djay 17 (of 81) | djay right 48, ours 32 (of 97) |

The rule scores 75.8% on GiantSteps (always ours 75.2%, always djay 70.8%) and 93.3% on the library reference (92.3%, 90.7%); any limit from 0.6 to 0.8 gives nearly the same.

djay stores its key as an index from 0 to 23: an even index 2i is the major key on pitch i (0 = C major, 2 = C♯ major …), and the odd index after it is that key's relative minor (1 = A minor, 3 = A♯ minor …). The mapping was measured against Traktor's and Serato's keys for the same 3,551 tracks.

## The method

1. Decode the whole track (up to 20 minutes) to mono at 22,050 Hz. The first analysis pass decodes once and uses the first 120 s of the same audio for the BPM.
2. Constant-Q magnitude, 36 bins per octave from C1 over seven octaves, tuning-corrected by librosa's estimate.
3. Average over 2-second blocks, then log-compress against the track's loudest block: `log(1 + 1000 · C / max C)`.
4. Sum the three bins of each semitone, giving 84 semitones with the octaves kept apart. Scale each block so its strongest semitone is 1, and average the blocks. Centre the result and scale it to unit length.
5. Score each of the 24 keys: rotate the profile so the key's tonic comes first in every octave, and take the weighted sum with `WEIGHTS_MAJOR` or `WEIGHTS_MINOR` (7 octaves × 12 semitones each; minor keys also add `MINOR_OFFSET`). A softmax over the 24 scores gives the key and, as its confidence, the key's probability.

The weights were trained (multinomial logistic regression, L-BFGS) on 3,377 tracks whose key two or three DJ apps (djay, Traktor, Serato) agree on; 93 of them are major. Two settings, chosen on the library alone: almost no L2 penalty (3e-6), and major-key tracks up-weighted by (minor count / major count) to the power 0.75. The rule for choosing them: the best held-out accuracy that keeps at least as many major keys right as averaged profiles did.

Changing anything here needs a new `METHOD` string. The analysis's key phase then re-keys every track whose stored method is older, without running BPM or the online providers again.

## How well it works

Measured on 2026-11-18 with the harness in `.omc/research/key-eval` (not in git). Everything on the library is held out: weights are trained on four fifths of the tracks and scored on the other fifth, split by artist folder, so no artist is on both sides. "Old" is the method before this one: Krumhansl-Schmuckler profiles over librosa's chroma of the first 120 s. "Averaged" is an intermediate version: one average profile per mode over the folded 12 pitch classes, with a small minor bias.

| Test | Old | Averaged | Trained (shipped) |
|---|---|---|---|
| Library, all 3,377 reference tracks | 46.7% | 73.8% | **87.8%** |
| Library, the 1,398 tracks all three apps agree on | 55.5% | 84.8% | **95.4%** |
| GiantSteps+, 476 excerpts labelled by people | 55.0% | 67.2% | **75.2%** |
| Major keys found, library (of 93) / GiantSteps (of 63) | 55 / 39 | 57 / 37 | 57 / 40 |

**GiantSteps+ is the independent check.** The GiantSteps+ EDM Key Dataset (Zenodo 1095691, CC BY-SA 4.0) holds two-minute Beatport excerpts with keys annotated by people, from tech house, deep house, progressive, electro house, trance, drum & bass, techno and more. The weights never saw it: they are trained on the library only, and nothing from the dataset is in CrateMind.

**Old and new code on the same files** (2026-11-19, `crosscheck.py` in the harness). The old `estimate_key` (from `audio_analysis.py` before 6430586, compiled from git) and the shipped `key_detect.py` ran on fresh decodes of the same files: the GiantSteps+ excerpts and the 3,076 reference tracks still in the library. "Near" also counts a key a fifth away or the relative key.

| Test | Tracks | Old: exact / near | New: exact / near |
|---|---|---|---|
| GiantSteps+, never trained on | 476 | 54.8% / 68.1% | **75.2% / 84.7%** |
| Library, held out by artist folder | 3,076 | 45.4% / 50.9% | **87.9% / 92.3%** |
| Library, shipped weights (trained on these tracks) | 3,076 | 45.4% / 50.9% | 89.1% / 92.9% |
| Library, three-app tracks, held out | 1,257 | 54.7% / 58.7% | **95.5% / 97.0%** |

Where only one of the two is right, the new code wins 129 to 32 on GiantSteps and 1,373 to 68 on the library (held out). On the tracks they were trained on, the shipped weights score only 1.2 points above held-out weights, so they have not memorised the library. Major keys are the exception, being too few to train on: the shipped weights find 69 of the library's 77, held-out weights 48, and on GiantSteps 40 of 63. Expect about six major keys in ten to be right.

**Against the DJ apps, on keys labelled by people.** djay Pro 5.6.11, Traktor Pro 4.5.1 and Serato DJ Pro analysed the same GiantSteps+ excerpts (471 with one clear key and a key from every app):

| | Exact key | Major keys found (of 63) |
|---|---|---|
| Traktor | 76.9% | 36 |
| **CrateMind** | **75.2%** | **40** |
| djay | 70.7% | 38 |
| Serato | 66.9% | 23 |

Head to head, CrateMind is right where djay is wrong on 62 excerpts and the reverse on 41; against Traktor 41 and 49 (a tie within chance); against Serato 83 and 44. These excerpts are house, techno, trance and drum & bass. On the psytrance library the apps rank differently (see below), so no single app is best everywhere.

**Against the DJ apps, on the library.** Where two apps agree, how often does the third app give the same key, and how often does CrateMind, on the same tracks:

| Reference | Third app | Old | Trained |
|---|---|---|---|
| djay and Traktor agree (1,726 tracks) | Serato 81.0% | 50% | 91.3% |
| djay and Serato agree (1,669) | Traktor 83.8% | 51% | 88.9% |
| Traktor and Serato agree (1,542) | djay 90.7% | 50% | 92.3% |

This table flatters CrateMind: its weights were trained on these apps' agreement (on other artists' tracks), so it has learned their habits, while each app was built without seeing the other two.

**How good the apps' agreement is as a reference.** On GiantSteps, the key all three apps agree on is the human key on 94.3% of 264 excerpts; a key at least two agree on, on 81.0% of 431. Two given apps agreeing (the third unknown) are right 88–89% of the time; where exactly two of the three agree and the third differs, the pair is right only 60% of the time. So the library's three-app tracks are a sound reference, the two-app tracks a noisier one, and the two-against-one tracks a weak one.

**The confidence means something.** On held-out library tracks:

| Confidence | Tracks | Right |
|---|---|---|
| below 0.50 | 279 | 46% |
| 0.50 – 0.70 | 425 | 68% |
| 0.70 – 0.90 | 673 | 89% |
| 0.90 – 0.99 | 1,139 | 97% |
| 0.99 and up | 861 | 99% |

On GiantSteps it runs a little high (0.99 and up: 92% right; below 0.70: 42%).

**What each change brought** (library / GiantSteps, exact key):
- Whole track instead of the first 120 s, log compression and profiles averaged from the reference tracks instead of textbook profiles: 46.7% → 73.8% / 55.0% → 67.2%. The textbook profiles called a minor track major about one time in five.
- Weights trained to separate the keys, instead of the class average: 73.8% → 79.1% / 67.2% → 70.8%.
- Keeping the seven octaves apart instead of folding them into 12 pitch classes: 79.1% → 87.8% / 70.8% → 75.2%.

**Settings and how sensitive they are.** With an L2 penalty anywhere from 3e-5 to 1e-6 the result stays within 87.4–87.9% on the library and 74.6–76.3% on GiantSteps. A strong penalty underfits (1e-3: 84.7% and 65.5%, and almost no major keys). The up-weighting of major keys trades accuracy on minor tracks for major keys found: none at all never predicts a major key; 0.5 gives 89% / 77% but 47 of 93 and 36 of 63 majors; 1.0 gives 85% / 72% with 64 and 41.

**Tried and rejected** (the bar: 3 points or more on GiantSteps, whose noise is about 2, with no loss on the library's three-app tracks; shipped: 75.2% and 95.4%):
- Cleaner training labels. Without the two-against-one tracks: 76.9% and 95.4%, but major keys found fall from 57 to 45 of 93 and 40 to 31 of 63 (most major-key labels are two-against-one). Three-app tracks only: 76.7%, majors 24 and 26. Weighting each label by its reliability: 76.3–77.7%, majors 50–54 and 38–39.
- Finer pitch resolution (252 bins instead of 84 semitones): 76.3% and 96.4%, majors 49 and 37.
- A small neural network in place of the linear weights (8 to 32 hidden units): 75.2–75.6% and 96.4–97.0%, majors 39–43 and 35–38; one setting reached 79.0% on GiantSteps with 94.5% on the library and 28 of 63 majors, and did not hold across settings.
- Compression gain 100 or 10,000, no per-block scaling, and skipping the first and last 15% of the track: within a point either way, or worse (skipping: 72.9% and 93.4%).
- Earlier, on averaged profiles: leaving out the sub-bass octave (32–65 Hz; it carries the root, accuracy falls by 13–23 points), voting over 30-second windows, weighting blocks by how tonal they look, giving the bass more or less weight, and a large minor bias.

**Where measuring stops.** On the library's three-app tracks the method agrees with the label 95.4% of the time, and those labels are themselves right about 94% of the time: the library can no longer tell a better method from one that copies the apps more closely. Only a gain of several points on GiantSteps would count, and nothing tried reaches it.

## KeyNet, a fourth analysis (2026-12-15)

KeyNet (Korzeniowski & Widmer, ISMIR 2018) is a small convolutional network that reads a constant-Q spectrogram and scores the 24 keys. CrateMind ships one public checkpoint of it and uses its key as a fourth analysis in the rule above. It does not replace CrateMind's own key, and it is not shown on its own.

**What runs.** `backend/app/services/key_keynet.py`, in NumPy and librosa, with no PyTorch; the method string is `keynet-mtg-f16-v1`.
1. Decode the file's first audio stream (up to 20 minutes) with ffmpeg to mono at 44,100 Hz, the plain mean of its channels. This is a second decode: KeyNet was measured on 44.1 kHz audio, not on the 22,050 Hz audio CrateMind's own key reads.
2. librosa's constant-Q transform: 105 bins, 24 per octave, from 65 Hz, a hop of 8,820 samples (0.2 s). Take `log(1 + |C|)` and drop the last two frames.
3. Nine convolutions, each followed by ELU, with a 2×2 max-pool after the second, fourth and sixth, then the mean over the whole spectrogram: 24 scores, and the highest is the key. Audio shorter than 10 seconds, silence, or scores that are not finite give no key.

**When it runs.** In the analysis's first pass, right after CrateMind's own key succeeds (a failed BPM does not stop it), and in the key phase for analysed tracks that have an own key but no KeyNet key from the current method. That key phase then runs only KeyNet: no BPM, no re-key and no online providers. Like the rest of the analysis it waits while a deck plays and can be stopped. It needs ffmpeg and ffprobe; without them it is not attempted and no track counts as waiting for it. «Ανάλυση στη φόρτωση» does not run it. A KeyNet failure writes nothing and leaves the track's analysis error as it was; the next run tries again. When a file's audio is replaced (its length changes), its KeyNet key is cleared and measured again on the next run. **After the update, «Ανάλυση · μόνο νέα» counts every analysed track once,** because none has a KeyNet key yet. Nothing starts by itself: the next press of «μόνο νέα» fills them.

**The checkpoint and its training data.** `keynet.pt` from Alexander Sommer's [MusicalKeyCNN](https://github.com/a1ex90/MusicalKeyCNN) (git blob `c3c4d4f9`; the same blob is in [rekordcloud/openkeyscan-analyzer](https://github.com/rekordcloud/openkeyscan-analyzer) at `d5cac64`). It was trained only on the **GiantSteps MTG Key Dataset** (its `train.py` reads only that dataset's confidence-2 rows, with pitch shifts from −4 to +7). That dataset shares no track with the GiantSteps+ excerpts used below, nor with the original GiantSteps Key Dataset, checked three ways: Beatport ids, audio MD5s, and artist and title. So the GiantSteps+ numbers are a clean check. The other public checkpoint, `openkeyscan3.pt`, is not shipped: its training data is unpublished and may include GiantSteps, and on the library it only ties `keynet.pt` (88.6% against 88.9%) with ten times the weights and 3.5 times the time.

**Provenance and conversion**, so the weights can be made again without the harness folder (which is not in git):
1. Download `keynet.pt` (SHA-256 `fc92072f1b9b19552ce3b74a9c8ce0cecb97633a12ae524ac0d93c05800e354e`).
2. Read it with a restricted unpickler that can only build NumPy arrays (no PyTorch, no arbitrary pickle).
3. Fold each batch norm into the convolution before it.
4. Cast the weights and biases to float16 and save them with `np.savez` as `w1`…`w9` and `b1`…`b9`, plus a `source` string that names the checkpoint and its SHA-256.

The result is `backend/app/services/keynet_weights.npz` (929,542 bytes, SHA-256 `a7f757bbdee5cbe2b9b0abd7a30fe689ea8c1738a8a33121ea8ef8ebc0f98c58`, pinned by `backend/tests/test_key_keynet.py`). It is loaded with `allow_pickle=False` and computed in float32. On all 600 GiantSteps+ excerpts the float16 weights give the same key as float32 (largest score difference 0.0023). The scripts are `make_weights.py`, `f16check.py` and `parity.py` in `.omc/research/keynet-eval-2026-12-15`.

**Licence and credit.** The weights are MIT, «Copyright (c) 2025 Alexander Sommer» (MusicalKeyCNN). The preprocessing follows openkeyscan-analyzer's, under the same MIT line. The notice is `frontend/public/licenses/keynet.txt`, and the app's `NOTICES.txt` names the weights and the GiantSteps MTG Key Dataset. That dataset (MTG, Universitat Pompeu Fabra) names no licence in its repository (checked 2026-12-15). The owner chose to ship with the MIT notice and the dataset named (2026-12-15).

### How well it works

Measured on 2026-12-15 with the harness in `.omc/research/keynet-eval-2026-12-15` (not in git). The port was checked first: on the GiantSteps Key Dataset's own labels it scores 73.54 weighted and 66.78% correct, against the 73.51 and 66.72% MusicalKeyCNN publishes. Then the shipped module was checked against the harness on 900 files (the 600 GiantSteps+ excerpts and a 300-track library sample): its decode and scores match the harness's float16 forward bit for bit, with no file giving a different key. Against the float32 scores the measurement first used, one library track changed key (D minor to D♯ minor, at a score margin of 0.0003), so the tables below are rescored with the shipped module's keys (`report_prod.txt`). The GiantSteps+ tables did not change; the library's moved by at most 0.2 points.

**Alone,** KeyNet is right on 80.9% of the 476 GiantSteps+ excerpts, against CrateMind's 75.2% (+5.7, p=0.004). On the library, against held-out CrateMind weights, it scores 88.9% against 87.7% (2,737 tracks), and 95.9% against 95.5% on the 1,075 tracks all three apps agree on. Its weakness is major keys: it finds 34 of 63 on GiantSteps+ (CrateMind 40) and 19 of the library's 58 (CrateMind, held out, 33).

**As one more analysis, on GiantSteps+** (keys labelled by people; 471 excerpts with a key from every app, 476 for CrateMind alone). The "with KeyNet" column is the shipped rule: KeyNet as a vote, plus its marked key in place of an unsure own key when no app has a key.

| Analyses voting | Before | With KeyNet | Change |
|---|---|---|---|
| CrateMind + djay + Traktor | 79.0% | 81.1% | +2.1 (13 excerpts gained, 3 lost; p=0.021) |
| CrateMind + djay | 75.8% | 80.0% | +4.2 |
| CrateMind + Traktor | 78.3% | 80.9% | +2.6 |
| CrateMind alone | 75.2% | 79.6% | +4.4 (p=0.003) |

**On the library, leave-one-out:** the two apps that make the label never vote, and CrateMind's key comes from weights that never saw that artist.

| Label · analyses voting | All levels | Tracks all three apps agree on (1,075) |
|---|---|---|
| Traktor = Serato · CrateMind + djay (1,190) | 93.6% → 94.7% (+1.1) | 99.0% → 99.3% |
| djay = Serato · CrateMind + Traktor (1,316) | 86.9% → 90.1% (+3.2, p=4.5e-10) | 99.0% → 99.3% |
| djay = Traktor · CrateMind alone (1,923) | 91.6% → 93.4% (+1.8, p=0.001) | 95.5% → 96.8% |
| reference key · CrateMind alone (2,737) | 87.7% → 89.6% (+1.9, p=0.0003) | 95.5% → 96.8% (p=0.034) |

**What it costs.** Fewer major keys and, because more keys lose the «?», slightly less precise unmarked keys (GiantSteps+):

| Analyses voting | Major keys right (of 63) | Keys without the mark that are right |
|---|---|---|
| CrateMind + djay + Traktor | 42 → 42 | 83.0% → 82.6% |
| CrateMind + djay | 37 → 41 | 88.8% → 84.3% |
| CrateMind + Traktor | 42 → 40 | 90.2% → 84.7% |
| CrateMind alone | 40 → 39 | 85.8% → 84.1% |

On the library with CrateMind alone, major keys right fall from 33 to 28 of 58 (on the three-app tracks from 6 to 4 of 9), and the keys shown without the mark grow from 2,126 to 2,483 while their precision falls from 95.9% to 93.9%.

**Why `KEYNET_KEY_WEIGHT` is 0.5.** The marked KeyNet keys the rule shows were right 34 of 66 times on GiantSteps+ (51.5%), 119 of 254 on the library (46.9%) and 26 of 47 on its three-app tracks (55.3%). The weight is set near those rates, as `APP_KEY_WEIGHT` (0.4) is set near the 31–45% of marked app keys; it is a heuristic, not a fitted weight.

**Against the bar** (3 points or more on GiantSteps+, with no loss on the library's three-app tracks). With djay only (+4.2) and with no DJ app (+4.4) KeyNet clears it, and no three-app table loses. **With djay and Traktor (the owner's own setup, +2.1) and with Traktor only (+2.6) it is under the bar.** It ships to every setup anyway, with no switch: the owner's decision of 2026-12-15, an explicit exception to the bar. Every setup gains on GiantSteps+, and his gain is significant. No library table has djay and Traktor voting together, because the leave-one-out needs two other apps as the label. Replaying the saved predictions with both apps voting moves 8 of the 1,075 three-app tracks: on each, the key djay and Traktor agree on gives way to the key CrateMind and KeyNet share (a 2-2 tie). That is disagreement with a reference the two apps help make, not proof of a wrong key, but it is the only library evidence for that setup.

**Tried and not shipped:**
- KeyNet's key in place of CrateMind's: library major keys fall to 17–19 of 58.
- A 2-2 tie going to the apps' pair: 80.3% against 81.1% on GiantSteps+.
- KeyNet's key in place of an unsure own key while an app has a key: 0.6 points lower on the library's three-app tracks (98.4% against 99.0%).
- `openkeyscan3.pt` (see above).

**Time.** Measured with 3 workers of 3 BLAS threads each on 3,337 files (median / 90th percentile seconds): decode 0.60 / 1.18, constant-Q 0.45 / 0.88, network 0.42 / 0.69. A library track takes about 1.6 s more (median; 2.9 s at the 90th percentile). Filling a library of about 4,500 analysed tracks costs about 2.3 worker-hours, an estimated 20 to 40 minutes with the analysis's eight workers.

## Limits

- KeyNet adds a second decode and about 1.6 seconds per track, and it finds major keys less often than CrateMind's own key (see above). `KEYNET_KEY_WEIGHT` is a heuristic. For a djay + Traktor or a Traktor-only setup its measured gain is under the 3-point bar.
- The reference is the DJ apps' agreement, not keys checked by ear, and the weights are trained on it: where the apps share a mistake, CrateMind has learned it. Tracks the apps agree on are the easier ones, so the library numbers are optimistic. GiantSteps, labelled by people, is the check that does not depend on the apps.
- The library is psytrance and related styles, 97% minor; the major weights come from 93 tracks. Music that is mostly in major keys is less well covered (GiantSteps: 40 of 63 majors).
- On other electronic music expect about three keys in four right. The misses there are unrelated keys (11%), a fifth away (6%), major/minor on the same tonic (4%) and the relative key (3%).
- One key per track: a track that modulates gets the key it spends most time in.
- It takes about 5 seconds per track (whole-track constant-Q transform); a re-key of a 5,000-track library runs for about an hour with eight workers.
- Further gains need more tracks with keys checked by ear, in the library's own styles: for training (major keys above all) and for measuring.
