import { useEffect, useState } from "react";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { KeyboardHint } from "./ui/KeyboardHint";
import { cuePadKeysEnabled, queueShortcuts } from "../lib/tagKeys";

/** The rating, status and role sections of the /tag key table (listening and navigation are shown above). */
const TAGGING_SECTIONS = new Set(["Βαθμολογία", "Κατάσταση", "Ρόλος"]);

function typingInField(target: EventTarget | null): boolean {
  const el = target as HTMLElement | null;
  if (!el?.tagName) return false;
  return el.tagName === "INPUT" || el.tagName === "TEXTAREA" || el.tagName === "SELECT" || el.isContentEditable;
}

/** App-wide keyboard shortcuts sheet, toggled with ? (Shift + /) anywhere outside a text field. */
export default function ShortcutsDialog() {
  const [open, setOpen] = useState(false);

  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      if (e.key !== "?" || e.ctrlKey || e.metaKey || e.altKey || e.isComposing || typingInField(e.target)) return;
      e.preventDefault();
      setOpen((o) => !o);
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogContent data-instant className="sm:max-w-3xl">
        <DialogHeader>
          <DialogTitle>Συντομεύσεις πληκτρολογίου</DialogTitle>
          <DialogDescription>Άνοιγμα και κλείσιμο με ? (Shift + /).</DialogDescription>
        </DialogHeader>
        <div className="grid grid-cols-1 gap-x-8 gap-y-4 sm:grid-cols-3">
          <div>
            <p className="mb-2 micro-label text-cm-faint">Αναζήτηση & πλοήγηση</p>
            <KeyboardHint keys={["⌘", "K"]} label="Παλέτα εντολών" />
            <KeyboardHint keys={["⌘", ","]} label="Ρυθμίσεις" />
            <KeyboardHint keys={["⌘", "B"]} label="Μπάρα πλοήγησης: εμφάνιση / απόκρυψη" />
            <KeyboardHint keys={["⌘", "."]} label="Δεξί panel: απόκρυψη / εμφάνιση" />
            <KeyboardHint keys={["⌘", "\\"]} label="Αρχεία: ενεργό set δίπλα στον πίνακα" />
            <KeyboardHint keys={["⌘", "⇧", "O"]} label="Οπτικά σε όλο το παράθυρο" />
            <KeyboardHint keys={["←", "→"]} label="Οπτικά, MilkDrop: προηγούμενο / επόμενο preset" />
            <KeyboardHint keys={["F"]} label="Οπτικά, MilkDrop: το preset στα αγαπημένα ή εκτός" />
            <KeyboardHint keys={["J"]} label="Επόμενο track" />
            <KeyboardHint keys={["K"]} label="Προηγούμενο track" />
            <KeyboardHint keys={["Esc"]} label="Κλείσιμο διαλόγου" />
            <KeyboardHint keys={["?"]} label="Συντομεύσεις" />
          </div>
          <div>
            <p className="mb-2 micro-label text-cm-faint">Αναπαραγωγή</p>
            <KeyboardHint keys={["Space"]} label="Αναπαραγωγή / Παύση" />
            <KeyboardHint keys={["←", "→"]} label="Seek ∓5 δευτ." />
            <KeyboardHint keys={["Shift", "←/→"]} label="Seek ∓30 δευτ." />
            {/* The player's own cue keys (MiniPlayer's key handler); the digits jump to cues only in the DJ profile. */}
            {cuePadKeysEnabled() && <KeyboardHint keys={["1–8"]} label="Μετάβαση στο cue του pad" />}
            <KeyboardHint keys={["I"]} label="Νέο Entry στη θέση αναπαραγωγής" />
            <KeyboardHint keys={["O"]} label="Νέο Exit στη θέση αναπαραγωγής" />
            <KeyboardHint keys={["C"]} label="Νέο Cue στη θέση αναπαραγωγής" />
          </div>
          <div>
            <p className="mb-2 micro-label text-cm-faint">Χαρακτηρισμός tracks</p>
            {queueShortcuts().filter(group => TAGGING_SECTIONS.has(group.section)).flatMap(group => group.rows).map(row => (
              <KeyboardHint key={row.label} keys={row.keys} label={row.label} />
            ))}
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}
