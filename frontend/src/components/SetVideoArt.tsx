// «Τα αρχεία μου» in the YouTube window (`SetVideoFiles`, beside the preview): his pictures and loops, copied into the app's
// data folder on this computer, never his originals. `SetVideoPickers`, under the preview, puts them on the cover: «Φόντο»,
// «Λογότυπο», «Κινούμενο κουτί», «Κίνηση φόντου», and the place and size of the box and of «CrateMind». The choices are remembered (lib/prefs.ts); the window
// (SetVideoDialog.tsx) owns the list, its thumbnails and its calls.
import { useEffect, useRef, useState, type ReactNode } from "react";
import { Button } from "./ui/button";
import { ChoiceSwitch } from "./ui/ChoiceSwitch";
import { LoadingLine } from "./ui/LoadingLine";
import { Slider } from "./ui/slider";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "./ui/select";
import { api } from "../lib/api";
import { LayoutGrid, List, Movie, Trash2, Upload } from "../lib/icons";
import {
  BOX_PLACES, MARK_PLACES, MOTION_CHOICES, SIZE_MAX, SIZE_MIN, SIZE_STEP, draggedCentre,
  type ArtView, type BoxPlace, type CoverChoices, type MarkPlace, type MotionEvery,
} from "../lib/setVideoCovers";
import { sizeText } from "../lib/setVideo";
import type { SetVideoArtItem, SetVideoArtList } from "../lib/types";

/** What the file picker offers (the backend checks the bytes themselves). */
export const ART_ACCEPT = "image/png,image/jpeg,image/gif,video/mp4,video/quicktime,video/webm";

export type ArtThumbs = Record<string, string>;

export interface SetVideoFilesProps {
  art: SetVideoArtList | null;
  thumbs: ArtThumbs;
  view: ArtView;
  onView: (view: ArtView) => void;
  failed: string | null;
  onAdd: (files: File[]) => void;
  adding: boolean;
  /** Why the last add or removal did not go through. */
  error: string | null;
  onRemove: (id: string) => void;
  removing: string | null;
  /** Set while a video is made: nothing can be removed then. */
  removeBlocked: string | null;
  /** Set while a video is being sent: the choices hold still. */
  disabled: boolean;
}

export interface SetVideoPickersProps {
  items: readonly SetVideoArtItem[];
  thumbs: ArtThumbs;
  cover: CoverChoices;
  onCover: (change: Partial<CoverChoices>) => void;
  disabled: boolean;
}

/** The thumbnails as object URLs, fetched once per item and revoked when it goes or the window closes. */
export function useThumbs(items: readonly SetVideoArtItem[]): ArtThumbs {
  const [urls, setUrls] = useState<ArtThumbs>({});
  const held = useRef(new Map<string, { url: string | null; controller: AbortController }>());
  const ids = items.map(item => item.id).join(",");
  useEffect(() => {
    const wanted = new Set(ids ? ids.split(",") : []);
    for (const [id, entry] of held.current) {
      if (wanted.has(id)) continue;
      entry.controller.abort();
      if (entry.url) URL.revokeObjectURL(entry.url);
      held.current.delete(id);
      setUrls(current => { const next = { ...current }; delete next[id]; return next; });
    }
    for (const id of wanted) {
      if (held.current.has(id)) continue;
      const entry = { url: null as string | null, controller: new AbortController() };
      held.current.set(id, entry);
      api.setVideoArtImage(id, "thumb", entry.controller.signal).then(blob => {
        if (held.current.get(id) !== entry) return;
        entry.url = URL.createObjectURL(blob);
        setUrls(current => ({ ...current, [id]: entry.url as string }));
      }, () => { /* a missing thumbnail shows the item's kind instead */ });
    }
  }, [ids]);
  useEffect(() => {
    const map = held.current;
    return () => {
      for (const entry of map.values()) { entry.controller.abort(); if (entry.url) URL.revokeObjectURL(entry.url); }
      map.clear();
    };
  }, []);
  return urls;
}

const kindWord = (item: SetVideoArtItem) => (item.kind === "loop" ? "Κίνηση" : "Εικόνα");
const itemName = (item: SetVideoArtItem) => item.label || kindWord(item);

function Thumb({ url, item, className }: { url: string | undefined; item: SetVideoArtItem; className: string }) {
  return url
    ? <img src={url} alt="" draggable={false} className={`${className} bg-cm-well object-contain`} />
    : <span aria-hidden="true" className={`${className} grid place-items-center bg-cm-well text-2xs text-cm-faint`}>{kindWord(item)}</span>;
}

