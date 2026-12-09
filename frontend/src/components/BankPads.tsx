import { useEffect, useState, type CSSProperties, type ReactNode } from "react";
import { PAD_BANK_ICON, bankPadFaces, bankPadPress, padBankMenuEntries, type BankPadFace, type PadColor, type PadTrackValues } from "../lib/bankPads";
import { cn } from "../lib/cn";
import { Star, StarFilled } from "../lib/icons";
import { jumpPadTargets, pressJumpPad } from "../lib/jumpPadActions";
import { hasOpenSurface } from "../lib/keyboardGuard";
import type { MenuSource } from "../lib/menus/entries";
import type { DeckCommand } from "../lib/midi";
import { usePadBankButtons } from "../lib/controllers";
import { PAD_BANKS, PAD_BANK_LABEL, setPadBank, usePadShift, type PadBank } from "../lib/padBank";
import type { DeckId } from "../lib/player";
import { usePref } from "../lib/prefs";
import { addDeckTrackToActiveSet, ratePreviousTransition } from "../lib/setPads";
import { bandCount } from "../lib/tasteProfile";
import { formatClock } from "../lib/trackStructure";
import { fillColor } from "./ui/BandMeter";
import { ActionContextMenu } from "./ui/context-menu";
import { Tip } from "./ui/tooltip";

/**
 * The pads' box, the same in every bank so nothing around it moves when the bank changes (the dock is sized for it). It
 * is a size container (`pads`): under 180 px the bank rail steps aside and the pads take the whole box.
 */
export const PAD_BOX = "@container/pads flex h-[128px] max-h-full min-h-0 min-w-[240px] max-w-[664px] flex-[1_1_664px] self-center gap-2 @max-4xl/player:gap-1.5";
/** The eight pads beside the bank rail. */
export const PAD_GRID = "grid min-h-0 min-w-0 flex-1 grid-cols-4 grid-rows-2 gap-2 @max-4xl/player:gap-1.5";

const NO_TARGETS: readonly (number | null)[] = Array(8).fill(null);
const wholeSeconds = (targets: (number | null)[]) => targets.map(target => (target == null ? null : Math.round(target)));

/** Where each jump pad would land, in whole seconds, re-read four times a second while the jump bank shows (the playhead moves). */
function useJumpTargets(deck: DeckId, shifted: boolean, on: boolean): readonly (number | null)[] {
  const [targets, setTargets] = useState<readonly (number | null)[]>(() => (on ? wholeSeconds(jumpPadTargets(deck, shifted)) : NO_TARGETS));
  useEffect(() => {
    if (!on) return;
    const read = () => setTargets(prev => { const next = wholeSeconds(jumpPadTargets(deck, shifted)); return next.every((at, i) => at === prev[i]) ? prev : next; });
    read();
    const timer = setInterval(read, 250);
    return () => clearInterval(timer);
  }, [deck, shifted, on]);
  return on ? targets : NO_TARGETS;
}

/**
 * The deck's four pad banks as a column of icons on the deck's outer edge (deck B: the right), in the order of the
 * controller's mode buttons and with «Ομάδα pads»'s icons. The chosen bank has the current row's look (a light cyan fill
 * and a 2 px cyan bar on the outer side); while the controller's Shift is held it lights solid, as a held hardware button.
 * In a pad box under 180 px wide it is hidden, so the narrowest dock keeps the pads' room; the pad menu's «Ομάδα pads»
 * and the controller still choose the bank there.
 */
