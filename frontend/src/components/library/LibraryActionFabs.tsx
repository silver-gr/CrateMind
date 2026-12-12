import type { ReactNode } from "react";
import { cn } from "../../lib/cn";
import { Radio, Save, Scan, type AppIcon } from "../../lib/icons";
import { scanForNewMusic, useRunningJob } from "../../lib/jobRun";
import { BarIcon, useIconPlay } from "../layout/BarIcons";
import { NumberCount } from "../ui/NumberCount";
import { Tip } from "../ui/tooltip";

export const FAB = "pointer-events-auto flex h-10 shrink-0 cursor-pointer items-center justify-center rounded-full border shadow-cm-3 backdrop-blur-md transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-cm-cyan";
/** The side panel's floating buttons: 32 px (the owner, 2026-12-12: 40 px read too large in the narrow rail). */
export const FAB_SMALL = "h-8";
export const FAB_PLAIN = "border-cm-border-hi bg-cm-bg-2/85 text-cm-muted hover:text-cm-text aria-expanded:border-cm-cyan aria-expanded:bg-cm-cyan aria-expanded:text-black/85";

export function LibraryActionFab({ label, tip = label, icon, onClick, disabledReason, controls, children }: {
  label: string;
  tip?: string;
  icon: AppIcon;
  onClick: () => void;
  disabledReason?: string;
  controls?: string;
  children?: ReactNode;
}) {
  const glyph = useIconPlay();
  return (
    <Tip side="top" text={tip} off={disabledReason !== undefined}>
      <button type="button" aria-label={label} aria-controls={controls} disabled={disabledReason !== undefined} title={disabledReason}
        {...(disabledReason === undefined ? glyph.hover : undefined)}
        onClick={() => { glyph.play(); onClick(); }}
        className={cn(FAB, FAB_PLAIN, "relative w-10 disabled:pointer-events-auto disabled:cursor-not-allowed disabled:opacity-50")}>
        <BarIcon ref={glyph.icon} icon={icon} className="size-4" />
        {children}
      </button>
    </Tip>
  );
}

export function ScanMusicFab() {
  const job = useRunningJob();
  return (
    <LibraryActionFab label="Σάρωση για νέα μουσική" icon={Scan} onClick={() => void scanForNewMusic()}
      tip="Βρίσκει νέα, αλλαγμένα και μετακινημένα αρχεία στους φακέλους μουσικής. Τα αρχεία ήχου δεν αλλάζουν"
      disabledReason={job !== null ? "Τρέχει ήδη μια εργασία· περίμενε να τελειώσει" : undefined} />
  );
}

export function SaveSearchFab({ canSave, onSave }: { canSave: boolean; onSave: () => void }) {
  if (!canSave) return null;
  return <LibraryActionFab label="Αποθήκευση αναζήτησης ως crate" icon={Save} onClick={onSave} />;
}

export function SoundCloudReviewFab({ pending, onReview }: { pending: number; onReview?: () => void }) {
  if (!onReview || pending <= 0) return null;
  return (
    <LibraryActionFab label="Έλεγχος SoundCloud" icon={Radio} onClick={onReview}>
      <span className="absolute -right-1 -top-1 rounded-full border border-cm-amber/40 bg-cm-bg-2 px-1 font-mono text-2xs tabular-nums text-cm-amber">
        <NumberCount value={pending} />
      </span>
    </LibraryActionFab>
  );
}
