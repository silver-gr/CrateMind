import { api } from "./api";
import { getMixSession, stopMixSession } from "./mix/mixSession";
import { getPref, setPref } from "./prefs";
import { withPlan } from "./setClock";
import { forgetSetTarget } from "./setTargets";
import type { DJSet } from "./types";

/** «Δημιουργία αντιγράφου»: a new set «… (αντίγραφο)» with the same tracks in the same order. */
export async function duplicateSetById(id: number, title: string): Promise<DJSet> {
  const { tracks } = await api.getSet(id);
  const copy = await api.createSet(`${title || "Set"} (αντίγραφο)`);
  for (const row of tracks) await api.addSetTrack(copy.id, row.track.id);
  return copy;
}

/** Deletes a set (after its confirmation): a running mix of it stops, it leaves the «Προσθήκη σε set» order, its
 *  «Ρολόι βραδιάς» plan is dropped and, when it was the active set, `setsLastId` is cleared. */
export async function deleteSetAndCleanUp(id: number): Promise<void> {
  await api.deleteSet(id);
  if (getMixSession().setId === id) stopMixSession("set-deleted");
  forgetSetTarget(id);
  // Its «Ρολόι βραδιάς» plan goes with it: set ids are given out again, and a new set must not find an old plan.
  setPref("setClocks", withPlan(getPref("setClocks"), id, null));
  // It is no longer the active set: a later set given the same id must not become active by it.
  if (getPref("setsLastId") === id) setPref("setsLastId", null);
}
