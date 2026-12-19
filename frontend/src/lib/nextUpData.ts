import { useCallback, useEffect, useRef, useState } from "react";
import { api } from "./api";
import { buildBeatGrid, gridBpm, type BeatGrid } from "./beatGrid";
import { ANALYSIS_FINISHED, BPM_UPDATED } from "./bpmUpdates";
import { TRACKS_REMOVED } from "./libraryRemoval";
import { detailTrack } from "./menus/useTrackMenu";
import type { NextUpIncoming } from "./nextUpEntry";
import { NEXT_UP_COUNT } from "./nextUp";
import { effectiveBpm } from "./tempo";
import { STRUCTURE_SURE } from "./trackStructure";
import { STRUCTURE_LABELS_CHANGED } from "./trackStructureStore";
import type { Track, TrackCue } from "./types";

export type NextUpCandidate = { track: Track; deck: NextUpIncoming };

export function savedCue(cues: readonly TrackCue[], kind: "entry" | "exit"): number | null {
  const cue = cues.find(c => c.kind === kind);
  return cue ? cue.position_ms / 1000 : null;
}

type CandidateIO = Pick<typeof api, "getTrack" | "getTrackStructure" | "getTrackCues" | "getTrackDownbeat" | "getBeatGrid">;
export async function readNextUpCandidate(id: number, io: CandidateIO = api): Promise<NextUpCandidate | null> {
  try {
    const [detail, structure, cues, downbeat, dto] = await Promise.all([
      io.getTrack(id), io.getTrackStructure(id), io.getTrackCues(id), io.getTrackDownbeat(id), io.getBeatGrid(id),
    ]);
    const track = detailTrack(detail);
    if (track.id !== id || track.missing || structure.track_id !== id || !(structure.quality >= STRUCTURE_SURE)
      || track.duration == null || !Number.isFinite(track.duration) || track.duration <= 0) return null;
    const entryCue = savedCue(cues, "entry");
    const bpm = effectiveBpm(track);
    const grid = buildBeatGrid(dto, bpm, entryCue, downbeat.downbeat_s);
    return { track, deck: { grid, bpm: gridBpm(grid, bpm) ?? bpm, position: 0, duration: track.duration, structure, entryCue, exitCue: savedCue(cues, "exit") } };
  } catch {
    return null;
  }
}

export function sameBeatGeometry(a: BeatGrid | null, b: BeatGrid | null): boolean {
  if (!a || !b || a.estimated !== b.estimated || a.overridden !== b.overridden) return false;
  if (a.kind === "straight" && b.kind === "straight") return a.period === b.period && a.anchor === b.anchor;
  return a.kind === "list" && b.kind === "list" && a.downIndex === b.downIndex
    && a.times.length === b.times.length && a.times.every((time, i) => time === b.times[i]);
}

const CACHE_CAPACITY = 4 * NEXT_UP_COUNT;

/** Fetch full data only for measured tracks among the already visible cards. The cache belongs to the mounted strip. */
export function useNextUpCandidates(idsKey: string, enabled: boolean) {
  const cache = useRef(new Map<number, Promise<NextUpCandidate | null>>());
  const version = useRef(0);
  const activeIds = useRef("");
  activeIds.current = enabled ? `,${idsKey},` : "";
  const [revision, setRevision] = useState(0);
  const [answer, setAnswer] = useState<{ idsKey: string; version: number; candidates: ReadonlyMap<number, NextUpCandidate> } | null>(null);
  const invalidate = useCallback(() => {
    version.current++;
    cache.current.clear();
    setRevision(version.current);
  }, []);
  useEffect(() => {
    if (!enabled) return;
    const events = [ANALYSIS_FINISHED, BPM_UPDATED, STRUCTURE_LABELS_CHANGED, TRACKS_REMOVED];
    events.forEach(event => window.addEventListener(event, invalidate));
    return () => {
      events.forEach(event => window.removeEventListener(event, invalidate));
      version.current++;
      cache.current.clear();
    };
  }, [enabled, invalidate]);
  useEffect(() => {
    if (!enabled || !idsKey) return;
    const ids = idsKey.split(",").map(Number);
    const requestVersion = version.current;
    const entries = cache.current;
    const unknown = ids.filter(id => !entries.has(id));
    if (unknown.length) {
      const summaries = api.getTrackStructures(unknown).catch(() => ({} as Awaited<ReturnType<typeof api.getTrackStructures>>));
      unknown.forEach(id => {
        const request = summaries.then(rows => {
          if (version.current !== requestVersion || !activeIds.current.includes(`,${id},`)) {
            if (entries.get(id) === request) entries.delete(id);
            return null;
          }
          if (!(rows[id]?.quality >= STRUCTURE_SURE)) return null;
          return readNextUpCandidate(id);
        });
        entries.set(id, request);
      });
    }
    const shortlist = ids.map(id => entries.get(id)!);
    while (entries.size > CACHE_CAPACITY) {
      const oldest = entries.keys().next().value;
      if (oldest === undefined) break;
      entries.delete(oldest);
    }
    let current = true;
    shortlist.forEach(pending => {
      void pending.then(candidate => {
        if (!candidate || !current || version.current !== requestVersion) return;
        setAnswer(last => {
          const previous = last?.idsKey === idsKey && last.version === requestVersion ? last.candidates : [];
          const candidates = new Map(previous);
          candidates.set(candidate.track.id, candidate);
          return { idsKey, version: requestVersion, candidates };
        });
      });
    });
    return () => { current = false; };
  }, [enabled, idsKey, revision]);
  return {
    version,
    invalidate,
    candidates: enabled && answer?.idsKey === idsKey && answer.version === version.current ? answer.candidates : undefined,
  };
}
