// Settings › Decks: the empty pads' suggestions and the placement rules shared with «Γρήγορη προετοιμασία».
import type { BeatGrid } from "../lib/beatGrid";
import { cuePadsFollowOf, cuePartCountOf, cueSuggestModeOf, ghostsFor } from "../lib/partCues";
import { usePref } from "../lib/prefs";
import { SECTION_COLOR, sectionSpans } from "../lib/sectionSpans";
import { CUE_POINT_IDS, cueRulesFrom, formatClock, type CuePointId, type TrackStructure } from "../lib/trackStructure";
import { DropLearningSettings } from "./DropLearningSettings";
import { ChoiceGroup, SettingRow } from "./settings/SettingRow";
import { SmartChip } from "./ui/SmartChip";

type PreDrop = "0" | "4" | "8" | "16";
const EXAMPLE_DURATION = 240;
const EXAMPLE_GRID: BeatGrid = { kind: "straight", anchor: 0, period: 0.5, estimated: false, overridden: false };
// A small illustrative track, never loaded from or written to the music library. Its flags use the decks' own rules.
const EXAMPLE_STRUCTURE: TrackStructure = {
  track_id: 0, version: 5, quality: 1, anchors: [32, 80, 160], phrases: [],
  sections: [
    { start_s: 0, beats: 64, bass: false, level: 0.2 },
    { start_s: 32, beats: 64, bass: true, level: 0.8, role: "groove" },
    { start_s: 64, beats: 32, bass: false, level: 0.4 },
    { start_s: 80, beats: 32, bass: true, level: 0.82, role: "drop" },
    { start_s: 96, beats: 96, bass: false, level: 0.35, role: "breakdown" },
    { start_s: 144, beats: 32, bass: true, level: 0.5, kind: "buildup" },
    { start_s: 160, beats: 96, bass: true, level: 0.95, role: "drop" },
    { start_s: 208, beats: 64, bass: false, level: 0.2 },
  ],
};
const EXAMPLE_SLOTS = Array<null>(8).fill(null);

