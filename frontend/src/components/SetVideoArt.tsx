// «Τα αρχεία μου» in the YouTube window: his pictures and loops (copied into the app's data folder on this computer, never
// his originals), and the pickers that put them on the cover: «Φόντο», «Λογότυπο», «Κινούμενο κουτί», its «Θέση» and
// «Κίνηση φόντου». The choices are remembered (lib/prefs.ts); the window (SetVideoDialog.tsx) owns the list and its calls.
import { useEffect, useRef, useState, type ReactNode } from "react";
import { Button } from "./ui/button";
import { LoadingLine } from "./ui/LoadingLine";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "./ui/select";
import { api } from "../lib/api";
import { Trash2, Upload } from "../lib/icons";
import { BOX_PLACES, MOTION_CHOICES, type BoxPlace, type CoverChoices, type MotionEvery } from "../lib/setVideoCovers";
import { sizeText } from "../lib/setVideo";
import type { SetVideoArtItem, SetVideoArtList } from "../lib/types";

/** What the file picker offers (the backend checks the bytes themselves). */
export const ART_ACCEPT = "image/png,image/jpeg,image/gif,video/mp4,video/quicktime,video/webm";

export interface SetVideoArtProps {
  art: SetVideoArtList | null;
  failed: string | null;
  cover: CoverChoices;
  onCover: (change: Partial<CoverChoices>) => void;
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

/** The thumbnails as object URLs, fetched once per item and revoked when it goes or the window closes. */
function useThumbs(items: readonly SetVideoArtItem[]): Record<string, string> {
  const [urls, setUrls] = useState<Record<string, string>>({});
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

export function SetVideoArt(props: SetVideoArtProps) {
  const { art, cover } = props;
  const items = art?.items ?? [];
  const thumbs = useThumbs(items);
  const input = useRef<HTMLInputElement>(null);
  const images = items.filter(item => item.kind === "image");
  const groundItem = items.find(item => item.id === cover.ground);
  const option = (item: SetVideoArtItem) => (
    <SelectItem key={item.id} value={item.id} leading={<Thumb url={thumbs[item.id]} item={item} className="h-6 w-10 shrink-0 rounded-sm" />}>
      {item.kind === "loop" ? `${itemName(item)} · κίνηση` : itemName(item)}
    </SelectItem>
  );
  return (
    <div className="space-y-4">
      <section aria-labelledby="set-video-art" className="space-y-2">
        <div className="flex items-center justify-between gap-3">
          <h4 id="set-video-art" className="micro-label">Τα αρχεία μου</h4>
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
        {items.length > 0 && (
          <ul className="divide-y divide-cm-border rounded-lg border border-cm-border">
            {items.map(item => (
              <li key={item.id} className="flex min-w-0 items-center gap-3 px-2 py-1.5">
                <Thumb url={thumbs[item.id]} item={item} className="h-9 w-16 shrink-0 rounded-md" />
                <span className="min-w-0 flex-1 truncate text-ui text-cm-text" title={item.label}>{itemName(item)}</span>
                {item.kind === "loop" && <span className="shrink-0 rounded-full bg-cm-cyan/12 px-2 py-0.5 text-2xs text-cm-cyan">κίνηση</span>}
                <Button
                  size="xs"
                  variant="ghost"
                  disabled={props.removing === item.id || props.removeBlocked !== null}
                  title={props.removeBlocked ?? undefined}
                  onClick={() => props.onRemove(item.id)}
                >
                  <Trash2 aria-hidden="true" /> Αφαίρεση
                </Button>
              </li>
            ))}
          </ul>
        )}
        {art && art.items.length > 0 && (
          <p className="text-xs text-cm-faint">{sizeText(art.bytes)} από {sizeText(art.limit)}</p>
        )}
      </section>

      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <Picker label="Φόντο" value={cover.ground} onChange={ground => props.onCover({ ground })} disabled={props.disabled}>
          <SelectItem value="style">Του στυλ</SelectItem>
          {items.map(option)}
        </Picker>
        {cover.style === "own" && (
          <Picker label="Λογότυπο" value={cover.logo} onChange={logo => props.onCover({ logo })} disabled={props.disabled}>
            <SelectItem value="cratemind">Σήμα CrateMind</SelectItem>
            <SelectItem value="none">Κανένα</SelectItem>
            {images.map(option)}
          </Picker>
        )}
        <Picker label="Κινούμενο κουτί" value={cover.box} onChange={box => props.onCover({ box })} disabled={props.disabled}>
          <SelectItem value="none">Κανένα</SelectItem>
          {items.map(option)}
        </Picker>
        {cover.box !== "none" && (
          <Picker label="Θέση" value={cover.place} onChange={place => props.onCover({ place: place as BoxPlace })} disabled={props.disabled}>
            {BOX_PLACES.map(place => <SelectItem key={place.id} value={place.id}>{place.label}</SelectItem>)}
          </Picker>
        )}
        {groundItem?.kind === "loop" && (
          <Picker label="Κίνηση φόντου" value={String(cover.every)} onChange={every => props.onCover({ every: Number(every) as MotionEvery })} disabled={props.disabled}>
            {MOTION_CHOICES.map(choice => <SelectItem key={choice.value} value={String(choice.value)}>{choice.label}</SelectItem>)}
          </Picker>
        )}
      </div>
    </div>
  );
}
