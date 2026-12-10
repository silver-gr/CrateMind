import { useState } from "react";
import { cn } from "../lib/cn";
import { padBankMenuEntries, type PadTrackValues } from "../lib/bankPads";
import { cuePadMenuEntries } from "../lib/menus/cuePadMenu";
import { SEPARATOR, type MenuSource } from "../lib/menus/entries";
import { setPadBank, usePadBank } from "../lib/padBank";
import type { DeckId } from "../lib/player";
import { getPref } from "../lib/prefs";
import { queuePad, usePreTrigger } from "../lib/preTriggerStore";
import { LayoutGrid, Plus, SettingsIcon } from "../lib/icons";
import type { CuePadSlots } from "../lib/cuePads";
import { SECTION_COLOR } from "../lib/sectionSpans";
import { formatClock, suggestionTitle, type CueSuggestion } from "../lib/trackStructure";
import { CUE_KIND_LABELS, cueColor, CueEditor, formatCueTime, PlayerCues, type CueState } from "./PlayerCues";
import type { TrackCueKind } from "../lib/types";
import { BankPads, PAD_GRID, PadBox } from "./BankPads";
import { Button } from "./ui/button";
import { ActionContextMenu } from "./ui/context-menu";
import { Popover, PopoverContent, PopoverTrigger } from "./ui/popover";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "./ui/select";

