import { useState, type ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { KeyBadge } from "@/components/ui/KeyBadge";
import { Artwork } from "@/components/ui/Artwork";
import { KeyWheel } from "@/components/ui/KeyWheel";
import { ChoiceSwitch } from "@/components/ui/ChoiceSwitch";
import { ArrowRight, Play, Plus, CheckCircle2, Headphones, GitBranch, TriangleAlert, RotateCcw } from "@/lib/icons";
import { CAMELOT_TO_MUSICAL, neighbors as nearby, camelotCode, toCamelot } from "@/lib/camelot";
import type { Track } from "@/lib/types";
import type { StudioProps } from "../studio";

const css = `
.discovery {container-type:inline-size;display:grid;gap:20px;font-size:13px;color:var(--cm-text)}
.discovery .d-panel{container-type:inline-size;border:1px solid var(--cm-border);background:var(--cm-panel);border-radius:14px;padding:18px;min-width:0}
.discovery .d-split{display:grid;grid-template-columns:minmax(0,1.55fr) minmax(250px,1fr);gap:20px;align-items:start}
.discovery .d-triple{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:12px}
.discovery .d-top{display:flex;align-items:center;justify-content:space-between;gap:12px;flex-wrap:wrap}
.discovery .d-stack{display:grid;gap:14px}.discovery h2{font-size:16px;font-weight:600;line-height:24px}.discovery h3{font-size:13px;font-weight:600}
.discovery .d-muted{color:var(--cm-muted);font-size:12px;line-height:1.55}.discovery .d-label{font-size:11px;color:var(--cm-faint)}
.discovery .d-pill{display:inline-flex;align-items:center;gap:5px;border:1px solid var(--cm-border);border-radius:6px;padding:3px 7px;font-size:11px;color:var(--cm-muted)}
.discovery .d-callout{padding:12px 14px;border:1px solid color-mix(in oklch,var(--cm-cyan) 25%,transparent);border-radius:10px;background:color-mix(in oklch,var(--cm-cyan) 5%,transparent)}
.discovery .d-row{display:flex;align-items:center;gap:10px;padding:10px 0;border-block-end:1px solid var(--cm-border);min-width:0}.discovery .d-row:last-child{border:0}
.discovery .d-track-row{display:grid;grid-template-columns:28px 32px minmax(0,1fr) 28px;gap:8px}.discovery .d-track-meta{display:flex;align-items:center;gap:8px;flex-wrap:wrap;margin-block-start:4px}
@container (max-width:360px){.discovery .d-track-row{grid-template-columns:28px minmax(0,1fr) 28px}.discovery .d-track-art{display:none}}
.discovery .d-name{flex:1;min-width:0}.discovery .d-name strong{display:block;font-weight:500;overflow-wrap:anywhere}.discovery .d-num{font-variant-numeric:tabular-nums}
.discovery .d-choice{padding:8px 11px;border:1px solid var(--cm-border);border-radius:8px;background:var(--cm-bg-2);text-align:start;font-size:12px;cursor:pointer}
.discovery .d-choice[aria-pressed=true]{border-color:var(--cm-cyan);background:color-mix(in oklch,var(--cm-contrast) 8%,var(--cm-panel));color:var(--cm-cyan)}
.discovery button:focus-visible{outline:2px solid var(--cm-cyan);outline-offset:3px}.discovery .d-choice:hover{background:color-mix(in oklch,var(--cm-contrast) 6%,var(--cm-panel))}
.discovery .d-tabs{display:flex;gap:6px;flex-wrap:wrap}.discovery .d-note{font-size:11px;color:var(--cm-muted);min-height:16px}
.discovery .d-stat{padding:14px 16px;border-inline-start:2px solid var(--cm-border)}.discovery .d-stat b{font-size:28px;display:block;font-weight:500;line-height:1.35}
.discovery .d-heat{display:grid;grid-template-columns:38px repeat(5,minmax(0,1fr));gap:6px;align-items:center}.discovery .d-cell{height:45px;border:1px solid var(--cm-border);border-radius:7px;cursor:pointer;font-size:12px;background:var(--cm-bg-2)}
.discovery .d-cell[aria-pressed=true]{outline:2px solid var(--cm-cyan);outline-offset:1px}.discovery .d-cell:hover{filter:brightness(1.15)}
.discovery .d-empty{padding:26px 8px;color:var(--cm-muted);text-align:center}.discovery .d-bars{display:flex;align-items:end;gap:8px;min-height:150px;padding-block-start:12px}
.discovery .d-bar{display:flex;flex:1;flex-direction:column;justify-content:end;align-items:center;gap:8px;min-width:0;background:transparent;border:0;cursor:pointer;color:var(--cm-muted)}
.discovery .d-bar i{display:block;width:100%;border-radius:5px 5px 0 0;background:var(--cm-cyan);opacity:.65}.discovery .d-bar:hover i{opacity:1}
@container (max-width:760px){.discovery .d-split{grid-template-columns:minmax(0,1fr)}.discovery .d-triple{grid-template-columns:repeat(3,minmax(0,1fr))}.discovery .d-panel{padding:14px}}
@container (max-width:440px){.discovery .d-triple{grid-template-columns:minmax(0,1fr)}.discovery .d-heat{gap:3px;grid-template-columns:26px repeat(5,minmax(0,1fr))}.discovery .d-cell{height:36px}}
`;

function Panel({ title, hint, children, action }: { title: string; hint?: string; children: ReactNode; action?: ReactNode }) {
  return (
    <section className="d-panel">
      <div className="d-top mb-4">
        <div>
          <h2>{title}</h2>
          {hint && <p className="d-muted mt-1">{hint}</p>}
        </div>
        {action}
      </div>
      {children}
    </section>
  );
}
function Tabs({ items, value, onChange }: { items: string[]; value: string; onChange: (v: string) => void }) {
  return (
    <ChoiceSwitch
      value={value}
      onChange={onChange}
      ariaLabel="Επιλογή προβολής"
      options={items.map((item) => ({ value: item, label: item }))}
    />
  );
}
function Rows({ tracks, p, note }: { tracks: Track[]; p: StudioProps; note?: (t: Track) => string }) {
  return (
    <div>
      {tracks.length ? (
        tracks.map((t) => (
          <div
            className="d-row d-track-row"
            key={t.id}
            style={p.selected.id === t.id ? { borderInlineStart: "2px solid var(--cm-cyan)", paddingInlineStart: 8 } : undefined}
          >
            <Button size="icon-sm" variant="ghost" onClick={() => p.play(t)} aria-label={`Ακρόαση ${t.title}`}>
              <Play className="size-4" />
            </Button>
            <Artwork seed={t.id} size={32} className="d-track-art size-8 shrink-0 rounded-md" />
            <button className="d-name text-start hover:text-cm-cyan" onClick={() => p.select(t)}>
              <strong>{t.title}</strong>
              <span className="d-muted">
                {t.artist}
                {note ? ` · ${note(t)}` : ""}
                {p.selected.id === t.id ? " · επιλεγμένο" : ""}
              </span>
              <span className="d-track-meta">
                <span className="d-label d-num">{t.bpm ?? "—"} BPM</span>
                <KeyBadge keyText={t.key_text} />
              </span>
            </button>
            <Button size="icon-sm" variant="ghost" onClick={() => p.add(t)} aria-label={`Προσθήκη ${t.title} στο set`}>
              <Plus className="size-4" />
            </Button>
          </div>
        ))
      ) : (
        <div className="d-empty">Δεν υπάρχουν κομμάτια σε αυτή την επιλογή. Δοκίμασε άλλη περιοχή.</div>
      )}
    </div>
  );
}
function Stats({ values }: { values: [string | number, string][] }) {
  return (
    <div className="d-triple">
      {values.map(([value, label]) => (
        <div className="d-stat" key={label}>
          <b className="d-num">{value}</b>
          <span className="d-muted">{label}</span>
        </div>
      ))}
    </div>
  );
}
function Energy({ p }: { p: StudioProps }) {
  const [picked, setPicked] = useState<[number, number] | null>(null);
  const rated = p.tracks.filter((t) => t.energy != null && t.darkness != null);
  const shown = picked
    ? rated.filter((t) => Math.ceil(t.energy! / 2) === picked[0] && Math.ceil(t.darkness! / 2) === picked[1])
    : rated;
  return (
    <>
      <div className="d-top">
        <p className="d-muted">Βρες το επόμενο χρώμα του set σου. Επίλεξε μια περιοχή για ακρόαση.</p>
        <Button
          variant="soft"
          size="sm"
          disabled={p.tracks.length === rated.length}
          onClick={() => {
            const next = p.tracks.find((t) => t.energy == null || t.darkness == null);
            if (next) p.select(next);
            p.go("tag");
          }}
        >
          Χαρακτηρισμός {p.tracks.length - rated.length} κομματιών <ArrowRight />
        </Button>
      </div>
      <div className="d-split">
        <Panel
          title="Ενέργεια × σκοτεινότητα"
          hint={`${rated.length} χαρακτηρισμένα · κάθε κελί δείχνει πόσα κομμάτια ταιριάζουν`}
        >
          <div className="d-heat">
            <span />
            {["1–2", "3–4", "5–6", "7–8", "9–10"].map((x) => (
              <span className="d-label text-center" key={x}>
                {x}
              </span>
            ))}
            {[5, 4, 3, 2, 1].map((e) => (
              <div key={e} style={{ display: "contents" }}>
                <span className="d-label">
                  {e * 2 - 1}–{e * 2}
                </span>
                {[1, 2, 3, 4, 5].map((d) => {
                  const n = rated.filter((t) => Math.ceil(t.energy! / 2) === e && Math.ceil(t.darkness! / 2) === d).length;
                  return (
                    <button
                      key={d}
                      className="d-cell"
                      aria-label={`Ενέργεια ${e * 2 - 1}–${e * 2}, σκοτεινότητα ${d * 2 - 1}–${d * 2}: ${n} κομμάτια`}
                      aria-pressed={picked?.[0] === e && picked?.[1] === d}
                      onClick={() => setPicked([e, d])}
                      style={{
                        background: n
                          ? `color-mix(in oklch,var(--cm-${e > 3 ? "chartreuse" : "cyan"}) ${12 + n * 12}%,var(--cm-panel))`
                          : undefined,
                      }}
                    >
                      {n || "·"}
                    </button>
                  );
                })}
              </div>
            ))}
          </div>
          <div className="d-top mt-3">
            <span className="d-label">↑ Ενέργεια</span>
            <span className="d-label">Σκοτεινότητα →</span>
          </div>
          <div className="d-callout mt-5">
            <h3>Τι χρειάζεται η συλλογή σου;</h3>
            <p className="d-muted mt-1">Τα κενά αποκτούν νόημα δίπλα σε όσα παίζεις.</p>
            <Button variant="link" size="sm" onClick={() => p.go("gaps")}>
              Δες τις περιοχές με μικρή κάλυψη <ArrowRight />
            </Button>
          </div>
        </Panel>
        <Panel
          title={
            picked
              ? `Ενέργεια ${picked[0] * 2 - 1}–${picked[0] * 2} · σκοτεινότητα ${picked[1] * 2 - 1}–${picked[1] * 2}`
              : "Κομμάτια στον χάρτη"
          }
          hint={`${shown.length} κομμάτια · ακρόαση ή προσθήκη στο set`}
          action={
            picked && (
              <Button variant="ghost" size="xs" onClick={() => setPicked(null)}>
                Όλα
              </Button>
            )
          }
        >
          <Rows tracks={shown.slice(0, 5)} p={p} />
          <Button
            variant="outline"
            size="sm"
            className="mt-4"
            onClick={() =>
              p.browse(
                picked
                  ? `energy:${picked[0] * 2 - 1}-${picked[0] * 2} darkness:${picked[1] * 2 - 1}-${picked[1] * 2}`
                  : "energy:1-10",
              )
            }
          >
            Προβολή στη συλλογή <ArrowRight />
          </Button>
        </Panel>
      </div>
    </>
  );
}
function Harmony({ p }: { p: StudioProps }) {
  const [key, setKey] = useState("8A");
  const [near, setNear] = useState(false);
  const count = Object.fromEntries(
    [...new Set(p.tracks.map((t) => t.key_text).filter(Boolean))].map((k) => [
      k!,
      p.tracks.filter((t) => t.key_text === k).length,
    ]),
  );
  const neighbors = [key, ...nearby(toCamelot(key)!).map(camelotCode)];
  const matches = p.tracks.filter((t) => (near ? neighbors.includes(t.key_text ?? "") : t.key_text === key));
  return (
    <>
      <p className="d-muted">Από το key στην επόμενη μετάβαση. Άκου τα γειτονικά κομμάτια πριν τα βάλεις στο set.</p>
      <div className="d-split">
        <Panel title="Ο αρμονικός σου χάρτης" hint="Ο εξωτερικός κύκλος δείχνει major, ο εσωτερικός minor.">
          <div className="flex justify-center">
            <KeyWheel counts={count} selected={key} onSelect={setKey} size={320} />
          </div>
          <div className="d-top mt-3">
            <span className="d-pill">Συνεχές περίγραμμα · επιλογή</span>
            <span className="d-pill">Διακεκομμένο · γειτονικό</span>
          </div>
        </Panel>
        <div className="d-stack">
          <Panel
            title={`${key} · ${CAMELOT_TO_MUSICAL[key]}`}
            hint={`${count[key] ?? 0} ${(count[key] ?? 0) === 1 ? "κομμάτι" : "κομμάτια"} στο ίδιο key`}
          >
            <div className="d-top">
              <label className="flex gap-2 items-center text-xs">
                <input type="checkbox" checked={near} onChange={(e) => setNear(e.target.checked)} />
                Μαζί με αρμονικά γειτονικά
              </label>
              <span className="d-pill">
                {matches.length} {matches.length === 1 ? "διαθέσιμο" : "διαθέσιμα"}
              </span>
            </div>
            <div className="d-tabs mt-4">
              {neighbors.map((k) => (
                <button className="d-choice" key={k} aria-pressed={k === key} onClick={() => setKey(k)}>
                  {k} <span className="d-label">· {count[k] ?? 0}</span>
                </button>
              ))}
            </div>
            <Rows p={p} tracks={matches.slice(0, 5)} />
            <Button
              className="mt-4"
              variant="soft"
              size="sm"
              onClick={() => p.browse("id:" + matches.map((t) => t.id).join(","))}
            >
              Προβολή στη συλλογή ({matches.length}) <ArrowRight />
            </Button>
          </Panel>
          <div className="d-callout d-muted">
            Το key είναι αφετηρία. Η φράση, τα BPM και η ακρόαση κρίνουν τη μετάβαση.{" "}
            <button className="text-cm-cyan underline" onClick={() => p.go("phrases")}>
              Βρες σημεία μίξης →
            </button>
          </div>
        </div>
      </div>
    </>
  );
}
function Gaps({ p }: { p: StudioProps }) {
  const [band, setBand] = useState("145–149");
  const [mode, setMode] = useState("Ενέργεια");
  const [pickedRow, setPickedRow] = useState<number | null>(null);
  const rowLabels = mode === "Ενέργεια" ? ["3–4", "5–6", "7–8", "9–10"] : ["7A", "8A", "9A", "10A"];
  const rowMatches = (t: Track, row: number) =>
    mode === "Ενέργεια" ? t.energy != null && t.energy >= 3 + row * 2 && t.energy <= 4 + row * 2 : t.key_text === `${row + 7}A`;
  const low = Number(band.slice(0, 3));
  const scoped = p.tracks.filter(
    (t) => t.bpm != null && t.bpm >= low && t.bpm < low + 5 && (pickedRow == null || rowMatches(t, pickedRow)),
  );
  return (
    <>
      <div className="d-top">
        <p className="d-muted">Πού χρειάζεσαι περισσότερες επιλογές; Κάλυψη της συλλογής, όχι λίστα αγορών.</p>
        <Tabs
          items={["Ενέργεια", "Key"]}
          value={mode}
          onChange={(value) => {
            setMode(value);
            setPickedRow(null);
          }}
        />
      </div>
      <div className="d-split">
        <Panel
          title={mode === "Ενέργεια" ? "Κάλυψη ανά ταχύτητα και ενέργεια" : "Κάλυψη ανά ταχύτητα και key"}
          hint="Επίλεξε κελί για ακριβή περιοχή ή κεφαλίδα για όλα τα κομμάτια στα BPM της."
        >
          <div className="d-heat">
            <span />
            {["135–139", "140–144", "145–149", "150–154", "155–159"].map((b) => (
              <button
                key={b}
                className="d-choice text-center"
                onClick={() => {
                  setBand(b);
                  setPickedRow(null);
                }}
                aria-pressed={band === b && pickedRow == null}
              >
                {b}
              </button>
            ))}
            {[0, 1, 2, 3].map((row) => (
              <div key={row} style={{ display: "contents" }}>
                <span className="d-label">{rowLabels[row]}</span>
                {[135, 140, 145, 150, 155].map((b) => {
                  const n = p.tracks.filter((t) => t.bpm && t.bpm >= b && t.bpm < b + 5 && rowMatches(t, row)).length;
                  return (
                    <button
                      key={b}
                      className="d-cell"
                      aria-pressed={low === b && pickedRow === row}
                      aria-label={`${b} έως ${b + 4} BPM, ${mode} ${rowLabels[row]}, ${n} κομμάτια`}
                      onClick={() => {
                        setBand(`${b}–${b + 4}`);
                        setPickedRow(row);
                      }}
                      style={{
                        background: n ? `color-mix(in oklch,var(--cm-cyan) ${15 + n * 12}%,var(--cm-panel))` : undefined,
                        borderStyle: n ? "solid" : "dashed",
                        color: n ? "var(--cm-text)" : "var(--cm-amber)",
                      }}
                    >
                      {n || "κενό"}
                    </button>
                  );
                })}
              </div>
            ))}
          </div>
          <p className="d-muted mt-5">
            Ένα κενό δεν είναι απαραίτητα πρόβλημα. Προτεραιότητα έχουν οι περιοχές που χρειάζεσαι στα set σου.
          </p>
        </Panel>
        <Panel
          title={`${band} BPM${pickedRow == null ? "" : ` · ${mode === "Ενέργεια" ? "ενέργεια " : ""}${rowLabels[pickedRow]}`}`}
          hint={`${scoped.length} ${scoped.length === 1 ? "διαθέσιμο κομμάτι" : "διαθέσιμα κομμάτια"}`}
        >
          <Rows p={p} tracks={scoped.slice(0, 4)} />
          <Button size="sm" variant="soft" className="mt-4" onClick={() => p.browse("id:" + scoped.map((t) => t.id).join(","))}>
            Εξερεύνηση περιοχής <ArrowRight />
          </Button>
          <Button size="sm" variant="ghost" className="mt-2" onClick={() => p.go("sets")}>
            Έλεγξε τι λείπει από το set
          </Button>
        </Panel>
      </div>
    </>
  );
}
const tagGroups = [
  { name: "Υποείδος", tags: ["prog-psy", "forest", "goa", "full-on", "twilight", "darkpsy"] },
  { name: "Κατάσταση", tags: ["approved", "weapon", "testing"] },
  { name: "Ρόλος στο set", tags: ["bridge", "opener", "closer", "reset"] },
];
const tagLabel: Record<string, string> = {
  approved: "εγκεκριμένο",
  weapon: "BANGER",
  testing: "δοκιμή",
  bridge: "γέφυρα",
  opener: "άνοιγμα",
  closer: "κλείσιμο",
  reset: "reset",
};
function Tagged({ p }: { p: StudioProps }) {
  const [tags, setTags] = useState<string[]>([]);
  const [all, setAll] = useState(true);
  const has = (t: Track, tag: string) => [t.psy_substyle, t.personal_status, t.set_role].includes(tag);
  const matches = p.tracks.filter(
    (t) => !tags.length || (all ? tags.every((tag) => has(t, tag)) : tags.some((tag) => has(t, tag))),
  );
  return (
    <>
      <p className="d-muted">Φτιάξε συνδυασμούς από όσα ήδη ξέρεις για τη μουσική σου.</p>
      <div className="d-split">
        <Panel title="Ετικέτες με περιεχόμενο" hint="Το μέγεθος μένει σταθερό. Ο αριθμός δείχνει τα κομμάτια.">
          {tagGroups.map((g) => (
            <div key={g.name} className="mb-6 last:mb-0">
              <h3 className="mb-3">{g.name}</h3>
              <div className="d-tabs">
                {g.tags.map((tag) => (
                  <button
                    key={tag}
                    className="d-choice"
                    aria-pressed={tags.includes(tag)}
                    onClick={() => setTags((old) => (old.includes(tag) ? old.filter((x) => x !== tag) : [...old, tag]))}
                  >
                    {tagLabel[tag] ?? tag} <span className="d-label ms-2">{p.tracks.filter((t) => has(t, tag)).length}</span>
                  </button>
                ))}
              </div>
            </div>
          ))}
        </Panel>
        <Panel
          title={tags.length ? tags.map((t) => tagLabel[t] ?? t).join(all ? " + " : " ή ") : "Δοκίμασε έναν συνδυασμό"}
          hint={`${matches.length} κομμάτια`}
        >
          <Tabs
            items={["Όλες οι ετικέτες", "Οποιαδήποτε"]}
            value={all ? "Όλες οι ετικέτες" : "Οποιαδήποτε"}
            onChange={(v) => setAll(v === "Όλες οι ετικέτες")}
          />
          <Rows p={p} tracks={matches.slice(0, 5)} />
          <Button className="mt-4" variant="soft" size="sm" onClick={() => p.browse("id:" + matches.map((t) => t.id).join(","))}>
            Προβολή στη συλλογή ({matches.length}) <ArrowRight />
          </Button>
          <div className="d-top mt-4">
            <Button variant="soft" size="sm" onClick={() => p.browse("id:" + matches.map((t) => t.id).join(","))}>
              Άνοιγμα στη συλλογή <ArrowRight />
            </Button>
            <Button variant="ghost" size="sm" onClick={() => setTags([])}>
              Καθαρισμός
            </Button>
          </div>
        </Panel>
      </div>
    </>
  );
}
function Phrases({ p }: { p: StudioProps }) {
  const [filter, setFilter] = useState("Μεγάλα breaks");
  const [chosen, setChosen] = useState(p.tracks[0]);
  const [region, setRegion] = useState("Break");
  const regions = [
    { name: "Είσοδος", at: 0.09, width: 18 },
    { name: "Χτίσιμο", at: 0.27, width: 25 },
    { name: "Break", at: 0.43, width: 14 },
    { name: "Drop", at: 0.56, width: 29 },
    { name: "Έξοδος", at: 0.9, width: 14 },
  ];
  const seconds = Math.round((chosen.duration ?? 430) * (regions.find((r) => r.name === region)?.at ?? 0.43));
  return (
    <>
      <div className="d-top">
        <p className="d-muted">Άκου το σημείο που σε ενδιαφέρει, χωρίς να ψάχνεις σε όλο το κομμάτι.</p>
        <Tabs
          items={["Μεγάλα breaks", "Καθαρή είσοδος", "Καθαρή έξοδος"]}
          value={filter}
          onChange={(value) => {
            setFilter(value);
            const first = p.tracks[value === "Καθαρή έξοδος" ? 3 : value === "Καθαρή είσοδος" ? 1 : 0];
            if (first) setChosen(first);
            setRegion(value === "Καθαρή έξοδος" ? "Έξοδος" : value === "Καθαρή είσοδος" ? "Είσοδος" : "Break");
          }}
        />
      </div>
      <div className="d-split">
        <Panel title="Δομή κομματιών" hint="Ενδεικτικές περιοχές φράσεων του Design Lab.">
          {p.tracks
            .slice(
              filter === "Καθαρή έξοδος" ? 3 : filter === "Καθαρή είσοδος" ? 1 : 0,
              filter === "Καθαρή έξοδος" ? 8 : filter === "Καθαρή είσοδος" ? 6 : 5,
            )
            .map((t) => (
              <button
                key={t.id}
                className="d-choice w-full mb-3"
                aria-pressed={chosen.id === t.id}
                onClick={() => {
                  setChosen(t);
                  setRegion(filter === "Καθαρή έξοδος" ? "Έξοδος" : filter === "Καθαρή είσοδος" ? "Είσοδος" : "Break");
                }}
              >
                <span className="d-top mb-2">
                  <strong className="font-medium">
                    {t.artist} · {t.title}
                  </strong>
                  <KeyBadge keyText={t.key_text} />
                </span>
                <span className="flex gap-1 h-5" aria-hidden>
                  {regions.map((r, i) => (
                    <span
                      key={r.name}
                      style={{
                        width: `${r.width}%`,
                        background: `var(--cm-${["cyan", "blue", "violet", "chartreuse", "cyan"][i]})`,
                        opacity: 0.35 + (t.id % 3) * 0.1,
                      }}
                      className="rounded-sm"
                    />
                  ))}
                </span>
              </button>
            ))}
        </Panel>
        <Panel title={chosen.title ?? ""} hint={`${chosen.artist} · ${chosen.bpm} BPM · ${chosen.key_text}`}>
          <div className="d-tabs">
            {regions.map((r) => (
              <button key={r.name} className="d-choice" aria-pressed={region === r.name} onClick={() => setRegion(r.name)}>
                {r.name}
              </button>
            ))}
          </div>
          <div className="py-7">
            <span className="d-label">Επιλεγμένη περιοχή</span>
            <div className="text-3xl font-mono mt-1">
              {Math.floor(seconds / 60)}:{String(seconds % 60).padStart(2, "0")}{" "}
              <span className="text-base text-cm-muted">· {region}</span>
            </div>
            <p className="d-muted mt-2">
              {region === "Break"
                ? "Χώρος για αλλαγή ατμόσφαιρας ή προετοιμασία της επόμενης μίξης."
                : "Έλεγξε με ακρόαση αν η φράση αφήνει χώρο για το επόμενο κομμάτι."}
            </p>
          </div>
          <Button
            variant="soft"
            onClick={() => {
              p.play(chosen, seconds);
            }}
          >
            <Headphones />
            Ακρόαση από εδώ
          </Button>
          <div className="d-top mt-5">
            <Button variant="outline" size="sm" onClick={() => p.add(chosen)}>
              <Plus />
              Στο set
            </Button>
            <Button
              variant="ghost"
              size="sm"
              onClick={() => {
                p.select(chosen);
                p.go("prep");
              }}
            >
              Έλεγχος beatgrid <ArrowRight />
            </Button>
          </div>
        </Panel>
      </div>
    </>
  );
}
const families = [
  { name: "Φωτεινές τροχιές", note: "Μελωδικά · ανοιχτά · σταθερό χτίσιμο", tone: "cyan", styles: ["goa", "prog-psy"] },
  { name: "Νυχτερινή οργανικότητα", note: "Βαθιά · πυκνά · δασώδη", tone: "violet", styles: ["forest", "darkpsy"] },
  {
    name: "Κεντρική σκηνή",
    note: "Δυναμικά · καθαρά drops · κορύφωση",
    tone: "chartreuse",
    styles: ["psytrance", "full-on", "twilight"],
  },
];
function Families({ p }: { p: StudioProps }) {
  const [family, setFamily] = useState(0);
  const [renaming, setRenaming] = useState(false);
  const [names, setNames] = useState(families.map((f) => f.name));
  const selected = families[family];
  const members = p.tracks.filter((t) => selected.styles.includes(t.psy_substyle ?? ""));
  return (
    <>
      <div className="d-top">
        <p className="d-muted">Ομάδες με συγγενικό ήχο. Ξεκίνα από την αίσθηση και άκου τις λεπτομέρειες.</p>
        <span className="d-pill">
          <GitBranch className="size-3" />3 ενδεικτικές οικογένειες
        </span>
      </div>
      <div className="d-triple">
        {families.map((f, i) => {
          const ts = p.tracks.filter((t) => f.styles.includes(t.psy_substyle ?? ""));
          return (
            <button
              className="d-panel text-start"
              style={{ borderColor: family === i ? "var(--cm-cyan)" : undefined }}
              aria-pressed={family === i}
              onClick={() => {
                setFamily(i);
                setRenaming(false);
              }}
              key={f.name}
            >
              <div className="flex items-center gap-3 mb-4">
                <span
                  className="grid size-10 place-items-center rounded-xl"
                  style={{ color: `var(--cm-${f.tone})`, background: `color-mix(in oklch,var(--cm-${f.tone}) 10%,transparent)` }}
                >
                  <GitBranch className="size-5" />
                </span>
                <span className="text-2xl d-num">{ts.length}</span>
              </div>
              <h2>{names[i]}</h2>
              <p className="d-muted mt-1">{f.note}</p>
              <div className="flex h-1.5 gap-1 mt-5" aria-hidden>
                {ts.map((t) => (
                  <span
                    key={t.id}
                    className="flex-1 rounded-full"
                    style={{ background: `var(--cm-${f.tone})`, opacity: (t.energy ?? 5) / 10 }}
                  />
                ))}
              </div>
              <p className="d-label mt-2">{f.styles.join(" · ")}</p>
            </button>
          );
        })}
      </div>
      <Panel
        title={names[family]}
        hint="Ομάδα για εξερεύνηση, όχι ταμπέλα είδους."
        action={
          <Button variant="ghost" size="sm" onClick={() => setRenaming(!renaming)}>
            {renaming ? "Έτοιμο" : "Δικό σου όνομα"}
          </Button>
        }
      >
        {renaming && (
          <label className="block mb-4 d-muted">
            Όνομα οικογένειας
            <input
              className="mt-1 block w-full rounded-md border border-cm-border bg-cm-well p-2 text-sm text-cm-text"
              value={names[family]}
              onChange={(e) => setNames((old) => old.map((name, i) => (i === family ? e.target.value : name)))}
            />
          </label>
        )}
        <Rows p={p} tracks={members.slice(0, 4)} />
        <Button variant="soft" size="sm" className="mt-4" onClick={() => p.browse("id:" + members.map((t) => t.id).join(","))}>
          Εξερεύνηση οικογένειας <ArrowRight />
        </Button>
      </Panel>
    </>
  );
}
function DjStats({ p }: { p: StudioProps }) {
  const [scope, setScope] = useState("Όλη η συλλογή");
  const tracks = scope === "Τρέχον set" ? p.setTracks : p.tracks;
  const plays = tracks.reduce((n, t) => n + t.play_count, 0);
  const heard = tracks.filter((t) => t.play_count > 0);
  const top = [...heard].sort((a, b) => b.play_count - a.play_count).slice(0, 5);
  const buckets = Array.from({ length: 7 }, (_, count) =>
    tracks.filter((t) => (count === 6 ? t.play_count >= 6 : t.play_count === count)),
  );
  const max = Math.max(1, ...buckets.map((bucket) => bucket.length));
  return (
    <>
      <div className="d-top">
        <p className="d-muted">Από τους μετρητές ακρόασης των κομματιών του Design Lab.</p>
        <Tabs items={["Όλη η συλλογή", "Τρέχον set"]} value={scope} onChange={setScope} />
      </div>
      <Stats
        values={[
          [plays, "καταγεγραμμένες ακροάσεις"],
          [heard.length, "κομμάτια που ακούστηκαν"],
          [tracks.length - heard.length, "κομμάτια που δεν παίχτηκαν"],
        ]}
      />
      <div className="d-split">
        <Panel title="Πόσο ακούγεται η συλλογή σου;" hint="Κομμάτια ανά αριθμό ακροάσεων · επίλεξε μια ομάδα για να τα δεις.">
          <div className="d-bars">
            {buckets.map((bucket, count) => (
              <button
                key={count}
                className="d-bar"
                disabled={!bucket.length}
                onClick={() => p.browse("id:" + bucket.map((t) => t.id).join(","))}
                aria-label={`${count === 6 ? "6 ή περισσότερες" : count} ακροάσεις, ${bucket.length} κομμάτια`}
              >
                <span className="d-label">{bucket.length}</span>
                <i style={{ height: `${Math.max(3, (bucket.length / max) * 110)}px`, opacity: bucket.length ? 0.65 : 0.15 }} />
                <span className="d-label">{count === 6 ? "6+" : count}</span>
              </button>
            ))}
          </div>
          <p className="d-label mt-2 text-center">Αριθμός ακροάσεων ανά κομμάτι</p>
          <div className="d-callout mt-6">
            <h3>Βγες λίγο από το γνώριμο</h3>
            <p className="d-muted mt-1">Ξαναβρες εγκεκριμένα κομμάτια που έμειναν εκτός rotation.</p>
            <Button size="sm" variant="link" onClick={() => p.browse("status:approved not_recent:90")}>
              Ξεχασμένα αγαπημένα <ArrowRight />
            </Button>
          </div>
        </Panel>
        <Panel title="Στο repeat" hint="Η συχνότητα δεν είναι βαθμολογία ποιότητας.">
          <Rows tracks={top} p={p} note={(t) => `${t.play_count} ακροάσεις`} />
          <Button
            variant="outline"
            size="sm"
            className="mt-4"
            onClick={() =>
              p.browse(
                "id:" +
                  tracks
                    .filter((t) => t.personal_status === "approved" && t.play_count === 0)
                    .map((t) => t.id)
                    .join(","),
              )
            }
          >
            Εγκεκριμένα που δεν παίχτηκαν <ArrowRight />
          </Button>
        </Panel>
      </div>
    </>
  );
}
function Names({ p }: { p: StudioProps }) {
  const [tab, setTab] = useState("Ερωτήσεις");
  const [answers, setAnswers] = useState<Record<number, string>>({});
  const questions = p.tracks.slice(0, 3);
  const unresolved = questions.filter((t) => !answers[t.id]);
  return (
    <>
      <div className="d-top">
        <p className="d-muted">Καθαρά ονόματα στον κατάλογο. Τα αρχεία και τα tags τους μένουν όπως είναι.</p>
        <span className="d-pill">
          <CheckCircle2 className="size-3 text-cm-cyan" />
          {Object.keys(answers).length} απαντημένες
        </span>
      </div>
      <Tabs items={["Ερωτήσεις", "Οι απαντήσεις σου", "Πριν / μετά"]} value={tab} onChange={setTab} />
      {tab === "Ερωτήσεις" ? (
        <div className="d-split">
          <Panel
            title={unresolved.length ? "Πώς θέλεις να φαίνεται ο τίτλος;" : "Οι ερωτήσεις ολοκληρώθηκαν"}
            hint={`${unresolved.length} εκκρεμούν · οι απαντήσεις αλλάζουν μόνο το παράδειγμα`}
          >
            {unresolved[0] ? (
              <>
                <div className="rounded-xl bg-cm-bg-2 p-4 mb-5">
                  <p className="d-label mb-2">Ενδεικτικό αρχικό όνομα</p>
                  <p className="font-mono text-sm break-words">
                    {unresolved[0].artist} - {unresolved[0].title} [DEMO].flac
                  </p>
                </div>
                <p className="d-muted mb-4">Το κείμενο σε αγκύλες είναι σημείωση έκδοσης. Πώς θέλεις να φαίνεται ο τίτλος;</p>
                <div className="d-stack">
                  {[unresolved[0].title ?? "", `${unresolved[0].title} [DEMO]`].map((answer, i) => (
                    <button
                      className="d-choice p-4"
                      key={answer}
                      onClick={() => setAnswers((old) => ({ ...old, [unresolved[0].id]: answer }))}
                    >
                      <span className="d-label">{i === 0 ? "Χωρίς σημείωση αρχείου" : "Διατήρηση σημείωσης"}</span>
                      <strong className="block text-sm mt-1 font-medium">{answer}</strong>
                    </button>
                  ))}
                </div>
                <Button
                  variant="ghost"
                  size="sm"
                  className="mt-4"
                  onClick={() => {
                    setAnswers((old) => ({ ...old, [unresolved[0].id]: "Παράλειψη" }));
                  }}
                >
                  Δεν είμαι σίγουρος · επόμενη
                </Button>
              </>
            ) : (
              <div className="d-empty">
                <CheckCircle2 className="mx-auto mb-3 size-8 text-cm-cyan" />
                Έτοιμο για αυτή τη δοκιμή.
                <Button variant="link" onClick={() => setTab("Οι απαντήσεις σου")}>
                  Δες τις απαντήσεις σου
                </Button>
              </div>
            )}
          </Panel>
          <Panel title="Η απόφαση μένει δική σου" hint="Λιγότερα πεδία, περισσότερα παραδείγματα.">
            <ol className="d-stack d-muted list-decimal ps-4">
              <li>Βλέπεις το αρχικό όνομα δίπλα στην πρόταση.</li>
              <li>Απαντάς μόνο όταν έχεις αρκετή πληροφορία.</li>
              <li>Κάθε απάντηση έχει αναίρεση.</li>
            </ol>
            <Button variant="outline" size="sm" className="mt-5" onClick={() => p.go("artists")}>
              Έλεγχος καλλιτεχνών <ArrowRight />
            </Button>
          </Panel>
        </div>
      ) : (
        <Panel
          title={tab === "Πριν / μετά" ? "Τι θα αλλάξει στην εμφάνιση" : "Οι απαντήσεις σου"}
          hint="Οι αλλαγές ισχύουν μόνο μέσα στο Design Lab."
        >
          {questions
            .filter((t) => tab === "Πριν / μετά" || answers[t.id])
            .map((t) => (
              <div className="d-row" key={t.id}>
                <div className="d-name">
                  <strong>
                    {t.artist} · {t.title}
                  </strong>
                  <p className="d-muted">
                    Αρχικό: {t.title} [DEMO] → {answers[t.id] ?? "Δεν έχει επιλεγεί"}
                  </p>
                </div>
                {answers[t.id] && (
                  <Button
                    variant="ghost"
                    size="sm"
                    onClick={() =>
                      setAnswers((old) => Object.fromEntries(Object.entries(old).filter(([id]) => Number(id) !== t.id)))
                    }
                  >
                    <RotateCcw />
                    Αναίρεση
                  </Button>
                )}
              </div>
            ))}
          {tab === "Οι απαντήσεις σου" && !Object.keys(answers).length && (
            <div className="d-empty">Δεν έχεις απαντήσει ακόμη. Οι ερωτήσεις σε περιμένουν.</div>
          )}
        </Panel>
      )}
    </>
  );
}
function Duplicates({ p }: { p: StudioProps }) {
  const [group, setGroup] = useState(0);
  const [keeper, setKeeper] = useState("Α");
  const [resolved, setResolved] = useState<number[]>([]);
  const [message, setMessage] = useState("");
  const track = p.tracks[[1, 4, 8][group]] ?? p.tracks[0];
  return (
    <>
      <div className="d-top">
        <p className="d-muted">Σύγκρινε πρώτα τον ήχο και μετά διάλεξε την εγγραφή του καταλόγου.</p>
        <span className="d-pill">{3 - resolved.length} ομάδες για έλεγχο</span>
      </div>
      <div className="d-split">
        <div className="d-stack">
          <Panel title="Πιθανά διπλότυπα" hint="Το ίδιο όνομα δεν αποδεικνύει ίδια ηχογράφηση.">
            {[1, 4, 8].map((index, i) => (
              <button
                key={index}
                className="d-choice mb-2 w-full"
                aria-pressed={group === i}
                onClick={() => {
                  setGroup(i);
                  setMessage("");
                }}
              >
                <span className="d-top">
                  <strong className="font-medium">{p.tracks[index]?.title}</strong>
                  <span className="d-label">{resolved.includes(i) ? "Ελέγχθηκε ✓" : "2 εγγραφές"}</span>
                </span>
                <span className="d-muted">
                  {p.tracks[index]?.artist} · {i === 1 ? "Παρόμοιος τίτλος" : "Ίδιο ακουστικό αποτύπωμα"}
                </span>
              </button>
            ))}
          </Panel>
          <div className="d-callout d-muted">Η επιλογή αφορά την εγγραφή του καταλόγου. Κανένα αρχείο ήχου δεν διαγράφεται.</div>
        </div>
        <Panel title={track.title ?? ""} hint="Ακρόαση Α / Β · ενδεικτικές εκδόσεις του ίδιου κομματιού">
          <div className="d-stack">
            {["Α", "Β"].map((copy, i) => (
              <div key={copy} className="rounded-xl border border-cm-border p-3">
                <div className="d-top">
                  <label className="flex items-center gap-2">
                    <input type="radio" name="discovery-keeper" checked={keeper === copy} onChange={() => setKeeper(copy)} />
                    <strong className="font-medium">Εγγραφή {copy}</strong>
                  </label>
                  <Button size="sm" variant="outline" onClick={() => p.play(track, i ? 31 : 30)}>
                    <Play />
                    Ακρόαση {copy}
                  </Button>
                </div>
                <p className="d-muted mt-3">
                  {i ? "MP3 · 320 kbps · χωρίς χαρακτηρισμό" : "FLAC · 24-bit · 4 cues · χαρακτηρισμένο"}
                </p>
                <p className="d-label mt-1 break-all">
                  /Demo/{i ? "Downloads" : "Library"}/{i ? track.file_name.replace(/\.[^.]+$/, ".mp3") : track.file_name}
                </p>
              </div>
            ))}
          </div>
          <div className="d-top mt-5">
            <Button
              variant="soft"
              size="sm"
              onClick={() => {
                setResolved((old) => [...new Set([...old, group])]);
                setMessage(`Επιλέχθηκε η εγγραφή ${keeper} στο παράδειγμα. Τα αρχεία μένουν ως έχουν.`);
              }}
            >
              Κράτησε την εγγραφή {keeper}
            </Button>
            <Button
              size="sm"
              variant="ghost"
              onClick={() => {
                setResolved((old) => [...new Set([...old, group])]);
                setMessage("Σημειώθηκαν ως διαφορετικές ηχογραφήσεις.");
              }}
            >
              Διαφορετική ηχογράφηση
            </Button>
          </div>
          <p role="status" className="d-note mt-3">
            {message}
          </p>
        </Panel>
      </div>
    </>
  );
}
function Replace({ p }: { p: StudioProps }) {
  const [ignored, setIgnored] = useState<number[]>([]);
  const [showIgnored, setShowIgnored] = useState(false);
  const [selected, setSelected] = useState(p.tracks[2]);
  const [message, setMessage] = useState("");
  const setIds = new Set(p.setTracks.map((t) => t.id));
  const candidates = p.tracks
    .filter((t) => [3, 7, 11, 15].includes(t.id))
    .sort((a, b) => Number(setIds.has(b.id)) - Number(setIds.has(a.id)));
  const rows = candidates.filter((t) => showIgnored || !ignored.includes(t.id));
  return (
    <>
      <div className="d-top">
        <p className="d-muted">Πρώτα όσα θα παίξεις. Οι ενδείξεις ποιότητας χρειάζονται επιβεβαίωση με ακρόαση.</p>
        <label className="flex gap-2 text-xs items-center">
          <input type="checkbox" checked={showIgnored} onChange={(e) => setShowIgnored(e.target.checked)} />
          Μαζί με όσα αγνόησα
        </label>
      </div>
      <Stats
        values={[
          [candidates.length - ignored.length, "για έλεγχο"],
          [candidates.filter((t) => !ignored.includes(t.id) && setIds.has(t.id)).length, "στο τρέχον set"],
          [ignored.length, "αγνοημένα"],
        ]}
      />
      <div className="d-split">
        <Panel title="Η ουρά ποιότητας" hint="Ενδεικτικές μετρήσεις · προτεραιότητα στα κομμάτια του set.">
          {rows.length === 0 && (
            <div className="d-empty">Η ουρά ελέγχου άδειασε. Ενεργοποίησε «Μαζί με όσα αγνόησα» για επαναφορά.</div>
          )}
          {rows.map((t) => (
            <button
              className="d-choice w-full mb-2"
              key={t.id}
              aria-pressed={selected.id === t.id}
              onClick={() => {
                setSelected(t);
                setMessage("");
              }}
            >
              <span className="d-top">
                <strong className="font-medium">{t.title}</strong>
                <span className="d-pill" style={{ color: "var(--cm-amber)" }}>
                  {ignored.includes(t.id) ? "Αγνοήθηκε" : setIds.has(t.id) ? "Στο τρέχον set" : "Για αργότερα"}
                </span>
              </span>
              <p className="d-muted mt-1">
                {t.artist} · {t.id === 7 || t.id === 15 ? "Πιθανή απώλεια υψηλών συχνοτήτων" : "Ενδείξεις clipping"}
              </p>
            </button>
          ))}
          <Button variant="outline" size="sm" className="mt-3" onClick={() => p.go("gig")}>
            Ετοιμότητα τρέχοντος set <ArrowRight />
          </Button>
        </Panel>
        <Panel title={selected.title ?? ""} hint={`${selected.artist} · ${selected.bpm} BPM`}>
          <div className="d-callout">
            <div className="flex gap-2 items-center text-cm-amber">
              <TriangleAlert className="size-4" />
              <h3>Ένδειξη, όχι τελική διάγνωση</h3>
            </div>
            <p className="d-muted mt-2">
              Άκου ειδικά τα δυνατά σημεία. Η μέτρηση από μόνη της δεν αποδεικνύει ότι χρειάζεσαι άλλο αρχείο.
            </p>
          </div>
          <Button variant="soft" className="mt-5" onClick={() => p.play(selected, 120)}>
            <Headphones />
            Ακρόαση στο δυνατό σημείο
          </Button>
          <div className="d-top mt-4">
            <Button
              variant="outline"
              size="sm"
              onClick={() => {
                p.select(selected);
                p.go("tag");
              }}
            >
              Αξιολόγηση <ArrowRight />
            </Button>
            <Button
              variant="ghost"
              size="sm"
              onClick={() => {
                setIgnored((old) => (old.includes(selected.id) ? old.filter((id) => id !== selected.id) : [...old, selected.id]));
                setMessage(
                  ignored.includes(selected.id)
                    ? "Επέστρεψε στην ουρά ελέγχου."
                    : "Αγνοήθηκε στο παράδειγμα. Μπορείς να το επαναφέρεις.",
                );
              }}
            >
              {ignored.includes(selected.id) ? "Επαναφορά" : "Αγνόησε την ένδειξη"}
            </Button>
          </div>
          <p role="status" className="d-note mt-4">
            {message}
          </p>
        </Panel>
      </div>
    </>
  );
}

export default function Discovery(p: StudioProps) {
  const screen = p.screen;
  return (
    <div className="discovery">
      <style>{css}</style>
      {screen === "energy" ? (
        <Energy p={p} />
      ) : screen === "key" ? (
        <Harmony p={p} />
      ) : screen === "gaps" ? (
        <Gaps p={p} />
      ) : screen === "tags" ? (
        <Tagged p={p} />
      ) : screen === "phrases" ? (
        <Phrases p={p} />
      ) : screen === "families" ? (
        <Families p={p} />
      ) : screen === "stats" ? (
        <DjStats p={p} />
      ) : screen === "names" ? (
        <Names p={p} />
      ) : screen === "duplicates" ? (
        <Duplicates p={p} />
      ) : (
        <Replace p={p} />
      )}
    </div>
  );
}
