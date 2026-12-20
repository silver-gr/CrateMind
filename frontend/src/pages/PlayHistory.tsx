import { useEffect, useRef, useState, type ReactNode } from "react";
import { PageHeader } from "../components/ui/PageHeader";
import { EmptyState } from "../components/ui/EmptyState";
import { EmptyLibraryGate } from "../components/EmptyLibrary";
import { Button } from "../components/ui/button";
import { HoldButton } from "../components/ui/HoldButton";
import { KeyLabel } from "../components/ui/KeyBadge";
import { formatKey, shownKey, keyColor } from "../lib/camelot";
import { cn } from "../lib/cn";
import { HistoryIcon, ListMusic, Movie, Play, RecordingReport, Trash2 } from "../lib/icons";
import { openSetVideo } from "../lib/setVideo";
import MixDebriefDialog from "../components/MixDebriefDialog";
import { linkedPlay } from "../lib/mixDebrief";
import RecordingReviewDialog from "../components/RecordingReviewDialog";
import { api } from "../lib/api";
import { overlapping, type RecordingReviewFile } from "../lib/recordingReview";
import { usePlayer } from "../lib/player";
import {
  clock, dayLabel, groupSessionDays, playEndMs, playSourceLabel, playStartMs, playsLabel, trackName, tracksLabel, type PlaySession,
} from "../lib/playHistory";
import { usePref } from "../lib/prefs";
import { formatSetDuration } from "../lib/setDuration";
import { effectiveBpm } from "../lib/tempo";
import { bpmColor } from "../lib/bpmColor";
import { formatClock } from "../lib/trackStructure";
import { usePlayHistoryList } from "../lib/usePlayHistoryList";
import { ActionContextMenu } from "../components/ui/context-menu";
import { mapMenu } from "../lib/menus/entries";
import { useTrackMenu, type TrackMenuSubject } from "../lib/menus/useTrackMenu";
import { sessionMenuEntries } from "../lib/menus/historyMenu";
import type { PlayHistoryEntry } from "../lib/types";
import { LoadingLine } from "../components/ui/LoadingLine";
import { useListMotion } from "../lib/useListMotion";

/** What «Διαγραφή session» says on hover, on focus and after a quick tap. */
export const SESSION_DELETE_HINT = "Κράτα πατημένο για διαγραφή όλου του session";
/** The context menu holds the focus until it has closed; the delete button takes it after that. */
const MENU_CLOSE_MS = 300;