function Picker({ label, value, onChange, disabled, children }: {
  label: string; value: string; onChange: (value: string) => void; disabled: boolean; children: ReactNode;
}) {
  return (
    <div className="min-w-0 space-y-1">
      <span className="micro-caption block text-cm-faint">{label}</span>
      <Select value={value} onValueChange={onChange} disabled={disabled}>
        <SelectTrigger size="sm" className="w-full min-w-0 text-ui" aria-label={label}><SelectValue /></SelectTrigger>
        <SelectContent>{children}</SelectContent>
      </Select>
    </div>
  );
}

function SizeSlider({ label, value, onChange, disabled }: {
  label: string; value: number; onChange: (value: number) => void; disabled: boolean;
}) {
  return (
    <div className="min-w-0 space-y-1">
      <span className="micro-caption flex justify-between gap-2 text-cm-faint">{label} <span className="tabular-nums">{value}%</span></span>
      <Slider className="min-h-8" min={SIZE_MIN} max={SIZE_MAX} step={SIZE_STEP} value={[value]} onValueChange={([next]) => onChange(next)}
        disabled={disabled} aria-label={label} aria-valuetext={`${value}%`} />
    </div>
  );
}

const VIEWS = [
  { value: "list", label: <><List aria-hidden="true" className="size-3.5" /><span className="sr-only">Λίστα</span></> },
  { value: "grid", label: <><LayoutGrid aria-hidden="true" className="size-3.5" /><span className="sr-only">Πλέγμα</span></> },
] as const;

/** On a wide window the list is as tall as the columns beside it and scrolls inside itself. */
export function SetVideoFiles(props: SetVideoFilesProps) {
  const { art, thumbs } = props;
  const items = art?.items ?? [];
  const input = useRef<HTMLInputElement>(null);
  return (
    <section aria-labelledby="set-video-art" className="flex min-w-0 flex-col gap-2 @7xl:absolute @7xl:inset-0">
      <div className="flex items-center justify-between gap-3">
        <h3 id="set-video-art" className="micro-label mr-auto">Τα αρχεία μου</h3>
        <ChoiceSwitch ariaLabel="Προβολή αρχείων" size="xs" value={props.view} onChange={props.onView} options={VIEWS} />
        <Button size="xs" variant="outline" disabled={props.adding || props.disabled || art === null} onClick={() => input.current?.click()}>
          <Upload aria-hidden="true" /> {props.adding ? "Αντιγραφή…" : "Προσθήκη…"}
        </Button>
        <input
          ref={input}
          type="file"
          multiple
          accept={ART_ACCEPT}
          aria-label="Προσθήκη αρχείων"
          className="hidden"
          onChange={event => {
            const files = Array.from(event.target.files ?? []);
            event.target.value = "";
            if (files.length) props.onAdd(files);
          }}
        />
      </div>
      <p className="text-xs text-cm-faint">
        Εικόνες PNG ή JPEG, κινούμενα GIF, MP4, MOV ή WebM. Αντιγράφονται στον φάκελο της εφαρμογής σε αυτόν τον υπολογιστή· τα δικά σου αρχεία δεν αλλάζουν.
      </p>
      {props.failed && <p role="alert" className="text-ui text-cm-rose">{props.failed}</p>}
      {props.error && <p role="alert" className="text-ui text-cm-rose">{props.error}</p>}
      {art === null && !props.failed && <LoadingLine label="Φόρτωση αρχείων…" />}
      {items.length > 0 && props.view === "grid" && (
        <ul className="grid min-h-0 grid-cols-8 gap-1.5 cm-no-scrollbar overflow-y-auto overscroll-contain">
          {items.map(item => (
            <li key={item.id} className="group/art relative aspect-square" title={itemName(item)}>
              <span className="sr-only top-0">{itemName(item)}</span>
              <Thumb url={thumbs[item.id]} item={item} className="size-full rounded-md" />
              {item.kind === "loop" && (
                <span role="img" aria-label="κίνηση" className="absolute bottom-1 left-1 rounded-sm bg-cm-bg/80 p-0.5 text-cm-cyan"><Movie aria-hidden="true" className="size-3" /></span>
              )}
              <Button
                size="icon-xs"
                variant="secondary"
                aria-label={`Αφαίρεση: ${itemName(item)}`}
                title={props.removeBlocked ?? "Αφαίρεση"}
                disabled={props.removing === item.id || props.removeBlocked !== null}
                className="absolute top-1 right-1 bg-cm-bg/80 opacity-0 group-hover/art:opacity-100 focus-visible:opacity-100 [@media(hover:none)]:opacity-100"
                onClick={() => props.onRemove(item.id)}
              >
                <Trash2 aria-hidden="true" />
              </Button>
            </li>
          ))}
        </ul>
      )}
      {items.length > 0 && props.view === "list" && (
        <ul className="min-h-0 divide-y divide-cm-border cm-no-scrollbar overflow-y-auto overscroll-contain rounded-lg border border-cm-border">
          {items.map(item => (
            <li key={item.id} className="group/art flex min-w-0 items-center gap-3 px-2 py-1.5">
              <Thumb url={thumbs[item.id]} item={item} className="h-9 w-16 shrink-0 rounded-md" />
              <span className="min-w-0 flex-1 truncate text-ui text-cm-text" title={item.label}>{itemName(item)}</span>
              {item.kind === "loop" && <span className="shrink-0 rounded-full bg-cm-cyan/12 px-2 py-0.5 text-ui text-cm-cyan">κίνηση</span>}
              {/* Seen on the row's hover or its own keyboard focus; until then it takes no width from the name. */}
              <span className="sr-only shrink-0 group-hover/art:not-sr-only has-focus-visible:not-sr-only [@media(hover:none)]:not-sr-only">
                <Button
                  size="xs"
                  variant="ghost"
                  disabled={props.removing === item.id || props.removeBlocked !== null}
                  title={props.removeBlocked ?? undefined}
                  onClick={() => props.onRemove(item.id)}
                >
                  <Trash2 aria-hidden="true" /> Αφαίρεση
                </Button>
              </span>
            </li>
          ))}
        </ul>
      )}
      {art && items.length > 0 && <p className="text-xs text-cm-faint">{sizeText(art.bytes)} από {sizeText(art.limit)}</p>}
    </section>
  );
}

