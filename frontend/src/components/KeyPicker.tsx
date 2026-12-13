import { useState } from "react";
import { toast } from "sonner";
import { api } from "../lib/api";
import { notifyBpmUpdated } from "../lib/bpmUpdates";
import { shownKey, type KeyFormat } from "../lib/camelot";
import { cn } from "../lib/cn";
import { apiMessage } from "../lib/facets";
import { Pencil } from "../lib/icons";
import { handKey, keyChangeText, keyFieldsOf, keyUndoPlan, type KeyAction } from "../lib/keyUpdates";
import type { KeyUpdate, Track } from "../lib/types";
import { Button } from "./ui/button";
import { KeyWheel } from "./ui/KeyWheel";
import { Popover, PopoverContent, PopoverTrigger } from "./ui/popover";
import { Tip } from "./ui/tooltip";

const SAFE = "Αποθηκεύεται μόνο στο CrateMind, όχι στα tags ή στο djay";
type Request = { trackId: number; name: string; before: string | null; manual: string | null; action: KeyAction; format?: KeyFormat };

const send = ({ trackId, action }: Pick<Request, "trackId" | "action">): Promise<KeyUpdate> =>
  action === "reset" ? api.resetKey(trackId) : api.setKey(trackId, action.value);

function publish(result: KeyUpdate) {
  notifyBpmUpdated(result.track_id, keyFieldsOf(result));
}

/** Toast «Αναίρεση»: the hand key from before the write is picked again, or, when there was none, the pick is removed.
 *  It works after the picker unmounts. */
function undo(request: Request) {
  send({ trackId: request.trackId, action: keyUndoPlan(request.manual) }).then(publish, error => { toast.error(apiMessage(error)); });
}

/** One key write for one track: the request, the announcement every view follows, and the toast with «Αναίρεση». */
export function changeKey(track: Track, action: KeyAction, format?: KeyFormat): Promise<void> {
  const name = `${track.artist ? `${track.artist} – ` : ""}${track.title || track.file_name}`;
  const request: Request = { trackId: track.id, name, before: shownKey(track), manual: handKey(track), action, format };
  return send(request).then(result => {
    publish(result);
    toast.info(keyChangeText(action, request.before, result.effective_key, format), {
      description: (
        <>
          <span className="block truncate text-cm-text/80">{name}</span>
          <span className="block">{action === "reset" ? "Ισχύει ξανά το αυτόματο key." : "Αποθηκεύτηκε μόνο στο CrateMind, όχι στα tags ή στο djay."}</span>
        </>
      ),
      action: { label: "Αναίρεση", onClick: () => undo(request) },
    });
  }, error => { toast.error(apiMessage(error)); });
}

/** What the picker's popover holds: the wheel, lit on the key the track shows now, and «Επαναφορά key» only while the
 *  track holds a key picked by hand. */
export function KeyPickerBody({ track, onAct }: { track: Track; onAct: (action: KeyAction) => void }) {
  return (
    <div data-key-picker className="flex w-[236px] flex-col items-center gap-2">
      <div className="self-stretch">
        <p className="micro-label">Key με το χέρι</p>
        <p className="mt-0.5 text-xs leading-snug text-cm-muted">Διάλεξε το key του κομματιού. {SAFE}.</p>
      </div>
      <KeyWheel pick size={236} selected={shownKey(track)} onSelect={code => onAct({ value: code })} />
      {handKey(track) && (
        <Button type="button" variant="outline" size="xs" className="self-stretch" onClick={() => onAct("reset")}>Επαναφορά key</Button>
      )}
    </div>
  );
}

/** The pencil beside the inspector's key pill: it opens the key wheel, and a pick writes at once (the owner's decision of
 *  2026-12-06: a key picked by hand outranks the file's tag and the three analyses, as a typed BPM does). */
export function KeyPicker({ track, format }: { track: Track; format?: KeyFormat }) {
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const act = (action: KeyAction) => {
    setOpen(false);
    if (busy || (action !== "reset" && action.value === handKey(track))) return; // in flight, or the hand key it already holds
    setBusy(true);
    void changeKey(track, action, format).finally(() => setBusy(false));
  };
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <Tip text={`Διάλεξε το key με το χέρι. ${SAFE}`} off={open}>
        <PopoverTrigger asChild>
          <button type="button" aria-label="Key με το χέρι" aria-disabled={busy || undefined}
            className={cn(
              "inline-flex h-6 min-w-[22px] cursor-pointer items-center justify-center rounded-md border border-cm-contrast/10 bg-cm-contrast/5 px-1 text-cm-muted transition",
              "hover:border-cm-cyan/40 hover:text-cm-text focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cm-cyan aria-disabled:cursor-default aria-disabled:opacity-40 aria-expanded:border-cm-cyan/40 aria-expanded:text-cm-text",
            )}>
            <Pencil aria-hidden="true" className="size-3" />
          </button>
        </PopoverTrigger>
      </Tip>
      <PopoverContent className="cm-dense w-auto p-3">
        <KeyPickerBody track={track} onAct={act} />
      </PopoverContent>
    </Popover>
  );
}
