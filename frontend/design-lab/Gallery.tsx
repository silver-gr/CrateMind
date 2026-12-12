import { useState } from "react";
import { ViewHead } from "@/components/library/ViewHead";
import { ChoiceSwitch } from "@/components/ui/ChoiceSwitch";
import { RoleFilter, StatusFilter } from "@/components/TasteFilters";
import { TipWithKey } from "@/components/ui/KeyboardHint";
import { GlassPanel } from "@/components/ui/GlassPanel";
import { KeyCodePill } from "@/components/ui/KeyBadge";
import { SectionHeader } from "@/components/ui/SectionHeader";
import { StatusBadge } from "@/components/ui/StatusBadge";
import { Headphones } from "@/lib/icons";
import { ROW_SIZE_OPTIONS, TABLE_ROW_PX } from "@/lib/tableLook";
import { tracks } from "./fixtures";
import { Player } from "./Player";
import { Table } from "./Table";

const colors = ["bg", "bg-2", "panel", "panel-2", "border", "text", "muted", "faint", "cyan", "blue", "violet", "chartreuse", "amber", "rose"];
const sample = [tracks[1], tracks[2], { ...tracks[7], missing: true }, tracks[15]];

export function Gallery() {
  const [selected, select] = useState(3);
  const [state, change] = useState("rows");
  const [deckState, setDeckState] = useState("loaded");
  const [draft, onApply] = useState("status:testing,weapon role:bridge");
  return <main className="min-h-0 flex-1 overflow-y-auto pb-5">
    <ViewHead title="Στοιχεία και καταστάσεις" subtitle="Αρχεία και MiniPlayer · Δείγματα με τα χρώματα του ενεργού θέματος" />
    <div className="grid grid-cols-1 gap-4 px-6">
      <GlassPanel className="p-4">
        <SectionHeader right={<div className="flex items-center gap-3 text-xs text-cm-muted">
          <span className="title-display">Αρχεία</span> IBM Plex Sans <span className="font-mono">145 BPM</span>
        </div>}>index.css · Χρώματα και γραμματοσειρές</SectionHeader>
        <div className="grid grid-cols-7 gap-x-3 gap-y-2 min-[1400px]:flex min-[1400px]:[&>*]:flex-1">{colors.map(color => {
          const token = "--cm-" + color;
          return <div key={token} title={getComputedStyle(document.documentElement).getPropertyValue(token)}>
            <div className="mb-1 h-6 rounded-md border border-cm-border" style={{ backgroundColor: "var(" + token + ")" }} />
            <code className="block whitespace-nowrap text-2xs text-cm-muted">{token}</code>
          </div>;
        })}</div>
      </GlassPanel>
      <div className="flex flex-wrap items-center gap-3">
        <span className="micro-label">StatusBadge</span>
        {["approved", "testing", "weapon", "unknown", "retired", "avoid"].map(status =>
          <StatusBadge key={status} status={status} solid quietUnknown={false} />)}
        <span className="micro-label">KeyPill</span>
        <KeyCodePill keyText="8A" /><KeyCodePill keyText="9A" match /><KeyCodePill keyText="4B" uncertain />
        <span className="cm-tip px-3 py-1.5 text-xs shadow-cm-tip"><TipWithKey shortcut="Διάστημα">Αναπαραγωγή / παύση</TipWithKey></span>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <span className="micro-label">ChoicePill</span>
        <StatusFilter draft={draft} onApply={onApply} />
        <RoleFilter draft={draft} onApply={onApply} />
      </div>
      <div>
        <SectionHeader right={<ChoiceSwitch ariaLabel="Κατάσταση λίστας" size="xs" options={[
          { value: "rows", label: "Γραμμές" }, { value: "loading", label: "Φόρτωση" }, { value: "none", label: "Χωρίς αποτέλεσμα" },
        ]} value={state} onChange={change} />}>
          TrackTable · Επιλογή, ιστορικό, αρχείο που λείπει, κενές τιμές
        </SectionHeader>
        <div className={state === "loading" ? "h-[464px]" : state === "none" ? "h-72" : "h-[212px]"}>
          <Table density="compact" tracks={state === "rows" ? sample : []} loading={state === "loading"}
            onClearSearch={() => change("rows")} selectedId={selected} onSelect={select} playedIds={new Set([2])} matchKey="8A" />
        </div>
        <p className="mt-1 text-xs text-cm-muted">{ROW_SIZE_OPTIONS.map(o => o.label + " " + TABLE_ROW_PX[o.value] + " px").join("  ·  ")}</p>
      </div>
      <div>
        <SectionHeader right={<ChoiceSwitch ariaLabel="Κατάσταση MiniPlayer" size="xs" options={[
          { value: "loaded", label: "Αναπαραγωγή και παύση" }, { value: "idle", label: "Άδειο deck" },
        ]} value={deckState} onChange={setDeckState} />}>
          MiniPlayer · Στατικά δείγματα με Artwork, SpectralOverview και CueMarkers
        </SectionHeader>
        {deckState === "idle" ? <div className="cm-dock-fill flex h-36 items-center justify-center gap-2 border-t border-cm-border bg-cm-bg-2 text-sm text-cm-faint">
          <Headphones className="size-5" />Διάλεξε κομμάτι για ακρόαση.
        </div> : <>
          <Player track={tracks[2]} time={152} layout="dense" playing />
          <Player track={tracks[3]} time={384} layout="dense" playing={false} />
        </>}
      </div>
      <GlassPanel className="space-y-1 p-4 text-ui text-cm-muted">
        <h2 className="font-semibold text-cm-text">Τι λείπει από τα υπάρχοντα στοιχεία</h2>
        <p>Το TrackTable δεν δέχεται ξεχωριστή ένδειξη «παίζει τώρα» ή μεγέθη στηλών και γραμμών ως props. Εδώ οι ρυθμίσεις μένουν στη μνήμη.</p>
        <p>Η σύνθετη αναζήτηση ανήκει στη σελίδα των Αρχείων. Εδώ η αναζήτηση καλύπτει μόνο τα πεδία των δειγμάτων.</p>
        <p>Η κάθετη μπάρα δείχνει τις διαθέσιμες ομαδοποιήσεις και τα πάνελ του δείγματος. Στο set απουσιάζουν η μίξη, η εξαγωγή και οι αλλαγές σειράς.</p>
        <p>Το MiniPlayer και το DeckRatingStrip χρειάζονται ενεργό deck. Η προσομοίωση συνδυάζει τα οπτικά τους στοιχεία χωρίς ήχο, αλλαγές βαθμολογίας ή εγγραφή cues.</p>
      </GlassPanel>
    </div>
  </main>;
}