export function PlayHistoryBody({ embedded, onSetSaved }: { embedded: boolean; onSetSaved?(): void }) {
  const { playRouted } = usePlayer();
  const [keyFormat] = usePref("keyFormat");
  const { plays, sessions, hasMore, failed, loadingMore, busy, loadOlder, remove: removePlays, saveAsSet } = usePlayHistoryList({ enabled: true, offerSetLink: !embedded });
  const [selectedKey, setSelectedKey] = useState<number | null>(null);
  const deleteButton = useRef<HTMLButtonElement>(null);
  // «Αναφορά ηχογράφησης»: the recordings of the export folder, read once per visit; a failed read offers none.
  const [recordings, setRecordings] = useState<RecordingReviewFile[]>([]);
  const [debrief, setDebrief] = useState<number | null>(null);
  const [deletedLogs, setDeletedLogs] = useState<Set<string>>(() => new Set());
  const [reviewOpen, setReviewOpen] = useState(false);
  // Read again each time the window closes, so a review made meanwhile shows on the next open.
  useEffect(() => {
    if (reviewOpen) return;
    let live = true;
    api.recordingReviews().then(answer => { if (live) setRecordings(answer.recordings); }, () => {});
    const drop = () => { live = false; };
    return drop; // a named cleanup: tests/holdSites.test.tsx reads the page up to its first return with a parenthesis
  }, [reviewOpen]);

  // By membership: a session's key (its first play) changes when that play is deleted or older plays load.
  const selected = sessions.find(s => s.plays.some(play => play.id === selectedKey)) ?? sessions[0] ?? null;
  // While older pages remain, the oldest loaded session may be cut at the page boundary.
  const partial = hasMore && selected === sessions[sessions.length - 1];
  const sessionRecordings = selected ? overlapping(recordings, selected.startMs, selected.endMs) : [];
  const saveSession = async (session: PlaySession) => { if (await saveAsSet(session)) onSetSaved?.(); };

  async function remove(ids: number[], message: string) {
    // Keep the selection on what is left of the selected session (decided before the list changes).
    const gone = new Set(ids);
    const hit = selected?.plays.some(play => gone.has(play.id)) ?? false;
    const survivor = selected?.plays.find(play => !gone.has(play.id))?.id ?? null;
    if (!(await removePlays(ids, message))) return;
    if (hit) setSelectedKey(survivor);
  }

  // A play's menu: the track menu, then the row's own delete (as its trash button: no confirmation).
  const { menu: trackMenu, dialogs: trackMenuDialogs } = useTrackMenu({});
  // A play carries the plain track, without its profile's status: the menu loads the track by id.
  const playMenu = mapMenu(trackMenu, (play: PlayHistoryEntry): TrackMenuSubject => ({
    kind: "ref",
    id: play.track.id,
    placeItems: [{ type: "item", icon: Trash2, label: "Διαγραφή από το ιστορικό", danger: true, disabled: busy, onSelect: () => void remove([play.id], "Η εγγραφή διαγράφηκε") }],
  }));
  // A session in the list: save, or select it and go to its hold-to-delete button. A menu entry cannot be held, so
  // it never deletes: the focus (once the closing menu has let go of it) shows the button's hint.
  const sessionMenu = {
    entries: (session: PlaySession) => sessionMenuEntries({
      partial: hasMore && session === sessions[sessions.length - 1],
      busy,
      saveAsSet: () => void saveSession(session),
      remove: () => { setSelectedKey(session.key); window.setTimeout(() => deleteButton.current?.focus(), MENU_CLOSE_MS); },
    }),
  };

  const loggedPlay = linkedPlay(selected, deletedLogs);
  const recordingReview = <>{sessionRecordings.length > 0 && (
    <Button type="button" size="sm" variant="soft" className={loggedPlay != null ? "w-56 shrink-0" : undefined} data-recording-review onClick={() => setReviewOpen(true)}>
      <RecordingReport />Αναφορά ηχογράφησης
    </Button>
  )}{loggedPlay != null && <Button type="button" className="w-48 shrink-0" variant="soft" size="sm" data-mix-debrief
    onClick={() => setDebrief(loggedPlay)}>Απολογισμός μίξης</Button>}</>;

  return (
    <div className={embedded ? "@container/history flex h-full w-full min-h-0 min-w-0 flex-col" : "flex h-full min-h-0 flex-col"}>
      {trackMenuDialogs}
      {debrief != null && <MixDebriefDialog playId={debrief} onClose={() => setDebrief(null)}
        onDelete={id => setDeletedLogs(current => new Set(current).add(id))}/>}
      <RecordingReviewDialog open={reviewOpen} onOpenChange={setReviewOpen} files={sessionRecordings} />
      {embedded ? (
        <div className="flex shrink-0 flex-wrap items-center gap-2 px-4 py-2.5">
          <Button size="sm" variant="outline" className={loggedPlay != null ? "w-48 shrink-0" : undefined} onClick={() => openSetVideo()}><Movie aria-hidden="true" /> Πακέτο για YouTube…</Button>
          {recordingReview}
        </div>
      ) : <PageHeader icon={HistoryIcon} title="Ιστορικό" count={plays ? playsLabel(plays.length, hasMore) : null}
        subtitle="Ό,τι ακούστηκε πραγματικά στα decks, ομαδοποιημένο σε sessions (νέο session μετά από 30′ σιωπής)."
        actions={<Button size="sm" variant="outline" data-tour="youtube-pack" onClick={() => openSetVideo()}><Movie aria-hidden="true" /> Πακέτο για YouTube…</Button>}
        className="px-4 sm:px-6" />}
      {plays === null && !failed ? <LoadingLine label="Φόρτωση ιστορικού…" className="py-8" />
        : failed && plays === null ? (
          <div className={embedded ? "p-4" : "p-4 sm:p-6"}><EmptyState icon={HistoryIcon} title="Δεν φορτώθηκε το ιστορικό">Δοκίμασε ξανά σε λίγο.</EmptyState></div>
        ) : !selected ? (
          <div className={embedded ? "p-4" : "p-4 sm:p-6"}>
            {/* Nothing played yet: in an empty library the first thing to do is to add music. */}
            <EmptyLibraryGate>
              <EmptyState icon={HistoryIcon} title="Κανένα κομμάτι ακόμα">
                Ό,τι παίζει σε ένα deck για 30″ καταγράφεται εδώ, εκτός από όσα ακούς στον «Χαρακτηρισμό tracks».
              </EmptyState>
            </EmptyLibraryGate>
            {hasMore && (
              <Button type="button" size="sm" variant="ghost" className="mx-auto mt-2 flex" disabled={loadingMore} onClick={() => void loadOlder()}>
                {loadingMore ? "Φόρτωση…" : "Φόρτωσε παλιότερα"}
              </Button>
            )}
          </div>
        ) : (
          <div className={embedded ? "flex min-h-0 flex-1 flex-col overflow-hidden @min-[60rem]/history:flex-row"
            : "flex min-h-0 flex-1 flex-col overflow-y-auto lg:flex-row lg:overflow-hidden"}>
            <ActionContextMenu menu={sessionMenu} rowSelector="[data-session-key]" pick={row => sessions.find(s => s.key === Number(row.dataset.sessionKey))}>
            {/* The sessions are a full-height panel like the Library's left panel: a hairline and a fading scroll. */}
            <nav aria-label="Sessions" className={embedded
              ? "flex min-h-0 max-h-[40%] shrink-0 flex-col border-b border-cm-border bg-cm-bg-2/40 @min-[60rem]/history:max-h-none @min-[60rem]/history:w-72 @min-[60rem]/history:border-r @min-[60rem]/history:border-b-0"
              : "flex shrink-0 flex-col border-b border-cm-border bg-cm-bg-2/40 lg:min-h-0 lg:w-72 lg:border-r lg:border-b-0"}>
              <div className={embedded ? "scroll-fade-y min-h-0 flex-1 cm-no-scrollbar overflow-y-auto overscroll-contain px-3 pt-4 pb-4"
                : "scroll-fade-y px-3 pt-4 pb-4 lg:min-h-0 lg:flex-1 lg:overflow-y-auto lg:pb-24"}>
              <SessionList sessions={sessions} selectedKey={selected.key} onSelect={setSelectedKey} />
              {hasMore && (
                <Button type="button" size="sm" variant="ghost" className="mt-2 w-full" disabled={loadingMore} onClick={() => void loadOlder()}>
                  {loadingMore ? "Φόρτωση…" : "Φόρτωσε παλιότερα"}
                </Button>
              )}
              </div>
            </nav>
            </ActionContextMenu>

            <section aria-label="Session" className={embedded
              ? "flex min-h-0 min-w-0 flex-1 flex-col overflow-y-auto overscroll-contain @min-[60rem]/history:overflow-hidden"
              : "flex min-w-0 flex-1 flex-col lg:min-h-0"}>
              <div className={embedded ? "panel-head-edge flex shrink-0 flex-wrap items-center gap-3 px-4 py-2.5"
                : "panel-head-edge flex shrink-0 flex-wrap items-center gap-3 px-4 py-2.5 sm:px-6"}>
                <div className={loggedPlay != null ? "min-w-0 flex-[1_1_248px]" : "min-w-0 flex-1"}>
                  <h2 className="text-base font-semibold text-cm-text">{dayLabel(selected.startMs)}</h2>
                  <p className="text-sm text-cm-muted tabular-nums">
                    {clock(selected.startMs)}–{clock(selected.endMs)} · {tracksLabel(selected.plays.length)} · {formatSetDuration((selected.endMs - selected.startMs) / 1000)}
                  </p>
                </div>
                {partial && <span className="w-full text-xs text-cm-muted">Φόρτωσε παλιότερα για όλο το session.</span>}
                {!embedded && loggedPlay != null ? <div data-mix-actions className="flex flex-wrap gap-2">{recordingReview}</div>
                  : !embedded && recordingReview}
                <div className={loggedPlay != null ? "flex flex-wrap gap-2" : "contents"}>
                <Button type="button" size="sm" variant="soft" className={loggedPlay != null ? "w-48 shrink-0" : undefined} disabled={busy || partial} onClick={() => void saveSession(selected)}>
                  <ListMusic />Αποθήκευση ως set
                </Button>
                <HoldButton key={selected.key} ref={deleteButton} size="sm" variant="ghost" className={loggedPlay != null ? "w-44 shrink-0" : undefined} disabled={busy || partial}
                  hint={SESSION_DELETE_HINT} armedText="Πάτησε ξανά για διαγραφή όλου του session"
                  onConfirm={() => void remove(selected.plays.map(play => play.id), "Το session διαγράφηκε")}>
                  <Trash2 />Διαγραφή session
                </HoldButton>
                </div>
              </div>

              <HistoryTrackScroll embedded={embedded}>
              <div className="overflow-x-auto">
                <table className="w-full min-w-[640px] text-sm">
                  <thead>
                    <tr className="border-b border-cm-contrast/10 text-left micro-caption text-cm-faint">
                      <th scope="col" className="w-8 py-2 pr-2 font-semibold">#</th>
                      <th scope="col" className="py-2 pr-3 font-semibold">Track</th>
                      <th scope="col" className="py-2 pr-3 text-right font-semibold">BPM</th>
                      <th scope="col" className="py-2 pr-3 font-semibold">Key</th>
                      <th scope="col" className="py-2 pr-3 font-semibold">Έναρξη</th>
                      <th scope="col" className="py-2 pr-3 font-semibold">Λήξη</th>
                      <th scope="col" className="py-2 pr-3 text-right font-semibold">Διάρκεια</th>
                      <th scope="col" className="py-2 pr-3 font-semibold">Deck</th>
                      <th scope="col" className="py-2"><span className="sr-only">Ενέργειες</span></th>
                    </tr>
                  </thead>
                  <ActionContextMenu menu={playMenu} rowSelector="[data-play-id]"
                    pick={row => selected.plays.find(play => play.id === Number(row.dataset.playId))}>
                  <tbody className="divide-y divide-cm-contrast/8">
                    {selected.plays.map((play, index) => {
                      const bpm = effectiveBpm(play.track);
                      const timed = play.deck != null;
                      return (
                        <tr key={play.id} data-play-id={play.id} className="group/row transition-colors duration-150 hover:bg-cm-contrast/4">
                          <td className="py-2 pr-2 font-mono text-xs text-cm-faint tabular-nums">{index + 1}</td>
                          <td className="max-w-0 py-2 pr-3">
                            <span className="block truncate font-medium text-cm-text" title={trackName(play)}>{trackName(play)}</span>
                            <span className="block truncate text-xs text-cm-muted">{play.track.artist || "—"}</span>
                          </td>
                          <td className="py-2 pr-3 text-right font-mono text-xs tabular-nums text-cm-muted" style={{ color: bpmColor(bpm) }}>{bpm != null ? bpm.toFixed(bpm % 1 ? 1 : 0) : "—"}</td>
                          <td className="py-2 pr-3 font-mono text-xs text-cm-muted" style={{ color: keyColor(formatKey(shownKey(play.track))) }}><KeyLabel track={play.track} format={keyFormat} /></td>
                          <td className="py-2 pr-3 font-mono text-xs tabular-nums text-cm-text">{clock(playStartMs(play))}</td>
                          <td className="py-2 pr-3 font-mono text-xs tabular-nums text-cm-muted">{timed ? clock(playEndMs(play)) : "—"}</td>
                          <td className="py-2 pr-3 text-right font-mono text-xs tabular-nums text-cm-muted">{timed && play.played_seconds != null ? formatClock(play.played_seconds) : "—"}</td>
                          <td className="py-2 pr-3 whitespace-nowrap text-xs text-cm-muted">{playSourceLabel(play)}</td>
                          <td className="py-2 whitespace-nowrap text-right">
                            <Button type="button" size="icon-xs" variant="ghost" title="Αναπαραγωγή" aria-label={`Αναπαραγωγή: ${trackName(play)}`}
                              onClick={() => playRouted(play.track)}><Play /></Button>
                            <Button type="button" size="icon-xs" variant="ghost" disabled={busy} title="Διαγραφή από το ιστορικό" aria-label={`Διαγραφή από το ιστορικό: ${trackName(play)}`}
                              onClick={() => void remove([play.id], "Η εγγραφή διαγράφηκε")}><Trash2 /></Button>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                  </ActionContextMenu>
                </table>
              </div>
              </HistoryTrackScroll>
            </section>
          </div>
        )}
    </div>
  );
}

export default function PlayHistory() {
  return <PlayHistoryBody embedded={false} />;
}

function HistoryTrackScroll({ embedded, children }: { embedded: boolean; children: ReactNode }) {
  return embedded
    ? <div className="scroll-fade-y shrink-0 px-4 pt-2 pb-4 @min-[60rem]/history:min-h-0 @min-[60rem]/history:flex-1 @min-[60rem]/history:overflow-y-auto @min-[60rem]/history:overscroll-contain">{children}</div>
    : <div className="scroll-fade-y px-4 pt-2 pb-4 sm:px-6 lg:min-h-0 lg:flex-1 lg:overflow-y-auto lg:pb-24">{children}</div>;
}

/** One day's sessions: a deleted session fades out and the ones under it slide up. */
function DaySessions({ children }: { children: ReactNode }) {
  const ref = useListMotion<HTMLUListElement>();
  return <ul ref={ref} className="space-y-1">{children}</ul>;
}

/** Sessions under day headers, newest first. */
function SessionList({ sessions, selectedKey, onSelect }: { sessions: PlaySession[]; selectedKey: number; onSelect: (key: number) => void }) {
  const days = groupSessionDays(sessions);
  return (
    <div className="space-y-4">
      {days.map(day => (
        <section key={day.label} aria-label={day.label}>
          <h3 className="mb-1.5 px-1 micro-label text-cm-muted">{day.label}</h3>
          <DaySessions>
            {day.sessions.map(session => (
              <li key={session.key} data-session-key={session.key}>
                <button type="button" onClick={() => onSelect(session.key)} aria-pressed={session.key === selectedKey}
                  className={cn("flex w-full items-baseline gap-3 rounded-md px-3 py-2 text-left outline-none transition-colors duration-150 focus-visible:ring-2 focus-visible:ring-cm-cyan",
                    session.key === selectedKey ? "row-current" : "hover:bg-cm-contrast/5")}>
                  <span className="font-mono text-sm font-medium text-cm-text tabular-nums">{clock(session.startMs)}</span>
                  <span className="min-w-0 flex-1 truncate text-xs text-cm-muted">{tracksLabel(session.plays.length)}</span>
                  <span className="text-xs text-cm-faint tabular-nums">{formatSetDuration((session.endMs - session.startMs) / 1000)}</span>
                </button>
              </li>
            ))}
          </DaySessions>
        </section>
      ))}
    </div>
  );
}
