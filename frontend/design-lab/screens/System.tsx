import { useState, type ReactNode } from "react";
import { Artwork } from "@/components/ui/Artwork";
import { Button } from "@/components/ui/button";
import { ChoiceSwitch } from "@/components/ui/ChoiceSwitch";
import { EmptyState } from "@/components/ui/EmptyState";
import { GlassPanel } from "@/components/ui/GlassPanel";
import { Kbd } from "@/components/ui/KeyboardHint";
import { SearchField } from "@/components/ui/SearchField";
import { Switch } from "@/components/ui/switch";
import { filterGlossary, glossaryFor } from "@/lib/glossary";
import {
  ArrowRight,
  BookOpen,
  CheckCircle2,
  Disc3,
  FolderOpen,
  HardDrive,
  Heart,
  HistoryIcon,
  Keyboard,
  Scan,
  ShieldCheck,
} from "@/lib/icons";
import { usePref } from "@/lib/prefs";
import { RELEASE_HISTORY } from "@/lib/releaseHistory";
import { matchSettingsSections, SETTINGS_SECTIONS, type SettingsSectionId } from "@/lib/settingsSections";
import { ROW_SIZE_OPTIONS } from "@/lib/tableLook";
import { useTheme } from "@/lib/theme";
import type { StudioProps } from "../studio";

const item =
  "flex w-full min-h-9 items-center rounded-lg px-3 py-2 text-left text-ui text-cm-muted hover:bg-cm-contrast/5 aria-pressed:bg-cm-cyan/12 aria-pressed:font-semibold aria-pressed:text-cm-cyan";
function Setting({ name, hint, children }: { name: string; hint: string; children: ReactNode }) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-3 py-4">
      <div className="min-w-52 flex-1">
        <h3 className="font-medium">{name}</h3>
        <p className="mt-1 text-ui text-cm-muted">{hint}</p>
      </div>
      {children}
    </div>
  );
}

