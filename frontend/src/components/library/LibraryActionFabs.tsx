import type { ReactNode } from "react";
import { cn } from "../../lib/cn";
import { Radio, Save, Scan, type AppIcon } from "../../lib/icons";
import { scanForNewMusic, useRunningJob } from "../../lib/jobRun";
import { BarIcon, useIconPlay } from "../layout/BarIcons";
import { NumberCount } from "../ui/NumberCount";
import { Tip } from "../ui/tooltip";

/**
 * Every floating round button takes the set's «Αναπαραγωγή ως μίξη» button's look (the owner, 2026-12-14: "transparent
 * with blur, not super solid, on hover it looks super glassy"): the floating layers' thin fill and blur (`surface-menu`,
 * in `FAB_PLAIN` and the deck buttons' rest), and under the pointer a faint tint in place of that fill, so the blur alone
 * shows. A filled state (an open panel, a deck filter in the query) leaves `surface-menu` out.
 */
export const FAB = "pointer-events-auto flex h-10 shrink-0 cursor-pointer items-center justify-center rounded-full border shadow-lg transition focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-cm-cyan motion-safe:active:scale-95";
/** The side panel's floating buttons: 32 px (the owner, 2026-12-12: 40 px read too large in the narrow rail). */
export const FAB_SMALL = "h-8";
export const FAB_PLAIN = "surface-menu border-cm-border-hi text-cm-muted hover:border-cm-cyan/40 hover:bg-cm-cyan/12 hover:text-cm-cyan aria-expanded:border-cm-cyan aria-expanded:bg-cm-cyan aria-expanded:text-black/85";
/**
 * A floating button's colour under the pointer, one per job for variety (the owner, 2026-12-14: "should used some other
 * colors for variety"): its outline, glyph and a 12% tint. `FAB_PLAIN` carries cyan (search, «Έτοιμα φίλτρα», the mix);
 * a tone after it in `cn` replaces it.
 */
export const FAB_TONE = {
  blue: "hover:border-cm-blue/50 hover:bg-cm-blue/12 hover:text-cm-blue",
  violet: "hover:border-cm-violet/50 hover:bg-cm-violet/12 hover:text-cm-violet",
  magenta: "hover:border-cm-magenta/50 hover:bg-cm-magenta/12 hover:text-cm-magenta",
  chartreuse: "hover:border-cm-chartreuse/50 hover:bg-cm-chartreuse/12 hover:text-cm-chartreuse",
  amber: "hover:border-cm-amber/50 hover:bg-cm-amber/12 hover:text-cm-amber",
} as const;
export type FabTone = keyof typeof FAB_TONE;

export function LibraryActionFab({ label, tip = label, icon, tone, onClick, disabledReason, controls, children }: {
  label: string;
  tone?: FabTone;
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
        className={cn(FAB, FAB_PLAIN, tone && FAB_TONE[tone], "relative w-10 disabled:pointer-events-auto disabled:cursor-not-allowed disabled:opacity-50")}>
        <BarIcon ref={glyph.icon} icon={icon} className="size-4" />
        {children}
      </button>
    </Tip>
  );
}

export function ScanMusicFab() {
  const job = useRunningJob();
  return (
    <LibraryActionFab label="Σάρωση για νέα μουσική" icon={Scan} tone="blue" onClick={() => void scanForNewMusic()}
      tip="Βρίσκει νέα, αλλαγμένα και μετακινημένα αρχεία στους φακέλους μουσικής. Τα αρχεία ήχου δεν αλλάζουν"
      disabledReason={job !== null ? "Τρέχει ήδη μια εργασία· περίμενε να τελειώσει" : undefined} />
  );
}

export function SaveSearchFab({ canSave, onSave }: { canSave: boolean; onSave: () => void }) {
  if (!canSave) return null;
  return <LibraryActionFab label="Αποθήκευση αναζήτησης ως crate" icon={Save} tone="magenta" onClick={onSave} />;
}

export function SoundCloudReviewFab({ pending, onReview }: { pending: number; onReview?: () => void }) {
  if (!onReview || pending <= 0) return null;
  return (
    <LibraryActionFab label="Έλεγχος SoundCloud" icon={Radio} tone="amber" onClick={onReview}>
      <span className="absolute -right-1 -top-1 rounded-full border border-cm-amber/40 bg-cm-bg-2 px-1 font-mono text-2xs tabular-nums text-cm-amber">
        <NumberCount value={pending} />
      </span>
    </LibraryActionFab>
  );
}
