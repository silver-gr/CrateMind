import { daysAgo } from "../fixtures";
import { results } from "../search";
import { useState, type ReactNode } from "react";
import type { StudioProps } from "../studio";
import type { Track } from "../../src/lib/types";
import { Button } from "../../src/components/ui/button";
import { Input } from "../../src/components/ui/input";
import { GlassPanel } from "../../src/components/ui/GlassPanel";
import { Artwork } from "../../src/components/ui/Artwork";
import { SmartChip } from "../../src/components/ui/SmartChip";
import {
  Play,
  Plus,
  ArrowRight,
  Check,
  GitBranch,
  ShieldCheck,
  HistoryIcon,
  Disc3,
  Search,
  RotateCcw,
  Link2,
  ListMusic,
} from "../../src/lib/icons";

const panel = "overflow-hidden rounded-xl border border-cm-border bg-cm-panel";
const head = "flex flex-wrap items-center justify-between gap-2 border-b border-cm-border px-4 py-3";
const muted = "text-xs text-cm-muted";
const fmt = (seconds: number) => `${Math.floor(seconds / 60)}:${String(Math.floor(seconds % 60)).padStart(2, "0")}`;
function Note({ children }: { children: ReactNode }) {
  return <p className="text-xs leading-relaxed text-cm-muted">{children}</p>;
}
function Tabs({ items, value, onChange }: { items: string[]; value: string; onChange: (value: string) => void }) {
  return (
    <div className="flex flex-wrap gap-1" role="group" aria-label="Προβολή">
      {items.map((item) => (
        <Button
          key={item}
          variant={value === item ? "secondary" : "ghost"}
          size="sm"
          aria-pressed={value === item}
          onClick={() => onChange(item)}
        >
          {item}
        </Button>
      ))}
    </div>
  );
}
function Stat({ label, value, detail, onClick }: { label: string; value: ReactNode; detail: string; onClick?: () => void }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="rounded-xl border border-cm-border bg-cm-panel p-4 text-left transition-colors hover:bg-cm-contrast/5 focus-visible:outline-2 focus-visible:outline-cm-cyan"
    >
      <span className={muted}>{label}</span>
      <strong className="mt-1 block text-2xl font-medium tabular-nums">{value}</strong>
      <span className="mt-1 block text-xs text-cm-muted">{detail}</span>
    </button>
  );
}
function TrackRows({ tracks, p, note }: { tracks: Track[]; p: StudioProps; note?: (track: Track, index: number) => ReactNode }) {
  return (
    <div className="divide-y divide-cm-border">
      {tracks.map((track, i) => (
        <div key={track.id} className="flex items-center gap-3 px-4 py-3 hover:bg-cm-contrast/5">
          <Button size="icon-sm" variant="ghost" aria-label={`Ακρόαση ${track.title}`} onClick={() => p.play(track)}>
            <Play className="size-4" />
          </Button>
          <Artwork seed={track.id} size={36} className="size-9 shrink-0 rounded-md" />
          <button
            type="button"
            onClick={() => {
              p.select(track);
              p.go("tag");
            }}
            className="min-w-0 flex-1 rounded text-left focus-visible:outline-2 focus-visible:outline-cm-cyan"
          >
            <span className="block text-ui font-medium">{track.title}</span>
            <span className={muted}>
              {track.artist}
              {note ? <> · {note(track, i)}</> : <> · {track.psy_substyle}</>}
            </span>
          </button>
          <span className="hidden text-right text-xs tabular-nums text-cm-muted sm:block">
            {track.bpm ?? "—"} BPM
            <br />
            {track.key_text ?? "—"}
          </span>
          <Button size="icon-sm" variant="ghost" aria-label={`Προσθήκη ${track.title} στο set`} onClick={() => p.add(track)}>
            <Plus className="size-4" />
          </Button>
        </div>
      ))}
    </div>
  );
}
function Status(p: StudioProps) {
  const untagged = p.tracks.filter((t) => t.personal_status === "unknown");
  const weapons = p.tracks.filter((t) => t.personal_status === "weapon");
  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <p className="text-base font-medium">Τι θα παίξεις απόψε;</p>
          <Note>Η συλλογή σου, από τη νέα ανακάλυψη μέχρι το επόμενο set.</Note>
        </div>
        <Button variant="soft" onClick={() => p.go("sets")}>
          <ListMusic /> Συνέχισε το set <ArrowRight />
        </Button>
      </div>
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Stat
          label="Στη συλλογή"
          value={p.tracks.length}
          detail="Τοπικά · διαθέσιμα για ακρόαση"
          onClick={() => p.go("library")}
        />
        <Stat
          label="Bangers"
          value={weapons.length}
          detail="Δοκιμασμένα για την κορύφωση"
          onClick={() => p.browse("status:weapon")}
        />
        <Stat
          label="Περιμένουν ακρόαση"
          value={untagged.length}
          detail="Χωρίς προσωπική αξιολόγηση"
          onClick={() => {
            if (untagged.length) p.select(untagged[0]);
            p.go("tag");
          }}
        />
        <Stat label="Στο τρέχον set" value={p.setTracks.length} detail="Έλεγξε ροή και ετοιμότητα" onClick={() => p.go("prep")} />
      </div>
      <div className="grid gap-4 lg:grid-cols-[1.4fr_1fr]">
        <section className={panel}>
          <div className={head}>
            <h2 className="text-sm font-medium">Ξαναβρές τα αγαπημένα</h2>
            <Button size="xs" variant="ghost" onClick={() => p.browse("status:approved not_recent:90")}>
              Προβολή στα Αρχεία <ArrowRight />
            </Button>
          </div>
          <TrackRows
            tracks={results("status:approved not_recent:90", p.tracks)}
            p={p}
            note={(t) => `${t.play_count} ακροάσεις`}
          />
        </section>
        <div className="space-y-3">
          <GlassPanel className="p-4">
            <SmartChip tone="amber">Επόμενο βήμα</SmartChip>
            <h2 className="mb-1 mt-3 text-base font-medium">Δώσε θέση στις νέες αφίξεις</h2>
            <Note>{untagged.length} κομμάτια περιμένουν ενέργεια, ρόλο και μία πρώτη γνώμη.</Note>
            <Button
              size="sm"
              variant="soft"
              className="mt-4"
              onClick={() => {
                if (untagged.length) p.select(untagged[0]);
                p.go("tag");
              }}
            >
              Ξεκίνα τον χαρακτηρισμό <ArrowRight />
            </Button>
          </GlassPanel>
          <div className={panel}>
            <div className="p-4">
              <h2 className="text-sm font-medium">Συνέχισε από εκεί που έμεινες</h2>
              <p className="mt-1 text-ui text-cm-muted">
                {p.current.artist} · {p.current.title}
              </p>
              <Button variant="ghost" size="sm" className="mt-2" onClick={() => p.go("continue")}>
                <HistoryIcon /> Πρόσφατες ακροάσεις
              </Button>
            </div>
          </div>
        </div>
      </div>
      <div className="flex flex-wrap gap-2">
        <Button size="sm" variant="outline" onClick={() => p.go("artists")}>
          Καλλιτέχνες
        </Button>
        <Button size="sm" variant="outline" onClick={() => p.go("collections")}>
          Συλλογές & πηγές
        </Button>
        <Button size="sm" variant="outline" onClick={() => p.go("recovery")}>
          Έλεγξε τη διαθεσιμότητα
        </Button>
      </div>
    </div>
  );
}
function Artists(p: StudioProps) {
  const [query, setQuery] = useState("");
  const [expanded, setExpanded] = useState(false);
  const [view, setView] = useState("Όλοι");
  const [chosen, setChosen] = useState(p.tracks[0]?.artist ?? "");
  const [confirmed, setConfirmed] = useState<string[]>([]);
  const artists = [...new Set(p.tracks.map((t) => t.artist ?? "Άγνωστος καλλιτέχνης"))];
  const shown = artists.filter(
    (a) =>
      a.toLocaleLowerCase("el").includes(query.toLocaleLowerCase("el")) &&
      (view === "Όλοι" || (view === "Επιβεβαιωμένα" ? confirmed.includes(a) : !confirmed.includes(a))),
  );
  const chosenTracks = p.tracks.filter((t) => t.artist === chosen);
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap justify-between gap-3">
        <Tabs items={["Όλοι", "Προς επιβεβαίωση", "Επιβεβαιωμένα"]} value={view} onChange={setView} />
        <label className="flex items-center gap-2 text-xs text-cm-muted">
          <Search className="size-4" />
          <Input
            className="h-8 w-52"
            aria-label="Αναζήτηση καλλιτέχνη"
            placeholder="Βρες καλλιτέχνη…"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
        </label>
      </div>
      <div className="grid gap-4 md:grid-cols-[minmax(220px,.8fr)_minmax(0,1.3fr)]">
        <section className={panel}>
          <div className={head}>
            <h2 className="text-sm font-medium">{shown.length} καλλιτέχνες</h2>
            <span className={muted}>Είδος · tracks</span>
          </div>
          <div id="collection-artist-list" className={expanded ? "" : "max-h-96 overflow-auto"}>
            {shown.map((a) => {
              const rows = p.tracks.filter((t) => t.artist === a);
              return (
                <button
                  key={a}
                  type="button"
                  aria-pressed={chosen === a}
                  onClick={() => setChosen(a)}
                  className={`flex w-full items-center gap-3 border-b border-cm-border px-4 py-3 text-left focus-visible:outline-2 focus-visible:outline-cm-cyan ${chosen === a ? "bg-cm-contrast/8" : "hover:bg-cm-contrast/5"}`}
                >
                  <Disc3 className="size-5 shrink-0 text-cm-faint" />
                  <span className="min-w-0 flex-1">
                    <span className="block text-ui font-medium">{a}</span>
                    <span className={muted}>
                      {rows[0].psy_substyle} {confirmed.includes(a) && "· Επιβεβαιωμένο"}
                    </span>
                  </span>
                  <span className="text-xs tabular-nums text-cm-muted">{rows.length}</span>
                </button>
              );
            })}
            {!shown.length && <p className="p-6 text-sm text-cm-muted">Δεν βρέθηκε καλλιτέχνης. Άλλαξε το όνομα ή το φίλτρο.</p>}
          </div>
          {shown.length > 6 && (
            <div className="border-t border-cm-border px-4 py-2">
              <Button
                variant="ghost"
                size="sm"
                aria-controls="collection-artist-list"
                aria-expanded={expanded}
                onClick={() => setExpanded(!expanded)}
              >
                {expanded ? "Σύμπτυξε τη λίστα" : `Εμφάνισε όλους τους καλλιτέχνες (${shown.length})`}
              </Button>
            </div>
          )}
        </section>
        <section className={panel}>
          <div className="space-y-4 p-5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="text-lg font-medium">{chosen}</h2>
              <SmartChip tone={confirmed.includes(chosen) ? "chartreuse" : "amber"}>
                {confirmed.includes(chosen) ? "Επιβεβαιωμένο" : "Προς επιβεβαίωση"}
              </SmartChip>
            </div>
            <div className="grid grid-cols-3 gap-3">
              <div>
                <span className={muted}>Κύριο υποείδος</span>
                <p className="mt-1 text-sm">{chosenTracks[0]?.psy_substyle ?? "—"}</p>
              </div>
              <div>
                <span className={muted}>Εύρος BPM</span>
                <p className="mt-1 text-sm">
                  {chosenTracks
                    .map((t) => t.bpm)
                    .filter(Boolean)
                    .join(" · ") || "—"}
                </p>
              </div>
              <div>
                <span className={muted}>Στη συλλογή</span>
                <p className="mt-1 text-sm">{chosenTracks.length} tracks</p>
              </div>
            </div>
            <Note>
              Η πρόταση βασίζεται στα κομμάτια του παραδείγματος. Στην εφαρμογή, εδώ εμφανίζονται τα τεκμήρια της έρευνας ειδών.
            </Note>
            <div className="flex flex-wrap gap-2">
              <Button
                variant="soft"
                size="sm"
                disabled={confirmed.includes(chosen)}
                onClick={() => setConfirmed([...confirmed, chosen])}
              >
                <Check /> Επιβεβαίωσε είδος
              </Button>
              <Button size="sm" variant="outline" onClick={() => p.browse("id:" + chosenTracks.map((t) => t.id).join(","))}>
                Άνοιξε τα tracks <ArrowRight />
              </Button>
            </div>
            {confirmed.includes(chosen) && <Note>Επιβεβαιωμένο · δεν αλλάζει με αυτόματη ενημέρωση.</Note>}
          </div>
          <TrackRows tracks={chosenTracks.slice(0, 4)} p={p} />
        </section>
      </div>
    </div>
  );
}
function History(p: StudioProps) {
  const [period, setPeriod] = useState("Αυτή την εβδομάδα");
  const [filter, setFilter] = useState("Όλες οι ακροάσεις");
  const [day, setDay] = useState<number | null>(null);
  const periodRows = p.tracks
    .filter((t) => daysAgo(t) < (period === "Σήμερα" ? 1 : period === "Αυτή την εβδομάδα" ? 7 : 31))
    .map((track) => ({ track, day: 6 - (daysAgo(track) % 7) }))
    .filter(({ track }) => filter !== "Μόνο Bangers" || track.personal_status === "weapon");
  const rows = periodRows.filter((entry) => day === null || entry.day === day).map((entry) => entry.track);
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <Tabs
          items={["Σήμερα", "Αυτή την εβδομάδα", "Αυτόν τον μήνα"]}
          value={period}
          onChange={(v) => {
            setPeriod(v);
            setDay(null);
          }}
        />
        <Button size="sm" variant="outline" onClick={() => p.go("continue")}>
          <HistoryIcon /> Συνέχεια ακρόασης
        </Button>
      </div>
      <div className="grid gap-4 md:grid-cols-[1fr_1.7fr]">
        <div className="space-y-3">
          <div className={panel}>
            <div className="p-5">
              <span className={muted}>Στο επιλεγμένο διάστημα</span>
              <p className="mt-2 text-3xl font-medium tabular-nums">
                {rows.length} <span className="text-sm font-normal text-cm-muted">ακροάσεις</span>
              </p>
              <p className="mt-1 text-sm text-cm-muted">
                {fmt(rows.reduce((sum, t) => sum + (t.duration ?? 0), 0))} συνολική διάρκεια
              </p>
              <div className="mt-6 flex h-28 items-end justify-between gap-2">
                {["Δ", "Τ", "Τ", "Π", "Π", "Σ", "Κ"].map((d, i) => {
                  const count = periodRows.filter((entry) => entry.day === i).length;
                  return (
                    <button
                      type="button"
                      key={i}
                      aria-label={`Ημέρα ${i + 1}, ${count} ακροάσεις`}
                      aria-pressed={day === i}
                      onClick={() => setDay(day === i ? null : i)}
                      className="flex h-full flex-1 flex-col items-center justify-end gap-2 rounded focus-visible:outline-2 focus-visible:outline-cm-cyan"
                    >
                      <span
                        className={`w-full rounded-t-sm ${day === i ? "bg-cm-cyan" : "bg-cm-cyan/35"}`}
                        style={{ height: `${count * 25}%` }}
                      />
                      <span className={muted}>{d}</span>
                    </button>
                  );
                })}
              </div>
            </div>
          </div>
          <GlassPanel className="p-4">
            <p className="text-sm font-medium">Η μνήμη σου γίνεται χρήσιμη</p>
            <Note>Δοκίμασε ξανά αγαπημένα που έμειναν εκτός rotation.</Note>
            <Button variant="ghost" size="sm" className="mt-2" onClick={() => p.browse("status:approved not_recent:90")}>
              Βρες ξεχασμένα αγαπημένα <ArrowRight />
            </Button>
          </GlassPanel>
        </div>
        <section className={panel}>
          <div className={head}>
            <Tabs items={["Όλες οι ακροάσεις", "Μόνο Bangers"]} value={filter} onChange={setFilter} />
            {day !== null && (
              <Button variant="ghost" size="xs" onClick={() => setDay(null)}>
                Καθάρισε ημέρα
              </Button>
            )}
          </div>
          <div className="px-4 pt-3 text-xs text-cm-muted">{rows.length} ακροάσεις</div>
          <TrackRows
            tracks={rows}
            p={p}
            note={(t) =>
              `${daysAgo(t) === 0 ? "σήμερα" : daysAgo(t) === 1 ? "χθες" : `πριν από ${daysAgo(t)} ημέρες`} · ${t.id % 2 ? "Deck B" : "Deck A"}`
            }
          />
          {rows.length === 0 && <p className="p-5 text-sm text-cm-muted">Δεν υπάρχουν ακροάσεις με αυτά τα φίλτρα.</p>}
        </section>
      </div>
      <Note>
        Ενδεικτικό ιστορικό του Design Lab. Η αναπαραγωγή και η προσθήκη στο set λειτουργούν στο δοκιμαστικό περιβάλλον.
      </Note>
    </div>
  );
}
const collectionNames = ["Dawn transitions", "Forest floor", "Peak hour", "Νέα για ακρόαση"];
function Collections(p: StudioProps) {
  const [index, setIndex] = useState(0);
  const [tab, setTab] = useState("Κομμάτια");
  const [operation, setOperation] = useState("Κοινά");
  const [saved, setSaved] = useState(false);
  const [savedCollections, setSavedCollections] = useState<{ name: string; tracks: Track[] }[]>([]);
  const names = [...collectionNames, ...savedCollections.map((c) => c.name)];
  const grouped = [
    p.tracks.filter((t) => t.bpm != null && t.bpm < 145),
    p.tracks.filter((t) => t.psy_substyle === "forest" || t.psy_substyle === "darkpsy"),
    p.tracks.filter((t) => (t.energy ?? 0) >= 8),
    p.tracks.filter((t) => t.personal_status === "unknown" || t.personal_status === "testing"),
    ...savedCollections.map((c) => c.tracks),
  ];
  const selected = grouped[index];
  const other = grouped[(index + 1) % collectionNames.length];
  const result =
    operation === "Κοινά"
      ? selected.filter((t) => other.includes(t))
      : operation === "Μόνο στην πρώτη"
        ? selected.filter((t) => !other.includes(t))
        : [...new Map([...selected, ...other].map((t) => [t.id, t])).values()];
  return (
    <div className="grid gap-4 md:grid-cols-[220px_minmax(0,1fr)]">
      <aside className="space-y-3">
        <div className={panel}>
          <div className={head}>
            <h2 className="text-sm font-medium">Οι συλλογές σου</h2>
            <span className={muted}>{names.length}</span>
          </div>
          {names.map((name, i) => (
            <button
              type="button"
              key={`${name}-${i}`}
              onClick={() => {
                setIndex(i);
                setSaved(false);
              }}
              aria-pressed={index === i}
              className={`w-full border-b border-cm-border px-4 py-4 text-left focus-visible:outline-2 focus-visible:outline-cm-cyan ${index === i ? "bg-cm-contrast/8" : "hover:bg-cm-contrast/5"}`}
            >
              <span className="block text-ui font-medium">{name}</span>
              <span className={muted}>
                {grouped[i].length} tracks · {i === 0 ? "3 σχετικές εκδόσεις" : "CrateMind"}
              </span>
            </button>
          ))}
        </div>
        <Note>Μία συλλογή, όλες οι εκδόσεις της. Η πηγή και η διαθεσιμότητα παραμένουν ξεκάθαρες.</Note>
      </aside>
      <section className={panel}>
        <div className="space-y-3 p-4">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <h2 className="text-base font-medium">{names[index]}</h2>
              <p className="mt-1 text-xs text-cm-muted">
                {selected.length} tracks · {fmt(selected.reduce((n, t) => n + (t.duration ?? 0), 0))} · {selected.length} τοπικά
              </p>
            </div>
            <Button variant="soft" size="sm" onClick={() => selected[0] && p.play(selected[0])}>
              <Play /> Ακρόαση
            </Button>
          </div>
          <Tabs items={["Κομμάτια", "Σύγκριση", "Εκδόσεις & πηγές"]} value={tab} onChange={setTab} />
        </div>
        {tab === "Κομμάτια" && <TrackRows tracks={selected} p={p} />}
        {tab === "Σύγκριση" && (
          <div className="space-y-4 border-t border-cm-border p-4">
            <p className="text-sm">
              Σύγκριση με <strong>{names[(index + 1) % collectionNames.length]}</strong>
            </p>
            <Tabs
              items={["Κοινά", "Ένωση", "Μόνο στην πρώτη"]}
              value={operation}
              onChange={(v) => {
                setOperation(v);
                setSaved(false);
              }}
            />
            <div className="flex flex-wrap items-center justify-between gap-3">
              <span className="text-xs text-cm-muted">{result.length} tracks στο αποτέλεσμα</span>{" "}
              <Button
                variant="soft"
                size="sm"
                disabled={saved || !result.length}
                onClick={() => {
                  setSaved(true);
                  setSavedCollections([...savedCollections, { name: `${names[index]} · ${operation}`, tracks: result }]);
                }}
              >
                {saved ? <Check /> : <Plus />}
                {saved ? "Αποθηκεύτηκε στο παράδειγμα" : "Κράτησε ως νέα συλλογή"}
              </Button>
            </div>
            {saved && (
              <p role="status" className="text-xs text-cm-cyan">
                Η νέα συλλογή εμφανίζεται στη λίστα συλλογών.
              </p>
            )}
            <div className="rounded-lg border border-cm-border">
              <TrackRows tracks={result} p={p} />
              {!result.length && <p className="p-5 text-sm text-cm-muted">Οι δύο συλλογές δεν έχουν κοινά tracks.</p>}
            </div>
          </div>
        )}
        {tab === "Εκδόσεις & πηγές" && (
          <div className="space-y-3 border-t border-cm-border p-4">
            {["Αρχική λίστα · SoundCloud", "Μεταφορά · Spotify", "Τοπική εκδοχή · CrateMind"].map((s, i) => (
              <div key={s} className="flex items-center gap-3 rounded-lg border border-cm-border p-3">
                <GitBranch className="size-4 text-cm-muted" />
                <div className="flex-1">
                  <p className="text-ui">{s}</p>
                  <p className={muted}>
                    {i === 0 ? "Αρχική σειρά" : i === 1 ? "Ίδια ηχογράφηση · έλεγχος σειράς" : "Διαθέσιμο για το επόμενο set"}
                  </p>
                </div>
                <SmartChip tone={i === 2 ? "cyan" : "muted"}>{selected.length + Number(index === 0 && i === 1)} tracks</SmartChip>
              </div>
            ))}
            <Button variant="outline" size="sm" onClick={() => p.go("provenance")}>
              Έλεγξε την προέλευση <ArrowRight />
            </Button>
            <Note>Οι απομακρυσμένες πηγές είναι τοπικά παραδείγματα· δεν συνδέεται λογαριασμός.</Note>
          </div>
        )}
      </section>
    </div>
  );
}
function Unified(p: StudioProps) {
  const [scope, setScope] = useState("Όλες οι πηγές");
  const [chosen, setChosen] = useState(p.selected);
  const [linked, setLinked] = useState<number[]>([]);
  const [rejected, setRejected] = useState<number[]>([]);
  const rows = p.tracks
    .filter(
      (t) =>
        !rejected.includes(t.id) &&
        (scope === "Συνδεδεμένα" ? linked.includes(t.id) : scope === "Προς σύνδεση" ? !linked.includes(t.id) : true),
    )
    .slice(0, 7);
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <Tabs items={["Όλες οι πηγές", "Προς σύνδεση", "Συνδεδεμένα"]} value={scope} onChange={setScope} />
        <Button variant="outline" size="sm" onClick={() => p.go("recovery")}>
          Διαθεσιμότητα <ArrowRight />
        </Button>
      </div>
      <div className="grid gap-4 md:grid-cols-[minmax(0,1fr)_minmax(270px,.9fr)]">
        <section className={panel}>
          <div className={head}>
            <h2 className="text-sm font-medium">Μία ηχογράφηση · πολλές πηγές</h2>
          </div>
          {rows.map((t) => (
            <button
              type="button"
              key={t.id}
              onClick={() => {
                setChosen(t);
                p.select(t);
              }}
              aria-pressed={chosen.id === t.id}
              className={`flex w-full items-center justify-between gap-3 border-b border-cm-border p-4 text-left focus-visible:outline-2 focus-visible:outline-cm-cyan ${chosen.id === t.id ? "bg-cm-contrast/8" : "hover:bg-cm-contrast/5"}`}
            >
              <span>
                <span className="block text-ui font-medium">{t.title}</span>
                <span className={muted}>
                  {t.artist} · Τοπικό + {t.id % 2 ? "Spotify" : "SoundCloud"}
                </span>
              </span>
              <SmartChip tone={linked.includes(t.id) ? "chartreuse" : "amber"}>
                {linked.includes(t.id) ? "Συνδεδεμένο" : "Έλεγχος"}
              </SmartChip>
            </button>
          ))}
          {!rows.length && (
            <p className="p-5 text-sm text-cm-muted">
              Δεν υπάρχουν συνδέσεις σε αυτή την προβολή. Επιβεβαίωσε μία πρόταση για να εμφανιστεί εδώ.
            </p>
          )}
        </section>
        <section className={panel}>
          <div className={head}>
            <h2 className="text-sm font-medium">Έλεγχος ταυτότητας</h2>
            <SmartChip tone="amber">Πρόταση</SmartChip>
          </div>
          <div className="space-y-4 p-4">
            <h3 className="text-base font-medium">
              {chosen.artist} · {chosen.title}
            </h3>
            {["Τοπικό αρχείο", chosen.id % 2 ? "Spotify" : "SoundCloud"].map((source, i) => (
              <div key={source} className="rounded-lg border border-cm-border p-3">
                <p className={muted}>{source}</p>
                <p className="mt-1 text-sm font-medium">{chosen.title}</p>
                <p className={muted}>
                  {chosen.artist} · {fmt((chosen.duration ?? 0) + i)}
                </p>
              </div>
            ))}
            <div className="space-y-2">
              <p className="flex items-center gap-2 text-xs">
                <Check className="size-4 text-cm-chartreuse" /> Ίδιος καλλιτέχνης και τίτλος
              </p>
              <p className="flex items-center gap-2 text-xs">
                <Check className="size-4 text-cm-chartreuse" /> Διαφορά διάρκειας: 1 δευτερόλεπτο
              </p>
              <p className="text-xs text-cm-muted">Τα στοιχεία είναι ενδεικτικά· η ομοιότητα μόνη της δεν επιβεβαιώνει έκδοση.</p>
            </div>
            <div className="flex flex-wrap gap-2">
              <Button
                variant="soft"
                size="sm"
                disabled={linked.includes(chosen.id)}
                onClick={() => setLinked([...linked, chosen.id])}
              >
                <Link2 />
                {linked.includes(chosen.id) ? "Επιβεβαιώθηκε" : "Ίδια ηχογράφηση"}
              </Button>
              <Button
                variant="outline"
                size="sm"
                onClick={() => {
                  setRejected([...rejected, chosen.id]);
                  const next = rows.find((t) => t.id !== chosen.id);
                  if (next) setChosen(next);
                }}
              >
                Διαφορετική
              </Button>
              <Button variant="ghost" size="sm" onClick={() => p.play(chosen)}>
                <Play /> Ακρόαση
              </Button>
            </div>
            {linked.includes(chosen.id) && (
              <Button variant="link" size="sm" onClick={() => setLinked(linked.filter((id) => id !== chosen.id))}>
                <RotateCcw /> Αναίρεση σύνδεσης
              </Button>
            )}
            <Button
              variant="ghost"
              size="sm"
              onClick={() => {
                p.select(chosen);
                p.go("canonical");
              }}
            >
              Δες τα στοιχεία της ηχογράφησης <ArrowRight />
            </Button>
          </div>
        </section>
      </div>
    </div>
  );
}
function Canonical(p: StudioProps) {
  const [track, setTrack] = useState(p.selected);
  const [source, setSource] = useState("Τοπικό αρχείο");
  const [saved, setSaved] = useState(false);
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-sm text-cm-muted">Ένα καθαρό όνομα, με τα στοιχεία κάθε πηγής δίπλα του.</p>
        <Button variant="outline" size="sm" onClick={() => p.go("unified")}>
          Έλεγχος συνδέσεων <ArrowRight />
        </Button>
      </div>
      <div className="grid gap-4 md:grid-cols-[220px_minmax(0,1fr)]">
        <aside className={panel}>
          {p.tracks.slice(0, 7).map((t) => (
            <button
              key={t.id}
              type="button"
              aria-pressed={t.id === track.id}
              onClick={() => {
                setTrack(t);
                setSaved(false);
              }}
              className={`block w-full border-b border-cm-border px-4 py-3 text-left focus-visible:outline-2 focus-visible:outline-cm-cyan ${t.id === track.id ? "bg-cm-contrast/8" : "hover:bg-cm-contrast/5"}`}
            >
              <span className="block text-ui font-medium">{t.title}</span>
              <span className={muted}>{t.artist}</span>
            </button>
          ))}
        </aside>
        <section className={panel}>
          <div className={head}>
            <h2 className="text-base font-medium">{track.title}</h2>
            <SmartChip tone={saved ? "chartreuse" : "amber"}>{saved ? "Επιβεβαιωμένα στοιχεία" : "Προς έλεγχο"}</SmartChip>
          </div>
          <div className="space-y-5 p-4">
            <div className="grid grid-cols-2 gap-4">
              <div>
                <p className={muted}>Καλλιτέχνης</p>
                <p className="mt-1 text-base">{track.artist}</p>
              </div>
              <div>
                <p className={muted}>Έκδοση</p>
                <p className="mt-1 text-base">
                  {track.title?.includes("Remix") ? "Remix · διατηρείται στον τίτλο" : "Αρχική έκδοση"}
                </p>
              </div>
            </div>
            <fieldset className="space-y-2">
              <legend className="mb-2 text-sm font-medium">Ποια στοιχεία κρατάς;</legend>
              {["Τοπικό αρχείο", "SoundCloud", "Spotify"].map((s, i) => (
                <label
                  key={s}
                  className={`flex cursor-pointer items-start gap-3 rounded-lg border p-3 ${source === s ? "border-cm-cyan/50 bg-cm-cyan/5" : "border-cm-border"}`}
                >
                  <input
                    className="mt-1 accent-cm-cyan"
                    type="radio"
                    name="canonical-source"
                    checked={source === s}
                    onChange={() => {
                      setSource(s);
                      setSaved(false);
                    }}
                  />
                  <span className="flex-1">
                    <span className="block text-xs text-cm-muted">{s}</span>
                    <span className="mt-1 block text-ui">
                      {i === 1 ? `${track.artist} — ` : ""}
                      {track.title}
                      {i === 1 ? " [Official Audio]" : ""}
                    </span>
                    <span className="block text-xs text-cm-muted">
                      {track.artist} · {fmt(track.duration ?? 0)}
                    </span>
                  </span>
                </label>
              ))}
            </fieldset>
            <div className="flex flex-wrap items-center gap-3">
              <Button variant="soft" size="sm" disabled={saved} onClick={() => setSaved(true)}>
                <Check />
                {saved ? "Αποθηκεύτηκε στο παράδειγμα" : "Επιβεβαίωσε στοιχεία"}
              </Button>
              <Button variant="ghost" size="sm" onClick={() => p.play(track)}>
                <Play /> Ακρόαση
              </Button>
            </div>
            <Note>Η επιλογή αλλάζει την παρουσίαση στον κατάλογο. Τα αρχικά ονόματα και τα αρχεία ήχου διατηρούνται.</Note>
          </div>
        </section>
      </div>
    </div>
  );
}
function Provenance(p: StudioProps) {
  const [tab, setTab] = useState("Όλες οι θέσεις");
  const [accepted, setAccepted] = useState(false);
  const rows = p.tracks.filter((t) => t.bpm != null && t.bpm < 145);
  const addition = p.tracks.find((t) => !rows.includes(t));
  const conflict = rows.length > 3 ? 3 : -1;
  return (
    <div className="space-y-4">
      <div className="grid items-center gap-3 md:grid-cols-[1fr_auto_1fr]">
        <GlassPanel className="p-4">
          <p className={muted}>Αφετηρία · SoundCloud</p>
          <p className="mt-1 text-base font-medium">Dawn transitions</p>
          <p className="mt-1 text-xs text-cm-muted">{rows.length} θέσεις · αρχική σειρά</p>
        </GlassPanel>
        <GitBranch className="mx-auto size-5 text-cm-cyan" />
        <GlassPanel className="p-4">
          <p className={muted}>Προορισμός · Spotify</p>
          <p className="mt-1 text-base font-medium">Dawn transitions · final</p>
          <p className="mt-1 text-xs text-cm-muted">
            {rows.length + Number(!!addition)} θέσεις · {addition ? "μία μεταγενέστερη προσθήκη" : "ίδια σειρά"}
          </p>
        </GlassPanel>
      </div>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap gap-2">
          <SmartChip tone="chartreuse">{rows.length - Number(conflict >= 0)} ίδιες ηχογραφήσεις</SmartChip>
          <SmartChip tone="amber">{conflict >= 0 ? "1 θέση για έλεγχο" : "Καμία θέση για έλεγχο"}</SmartChip>
          <SmartChip>{addition ? "1 νέα προσθήκη" : "Καμία νέα προσθήκη"}</SmartChip>
        </div>
        <Button variant="soft" size="sm" onClick={() => setAccepted(!accepted)}>
          {accepted ? <RotateCcw /> : <Check />}
          {accepted ? "Αναίρεσε αποδοχή" : "Αποδέξου τη μεταφορά"}
        </Button>
      </div>
      <section className={panel}>
        <div className={head}>
          <Tabs items={["Όλες οι θέσεις", "Διαφορές"]} value={tab} onChange={setTab} />
          <span className={muted}>{accepted ? "Αποδεκτή μεταφορά · παράδειγμα" : "Πρόταση · απαιτεί έλεγχο"}</span>
        </div>
        <div className="grid grid-cols-[36px_1fr_1fr] gap-3 border-b border-cm-border px-4 py-2 text-xs text-cm-muted">
          <span>#</span>
          <span>SoundCloud · αρχική</span>
          <span>Spotify · προορισμός</span>
        </div>
        {rows
          .filter((_, i) => tab !== "Διαφορές" || i === conflict)
          .map((t) => {
            const i = rows.indexOf(t);
            return (
              <div key={t.id} className="grid grid-cols-[36px_1fr_1fr] items-center gap-3 border-b border-cm-border px-4 py-3">
                <span className="text-xs text-cm-faint">{i + 1}</span>
                <div>
                  <p className="text-ui font-medium">{t.title}</p>
                  <p className={muted}>{t.artist}</p>
                </div>
                <div>
                  <p className="text-ui">{i === conflict ? `${t.title} (Live)` : t.title}</p>
                  <span className={`text-xs ${i === conflict ? "text-cm-amber" : "text-cm-muted"}`}>
                    {i === conflict ? "Διαφορετική έκδοση · σύγκρινε" : "Ίδια ηχογράφηση"}
                  </span>
                  {i === conflict && (
                    <Button
                      size="xs"
                      variant="ghost"
                      className="ml-2"
                      onClick={() => {
                        p.select(t);
                        p.go("unified");
                      }}
                    >
                      Σύγκρινε <ArrowRight />
                    </Button>
                  )}
                </div>
              </div>
            );
          })}
        {addition && (
          <div className="grid grid-cols-[36px_1fr_1fr] items-center gap-3 px-4 py-3">
            <span className="text-xs text-cm-faint">{rows.length + 1}</span>
            <span className={muted}>—</span>
            <button
              type="button"
              className="rounded text-left focus-visible:outline-2 focus-visible:outline-cm-cyan"
              onClick={() => {
                p.select(addition);
                p.go("tag");
              }}
            >
              <span className="block text-ui">{addition.title}</span>
              <span className="text-xs text-cm-cyan">Μεταγενέστερη προσθήκη</span>
            </button>
          </div>
        )}
      </section>
      <Note>
        Η κοινή ονομασία δεν αρκεί για μεταφορά. Ελέγχεις σειρά, ηχογράφηση και έκδοση· η αποδοχή του παραδείγματος δεν συγχωνεύει
        συλλογές.
      </Note>
    </div>
  );
}
function Recovery(p: StudioProps) {
  const [filter, setFilter] = useState("Προς απόκτηση");
  const [marked, setMarked] = useState<number[]>([]);
  const [skipped, setSkipped] = useState<number[]>([]);
  const candidates = p.tracks.slice(5, 12);
  const priority = (t: Track) => 4 - (candidates.findIndex((candidate) => candidate.id === t.id) % 3);
  const rows = candidates
    .filter((t) =>
      filter === "Αποκτήθηκαν"
        ? marked.includes(t.id)
        : filter === "Παραλείφθηκαν"
          ? skipped.includes(t.id)
          : !marked.includes(t.id) && !skipped.includes(t.id),
    )
    .sort((a, b) => priority(b) - priority(a));
  return (
    <div className="space-y-4">
      <div className="grid grid-cols-3 gap-3">
        <Stat
          label="Προς απόκτηση"
          value={candidates.length - marked.length - skipped.length}
          detail="Προτεραιότητα από τις συλλογές"
          onClick={() => setFilter("Προς απόκτηση")}
        />
        <Stat
          label="Αποκτήθηκαν"
          value={marked.length}
          detail="Στο δοκιμαστικό παράδειγμα"
          onClick={() => setFilter("Αποκτήθηκαν")}
        />
        <Stat
          label="Παραλείφθηκαν"
          value={skipped.length}
          detail="Μπορείς να τις επαναφέρεις"
          onClick={() => setFilter("Παραλείφθηκαν")}
        />
      </div>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <Tabs items={["Προς απόκτηση", "Αποκτήθηκαν", "Παραλείφθηκαν"]} value={filter} onChange={setFilter} />
        <span className={muted}>Πρώτα όσα εμφανίζονται σε περισσότερες συλλογές</span>
      </div>
      <section className={panel}>
        {rows.map((t, i) => (
          <div key={t.id} className="flex flex-wrap items-center gap-3 border-b border-cm-border p-4">
            <Disc3 className="size-5 text-cm-faint" />
            <div className="min-w-0 flex-1">
              <p className="text-ui font-medium">
                {t.artist} · {t.title}
              </p>
              <p className={muted}>
                SoundCloud · σε {priority(t)} συλλογές ·{" "}
                {marked.includes(t.id)
                  ? "Αποκτήθηκε στο παράδειγμα"
                  : candidates.indexOf(t) === 1
                    ? "Τοπικός δίσκος αποσυνδεδεμένος"
                    : "Χωρίς αποδεκτή τοπική σύνδεση"}
              </p>
            </div>
            {filter === "Προς απόκτηση" ? (
              <div className="flex gap-2">
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => {
                    p.select(t);
                    p.go("unified");
                  }}
                >
                  Έλεγξε σύνδεση
                </Button>
                <Button variant="soft" size="sm" onClick={() => setMarked([...marked, t.id])}>
                  Αποκτήθηκε
                </Button>
                <Button variant="ghost" size="sm" onClick={() => setSkipped([...skipped, t.id])}>
                  Παράλειψη
                </Button>
              </div>
            ) : (
              <Button
                variant="outline"
                size="sm"
                onClick={() => {
                  setMarked(marked.filter((id) => id !== t.id));
                  setSkipped(skipped.filter((id) => id !== t.id));
                }}
              >
                Επανάφερε στην ουρά
              </Button>
            )}
          </div>
        ))}
        {!rows.length && (
          <div className="p-8 text-center">
            <ShieldCheck className="mx-auto mb-3 size-8 text-cm-chartreuse" />
            <p className="text-base">Η ουρά είναι καθαρή</p>
            <p className="mt-1 text-sm text-cm-muted">Δεν υπάρχουν κομμάτια σε αυτή την κατάσταση.</p>
            <Button className="mt-4" size="sm" variant="outline" onClick={() => setFilter("Προς απόκτηση")}>
              Δες όσα περιμένουν
            </Button>
          </div>
        )}
      </section>
      <GlassPanel className="flex items-start gap-3 p-4">
        <ShieldCheck className="mt-0.5 size-5 shrink-0 text-cm-cyan" />
        <div>
          <p className="text-sm font-medium">Μόνο στην πηγή δεν σημαίνει χαλασμένο αρχείο</p>
          <Note>
            Η ουρά παρακολουθεί τι θέλεις να βρεις. Για αποσυνδεδεμένο δίσκο, σύνδεσέ τον πριν συμπεράνεις ότι λείπει το αρχείο.
          </Note>
        </div>
      </GlassPanel>
    </div>
  );
}
function Continue(p: StudioProps) {
  const [added, setAdded] = useState<number[]>([]);
  const resume = Math.min(Math.max(0, p.time), p.current.duration ?? 0);
  const recent = [p.current, ...p.tracks.filter((t) => t.id !== p.current.id)].slice(0, 6);
  return (
    <div className="mx-auto max-w-3xl space-y-4">
      <GlassPanel className="p-5">
        <div className="flex flex-wrap items-center gap-4">
          <Artwork seed={p.current.id} size={64} className="size-16 shrink-0 rounded-lg" />
          <div className="min-w-0 flex-1">
            <p className={muted}>Τελευταία ακρόαση · {fmt(resume)}</p>
            <h2 className="mt-1 text-base font-medium">{p.current.title}</h2>
            <p className="text-sm text-cm-muted">
              {p.current.artist} · {p.current.bpm ?? "—"} BPM · {p.current.key_text ?? "—"}
            </p>
          </div>
          <Button variant="soft" onClick={() => p.play(p.current, resume)}>
            <Play /> Συνέχισε από {fmt(resume)}
          </Button>
        </div>
        <div className="mt-4 h-1.5 overflow-hidden rounded-full surface-field">
          <div
            className="h-full rounded-full bg-cm-cyan"
            style={{ width: `${Math.min(100, (resume / (p.current.duration || 400)) * 100)}%` }}
          />
        </div>
      </GlassPanel>
      <section className={panel}>
        <div className={head}>
          <h2 className="text-sm font-medium">Πρόσφατα στην ακρόαση</h2>
          <Button size="xs" variant="ghost" onClick={() => p.go("history")}>
            Όλο το ιστορικό <ArrowRight />
          </Button>
        </div>
        {recent.map((t, i) => (
          <div key={t.id} className="flex items-center gap-3 border-b border-cm-border px-4 py-3">
            <Button variant="ghost" size="icon-sm" aria-label={`Ακρόαση ${t.title}`} onClick={() => p.play(t)}>
              <Play />
            </Button>
            <Artwork seed={t.id} size={36} className="size-9 shrink-0 rounded-md" />
            <button
              type="button"
              onClick={() => {
                p.select(t);
                p.go("tag");
              }}
              className="flex-1 rounded text-left focus-visible:outline-2 focus-visible:outline-cm-cyan"
            >
              <span className="block text-ui font-medium">{t.title}</span>
              <span className={muted}>
                {t.artist} · {i ? `πριν από ${i * 12} λεπτά` : "μόλις τώρα"}
              </span>
            </button>
            <Button
              variant="outline"
              size="sm"
              disabled={added.includes(t.id) || p.setTracks.some((item) => item.id === t.id)}
              onClick={() => {
                p.add(t);
                setAdded([...added, t.id]);
              }}
            >
              {added.includes(t.id) || p.setTracks.some((item) => item.id === t.id) ? <Check /> : <Plus />}
              {added.includes(t.id) || p.setTracks.some((item) => item.id === t.id) ? "Προστέθηκε" : "Στο set"}
            </Button>
          </div>
        ))}
      </section>
      <Note>Η θέση συνέχειας είναι ενδεικτική στο Design Lab. Όλες οι ακροάσεις χρησιμοποιούν τα κομμάτια του δείγματος.</Note>
    </div>
  );
}
/** «Πού το έχω» (app: pages/WherePlaces.tsx): one row per track, a mark per place. The marks here are illustrative. */
function Where(p: StudioProps) {
  const places = ["Αρχείο", "Spotify", "SoundCloud"];
  const mark = (i: number, column: number) => ((i + column) % 3 === 0 ? <Check className="size-4" /> : (i * 7 + column) % 5 === 0 ? "?" : "");
  return (
    <div className={panel}>
      <div className="grid grid-cols-[minmax(0,1fr)_repeat(3,96px)] border-b border-cm-border px-4 py-2 micro-caption text-cm-faint">
        <span />
        {places.map((place) => <span key={place}>{place}</span>)}
      </div>
      {p.tracks.slice(0, 12).map((t, i) => (
        <div key={t.id} className="grid grid-cols-[minmax(0,1fr)_repeat(3,96px)] items-center border-b border-cm-border px-4 py-1.5 last:border-b-0">
          <span className="min-w-0 truncate text-sm">{t.artist} · {t.title}</span>
          {places.map((place, column) => <span key={place} className="text-cm-amber">{mark(i, column)}</span>)}
        </div>
      ))}
      <Note>Τα σημάδια είναι ενδεικτικά στο Design Lab.</Note>
    </div>
  );
}
/** «Ζωντανές λίστες» (app: pages/LiveLists.tsx): the table of a service's lists. Names and numbers are illustrative. */
function Live() {
  const lists: [string, number, number, number][] = [["Όλα από το YouTube", 64, 41, 5], ["Likes", 40, 28, 3], ["Πρωινό set", 24, 13, 2]];
  const columns = "grid grid-cols-[minmax(0,1fr)_repeat(4,96px)] px-4";
  return (
    <div className={panel}>
      <div className={`${columns} border-b border-cm-border py-2 micro-caption text-cm-faint`}>
        <span />
        {["Κομμάτια", "Έχω αρχείο", "Ίσως", "Δεν βρέθηκε"].map((label) => <span key={label} className="text-right">{label}</span>)}
      </div>
      {lists.map(([name, total, have, maybe]) => (
        <div key={name} className={`${columns} border-b border-cm-border py-2.5 text-ui last:border-b-0`}>
          <span className="min-w-0 truncate">{name}</span>
          {[total, have, maybe, total - have - maybe].map((n, i) => <span key={i} className="text-right tabular-nums">{n}</span>)}
        </div>
      ))}
      <Note>Οι λίστες και οι αριθμοί είναι ενδεικτικοί στο Design Lab.</Note>
    </div>
  );
}
export default function Collection(props: StudioProps) {
  switch (props.screen) {
    case "live":
      return <Live />;
    case "where":
      return <Where {...props} />;
    case "artists":
      return <Artists {...props} />;
    case "history":
      return <History {...props} />;
    case "collections":
      return <Collections {...props} />;
    case "unified":
      return <Unified {...props} />;
    case "canonical":
      return <Canonical {...props} />;
    case "provenance":
      return <Provenance {...props} />;
    case "recovery":
      return <Recovery {...props} />;
    case "continue":
      return <Continue {...props} />;
    default:
      return <Status {...props} />;
  }
}