function Settings(p: StudioProps) {
  const [query, search] = useState("");
  const [tab, change] = useState<SettingsSectionId>("appearance");
  const matches = matchSettingsSections(SETTINGS_SECTIONS, query);
  const showing = matches.find((s) => s.id === tab) ?? matches[0];
  const [theme, setTheme] = useTheme();
  const [row, setRow] = usePref("libraryRowSize");
  const [reduce, setReduce] = usePref("reduceMotion");
  const [start, setStart] = usePref("loadStartPoint");
  const [palette, setPalette] = usePref("waveformPalette");
  const [format, setFormat] = usePref("keyFormat");
  const [profile] = usePref("libraryProfile");
  const link = (screen: string, label: string) => (
    <Button size="sm" variant="outline" onClick={() => p.go(screen)}>
      {label}
      <ArrowRight />
    </Button>
  );
  const content: Record<SettingsSectionId, ReactNode> = {
    general: (
      <>
        <Setting name="Προφίλ χρήσης" hint={profile === "dj" ? "DJ" : "Μουσικοθεραπεία"}>
          {link("profile", "Αλλαγή")}
        </Setting>
        <Setting name="Μορφή key" hint="Στον πίνακα των Αρχείων.">
          <ChoiceSwitch
            value={format}
            onChange={setFormat}
            ariaLabel="Μορφή key"
            options={[
              { value: "camelot", label: "8A" },
              { value: "musical", label: "Am" },
              { value: "both", label: "8A · Am" },
            ]}
          />
        </Setting>
      </>
    ),
    appearance: (
      <>
        <Setting name="Θέμα" hint="Η επιλογή ισχύει σε όλες τις οθόνες του δείγματος.">
          <ChoiceSwitch
            value={theme}
            onChange={setTheme}
            ariaLabel="Θέμα"
            options={[
              { value: "dark", label: "Νύχτα" },
              { value: "light", label: "Ημέρα" },
            ]}
          />
        </Setting>
        <Setting name="Ύψος γραμμών" hint="Ρύθμισε πόσα κομμάτια βλέπεις στα Αρχεία.">
          <ChoiceSwitch size="xs" value={row} onChange={setRow} ariaLabel="Ύψος γραμμών" options={ROW_SIZE_OPTIONS} />
        </Setting>
        <Setting name="Χρώματα κυματομορφής" hint="Δες τη διαφορά στον player.">
          <ChoiceSwitch
            value={palette}
            onChange={setPalette}
            ariaLabel="Χρώματα κυματομορφής"
            options={[
              { value: "theme", label: "CrateMind" },
              { value: "frequency", label: "Συχνότητες" },
            ]}
          />
        </Setting>
        <Setting name="Μειωμένη κίνηση" hint="Περιορίζει την κίνηση των χειριστηρίων.">
          <Switch aria-label="Μειωμένη κίνηση" checked={reduce} onCheckedChange={setReduce} />
        </Setting>
        <Setting name="MilkDrop" hint="Διάλεξε ένα οπτικό εφέ και κράτησε τα αγαπημένα σου.">
          {link("visuals", "Οπτικά")}
        </Setting>
      </>
    ),
    decks: (
      <>
        <Setting name="Σημείο εκκίνησης" hint="Όταν φορτώνεις ένα track χωρίς να διαλέξεις σημείο.">
          <ChoiceSwitch
            value={start}
            onChange={setStart}
            ariaLabel="Έναρξη ακρόασης"
            options={[
              { value: "file", label: "Αρχή" },
              { value: "cue", label: "Πρώτο cue" },
            ]}
          />
        </Setting>
        <Setting name="Δύο decks" hint="Δες τις κυματομορφές και τους χρόνους δίπλα στον mixer.">
          {link("decks", "Δοκιμή")}
        </Setting>
        <Setting name="Cues" hint="Έλεγξε την αρχή του μέτρου και τα σημεία μίξης.">
          {link("prep", "Προετοιμασία")}
        </Setting>
      </>
    ),
    audio: (
      <>
        <Setting name="Ένταση ακρόασης" hint="Δοκίμασε τον mixer χωρίς έξοδο ήχου.">
          {link("decks", "Mixer")}
        </Setting>
        <Setting name="Εγγραφή" hint="Δοκίμασε τις ενδείξεις REC και τα σημάδια χρόνου.">
          {link("recording", "Δοκιμή REC")}
        </Setting>
      </>
    ),
    library: (
      <>
        <Setting name="Φάκελοι μουσικής" hint="Ένας εικονικός φάκελος με 20 κομμάτια.">
          {link("first-run", "Πρώτη σάρωση")}
        </Setting>
        <Setting name="Πηγές συλλογής" hint="Δες τι υπάρχει σε κάθε πηγή.">
          {link("collections", "Πηγές")}
        </Setting>
        <Setting name="Εισαγωγή λίστας" hint="Έλεγξε αντιστοιχίσεις πριν προσθέσεις κομμάτια.">
          {link("import", "M3U8")}
        </Setting>
      </>
    ),
    analysis: (
      <>
        <Setting name="BPM και key" hint="Βρες ποια κομμάτια δεν έχουν μετρήσεις.">
          {link("analysis", "Έλεγχος")}
        </Setting>
        <Setting name="Δομή και φράσεις" hint="Εντόπισε τα breaks και άκουσε από το σημείο.">
          {link("phrases", "Δομή")}
        </Setting>
      </>
    ),
    metadata: (
      <>
        <Setting name="Καθαρά ονόματα" hint="Έλεγξε καλλιτέχνες και τίτλους με αμφιβολίες.">
          {link("names", "Ονόματα")}
        </Setting>
        <Setting name="Ετικέτες" hint="Δοκίμασε συνδυασμούς χαρακτηρισμών.">
          {link("tags", "Ετικέτες")}
        </Setting>
        <Setting name="Προέλευση" hint="Δες από πού προήλθε κάθε τιμή.">
          {link("provenance", "Προέλευση")}
        </Setting>
      </>
    ),
    system: (
      <>
        <Setting name="Αντίγραφα ασφαλείας" hint="Έλεγξε τι θα επανέλθει πριν αποφασίσεις.">
          {link("backups", "Αντίγραφα")}
        </Setting>
        <Setting name="Εξαγωγή" hint="Δες το περιεχόμενο σε M3U8, JSON ή CSV.">
          {link("export", "Προεπισκόπηση")}
        </Setting>
        <Setting name="Έκδοση και βοήθεια" hint="Πληροφορίες, αλλαγές και πρώτα βήματα.">
          {link("about", "Σχετικά")}
        </Setting>
      </>
    ),
  };
  return (
    <div className="mx-auto grid max-w-5xl grid-cols-[205px_minmax(0,1fr)] items-start gap-5">
      <div className="space-y-1">
        <SearchField
          type="search"
          aria-label="Ρύθμιση"
          placeholder="Βρες ρύθμιση"
          value={query}
          onChange={(e) => search(e.target.value)}
          wrapperClassName="mb-3"
        />
        {matches.map((s) => (
          <button key={s.id} className={item} aria-pressed={s.id === showing.id} onClick={() => change(s.id)}>
            {s.label}
          </button>
        ))}
      </div>
      {showing ? (
        <section>
          <h2 className="mb-3 text-lg font-semibold">{showing.label}</h2>
          <GlassPanel className="divide-y divide-cm-border px-5">{content[showing.id]}</GlassPanel>
          <p className="mt-3 text-xs text-cm-muted">Οι ρυθμίσεις του δείγματος ισχύουν μέχρι την επαναφόρτωση.</p>
        </section>
      ) : (
        <EmptyState
          title="Δεν βρέθηκε ενότητα"
          action={
            <Button variant="outline" onClick={() => search("")}>
              Όλες οι ενότητες
            </Button>
          }
        />
      )}
    </div>
  );
}

