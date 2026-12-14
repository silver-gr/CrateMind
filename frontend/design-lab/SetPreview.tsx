import { useState } from "react";
import SetStatsLine from "@/components/SetStatsLine";
import TrackTable from "@/components/TrackTable";
import SetSplitActions from "@/components/library/SetSplitActions";
import { EmptyState } from "@/components/ui/EmptyState";
import { ListMusic } from "@/lib/icons";
import { Input } from "@/components/ui/input";
import { splitSetMenuEntries, splitSetTools } from "@/lib/menus/setMenu";
import type { MenuEntry } from "@/lib/menus/entries";
import type { SetAnalysis, Track } from "@/lib/types";
import { tracks } from "./fixtures";
import LabSetSelect from "./LabSetSelect";

type PreviewSet = { id: number; title: string; tracks: Track[] };
const unavailable = () => {};
const fixtureEntry = (entry: MenuEntry): MenuEntry =>
  entry.type === "sub" || (entry.type === "item" && (entry.danger || entry.onSelect === unavailable))
    ? { ...entry, disabled: true } : entry;

export function SetPreview({ onPlay, currentId }: { onPlay: (track: Track) => void; currentId: number }) {
  const [sets, setSets] = useState<PreviewSet[]>([
    { id: 1, title: "Από το σούρουπο", tracks: tracks.slice(0, 7) },
    { id: 2, title: "Μετά τα μεσάνυχτα", tracks: tracks.slice(8, 15) },
  ]);
  const [activeId, setActiveId] = useState(1);
  const [draft, setDraft] = useState<string | null>(null);
  const active = sets.find(set => set.id === activeId)!;
  const rows = active.tracks.map((track, position) => ({ track, position, profile: null }));
  const analysis: SetAnalysis = {
    track_count: rows.length, total_duration: active.tracks.reduce((sum, track) => sum + (track.duration ?? 0), 0),
    bpm_curve: active.tracks.map(track => track.bpm ?? null),
    energy_curve: active.tracks.map(track => track.energy ?? null),
    darkness_curve: active.tracks.map(track => track.darkness ?? null),
    repeated_artists: {}, risky_tracks: [], not_approved: [], transition_warnings: [], style_breaks: [],
  };

  function add(duplicate = false) {
    const id = Math.max(...sets.map(set => set.id)) + 1;
    setSets(previous => [...previous, {
      id, title: duplicate ? `${active.title} · αντίγραφο` : `Νέο set ${id}`,
      tracks: duplicate ? [...active.tracks] : [],
    }]);
    setDraft(null);
    setActiveId(id);
  }
  function rename() {
    const title = draft?.trim();
    if (title) setSets(previous => previous.map(set => set.id === activeId ? { ...set, title } : set));
    setDraft(null);
  }
  const actions = {
    duplicate: () => add(true), rename: () => setDraft(active.title),
    autoSet: { disabled: true, run: unavailable }, improveOrder: { disabled: true, run: unavailable },
    gigPrep: { disabled: true, run: unavailable }, prep: unavailable,
    exportAs: unavailable, exportRekordbox: unavailable, remove: unavailable,
  };

  return <div data-set-preview className="@container/set-rows flex min-h-0 flex-1 flex-col">
    <div className="cm-page-header panel-head-edge flex shrink-0 flex-col gap-y-1 rounded-t-2xl bg-cm-bg px-3 py-3">
      <SetSplitActions menu={splitSetMenuEntries(actions).map(fixtureEntry)}
        tools={splitSetTools(actions).map(tool => ({ ...tool, entry: fixtureEntry(tool.entry) }))}
        stats={<SetStatsLine analysis={analysis} rows={rows} className="min-w-0 h-5 overflow-hidden" />}
        selector={draft !== null ? <Input autoFocus aria-label="Όνομα set" value={draft}
          onChange={event => setDraft(event.target.value)} onBlur={rename}
          onFocus={event => event.currentTarget.select()}
          onKeyDown={event => {
            if (event.key === "Enter") { event.preventDefault(); event.currentTarget.blur(); }
            if (event.key === "Escape") { event.preventDefault(); setDraft(null); }
          }} /> : <LabSetSelect sets={sets} value={activeId} onChange={setActiveId} onNew={() => add()}
          ariaLabel="Ενεργό set" triggerClassName="h-8 w-full min-w-0 text-sm font-semibold text-cm-text data-[size=default]:h-8" />} />
    </div>
    <div className="min-h-0 flex-1 overflow-hidden">
      {rows.length === 0 ? <EmptyState icon={ListMusic} title="Άδειο set" className="m-4">Για ακρόαση διάλεξε ένα από τα έτοιμα sets.</EmptyState> :
      <TrackTable tracks={active.tracks} variant="compact" selectedId={currentId}
        onSelect={id => {
          const track = active.tracks.find(track => track.id === id);
          if (track) onPlay(track);
        }} onPlay={onPlay} />}
    </div>
  </div>;
}