export function CuePads({ deck, trackId, state, slots, canCapture, canSeek, onCapture, onSeek, onAssign, onCreate, ghosts, onKeep, padKeys, className, compact, mirrored, values }: {
  /**
   * The deck these pads belong to: with it, the pads follow the deck's pad bank (the controller's pad-mode buttons), and
   * the bank rail stands beside them.
   */
  deck?: DeckId;
  /** Deck B: the bank rail on the right, the deck's outer edge. */
  mirrored?: boolean;
  /** The loaded track's taste fields: a rating or status pad whose value the track holds is lit. */
  values?: PadTrackValues | null;
  className?: string;
  compact?: boolean;
  trackId: number;
  state: CueState;
  slots: CuePadSlots;
  canCapture: boolean;
  canSeek: boolean;
  onCapture: (kind: TrackCueKind) => void;
  onSeek: (positionMs: number) => void;
  onAssign: (slot: number, cueId: number | null) => void;
  onCreate: (slot: number) => Promise<void>;
  /** Suggested cues per pad («Προτεινόμενα cues από τη δομή»): shown on an empty pad, dashed; a press jumps there. */
  ghosts?: readonly (CueSuggestion | null)[];
  onKeep?: (slot: number) => Promise<void>;
  /** Whether the digit keys press these pads right now (the deck that owns the keys): the menu then shows the digit. */
  padKeys?: () => boolean;
}) {
  const [editing, setEditing] = useState<number | null>(null);
  // The pad editor opened by «Διαγραφή cue…» starts on its delete confirmation.
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [pendingSlot, setPendingSlot] = useState<number | null>(null);
  const bank = usePadBank(deck);
  const queued = usePreTrigger(deck ?? null);
  const padAt = (index: number) => {
    const cue = state.cues.find(cue => cue.id === slots[index]) ?? null;
    const ghost = cue ? null : ghosts?.[index] ?? null;
    const pending = pendingSlot === index || (cue ? state.pendingCueIds.has(cue.id) : state.pendingKinds.has("cue"));
    return { cue, ghost, pending };
  };
  const create = (index: number) => { setPendingSlot(index); Promise.resolve(onCreate(index)).finally(() => setPendingSlot(null)); };
  const keep = onKeep && ((index: number) => { setEditing(null); setPendingSlot(index); onKeep(index).finally(() => setPendingSlot(null)); });
  const openEditor = (index: number | null, deleting = false) => { setConfirmDelete(deleting); setEditing(index); };
  // The same actions as the pad, its settings icon and its editor; a right-click never presses the pad.
  const padMenu: MenuSource<number> = {
    entries: index => {
      const { cue, ghost, pending } = padAt(index);
      const entries = cuePadMenuEntries({
        cue, ghost, pending, canSeek, canCapture: canCapture && state.loaded,
        cues: state.cues.map(item => ({ id: item.id, label: `${CUE_KIND_LABELS[item.kind]} ${formatCueTime(item.position_ms)}${item.label ? ` · ${item.label}` : ""}` })),
        shortcut: padKeys?.() ? String(index + 1) : undefined,
        jump: () => { if (cue) onSeek(cue.position_ms); else if (ghost) onSeek(Math.round(ghost.time_s * 1000)); },
        keep: keep && (() => keep(index)),
        capture: () => create(index),
        assign: cueId => onAssign(index, cueId),
        settings: () => openEditor(index),
        deleteCue: () => openEditor(index, true),
      });
      // The other pad banks, for a deck without the controller at hand.
      return deck ? [...entries, SEPARATOR, { type: "sub", icon: LayoutGrid, label: "Ομάδα pads", entries: padBankMenuEntries(bank, next => setPadBank(deck, next)) }] : entries;
    },
  };
  // Any other bank shows what its pads do instead of the cues; the cue bank below is untouched by it.
  if (deck && bank !== "cue") return <BankPads deck={deck} bank={bank} className={className} compact={compact} mirrored={mirrored} values={values} />;
  return (
    <PadBox deck={deck} bank="cue" mirrored={mirrored} className={className}>
      <ActionContextMenu rowSelector="[data-cue-number]" pick={row => Number(row.dataset.cueNumber) - 1} menu={padMenu}>
      <div className={PAD_GRID} role="group" aria-label="Cue pads 1–8">
        {slots.map((_, index) => {
          const { cue, ghost, pending } = padAt(index);
          // A cue's own name, shown on the pad face in place of its millisecond line. A part's start suggested on an empty
          // pad («Μέρη του track») takes its part's colour; a mix suggestion keeps the pad's own.
          const name = cue?.label?.trim() || null;
          // «Ενέργειες στο τέλος του μέρους»: a jump this pad queued (Shift + click) waits.
          const waiting = queued.items.some(i => i.pad === index);
          return (
            <div key={index} data-cue-id={cue?.id} data-cue-number={index + 1} data-pending={waiting ? "" : undefined} style={{ "--pad-color": ghost?.kind ? SECTION_COLOR[ghost.kind] : cueColor(index + 1).colorValue } as React.CSSProperties}
              className={cn("group/pad relative isolate rounded-lg", compact && "@container/pad",
                " border border-[var(--pad-color)]/40 bg-cm-panel-2 shadow-[0_3px_0_color-mix(in_srgb,var(--pad-color)_25%,var(--color-cm-panel)),0_5px_9px_#0002] transition-[opacity,box-shadow]", ghost ? "border-dashed opacity-65 hover:opacity-90" : !cue && "opacity-45 hover:opacity-80",
                waiting && "motion-safe:animate-pulse")}>
              <button data-cue-pad type="button" data-cue-ghost={ghost ? "" : undefined} disabled={pending || (cue || ghost ? !canSeek : !canCapture || !state.loaded)}
                aria-label={cue ? `Pad ${index + 1}: ${CUE_KIND_LABELS[cue.kind]} ${formatCueTime(cue.position_ms)}${name ? ` · ${name}` : ""}` : ghost ? `Pad ${index + 1}: ${suggestionTitle(ghost)}` : `Ανάθεση pad ${index + 1} στο τρέχον σημείο`}
                title={cue ? name ? `${name} · ${formatCueTime(cue.position_ms)} · πλήκτρο ${index + 1}` : `${CUE_KIND_LABELS[cue.kind]} · πλήκτρο ${index + 1}` : ghost ? suggestionTitle(ghost) : "Πάτησε για cue στο τρέχον σημείο"}
                onClick={event => {
                  // A Control-click is the Mac's right-click: it opens the pad's menu and never presses the pad.
                  if (event.ctrlKey) return;
                  if (compact && deck && event.shiftKey && getPref("preTrigger")) { queuePad(deck, index); return; }
                  if (cue) onSeek(cue.position_ms);
                  else if (ghost) onSeek(Math.round(ghost.time_s * 1000));
                  else create(index);
                }}
                // A set pad is lit (tinted, with a top highlight); an empty one stays dark until hovered.
                className={cn("flex h-full min-h-0 w-full flex-col items-start justify-between rounded-lg p-2 text-[var(--pad-color)] outline-none transition-transform duration-100 ease-out active:duration-0 active:translate-y-0.5 focus-visible:ring-2 focus-visible:ring-cm-cyan disabled:cursor-default @max-4xl/player:p-1.5",
                  cue && "bg-[linear-gradient(150deg,color-mix(in_srgb,var(--pad-color)_26%,transparent),color-mix(in_srgb,var(--pad-color)_7%,transparent))] shadow-[inset_0_1px_0_color-mix(in_srgb,var(--pad-color)_30%,transparent)]",
                  compact && "p-1 @max-4xl/player:p-1")}>
                {compact ? <>
                  <span className="text-[clamp(11px,26cqw,19px)] font-bold leading-none">{index + 1}</span>
                  {cue && name ? (
                    <span className="cm-pad-ink flex max-w-full flex-col items-start gap-px leading-none">
                      <span className="max-w-full truncate text-[clamp(7px,17cqw,10px)]">{name}</span>
                      <span className="font-mono text-[clamp(9px,26cqw,17px)] tracking-tighter tabular-nums">{formatCueTime(cue.position_ms).split(".")[0]}</span>
                    </span>
                  ) : cue ? (
                    <span className="cm-pad-ink flex flex-col items-start gap-px whitespace-nowrap font-mono leading-none tabular-nums">
                      <span className="text-[clamp(10px,31cqw,23px)] tracking-tighter">{formatCueTime(cue.position_ms).split(".")[0]}</span>
                      <span className="text-[clamp(8px,22cqw,15px)] tracking-tight opacity-60">.{formatCueTime(cue.position_ms).split(".")[1]}</span>
                    </span>
                  ) : ghost ? (
                    <span className="flex max-w-full flex-col items-start gap-px leading-none text-cm-muted">
                      <span className="max-w-full truncate text-[clamp(7px,17cqw,10px)]">{ghost.label}</span>
                      <span className="font-mono text-[clamp(9px,26cqw,17px)] tracking-tighter tabular-nums">{formatClock(ghost.time_s)}</span>
                    </span>
                  ) : (
                    <Plus aria-hidden className="size-[clamp(12px,28cqw,22px)] opacity-0 transition-opacity duration-150 group-hover/pad:opacity-100 group-focus-within/pad:opacity-100" />
                  )}
                </> : <>
                <span className="max-w-full truncate pr-4 text-2xs font-bold leading-none">{index + 1}<span className="ml-1 text-[8px] font-medium">{cue ? (cue.kind !== "cue" ? CUE_KIND_LABELS[cue.kind] : name ?? "") : ghost ? ghost.label : "+"}</span></span>
                {ghost && <span className="font-mono text-legend leading-none text-cm-muted tabular-nums @max-4xl/player:text-[8px]">{formatClock(ghost.time_s)}</span>}
                {cue && <span className="cm-pad-ink font-mono text-legend leading-none tabular-nums @max-4xl/player:text-[8px]">{formatCueTime(cue.position_ms)}</span>}
                </>}
              </button>
              {/* The settings icon shows on hover or keyboard focus (always on touch screens), like the other secondary icons. */}
              <Popover open={editing === index} onOpenChange={open => openEditor(open ? index : null)}>
                <PopoverTrigger asChild>
                  <button type="button" disabled={pending} title={`Ρυθμίσεις pad ${index + 1}`} aria-label={`Ρυθμίσεις pad ${index + 1}`}
                    className={cn("absolute right-0 top-0 rounded-md p-1 text-cm-muted opacity-0 transition-opacity duration-150 hover:text-cm-text focus-visible:opacity-100 focus-visible:outline-2 focus-visible:outline-cm-cyan group-hover/pad:opacity-100 [@media(hover:none)]:opacity-100", editing === index && "opacity-100")}><SettingsIcon className="size-3.5" /></button>
                </PopoverTrigger>
                <PopoverContent data-player-cues side="top" align="end" className="w-[320px] max-w-[calc(100vw-24px)] p-3">
                  <p className="mb-2 text-sm font-semibold">Pad {index + 1}</p>
                  {cue && <CueEditor key={`${cue.id}:${confirmDelete}`} cue={cue} ordinal={index + 1} state={state} confirmDelete={confirmDelete} onClose={() => setEditing(null)} />}
                  {ghost && onKeep && (
                    <div className="flex items-center gap-3 rounded-md border border-dashed border-cm-line/30 p-2">
                      <p className="min-w-0 flex-1 text-xs text-cm-muted">Πρόταση από τη δομή: <span className="text-cm-text">{ghost.label} {formatClock(ghost.time_s)}</span>. Δεν έχει αποθηκευτεί.</p>
                      <Button type="button" size="xs" variant="outline" disabled={pending}
                        onClick={() => keep?.(index)}>Κράτα ως cue</Button>
                    </div>
                  )}
                  <label className="mt-2 block text-xs text-cm-muted">Ανάθεση αποθηκευμένου cue
                    <Select value={cue ? String(cue.id) : "empty"} disabled={state.loading}
                      onValueChange={value => { onAssign(index, value === "empty" ? null : Number(value)); setEditing(null); }}>
                      <SelectTrigger aria-label={`Ανάθεση cue στο pad ${index + 1}`} size="sm" className="mt-1 w-full text-xs">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent data-player-cues>
                        <SelectItem value="empty">Κενό pad (το cue διατηρείται)</SelectItem>
                        {state.cues.map(item => <SelectItem key={item.id} value={String(item.id)}>{CUE_KIND_LABELS[item.kind]} {formatCueTime(item.position_ms)}{item.label ? ` · ${item.label}` : ""}</SelectItem>)}
                      </SelectContent>
                    </Select>
                  </label>
                  <div className="mt-3 border-t border-cm-line/15 pt-3">
                    <p className="mb-2 text-xs text-cm-muted">Διαχείριση σημείων ακρόασης</p>
                    <PlayerCues slots={slots} trackId={trackId} state={state} canCapture={canCapture} canSeek={canSeek} onCapture={onCapture} onSeek={onSeek} />
                  </div>
                </PopoverContent>
              </Popover>
            </div>
          );
        })}
      </div>
      </ActionContextMenu>
    </PadBox>
  );
}