function Glossary() {
  const [query, search] = useState("");
  const [id, pick] = useState("energy");
  const all = glossaryFor(true);
  const terms = filterGlossary(all, query);
  const current = terms.find((t) => t.id === id) ?? terms[0];
  return (
    <div className="grid h-full grid-cols-[220px_minmax(0,1fr)] gap-5">
      <div className="flex min-h-0 flex-col gap-2">
        <SearchField
          value={query}
          onChange={(e) => search(e.target.value)}
          type="search"
          placeholder="π.χ. LUFS"
          aria-label="Αναζήτηση όρου"
        />
        <div className="min-h-0 overflow-y-auto overscroll-contain">
          {terms.map((t) => (
            <button key={t.id} className={item} aria-pressed={current.id === t.id} onClick={() => pick(t.id)}>
              {t.term}
            </button>
          ))}
        </div>
      </div>
      {current ? (
        <article key={current.id} className="max-w-prose overflow-y-auto overscroll-contain pr-3">
          <h2 className="text-xl font-semibold">{current.term}</h2>
          {[
            ["Τι σημαίνει", current.what],
            ["Τι ακούς ή βλέπεις", current.hear],
            ["Πώς το χρησιμοποιείς", current.act],
          ].map(([label, text]) => (
            <section key={label} className="mt-5">
              <h3 className="mb-1 font-semibold text-cm-cyan">{label}</h3>
              <p className="whitespace-pre-line leading-6 text-cm-muted">
                {text.split("`").map((part, i) =>
                  i % 2 ? (
                    <code key={i} className="text-cm-text">
                      {part}
                    </code>
                  ) : (
                    part
                  ),
                )}
              </p>
            </section>
          ))}
          <div className="mt-5 flex flex-wrap gap-2">
            {current.see?.map((ref) => (
              <Button
                key={ref}
                size="sm"
                variant="outline"
                onClick={() => {
                  search("");
                  pick(ref);
                }}
              >
                {all.find((t) => t.id === ref)?.term}
                <ArrowRight />
              </Button>
            ))}
          </div>
        </article>
      ) : (
        <EmptyState title="Δεν βρέθηκε όρος" action={<Button onClick={() => search("")}>Όλοι οι όροι</Button>} />
      )}
    </div>
  );
}

function Releases() {
  const [entry, change] = useState(RELEASE_HISTORY[0]);
  return (
    <div className="grid h-full grid-cols-[180px_minmax(0,1fr)] gap-5">
      <div className="overflow-y-auto overscroll-contain">
        {RELEASE_HISTORY.map((e) => (
          <button key={e.version} className={item} aria-pressed={entry === e} onClick={() => change(e)}>
            <span>
              v{e.version}
              <span className="block text-xs text-cm-faint">{e.date}</span>
            </span>
          </button>
        ))}
      </div>
      <article key={entry.version} className="@container/notes overflow-y-auto overscroll-contain pr-3">
        <h2 className="text-xl font-semibold text-balance">{entry.title}</h2>
        <p className="my-4 leading-6 text-cm-muted">{entry.summary}</p>
        <div className="grid gap-5 border-t border-cm-border pt-5 @min-[40rem]/notes:grid-cols-2">
          {entry.changes.map(({ title, icon: Icon, tone, body }) => (
            <section key={title} className="flex items-start gap-3">
              <span
                className={
                  "grid size-8 shrink-0 place-items-center rounded-lg bg-current/10 ring-1 ring-current/20 ring-inset " + tone
                }
              >
                <Icon className="size-4" />
              </span>
              <div>
                <h3 className="mb-1 font-semibold">{title}</h3>
                <p className="text-ui leading-5 text-cm-muted">{body}</p>
              </div>
            </section>
          ))}
        </div>
      </article>
    </div>
  );
}