export function SetVideoPickers({ items, thumbs, cover, onCover, disabled }: SetVideoPickersProps) {
  const images = items.filter(item => item.kind === "image");
  const groundItem = items.find(item => item.id === cover.ground);
  const option = (item: SetVideoArtItem) => (
    <SelectItem key={item.id} value={item.id} leading={<Thumb url={thumbs[item.id]} item={item} className="h-6 w-10 shrink-0 rounded-sm" />}>
      {item.kind === "loop" ? `${itemName(item)} · κίνηση` : itemName(item)}
    </SelectItem>
  );
  return (
    <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
      <Picker label="Φόντο" value={cover.ground} onChange={ground => onCover({ ground })} disabled={disabled}>
        <SelectItem value="style">Του στυλ</SelectItem>
        {items.map(option)}
      </Picker>
      {cover.style === "own" && (
        <Picker label="Λογότυπο" value={cover.logo} onChange={logo => onCover({ logo })} disabled={disabled}>
          <SelectItem value="cratemind">Σήμα CrateMind</SelectItem>
          <SelectItem value="none">Κανένα</SelectItem>
          {images.map(option)}
        </Picker>
      )}
      <Picker label="Κινούμενο κουτί" value={cover.box} onChange={box => onCover({ box })} disabled={disabled}>
        <SelectItem value="none">Κανένα</SelectItem>
        {items.map(option)}
      </Picker>
      {cover.box !== "none" && (
        <>
          <Picker label="Θέση κουτιού" value={cover.place} onChange={place => onCover({ place: place as BoxPlace })} disabled={disabled}>
            {BOX_PLACES.map(place => <SelectItem key={place.id} value={place.id}>{place.label}</SelectItem>)}
            {draggedCentre(cover.place) && <SelectItem value={cover.place}>Όπου το έσυρες</SelectItem>}
          </Picker>
          <SizeSlider label="Μέγεθος κουτιού" value={cover.boxSize} onChange={boxSize => onCover({ boxSize })} disabled={disabled} />
        </>
      )}
      {cover.style === "waveform" && (
        <>
          <Picker label="Θέση CrateMind" value={cover.markPlace} onChange={place => onCover({ markPlace: place as MarkPlace })} disabled={disabled}>
            {MARK_PLACES.map(place => <SelectItem key={place.id} value={place.id}>{place.label}</SelectItem>)}
          </Picker>
          <SizeSlider label="Μέγεθος CrateMind" value={cover.markSize} onChange={markSize => onCover({ markSize })} disabled={disabled} />
        </>
      )}
      {groundItem?.kind === "loop" && (
        <Picker label="Κίνηση φόντου" value={String(cover.every)} onChange={every => onCover({ every: Number(every) as MotionEvery })} disabled={disabled}>
          {MOTION_CHOICES.map(choice => <SelectItem key={choice.value} value={String(choice.value)}>{choice.label}</SelectItem>)}
        </Picker>
      )}
    </div>
  );
}