function PadBankRail({ deck, bank, mirrored }: { deck: DeckId; bank: PadBank; mirrored?: boolean }) {
  const shifted = usePadShift();
  const buttons = usePadBankButtons(); // the connected controller's mode buttons (the Mixtrack's with none)
  return (
    <div role="radiogroup" aria-orientation="vertical" aria-label={`Ομάδα pads του Deck ${deck}`} data-pad-bank-switch
      className="flex w-6 shrink-0 flex-col gap-0.5 rounded-lg bg-[var(--cm-well)] p-0.5 ring-1 ring-cm-border ring-inset @max-[180px]/pads:hidden">
      {PAD_BANKS.map(item => {
        const Icon = PAD_BANK_ICON[item];
        const on = item === bank;
        return (
          <Tip key={item} text={`${PAD_BANK_LABEL[item]} · κουμπί ${buttons[item]} στον controller`} side={mirrored ? "left" : "right"}>
          <button type="button" role="radio" aria-checked={on} aria-label={on && shifted ? `${PAD_BANK_LABEL[item]}, με Shift` : PAD_BANK_LABEL[item]}
            onClick={event => { if (!event.ctrlKey) setPadBank(deck, item); }}
            className={cn("flex min-h-0 flex-1 items-center justify-center rounded-md outline-none transition-colors focus-visible:ring-2 focus-visible:ring-cm-cyan",
              !on ? "text-cm-faint hover:bg-[var(--cm-hover)] hover:text-cm-text"
                : shifted ? "bg-cm-cyan text-cm-bg"
                : cn("bg-cm-cyan/12 text-cm-text", mirrored ? "shadow-[inset_-2px_0_0_var(--color-cm-cyan)]" : "shadow-[inset_2px_0_0_var(--color-cm-cyan)]"))}>
            <Icon aria-hidden className="size-3.5" />
          </button>
          </Tip>
        );
      })}
    </div>
  );
}

/**
 * The pads' box in every bank: the bank rail (a deck's pads only) on the deck's outer edge, then the pads. The rail
 * stands in the box in every bank, so switching banks never moves or resizes a pad.
 */
export function PadBox({ deck, bank, mirrored, className, children }: { deck?: DeckId; bank: PadBank; mirrored?: boolean; className?: string; children: ReactNode }) {
  return (
    <div data-player-cues data-cue-pad-bank data-pad-bank={bank} className={cn(PAD_BOX, mirrored && "flex-row-reverse", className)}>
      {deck && <PadBankRail deck={deck} bank={bank} mirrored={mirrored} />}
      {children}
    </div>
  );
}

/** Only a number («−32», «+8», therapy's 1-8) takes the large size; a word («ροή», «υφή», «Αρχή») is the small one, whatever its length. */
export const bigFace = (label: string): boolean => /^[−+-]?\d+$/.test(label);

/** A face's colour: a tone, or its band's colour on the deck meters' ramp. */
const colorOf = (color: PadColor): string => ("tone" in color ? `var(--color-cm-${color.tone})` : fillColor(color.ramp, color.at, color.of));

/**
 * A pad's tint, as a lit cue pad's: a gradient from its colour at `tint` % in the top-left corner to about a quarter of
 * that, with a top highlight. At rest a bank pad is a soft 11 %, the track's own value a cue pad's 26 % and more, a bar
 * jump by its size; a dark pad has none.
 */
const tintOf = (face: BankPadFace, dark: boolean): number => (dark ? 0 : face.current ? 30 : face.size ? [7, 12, 18, 25][face.size - 1] : 11);
const fill = (tint: number): CSSProperties | undefined => tint ? {
  backgroundImage: `linear-gradient(150deg, color-mix(in srgb, var(--pad-color) ${tint}%, transparent), color-mix(in srgb, var(--pad-color) ${Math.round(tint * 0.28)}%, transparent))`,
  boxShadow: `inset 0 1px 0 color-mix(in srgb, var(--pad-color) ${tint + 4}%, transparent)`,
} : undefined;

/** Face sizes: with two decks they follow the pad's width (as the cue pads'); one deck's pads are short and wide, at fixed sizes. */
const COMPACT = {
  box: "p-1", number: "text-[clamp(11px,26cqw,19px)]", word: "text-[clamp(8px,14cqw,12px)]", small: "text-[clamp(7px,12cqw,10px)]",
  value: "text-[clamp(10px,27cqw,22px)]", time: "text-[clamp(10px,24cqw,20px)]", icon: "size-[clamp(10px,19cqw,16px)]", star: "size-[clamp(6px,11cqw,10px)]",
  // A bar jump's landing time and its «bars»; a band's name over its meter.
  jump: "text-[clamp(8px,15cqw,13px)]", band: "text-[clamp(9px,17cqw,15px)]",
};
const SINGLE: typeof COMPACT = {
  box: "p-1.5", number: "text-2xs", word: "text-2xs", small: "text-[9px]", value: "text-base", time: "text-sm", icon: "size-3.5", star: "size-2.5",
  jump: "text-xs", band: "text-xs",
};