function Profile(p: StudioProps) {
  const [profile, change] = usePref("libraryProfile");
  return (
    <section className="mx-auto max-w-3xl pt-10">
      <h2 className="title-display text-center text-2xl">Πώς θα χρησιμοποιήσεις το CrateMind;</h2>
      <div className="my-7 grid grid-cols-2 gap-4">
        {(
          [
            { id: "dj", name: "DJ", text: "Βρες συμβατά κομμάτια, ετοίμασε τα cues και χτίσε το set σου.", icon: Disc3 },
            {
              id: "therapy",
              name: "Μουσικοθεραπεία",
              text: "Δες τη διέγερση και τη διάθεση των κομματιών και οργάνωσε τις ετικέτες σου.",
              icon: Heart,
            },
          ] as const
        ).map((o) => (
          <button
            key={o.id}
            aria-pressed={profile === o.id}
            onClick={() => change(o.id)}
            className="space-y-3 rounded-xl border border-cm-border bg-cm-panel p-6 text-left aria-pressed:border-cm-cyan aria-pressed:bg-cm-cyan/10"
          >
            <o.icon className="size-8 text-cm-cyan" />
            <h3 className="text-base font-semibold">{o.name}</h3>
            <p className="text-sm leading-6 text-cm-muted">{o.text}</p>
          </button>
        ))}
      </div>
      <div className="flex items-center justify-between gap-4">
        <p className="text-ui text-cm-muted">Το δείγμα κρατά όλες τις οθόνες διαθέσιμες.</p>
        <Button onClick={() => p.go("first-run")}>
          Συνέχεια <ArrowRight />
        </Button>
      </div>
    </section>
  );
}

function Setup(p: StudioProps) {
  const [ready, finish] = useState(false);
  const analysis = p.screen === "analysis";
  const backup = p.screen === "backups";
  const missing = p.tracks.filter((t) => t.bpm == null || !t.key_text);
  const Icon = backup ? HardDrive : analysis ? Scan : FolderOpen;
  return (
    <section className="mx-auto max-w-2xl pt-6">
      <Icon className="mb-4 size-9 text-cm-cyan" />
      <h2 className="text-xl font-semibold">
        {backup ? "Πριν από την επαναφορά" : analysis ? "Ποια κομμάτια χρειάζονται ανάλυση;" : "Δοκίμασε τη σάρωση"}
      </h2>
      <p className="mt-2 mb-5 text-cm-muted">
        {backup
          ? "Σύγκρινε το αντίγραφο με την τωρινή συλλογή. Τα αρχεία ήχου μένουν στη θέση τους."
          : analysis
            ? "Μόνο τα κενά πεδία BPM και key θα συμπληρωθούν με τιμές δείγματος."
            : "Δες τι θα προστεθεί από τον εικονικό φάκελο. Δεν διαβάζονται αρχεία από τον δίσκο."}
      </p>
      <GlassPanel className="divide-y divide-cm-border px-5">
        {backup ? (
          <>
            <Setting name="Τωρινή συλλογή" hint="Πριν από την επαναφορά κρατιέται αντίγραφο.">
              {p.tracks.length} κομμάτια
            </Setting>
            <Setting name="Αντίγραφο · 12 Δεκεμβρίου" hint="Ενδεικτικά δεδομένα">
              18 κομμάτια
            </Setting>
          </>
        ) : analysis ? (
          <>
            {missing.map((t) => (
              <Setting key={t.id} name={t.title!} hint={t.artist!}>
                <Artwork seed={t.id} className="size-10" />
              </Setting>
            ))}
            {!missing.length && (
              <Setting name="Δεν υπάρχουν κενά" hint="Όλα τα κομμάτια του δείγματος έχουν BPM και key.">
                <CheckCircle2 className="size-5 text-cm-chartreuse" />
              </Setting>
            )}
          </>
        ) : (
          <>
            <Setting name="Μουσική / Δείγμα" hint="FLAC · Τοπική συλλογή">
              {p.tracks.length} κομμάτια
            </Setting>
            <Setting name="Πρώτη ακρόαση" hint="Ένα από τα κομμάτια του φακέλου.">
              <Button variant="outline" size="sm" onClick={() => p.play(p.tracks[0])}>
                {p.tracks[0].title}
              </Button>
            </Setting>
          </>
        )}
      </GlassPanel>
      <div className="mt-5 flex justify-end">
        {ready || (analysis && !missing.length) ? (
          <Button onClick={() => p.go(backup ? "settings" : "library")}>
            {backup ? "Στις ρυθμίσεις" : "Στα Αρχεία"} <ArrowRight />
          </Button>
        ) : (
          <Button
            onClick={() => {
              if (analysis) missing.forEach((t) => p.update({ ...t, bpm: t.bpm ?? 142, key_text: t.key_text ?? "6A" }));
              finish(true);
            }}
          >
            {backup ? "Δες τις διαφορές" : analysis ? "Ανάλυση δείγματος" : "Σάρωση δείγματος"}
          </Button>
        )}
      </div>
      {ready && (
        <p role="status" className="mt-4 text-ui text-cm-cyan">
          {backup
            ? "Το αντίγραφο δεν περιλαμβάνει τα δύο τελευταία κομμάτια. Η συλλογή δεν άλλαξε."
            : analysis
              ? "Οι τιμές ενημερώθηκαν μόνο στο δείγμα."
              : "Η σάρωση του δείγματος ολοκληρώθηκε. Τα κομμάτια είναι διαθέσιμα στα Αρχεία."}
        </p>
      )}
    </section>
  );
}

