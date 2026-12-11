import { AUTOMIX_COPY, sortLine, type AutomixForm, type AutomixNumbers } from "../lib/automix";
import { formatKey, shownKey, type KeyFormat } from "../lib/camelot";
import { trackLine } from "../lib/menus/trackMenu";
import { effectiveBpm } from "../lib/tempo";
import type { Track } from "../lib/types";
import { Button } from "./ui/button";
import { ChoiceSwitch, type ChoiceOption } from "./ui/ChoiceSwitch";
import { LoadingLine } from "./ui/LoadingLine";
import { Switch } from "./ui/switch";

const MODES: readonly ChoiceOption<AutomixForm["mode"]>[] = [
  { value: "mix", label: AUTOMIX_COPY.mix },
  { value: "play", label: AUTOMIX_COPY.play },
];

export interface AutomixViewProps {
  description: string;
  form: AutomixForm;
  onForm: (patch: Partial<AutomixForm>) => void;
  /** «Χρονισμός από τη δομή» (the preference itself). */
  timing: boolean;
  onTiming: (on: boolean) => void;
  /** «Αυτόματη μίξη από εδώ…»: no sort, and «Συνέχεια με προτάσεις» always on. */
  from?: boolean;
  /** The sort's numbers, shown only for an order that changed. */
  numbers: { before: AutomixNumbers; after: AutomixNumbers } | null;
  notes: string[];
  /** The waiting line's text; null when nothing is awaited. */
  loading: string | null;
  error: string | null;
  onRetry: () => void;
  /** The order the mix will play. */
  tracks: Track[];
  keyFormat: KeyFormat;
  canStart: boolean;
  onStart: () => void;
  onCancel: () => void;
}

/** The «Αυτόματη μίξη» dialog's body and buttons. No portal, so a test renders it in place. */
export function AutomixView(p: AutomixViewProps) {
  const mix = p.form.mode === "mix";
  return (
    <div className="flex min-h-0 flex-1 flex-col gap-4" aria-busy={p.loading ? true : undefined} data-automix>
      <p className="text-sm text-cm-muted" data-automix-description>{p.description}</p>

      <div className="space-y-1.5">
        <div className="flex items-center gap-3 text-sm text-cm-text">
          <span>{AUTOMIX_COPY.mode}</span>
          <ChoiceSwitch<AutomixForm["mode"]> ariaLabel={AUTOMIX_COPY.mode} value={p.form.mode} options={MODES}
            onChange={mode => { if (mode !== p.form.mode) p.onForm({ mode }); }} />
        </div>
        <p className="text-xs text-cm-faint">{mix ? AUTOMIX_COPY.mixHelp : AUTOMIX_COPY.playHelp}</p>
      </div>

      <div className="space-y-3">
        {!p.from && (
          <label className="flex items-start gap-2 text-sm text-cm-text" data-automix-sort>
            <Switch className="mt-0.5" checked={p.form.sort} onCheckedChange={sort => { if (sort !== p.form.sort) p.onForm({ sort }); }} />
            <span>
              {AUTOMIX_COPY.sort}
              <span className="block text-xs text-cm-faint">{AUTOMIX_COPY.sortHelp}</span>
            </span>
          </label>
        )}
        <label className="flex items-start gap-2 text-sm text-cm-text" data-automix-endless>
          <Switch className="mt-0.5" checked={p.from || p.form.endless} disabled={p.from}
            onCheckedChange={endless => { if (endless !== p.form.endless) p.onForm({ endless }); }} />
          <span>
            {AUTOMIX_COPY.endless}
            <span className="block text-xs text-cm-faint">{AUTOMIX_COPY.endlessHelp}</span>
          </span>
        </label>
        {mix && (
          <label className="flex items-start gap-2 text-sm text-cm-text" data-automix-timing>
            <Switch className="mt-0.5" checked={p.timing} onCheckedChange={on => { if (on !== p.timing) p.onTiming(on); }} />
            <span>
              {AUTOMIX_COPY.timing}
              <span className="block text-xs text-cm-faint">{AUTOMIX_COPY.timingHelp}</span>
            </span>
          </label>
        )}
      </div>

      {p.numbers && <p className="font-mono text-xs tabular-nums text-cm-cyan" data-automix-sort-line>{sortLine(p.numbers.before, p.numbers.after)}</p>}
      {p.notes.length > 0 && (
        <ul className="space-y-0.5 text-xs text-cm-muted" data-automix-notes>
          {p.notes.map(note => <li key={note}>{note}</li>)}
        </ul>
      )}
      {p.loading ? <LoadingLine label={p.loading} className="py-4" />
        : p.error ? (
          <div role="alert" className="flex items-center gap-3 text-sm text-cm-rose" data-automix-error>
            <span className="min-w-0 flex-1">{p.error}</span>
            <Button type="button" variant="outline" size="xs" onClick={p.onRetry}>{AUTOMIX_COPY.retry}</Button>
          </div>
        ) : null}

      {p.tracks.length > 0 && (
        <ol className="scroll-fade-y min-h-0 flex-1 divide-y divide-cm-border overflow-y-auto rounded-lg border border-cm-border" data-automix-list>
          {p.tracks.map((track, at) => {
            const bpm = effectiveBpm(track);
            const name = trackLine(track);
            return (
              <li key={`${track.id}`} className="flex items-center gap-2 px-2 py-1.5" data-track={track.id}>
                <span className="w-6 shrink-0 text-right font-mono text-2xs tabular-nums text-cm-faint">{at + 1}</span>
                <span className="min-w-0 flex-1 truncate text-ui text-cm-text" title={name}>{name}</span>
                <span className="shrink-0 font-mono text-2xs tabular-nums text-cm-muted">
                  {formatKey(shownKey(track), null, p.keyFormat)} · {bpm ? Math.round(bpm * 10) / 10 : "—"}
                </span>
              </li>
            );
          })}
        </ol>
      )}

      <div className="flex justify-end gap-2">
        <Button type="button" variant="outline" onClick={p.onCancel}>{AUTOMIX_COPY.cancel}</Button>
        <Button type="button" disabled={!p.canStart} onClick={p.onStart} data-automix-start>{AUTOMIX_COPY.start}</Button>
      </div>
    </div>
  );
}
