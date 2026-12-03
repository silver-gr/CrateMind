import { useEffect, useState } from "react";
import { PAD_BANK_SHORT, bankPadFaces, bankPadPress, padBankMenuEntries } from "../lib/bankPads";
import { cn } from "../lib/cn";
import { jumpPadLights, pressJumpPad } from "../lib/jumpPadActions";
import { hasOpenSurface } from "../lib/keyboardGuard";
import type { MenuSource } from "../lib/menus/entries";
import type { DeckCommand } from "../lib/midi";
import { PAD_BANKS, PAD_BANK_BUTTON, PAD_BANK_LABEL, setPadBank, usePadShift, type PadBank } from "../lib/padBank";
import type { DeckId } from "../lib/player";
import { addDeckTrackToActiveSet, ratePreviousTransition } from "../lib/setPads";
import { ActionContextMenu } from "./ui/context-menu";
import { Tip } from "./ui/tooltip";

const ALL_ON: readonly boolean[] = Array(8).fill(true);
/** Two decks: the switch above the pad box, in the dock's own inset, so it takes none of the pads' room. */
const SWITCH_ABOVE = "absolute inset-x-4 bottom-full mb-1";

/** Which jump pads can jump now, re-read four times a second while the jump bank shows (the playhead moves). */
function useJumpLights(deck: DeckId, shifted: boolean, on: boolean): readonly boolean[] {
  const [lights, setLights] = useState<readonly boolean[]>(() => (on ? jumpPadLights(deck, shifted) : ALL_ON));
  useEffect(() => {
    if (!on) return;
    const read = () => setLights(prev => { const next = jumpPadLights(deck, shifted); return next.every((lit, i) => lit === prev[i]) ? prev : next; });
    read();
    const timer = setInterval(read, 250);
    return () => clearInterval(timer);
  }, [deck, shifted, on]);
  return on ? lights : ALL_ON;
}

/** The on-screen four-way switch: the deck's pad bank, in the order of the controller's mode buttons. */
function PadBankSwitch({ deck, bank, shifted, className }: { deck: DeckId; bank: PadBank; shifted: boolean; className?: string }) {
  return (
    <div role="radiogroup" aria-label={`Ομάδα pads του Deck ${deck}`} data-pad-bank-switch className={cn("flex h-4 shrink-0 gap-px overflow-hidden rounded-md border border-cm-line/25 bg-cm-panel-2 text-[9px] font-semibold leading-none", className)}>
      {PAD_BANKS.map(item => (
        <Tip key={item} text={`${PAD_BANK_LABEL[item]} · κουμπί ${PAD_BANK_BUTTON[item]} στον controller`}>
        <button type="button" role="radio" aria-checked={item === bank}
          onClick={event => { if (!event.ctrlKey) setPadBank(deck, item); }}
          className={cn("min-w-0 flex-1 truncate px-0.5 outline-none transition-colors focus-visible:ring-1 focus-visible:ring-cm-cyan",
            item === bank ? "bg-cm-cyan/20 text-cm-text" : "text-cm-muted hover:text-cm-text")}>
          {PAD_BANK_SHORT[item]}{item === bank && shifted ? " ⇧" : ""}
        </button>
        </Tip>
      ))}
    </div>
  );
}

/** Only a number («−32», «+8», therapy's 1-8) takes the large size; a word («ροή», «υφή», «Αρχή») is 11 px like its neighbours, whatever its length. */
export const bigFace = (label: string): boolean => /^[−+-]?\d+$/.test(label);

/**
 * The pad grid of a deck whose pad bank is not Cue: what the eight pads do there (jumps, ratings, statuses), with the
 * bank switch above them. A click does what the hardware pad does; Shift + click, or the controller's Shift held, is the
 * pad's Shift layer. It takes the cue pads' box, so nothing around it moves. With two decks (`compact`) the switch
 * stands out of the flow, in the 25 px the dock keeps above the pads, so the eight pads are exactly where and as large
 * as the cue pads; it is inset 16 px a side, clear of the dock's hide button in deck B's corner. With one deck there is
 * no room above the box, so the switch takes the box's first 20 px.
 */