type FaceKind = "bars" | "part" | "meter" | "stars" | "digit" | "word";
const kindOf = (bank: Exclude<PadBank, "cue">, shifted: boolean, face: BankPadFace): FaceKind =>
  bank === "jump" ? (shifted ? "part" : "bars") : face.meter ? "meter" : face.stars ? "stars" : face.label && bigFace(face.label) ? "digit" : "word";

/**
 * What a pad shows, under its number in its colour (top left, as a cue pad's): a band with the meter it fills; a bar jump
 * with where it lands; a part with the time it lands on; a transition rating in stars; a status, role or «Στο set» with
 * its glyph and what it is.
 */
function PadFace({ face, pad, kind, landing, size }: { face: BankPadFace; pad: number; kind: FaceKind; landing: number | null; size: typeof COMPACT }) {
  const number = <span className={cn("font-bold leading-none", size.number)}>{pad + 1}</span>;
  const Icon = face.icon;
  if (kind === "bars") return (
    <>
      <span className="flex min-w-0 items-start justify-between gap-1">
        {number}
        <span className={cn("truncate pt-px font-mono leading-none tabular-nums text-cm-faint", size.jump)}>
          {landing == null ? "—" : <><span className="@max-[72px]/pad:hidden">→ </span>{formatClock(landing)}</>}
        </span>
      </span>
      <span className="flex min-w-0 items-baseline whitespace-nowrap leading-none">
        <span className={cn("cm-pad-ink font-mono font-medium tracking-tighter tabular-nums", size.value)}>{face.label}</span>
        <span className={cn("ml-0.5 text-cm-faint @max-[60px]/pad:hidden", size.jump)}>{face.caption}</span>
      </span>
    </>
  );
  if (kind === "part") return (
    <>
      <span className="flex min-w-0 items-start justify-between gap-1">
        {number}
        <span className={cn("line-clamp-2 min-w-0 text-right font-semibold leading-[1.15] text-cm-muted", size.small)}>{face.label}</span>
      </span>
      <span className={cn("cm-pad-ink font-mono leading-none tracking-tighter tabular-nums", size.time)}>{landing == null ? "—" : formatClock(landing)}</span>
    </>
  );
  if (kind === "meter" && face.meter) {
    const { scale, band } = face.meter;
    const count = bandCount(scale);
    return (
      <>
        {number}
        <span className="flex min-w-0 flex-col">
          <span className={cn("line-clamp-2 font-semibold leading-[1.1] text-cm-text", size.band)}>{face.label}</span>
          <span aria-hidden className="mt-1 flex gap-0.5">
            {Array.from({ length: count }, (_, i) => (
              <span key={i} className="h-[3px] min-w-0 flex-1 rounded-full" style={{ background: i < band ? fillColor(scale, i, count) : "var(--cm-track)" }} />
            ))}
          </span>
        </span>
      </>
    );
  }
  if (kind === "stars") return (
    <>
      {number}
      <span className="flex min-w-0 flex-col">
        <span className={cn("truncate leading-none text-cm-faint", size.small)}>{face.caption}</span>
        <span aria-hidden className="mt-1 flex gap-px">
          {Array.from({ length: 5 }, (_, i) => (i < (face.stars ?? 0) ? <StarFilled key={i} className={size.star} /> : <Star key={i} className={cn(size.star, "opacity-45")} />))}
        </span>
      </span>
    </>
  );
  if (kind === "digit") return (
    <>
      {number}
      <span className="flex min-w-0 flex-col items-start leading-none">
        <span className={cn("cm-pad-ink font-semibold tabular-nums", size.value)}>{face.label}</span>
        {face.caption && <span className={cn("mt-px max-w-full truncate text-cm-faint", size.small)}>{face.caption}</span>}
      </span>
    </>
  );
  return (
    <>
      <span className="flex min-w-0 items-start justify-between gap-1">
        {number}
        {Icon && <span aria-hidden className={cn("shrink-0", size.icon)}><Icon className="size-full" /></span>}
      </span>
      {face.label && (
        <span className="flex min-w-0 flex-col">
          <span className={cn("truncate font-semibold leading-[1.15] text-cm-text", size.word)}>{face.label}</span>
          {face.caption && <span className={cn("mt-px truncate leading-none text-cm-faint", size.small)}>{face.caption}</span>}
        </span>
      )}
    </>
  );
}