function Help(p: StudioProps) {
  if (p.screen === "shortcuts")
    return (
      <div className="mx-auto grid max-w-4xl grid-cols-2 items-start gap-5">
        {[
          [
            "Παντού",
            [
              ["Αναζήτηση οθόνης ή κομματιού", "⌘K / Ctrl+K"],
              ["Παύση ή αναπαραγωγή", "Space"],
              ["Συντομεύσεις", "?"],
              ["Κλείσιμο παραθύρου", "Esc"],
            ],
          ],
          [
            "Στα Αρχεία",
            [
              ["Αναζήτηση κομματιού", "/"],
              ["Επόμενο", "J / ↓"],
              ["Προηγούμενο", "K / ↑"],
              ["Ακρόαση επιλογής", "Enter"],
            ],
          ],
        ].map(([name, entries]) => (
          <section key={String(name)}>
            <h2 className="mb-2 font-semibold">{String(name)}</h2>
            <GlassPanel className="divide-y divide-cm-border">
              {(entries as string[][]).map(([label, key]) => (
                <div key={label} className="flex items-center justify-between gap-2 px-4 py-3 text-ui">
                  {label}
                  <Kbd>{key}</Kbd>
                </div>
              ))}
            </GlassPanel>
          </section>
        ))}
      </div>
    );
  const about = p.screen === "about";
  const steps = about
    ? ([
        ["guide", "Πρώτα βήματα", BookOpen],
        ["shortcuts", "Συντομεύσεις", Keyboard],
        ["changelog", "Ιστορικό εκδόσεων", HistoryIcon],
      ] as const)
    : ([
        ["profile", "Διάλεξε προφίλ χρήσης", Disc3],
        ["first-run", "Δες πώς προσθέτεις μουσική", FolderOpen],
        ["analysis", "Έλεγξε BPM και key", Scan],
        ["tag", "Βαθμολόγησε ένα κομμάτι", CheckCircle2],
        ["sets", "Χτίσε το πρώτο σου set", ShieldCheck],
      ] as const);
  return (
    <section className="mx-auto max-w-2xl pt-5">
      {about && <img alt="" className="mb-4 size-20 rounded-2xl" src="/icons/icon-192.png" />}
      <h2 className="title-display text-2xl">{about ? "CrateMind" : "Από τον πρώτο φάκελο στο πρώτο set"}</h2>
      <p className="mt-2 mb-6 leading-6 text-cm-muted">
        {about
          ? "Design Lab · " + RELEASE_HISTORY[0].version + " · GPL-3.0-only"
          : "Δοκίμασε τα βήματα με τα ίδια 20 κομμάτια. Μπορείς να ξεκινήσεις από όποιο θέλεις."}
      </p>
      <GlassPanel className="divide-y divide-cm-border overflow-hidden">
        {steps.map(([id, label, Icon], i) => (
          <button
            key={id}
            onClick={() => p.go(id)}
            className="flex w-full items-center gap-3 px-4 py-4 text-left hover:bg-cm-contrast/5"
          >
            {!about && <span className="font-mono text-xs text-cm-faint">0{i + 1}</span>}
            <Icon className="size-4 text-cm-cyan" />
            {label}
            <ArrowRight className="ml-auto size-4" />
          </button>
        ))}
      </GlassPanel>
    </section>
  );
}

export default function System(p: StudioProps) {
  switch (p.screen) {
    case "settings":
      return <Settings {...p} />;
    case "profile":
      return <Profile {...p} />;
    case "glossary":
      return <Glossary />;
    case "changelog":
      return <Releases />;
    case "analysis":
    case "backups":
    case "first-run":
      return <Setup {...p} />;
    default:
      return <Help {...p} />;
  }
}
