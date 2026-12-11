import { shownKey, formatKey, keyColor, uncertainKey, type KeyFormat, type KeySources } from "../../lib/camelot";
import { cn } from "../../lib/cn";
import { CircleAlert } from "../../lib/icons";
import { Tip } from "./tooltip";

export const UNCERTAIN_KEY_TITLE = "Αβέβαιο key: οι αναλύσεις διαφωνούν, ή υπάρχει μόνο η ανάλυση του CrateMind χωρίς αρκετή βεβαιότητα";

export function KeyBadge({ keyText, analyzed, uncertain, className }: {
  keyText?: string | null;
  analyzed?: string | null;
  uncertain?: boolean;
  className?: string;
}) {
  const code = formatKey(keyText, analyzed);
  const color = keyColor(code);
  return (
    <span className={cn("inline-flex shrink-0 items-center justify-center rounded-md border border-cm-border bg-cm-panel px-1.5 py-0.5 font-mono text-2xs leading-tight text-cm-faint", uncertain && "opacity-55", className)}
      title={uncertain ? UNCERTAIN_KEY_TITLE : undefined}
      style={color ? {
        color,
        borderColor: `color-mix(in oklch, ${color} 35%, transparent)`,
        backgroundColor: `color-mix(in oklch, ${color} 12%, transparent)`,
      } : undefined}>
      <span className="truncate">{code}{uncertain && "?"}</span>
    </span>
  );
}

/** A track's key as text; an uncertain key (see uncertainKey) is dimmed, with a trailing «?» and a tooltip. */
export function KeyLabel({ track, format }: { track: KeySources; format?: KeyFormat }) {
  const code = formatKey(shownKey(track), null, format);
  if (!uncertainKey(track)) return <>{code}</>;
  return <span className="opacity-55" title={UNCERTAIN_KEY_TITLE}>{code}?</span>;
}

/** The pill's box and type; a caller's className may resize it. */
const KEY_PILL = "rounded-[5px] px-1.5 font-mono text-xs font-bold leading-[19px]";
/** A sure key: filled with the key's colour, dark text on it; the light theme's deeper key colours take white text. */
const KEY_PILL_SURE = "inline-block text-black/85 light:text-white";
/** An uncertain key: the same box with a faint fill and line in the key's colour (as the facts row's chip), and a warning icon. */
const KEY_PILL_UNSURE = "inline-flex items-center gap-1 align-middle";
/** A key that mixes with the active deck's: a dashed line round the pill, 2 px off it, in the text colour so it reads on
 *  every key colour. An outline, so no pill changes size or place. */
const KEY_PILL_MATCH = "outline-dashed outline-[1.5px] outline-offset-2 outline-cm-text";
export const KEY_MATCH_TITLE = "Ταιριάζει με το key του deck";

/**
 * A track's key as a pill in the key's own colour (keyColor), or null when the track has no key the wheel knows (the caller
 * then shows its plain text). A sure key is filled. An uncertain one (see uncertainKey) has a faint fill, a 1 px inner line
 * (an inset shadow, so the size never changes), its text in the key's colour, no «?», and a warning icon; the app's bubble
 * says why. Used by the track tables, the set rows, «Χαρακτηρισμός tracks» and the inspector's track card. The facts row
 * keeps its own outlined chip for every key and shows the same icon (DeckFacts.tsx).
 */
export function KeyPill({ track, ...rest }: KeyPillLook & { track: KeySources }) {
  return <KeyCodePill keyText={shownKey(track)} uncertain={uncertainKey(track)} {...rest} />;
}

type KeyPillLook = {
  format?: KeyFormat; className?: string; title?: string;
  /** `title` in the app's tooltip, not the native one: for a pill that stands alone (a list's rows keep the native title). */
  tip?: boolean;
  /** The key mixes with the active deck's key (a list's rows): the pill gets the dashed line. */
  match?: boolean;
};

/** KeyPill for a key already resolved elsewhere (a recommendation carries its shown key and its uncertain mark). */
export function KeyCodePill({ keyText, uncertain, format, className, title, tip, match }: KeyPillLook & { keyText?: string | null; uncertain?: boolean }) {
  const color = keyColor(formatKey(keyText));
  if (!color) return null;
  const code = formatKey(keyText, null, format);
  if (match) title = title ? `${title} · ${KEY_MATCH_TITLE}` : KEY_MATCH_TITLE;
  if (!uncertain) {
    const pill = <span data-key-pill="sure" data-key-match={match || undefined} style={{ backgroundColor: color }} title={tip ? undefined : title} className={cn(KEY_PILL, KEY_PILL_SURE, match && KEY_PILL_MATCH, className)}>{code}</span>;
    return tip ? <Tip text={title}>{pill}</Tip> : pill;
  }
  return (
    <Tip text={title ? `${title} · ${UNCERTAIN_KEY_TITLE}` : UNCERTAIN_KEY_TITLE}>
      <span data-key-pill="unsure" data-key-match={match || undefined} className={cn(KEY_PILL, KEY_PILL_UNSURE, match && KEY_PILL_MATCH, className)}
        style={{ color, backgroundColor: `color-mix(in oklch, ${color} 14%, transparent)`, boxShadow: `inset 0 0 0 1px color-mix(in oklch, ${color} 45%, transparent)` }}>
        {code}<CircleAlert aria-hidden="true" className="size-3 shrink-0" />
      </span>
    </Tip>
  );
}