export function BankPads({ deck, bank, className, compact }: { deck: DeckId; bank: Exclude<PadBank, "cue">; className?: string; compact?: boolean }) {
  const shifted = usePadShift();
  const faces = bankPadFaces(bank, shifted);
  const lights = useJumpLights(deck, shifted, bank === "jump");
  const press = (pad: number, shift: boolean) => {
    const what = bankPadPress(bank, pad, shift);
    // Writes are never made behind a dialog (the MIDI bridge's guard); a jump is a seek, as a cue pad's.
    if (!what || (what.kind !== "jump" && hasOpenSurface())) return;
    if (what.kind === "jump") { pressJumpPad(deck, what.pad, what.shifted); return; }
    if (what.kind === "pair") { void ratePreviousTransition(deck, what.rating); return; }
    if (what.kind === "set-add") { void addDeckTrackToActiveSet(deck); return; }
    // The command the controller's pad sends.
    window.dispatchEvent(new CustomEvent<DeckCommand>("cratemind:deck", { detail: { deck, cmd: what.cmd, value: what.value } }));
  };
  // A right-click never presses a pad: it offers the banks.
  const menu: MenuSource<number> = { entries: () => padBankMenuEntries(bank, next => setPadBank(deck, next)) };
  return (
    <div data-player-cues data-cue-pad-bank data-pad-bank={bank} className={cn("flex h-[128px] max-h-full min-h-0 min-w-[240px] max-w-[664px] flex-[1_1_664px] self-center flex-col", compact ? "relative" : "gap-1", className)}>
      <PadBankSwitch deck={deck} bank={bank} shifted={shifted} className={compact ? SWITCH_ABOVE : undefined} />
      <ActionContextMenu rowSelector="[data-bank-pad]" pick={row => Number(row.dataset.bankPad)} menu={menu}>
        <div className="grid min-h-0 flex-1 grid-cols-4 grid-rows-2 gap-2 @max-4xl/player:gap-1.5" role="group" aria-label={`Pads 1–8 · ${PAD_BANK_LABEL[bank]}`}>
          {faces.map((face, pad) => {
            const dead = face.off || !lights[pad];
            return (
              <div key={pad} data-bank-pad={pad} className={cn("relative isolate min-w-0 rounded-lg border border-cm-line/30 bg-cm-panel-2 shadow-[0_3px_0_var(--color-cm-panel),0_5px_9px_#0002] transition-opacity", compact && "@container/pad", dead ? "opacity-40" : "hover:border-cm-cyan/50")}>
                <button type="button" aria-disabled={dead} title={face.title} aria-label={`Pad ${pad + 1}: ${face.title}`}
                  onClick={event => {
                    // A Control-click is the Mac's right-click: it opens the menu and never presses the pad. A dark pad
                    // stays a live button (a press that can do nothing does nothing), so Shift + click reaches its other layer.
                    if (event.ctrlKey) return;
                    press(pad, shifted || event.shiftKey);
                  }}
                  className={cn("flex h-full min-h-0 w-full min-w-0 flex-col items-start justify-between rounded-lg p-1.5 text-cm-text outline-none transition-transform duration-100 ease-out focus-visible:ring-2 focus-visible:ring-cm-cyan", dead ? "cursor-default" : "active:translate-y-0.5 active:duration-0")}>
                  <span className="text-[9px] font-bold leading-none text-cm-faint">{pad + 1}</span>
                  <span className="flex w-full min-w-0 flex-col items-start gap-px leading-none">
                    <span className={cn("max-w-full truncate font-semibold tabular-nums", compact ? (bigFace(face.label) ? "text-[clamp(11px,30cqw,19px)]" : "text-[clamp(8px,17cqw,11px)]") : (bigFace(face.label) ? "text-base" : "text-2xs"))}>{face.label}</span>
                    {face.caption && <span className={cn("max-w-full truncate text-cm-muted", compact ? "text-[clamp(7px,15cqw,9px)]" : "text-[9px]")}>{face.caption}</span>}
                  </span>
                </button>
              </div>
            );
          })}
        </div>
      </ActionContextMenu>
    </div>
  );
}
