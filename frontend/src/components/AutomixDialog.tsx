import { useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { api } from "../lib/api";
import {
  AUTOMIX_COPY, AUTOMIX_MAX, closeAutomix, describeList, listTitle, orderTracks, planKey, setAutomixForm, skippedNote, usable,
  useAutomixForm, useAutomixSource, type AutomixPlan, type AutomixSource,
} from "../lib/automix";
import { apiMessage } from "../lib/facets";
import { detailTrack } from "../lib/menus/useTrackMenu";
import { pickNext } from "../lib/mix/endlessFeed";
import { getMixSession } from "../lib/mix/mixSession";
import { createSecondPress, shouldRequireSecondPress, startListMix } from "../lib/mix/mixStart";
import { getMixer } from "../lib/mixer";
import { usePlayer } from "../lib/player";
import { excludedTracks, sessionDeckLoads } from "../lib/nextUp";
import { getPref, usePref } from "../lib/prefs";
import { MIX_COPY } from "../lib/transitions/copy";
import { AutomixView } from "./AutomixView";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "./ui/dialog";

type Listed = ReturnType<typeof usable>;
type Answer = AutomixPlan | { error: string };

/** One number per opened source: a new source mounts a fresh window, so nothing of the last one carries over. */
const sourceKeys = new WeakMap<AutomixSource, number>();
let lastKey = 0;
function sourceKey(source: AutomixSource): number {
  let k = sourceKeys.get(source);
  if (k === undefined) { k = ++lastKey; sourceKeys.set(source, k); }
  return k;
}

/** «Αυτόματη μίξη»: a selection or a crate as a mix with no saved set. Mounted once (MixConductor); opened by the menus. */
export default function AutomixDialog() {
  const source = useAutomixSource();
  if (!source) return null;
  return <AutomixWindow key={sourceKey(source)} source={source} />;
}

function AutomixWindow({ source }: { source: AutomixSource }) {
  const form = useAutomixForm();
  const [timing, setTiming] = usePref("transitionStructureTiming");
  const [keyFormat] = usePref("keyFormat");
  const { slots, load, deckIsPlaying } = usePlayer();
  const press = useRef(createSecondPress());
  const [listed, setListed] = useState<Listed | null>(() => (source.kind === "tracks" ? usable(source.tracks) : null));
  const [listError, setListError] = useState<string | null>(null);
  const [listTry, setListTry] = useState(0);
  const [answers, setAnswers] = useState<Record<string, Answer>>({});
  const [planTry, setPlanTry] = useState(0);
  const [noPick, setNoPick] = useState(false);
  const slotsRef = useRef(slots);
  slotsRef.current = slots;
  // Requests per key, in flight or answered: a key is asked at most once per source, and a toggle never asks twice.
  const asked = useRef(new Map<string, Promise<AutomixPlan>>());
  const control = useRef<AbortController | null>(null);

  // One controller per source: a new source or the closing aborts it and drops every request it made.
  useEffect(() => {
    const ctl = new AbortController();
    control.current = ctl;
    asked.current = new Map();
    setAnswers({});
    return () => { ctl.abort(); asked.current = new Map(); };
  }, [source]);

  useEffect(() => {
    if (source.kind === "tracks") { setListed(usable(source.tracks)); return; }
    const ctl = control.current;
    const current = () => control.current === ctl && !ctl?.signal.aborted;
    setListed(null);
    setListError(null);
    setNoPick(false);
    if (source.kind === "from") {
      // The second track comes from the recommender, whatever the mode: switching the mode only resolves the pair.
      const { track } = source;
      pickNext(track.id, new Set([track.id]), {
        recommend: api.recommend,
        getTrack: id => api.getTrack(id).then(detailTrack),
        excluded: () => excludedTracks({ A: slotsRef.current.A.track?.id ?? null, B: slotsRef.current.B.track?.id ?? null },
          [...getPref("recentDeckLoads"), ...sessionDeckLoads()], Date.now()),
      })
        .then(next => { if (!current()) return; if (next) setListed(usable([track, next])); else { setNoPick(true); setListed(usable([track])); } })
        .catch(e => { if (current()) setListError(apiMessage(e)); });
      return;
    }
    api.listTracks(source.crate.query, AUTOMIX_MAX + 1)
      .then(rows => { if (current()) setListed(usable(rows, rows.length > AUTOMIX_MAX)); })
      .catch(e => { if (current()) setListError(apiMessage(e)); });
  }, [source, listTry]);

  const from = source.kind === "from";
  // «Αυτόματη μίξη από εδώ…» is never sorted and always goes on with suggestions.
  const sort = !from && form.sort;
  const endless = from || form.endless;
  const ids = listed ? listed.tracks.map(t => t.id) : [];
  const needPlan = form.mode === "mix" || sort;
  const key = listed && needPlan && ids.length >= 2 ? planKey(ids, sort) : null;

  useEffect(() => {
    const ctl = control.current;
    if (key === null || !ctl || asked.current.has(key)) return;
    setAnswers(a => { if (!(key in a)) return a; const { [key]: _, ...rest } = a; return rest; });
    const request = api.automixPlan(sort ? { track_ids: ids, sort } : { track_ids: ids }, ctl.signal);
    asked.current.set(key, request);
    request
      .then(plan => { if (control.current === ctl && !ctl.signal.aborted) setAnswers(a => ({ ...a, [key]: plan })); })
      .catch(e => {
        if (asked.current.get(key) === request) asked.current.delete(key);
        if (control.current === ctl && !ctl.signal.aborted) setAnswers(a => ({ ...a, [key]: { error: apiMessage(e) } }));
      });
    // `ids` and `sort` are in `key`.
  }, [key, planTry]);

  const answer = key !== null ? answers[key] : undefined;
  const plan = answer && !("error" in answer) ? answer : null;
  const planError = answer && "error" in answer ? answer.error : null;
  const ordered = listed ? (plan ? orderTracks(listed.tracks, plan.track_ids) : listed.tracks) : [];
  const canStart = !!listed && ordered.length >= 2 && (!needPlan || plan !== null);
  const title = listTitle(source, ordered.length);

  const notes: string[] = [];
  if (listed?.cut) notes.push(AUTOMIX_COPY.cut);
  const skipped = skippedNote((listed?.skipped ?? 0) + (plan?.skipped.length ?? 0));
  if (skipped) notes.push(skipped);
  if (sort && plan?.sort_refused === "too_many") notes.push(AUTOMIX_COPY.tooMany);
  if (sort && plan?.sort_refused === "no_gain") notes.push(AUTOMIX_COPY.noGain);
  if (noPick) notes.push(AUTOMIX_COPY.noPick);
  else if (listed && listed.tracks.length < 2) notes.push(AUTOMIX_COPY.needTwo);

  const loading = !listed ? (listError ? null : from ? AUTOMIX_COPY.picking : AUTOMIX_COPY.loadingTracks)
    : key !== null && answer === undefined ? (sort ? AUTOMIX_COPY.loadingSort : AUTOMIX_COPY.loadingPlan) : null;
  const error = !listed ? listError : planError;
  const retry = () => { if (!listed) setListTry(n => n + 1); else setPlanTry(n => n + 1); };
  const description = listed ? describeList(source, listed.tracks)
    : source.kind === "crate" ? `Crate «${source.crate.name}»` : source.kind === "from" ? listTitle(source, 0) : "";
  const numbers = sort && plan?.sorted && plan.before && plan.after ? { before: plan.before, after: plan.after } : null;

  // A plain function: the deck loads must run inside the click to unlock the audio.
  function start() {
    if (!canStart) return;
    if (shouldRequireSecondPress(slots, deckIsPlaying, new Set(ordered.map(t => t.id)), getMixSession()) && !press.current.confirm(Date.now())) { toast.info(MIX_COPY.pressAgain); return; }
    press.current.reset();
    if (startListMix({ load, mixer: getMixer }, { title, tracks: ordered, transitions: plan?.transitions ?? [], plain: form.mode === "play", endless })) closeAutomix();
  }

  return (
    <Dialog open onOpenChange={open => { if (!open) closeAutomix(); }}>
      <DialogContent className="flex max-h-[88vh] flex-col sm:max-w-2xl" aria-describedby={undefined}>
        <DialogHeader>
          <DialogTitle>{AUTOMIX_COPY.title}</DialogTitle>
        </DialogHeader>
        <AutomixView description={description} form={form} onForm={setAutomixForm} timing={timing} onTiming={setTiming} from={from}
          numbers={numbers} notes={notes} loading={loading} error={error} onRetry={retry} tracks={ordered} keyFormat={keyFormat}
          canStart={canStart} onStart={start} onCancel={closeAutomix} />
      </DialogContent>
    </Dialog>
  );
}