export function CueRulesSettings() {
  const [cuePointsOff, setOff] = usePref("cuePointsOff");
  const [cuePreDrop, setPreDrop] = usePref("cuePreDrop");
  const [cuePadsFollow, setFollow] = usePref("cuePadsFollow");
  const [cueSuggestMode, setMode] = usePref("cueSuggestMode");
  const [cuePartCount, setPartCount] = usePref("cuePartCount");
  const [dropGapBars, setDropGap] = usePref("dropGapBars");
  const mode = cueSuggestModeOf(cueSuggestMode);
  const partCount = cuePartCountOf(cuePartCount);
  const stored: readonly CuePointId[] = cuePointsOff;
  const rules = cueRulesFrom({ cuePreDrop, cuePointsOff: stored });
  const toggle = (id: CuePointId) => {
    const next: CuePointId[] = CUE_POINT_IDS.filter(p => (p === id) !== rules.off.has(p));
    setOff(next);
  };
  const preDrop: PreDrop = cuePreDrop === "0" || cuePreDrop === "4" || cuePreDrop === "16" ? cuePreDrop : "8";
  const spans = sectionSpans(EXAMPLE_STRUCTURE.sections, EXAMPLE_DURATION);
  const suggestions = ghostsFor(mode, EXAMPLE_STRUCTURE, EXAMPLE_GRID, EXAMPLE_DURATION, rules, EXAMPLE_SLOTS, [], partCount)
    .filter(s => s != null);
  const chipText: Record<CuePointId, string> = {
    "first-bass": "Πρώτο μπάσο · pad 5",
    break: "Break · pad 6",
    "pre-drop": preDrop === "0" ? "Drop · pad 7" : "Πριν το drop · pad 7",
    "last-bass": "Τέλος μπάσου · pad 8",
  };
  const partHelp = partCount === 2 ? "Αρχή και κλείσιμο του track, στα ελεύθερα pads."
    : partCount === 4 ? "Αρχή, πρώτο μπάσο, κλείσιμο και το μεγαλύτερο break, όταν υπάρχουν."
    : "Έως οκτώ αρχές μερών, με προτεραιότητα στην αρχή, το πρώτο μπάσο, το κλείσιμο και τα drops.";
  const previewLabel = mode === "parts" ? `${suggestions.length} μέρη του track` : `${suggestions.length} σημεία μίξης`;
  return (
    <>
      <SettingRow label="Τι προτείνουν τα pads" help="Προτάσεις στα άδεια pads, από τη δομή του track. Τα αποθηκευμένα cues έχουν πάντα προτεραιότητα.">
        <ChoiceGroup ariaLabel="Τι προτείνουν τα pads" value={mode} onChange={setMode}
          options={[{ value: "mix", label: "Σημεία μίξης" }, { value: "parts", label: "Μέρη του track" }]} />
      </SettingRow>
      {mode === "parts" && <SettingRow label="Πλήθος προτεινόμενων cues" help={partHelp}>
        <ChoiceGroup ariaLabel="Πλήθος προτεινόμενων cues" value={String(partCount) as "2" | "4" | "8"} onChange={setPartCount}
          options={[{ value: "2", label: "2 cues" }, { value: "4", label: "4 cues" }, { value: "8", label: "8 cues" }]} />
      </SettingRow>}
      <figure data-cue-rules-preview className="min-w-0 px-4 py-3">
        <figcaption className="mb-2.5 flex flex-wrap items-center justify-between gap-1 text-2xs text-cm-muted">
          <span>Παράδειγμα δομής · 120 BPM</span>
          <span aria-live="polite" className="font-medium text-cm-text">{previewLabel}</span>
        </figcaption>
        <div className="overflow-x-auto rounded-lg border border-cm-border bg-[var(--cm-well)]">
        <svg viewBox="0 0 640 112" role="img" aria-label={`Παράδειγμα δομής: ${previewLabel}`} className="block min-w-[420px] w-full overflow-visible">
          {spans.map((span, i) => {
            const x = 14 + span.start_s / EXAMPLE_DURATION * 612;
            const width = (span.end_s - span.start_s) / EXAMPLE_DURATION * 612;
            const color = SECTION_COLOR[span.kind];
            return <g key={i} data-cue-preview-section={span.kind}>
              <title>{`${span.name} · ${formatClock(span.start_s)}–${formatClock(span.end_s)}`}</title>
              <rect x={x} y={42} width={Math.max(0, width - 1)} height={36} rx={2} fill={color} fillOpacity={0.19} />
              <rect x={x} y={42} width={Math.max(0, width - 1)} height={2} fill={color} />
              {width > 65 && <text x={x + 6} y={65} fill="var(--cm-text)" fontSize={12}>{span.name}</text>}
            </g>;
          })}
          {suggestions.map(s => {
            const x = 14 + s.time_s / EXAMPLE_DURATION * 612;
            const span = spans.find(span => span.start_s <= s.time_s && s.time_s < span.end_s);
            const color = SECTION_COLOR[s.kind ?? span?.kind ?? "intro"];
            return <g key={s.slot} data-cue-preview-flag={s.slot + 1} data-time={s.time_s}>
              <title>{`Pad ${s.slot + 1}: ${s.label} · ${formatClock(s.time_s)}`}</title>
              <path d={`M${x} 20v58`} stroke={color} strokeWidth={1} strokeOpacity={0.65} />
              <path d={`M${x} 20h20l-3 8 3 8h-20z`} fill={color} />
              <text x={x + 6} y={32} fill="var(--cm-bg)" fontSize={11} fontWeight={700}>{s.slot + 1}</text>
            </g>;
          })}
          {[0, 60, 120, 180, 240].map(t => <text key={t} x={14 + t / EXAMPLE_DURATION * 612} y={97}
            textAnchor={t === 0 ? "start" : t === EXAMPLE_DURATION ? "end" : "middle"} fill="var(--cm-muted)" fontSize={11} fontFamily="monospace">{formatClock(t)}</text>)}
        </svg>
        </div>
        <p className="mt-2 text-2xs leading-relaxed text-cm-muted">{mode === "parts" ? "Κάθε σημαία δείχνει την αρχή ενός μέρους. Το cue παίρνει το χρώμα του pad όταν το κρατήσεις." : "Οι σημαίες ακολουθούν τα σημεία και τα bars που επιλέγεις παρακάτω."}</p>
      </figure>
      <SettingRow label="Σημεία που προτείνονται" help="Για τα «Σημεία μίξης» και τη «Γρήγορη προετοιμασία». Με την επιλογή «Ακολουθούν το deck», οι προτάσεις για τα pads 6 και 7 αλλάζουν ανάλογα με τη θέση του deck. Τα cues που έχεις ήδη κρατήσει μένουν.">
        {CUE_POINT_IDS.map(id => <SmartChip key={id} tone="muted" active={!rules.off.has(id)} onClick={() => toggle(id)}>{chipText[id]}</SmartChip>)}
      </SettingRow>
      <SettingRow label="Προτάσεις στα pads 6-7" help="Ακολουθούν το deck: το pad 6 δείχνει το επόμενο break και το pad 7 το σημείο πριν από το επόμενο drop, από εκεί που στέκεται ή παίζει το deck. Αν ένα από τα δύο έχει ήδη cue, η πρόταση πάει στο πρώτο ελεύθερο pad από το 1 ως το 4. Το μεγαλύτερο break: όπως πριν, για όλο το track.">
        <ChoiceGroup ariaLabel="Προτάσεις στα pads 6-7" value={cuePadsFollowOf(cuePadsFollow)} onChange={setFollow}
          options={[{ value: "deck", label: "Ακολουθούν το deck" }, { value: "longest", label: "Το μεγαλύτερο break" }]} />
      </SettingRow>
      <SettingRow label="Drop μετά από παύση μπάσου" help="Πόσα bars παύσης αρκούν για να φανεί η επιστροφή του μπάσου ως «Drop». Με μικρότερη παύση φαίνεται ως «Groove», εκτός αν προηγήθηκε build-up ή η ανάλυση εντόπισε drop στην είσοδο. Ισχύει για τα tracks που φορτώνονται από εδώ και πέρα.">
        <ChoiceGroup ariaLabel="Drop μετά από παύση μπάσου" value={dropGapBars === "4" ? "4" : "8"} onChange={setDropGap}
          options={[{ value: "4", label: "4 bars" }, { value: "8", label: "8 bars" }]} />
      </SettingRow>
      <DropLearningSettings />
      <SettingRow label="Cue πριν το drop" help="Πόσα bars πριν επιστρέψει το μπάσο μπαίνει το pad 7. Αν το break δεν είναι μακρύτερο, το pad μένει άδειο.">
        <ChoiceGroup ariaLabel="Cue πριν το drop" value={preDrop} onChange={setPreDrop}
          options={[{ value: "0", label: "Στο drop" }, { value: "4", label: "4 bars" }, { value: "8", label: "8 bars" }, { value: "16", label: "16 bars" }]} />
      </SettingRow>
      <details className="px-4 py-2.5 text-xs text-cm-muted">
        <summary className="w-fit cursor-pointer rounded-sm text-2xs outline-none hover:text-cm-text focus-visible:ring-2 focus-visible:ring-cm-cyan">Πώς λειτουργούν οι προτάσεις</summary>
        <p className="mt-2 leading-relaxed">Σημεία μίξης: τα pads 5–8 (πρώτο μπάσο, break, πριν το drop, τέλος μπάσου), σε κομμάτια με καθαρή δομή. Μέρη του track: η αρχή κάθε μέρους στα άδεια pads, στο χρώμα του μέρους. Ένα cue που κρατάς παίρνει το χρώμα του pad του. Η «Γρήγορη προετοιμασία» προτείνει πάντα τα σημεία μίξης.</p>
        <p className="mt-2 leading-relaxed">Ένα σημείο που σβήνεις δεν προτείνεται στα pads και δεν κρατιέται στη «Γρήγορη προετοιμασία». Το «Στο drop» βάζει το pad 7 ακριβώς εκεί που επιστρέφει το μπάσο. Οι κανόνες των σημείων μίξης ισχύουν και στη «Γρήγορη προετοιμασία».</p>
      </details>
    </>
  );
}