/**
 * The pad grid of a deck whose pad bank is not Cue: what the eight pads do there (jumps, ratings, statuses), in the cue
 * pads' box with the same bank rail beside it. Each pad has the cue pads' make (its colour on the number, the border,
 * the coloured lip under it and a tint) and shows what it does: a rating pad the band's colour and the meter it fills, a
 * status or role pad its colour and glyph, a jump pad where it lands now (dark where it cannot jump). A rating or status
 * pad whose value the loaded track already holds (`values`) is lit with a ring. A click does what the hardware pad
 * does; Shift + click, or the controller's Shift held, is the pad's Shift layer.
 */
export function BankPads({ deck, bank, className, compact, mirrored, values }: {
  deck: DeckId;
  bank: Exclude<PadBank, "cue">;
  className?: string;
  compact?: boolean;
  /** Deck B: the rail on the right, the deck's outer edge. */
  mirrored?: boolean;
  /** The loaded track's taste fields. */
  values?: PadTrackValues | null;
}) {
  const shifted = usePadShift();
  const [profile] = usePref("libraryProfile");
  const faces = bankPadFaces(bank, shifted, profile, values);
  const targets = useJumpTargets(deck, shifted, bank === "jump");
  const size = compact ? COMPACT : SINGLE;
  const press = (pad: number, shift: boolean) => {
    const what = bankPadPress(bank, pad, shift, profile);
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
    <PadBox deck={deck} bank={bank} mirrored={mirrored} className={className}>
      <ActionContextMenu rowSelector="[data-bank-pad]" pick={row => Number(row.dataset.bankPad)} menu={menu}>
        <div className={PAD_GRID} role="group" aria-label={`Pads 1–8 · ${PAD_BANK_LABEL[bank]}`}>
          {faces.map((face, pad) => {
            const landing = bank === "jump" ? targets[pad] : null;
            const dark = face.off || (bank === "jump" && landing == null);
            const where = bank === "jump" && landing != null ? `, στο ${formatClock(landing)}` : "";
            return (
              <div key={pad} data-bank-pad={pad} data-pad-current={face.current ? "" : undefined} style={{ "--pad-color": colorOf(face.color) } as CSSProperties}
                className={cn("relative isolate min-w-0 rounded-lg border border-[var(--pad-color)]/35 bg-cm-panel-2 shadow-[0_3px_0_color-mix(in_srgb,var(--pad-color)_25%,var(--color-cm-panel)),0_5px_9px_#0002] transition-[opacity,border-color]",
                  compact && "@container/pad", face.current && "border-[var(--pad-color)]/70 ring-1 ring-[var(--pad-color)]", dark ? "opacity-40" : "hover:border-[var(--pad-color)]/70")}>
                <button type="button" aria-disabled={dark} title={face.title} aria-label={`Pad ${pad + 1}: ${face.title}${where}${face.current ? " (η τιμή του track)" : ""}`} style={fill(tintOf(face, dark))}
                  onClick={event => {
                    // A Control-click is the Mac's right-click: it opens the menu and never presses the pad. A dark pad
                    // stays a live button (a press that can do nothing does nothing), so Shift + click reaches its other layer.
                    if (event.ctrlKey) return;
                    press(pad, shifted || event.shiftKey);
                  }}
                  className={cn("flex h-full min-h-0 w-full min-w-0 flex-col items-stretch justify-between rounded-lg text-left text-[var(--pad-color)] outline-none transition-transform duration-100 ease-out focus-visible:ring-2 focus-visible:ring-cm-cyan",
                    size.box, dark ? "cursor-default" : "active:translate-y-0.5 active:duration-0")}>
                  <PadFace face={face} pad={pad} kind={kindOf(bank, shifted, face)} landing={landing} size={size} />
                </button>
              </div>
            );
          })}
        </div>
      </ActionContextMenu>
    </PadBox>
  );
}
