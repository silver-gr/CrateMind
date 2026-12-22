/**
 * «Τι νέο»: the one component that shows the tour in progress (its tips: lib/tourTips.ts tipsOf(state.tour)). Mounted once in AppShell; it owns the ambient tips (one at a
 * time, paced by lib/tour.ts), the walk that «Δείξε μου» starts, and the entry card after the update. The bubble and the
 * card are portalled to <body>; nothing here is a dialog, a menu or a listbox, so hasOpenSurface() stays false and the
 * decks' keys, J/K and the controller act as before. Timers run only while needed (TICK_MS while the card waits or a tip
 * could still show; 500 ms while a bubble shows or a walk runs); none at rest.
 */
import { useCallback, useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { useLocation, useNavigate } from "react-router-dom";
import { toast } from "sonner";
import { holeRound, TourBubble, TourCard, TourSpotlight } from "./TourBubble";
import { isDesktopRuntime } from "../lib/desktopRuntime";
import { firstRunOpen } from "../lib/firstRun";
import { hasOpenSurface } from "../lib/keyboardGuard";
import { getDeckPlayState } from "../lib/lastPlayingDeck";
import { libraryView } from "../lib/libraryViews";
import { getMixSession } from "../lib/mix/mixSession";
import { anyWindowOpen, isWindowOpen, useAnyWindowOpen, type AppWindow } from "../lib/openWindows";
import { usePlayer, useTwoDeck } from "../lib/player";
import { getPref, getPrefs, usePref } from "../lib/prefs";
import { PREP_DEFAULT_QUERY } from "../lib/prepQueue";
import { openPrep } from "../lib/prepWindow";
import { recordingActive, useRecording } from "../lib/recorder";
import { anchorDomId } from "../lib/settingsSections";
import { openSettings, toggleSettings } from "../lib/settingsWindow";
import {
  blocked, candidate, CARD_DELAY_MS, endedRun, isTextEntry, LAUNCH_QUIET_MS, LINGER_MS, listTips, markSeen, newRun,
  onTourWalkRequest, onWhatsNewRequest, openWhatsNew, readTourState, relevant, SEEN_AFTER_MS, shownRun, startTourWalk,
  stepPacing, TICK_MS, TOUR_ID, tourHref, updateTourState, useTourState, walkIds, whatsNewTitle,
  type TourBlockers, type TourFacts, type TourRun, type TourTarget, type TourTip,
} from "../lib/tour";
import { findAnchor, placeBubble, visiblePart, type Box } from "../lib/tourDom";
import { anyTip, tipsOf, tourOfTip } from "../lib/tourTips";
import { visualsOpen } from "../lib/visuals";

const FAST_MS = 500;
/** A Library drawer: a non-modal dialog, which hasOpenSurface() does not see (it has no open state) and which covers the inspector. */
const DRAWER = "[role=dialog][aria-modal=false]";
/** Passes of the 500 ms re-measure a walk step waits for its control after a navigation before it docks. */
const WAIT_PASSES = 3;
/** The windows that hide a Settings step of the walk: every app window but Settings («whatsnew» is lane B's name). */
const OTHER_WINDOWS: readonly AppWindow[] = ["palette", "guide", "video", "whatsnew", "transition", "glossary", "release-history", "shortcuts", "analysis"];

/** `hole`: what the message points at, left clear of the dark layer (a docked message can point too). */
type Spot = { at: "dock"; hole?: Box } | { at: "anchor"; left: number; top: number; hole: Box } | { at: "wait"; passes: number; navigated: boolean };
type Ambient = { id: string; shownAt: number; touchedAt: number; seen: boolean };
type Walk = { ids: string[]; index: number };

/** See `scrolls`: passes of the 500 ms measure. */
const SCROLL_TRIES = 4;

/** What a Settings step lights: its rows by their labels, else its group, else the window. */
function settingsRows(target: string, rows: readonly string[] | undefined): HTMLElement[] {
  const all = rows?.length ? [...document.querySelectorAll<HTMLElement>(".cm-settings-panel [data-setting-row]")] : [];
  const named = (rows ?? []).flatMap(label => all.find(row => row.textContent?.trim().startsWith(label)) ?? []);
  if (named.length) return named;
  const group = findAnchor(`#${anchorDomId(target)}`) ?? findAnchor(".cm-settings-panel");
  return group ? [group] : [];
}

const union = (boxes: (Box | null)[]): Box | null => {
  const shown = boxes.filter((box): box is Box => box !== null);
  if (!shown.length) return null;
  const left = Math.min(...shown.map(b => b.left)), top = Math.min(...shown.map(b => b.top));
  return {
    left, top, width: Math.max(...shown.map(b => b.left + b.width)) - left, height: Math.max(...shown.map(b => b.top + b.height)) - top,
  };
};

const tipById = (id: string | undefined): TourTip | undefined => anyTip(id);
const sameTarget = (a: TourTarget | undefined, b: TourTarget | undefined) => JSON.stringify(a) === JSON.stringify(b);

function typingNow(): boolean {
  const el = typeof document === "undefined" ? null : document.activeElement as HTMLElement | null;
  if (!el || el.closest?.("[data-tour-bubble]")) return false;
  return isTextEntry({ tag: el.tagName, type: el.getAttribute("type"), editable: el.isContentEditable });
}

/** The dock as a box the bubble must keep off: the window's width, `--cm-player-height` tall; none when the anchor is in it. */
function dockBox(anchor: Box): Box | null {
  const h = Number.parseFloat(getComputedStyle(document.documentElement).getPropertyValue("--cm-player-height")) || 0;
  if (h <= 0) return null;
  const top = window.innerHeight - h;
  return anchor.top >= top ? null : { left: 0, top, width: window.innerWidth, height: h };
}

export default function TourCoach() {
  const location = useLocation();
  const navigate = useNavigate();
  const [profile] = usePref("libraryProfile");
  const twoDeck = useTwoDeck();
  const { slots } = usePlayer();
  const state = useTourState();
  const windowOpen = useAnyWindowOpen();
  const recording = useRecording();
  const desktop = isDesktopRuntime();

  const [ambient, setAmbient] = useState<Ambient | null>(null);
  const [walk, setWalk] = useState<Walk | null>(null);
  const [walkHidden, setWalkHidden] = useState(false);
  const [cardOn, setCardOn] = useState(false);
  const [spot, setSpot] = useState<Spot>({ at: "wait", passes: 0, navigated: false });
  const [announce, setAnnounce] = useState("");

  const mountedAt = useRef(Date.now());
  const run = useRef<TourRun>(newRun(Date.now()));
  const bubbleRef = useRef<HTMLDivElement | null>(null);
  const lit = useRef<HTMLElement | null>(null);
  const spotRef = useRef(spot);
  /** How many more times a Settings step may bring its rows into view: the window scrolls itself while it opens, and a user
   *  who scrolls away later is left alone. */
  const scrolls = useRef(0);
  const recorded = useRef(false);
  const lastRecording = useRef(recording.status);

  // Every value the timers and the window listeners read, kept current without re-creating them.
  const live = useRef({ location, profile, twoDeck, slots, desktop, ambient, walk, navigate });
  live.current = { location, profile, twoDeck, slots, desktop, ambient, walk, navigate };

  useEffect(() => {
    const before = lastRecording.current;
    if ((before === "on" || before === "stopping") && recording.status === "off") recorded.current = true;
    lastRecording.current = recording.status;
  }, [recording.status]);

  const putSpot = useCallback((next: Spot) => {
    const now = spotRef.current;
    if (JSON.stringify(now) === JSON.stringify(next)) return;
    spotRef.current = next;
    setSpot(next);
  }, []);

  const light = useCallback((el: HTMLElement | null) => {
    if (lit.current === el) return;
    lit.current?.removeAttribute("data-tour-on");
    lit.current = el;
    el?.setAttribute("data-tour-on", "");
  }, []);
  useEffect(() => () => light(null), [light]);

  const facts = useCallback((): TourFacts => {
    const { location: loc, profile: prof, twoDeck: two, slots: deckSlots, desktop: host } = live.current;
    const prefs = getPrefs();
    const playing = getDeckPlayState().playing;
    return {
      path: loc.pathname,
      view: loc.pathname === "/library" ? libraryView(new URLSearchParams(loc.search).get("view"), prof) : null,
      profile: prof, desktop: host, twoDeck: two,
      loaded: { A: deckSlots.A.track !== null, B: deckSlots.B.track !== null },
      playing: { A: playing.A, B: playing.B },
      recorded: recorded.current,
      prefs: {
        phraseMeter: prefs.phraseMeter, mixPointHelper: prefs.mixPointHelper, preTrigger: prefs.preTrigger,
        deckNextUp: prefs.deckNextUp, purePlay: prefs.purePlay, filterFxA: prefs.filterFxA, filterFxB: prefs.filterFxB,
        learnedDrops: prefs.learnedDrops,
      },
      has: selector => findAnchor(selector) !== null,
    };
  }, []);

  const blockers = useCallback((cardPending: boolean): TourBlockers => {
    const playing = getDeckPlayState().playing;
    return {
      setup: !getPref("profileChosen") || firstRunOpen(),
      card: cardPending,
      surface: hasOpenSurface() || document.querySelector(DRAWER) !== null,
      window: anyWindowOpen(),
      asking: document.querySelector(".cm-toast-ask") !== null,
      mix: getMixSession().status !== "idle",
      recording: recordingActive(),
      visuals: visualsOpen(),
      bothPlaying: playing.A && playing.B,
      typing: typingNow(),
      hidden: document.hidden,
    };
  }, []);

  const runTarget = useCallback((target: TourTarget) => {
    const { location: loc, navigate: go } = live.current;
    if (target.kind === "go") {
      const to = tourHref(target, loc.pathname, loc.search);
      if (to) go(to);
    } else if (target.kind === "settings") openSettings(target.target);
    else if (target.kind === "palette") window.dispatchEvent(new Event("cm:palette"));
    else if (target.kind === "prep") openPrep({ kind: "query", q: PREP_DEFAULT_QUERY });
  }, []);

  const hideAmbient = useCallback(() => {
    if (!live.current.ambient) return;
    live.current.ambient = null;
    run.current = endedRun(run.current, Date.now());
    light(null);
    setAmbient(null);
    setAnnounce("");
  }, [light]);

  const endWalk = useCallback(() => {
    live.current.walk = null;
    light(null);
    setWalk(null);
    setWalkHidden(false);
    setAnnounce("");
  }, [light]);

  // ── Where the visible bubble stands ──
  const activeTip = useCallback((): { tip: TourTip; mode: "ambient" | "walk" } | null => {
    const { walk: w, ambient: a } = live.current;
    if (w) { const tip = tipById(w.ids[w.index]); return tip ? { tip, mode: "walk" } : null; }
    if (a) { const tip = tipById(a.id); return tip ? { tip, mode: "ambient" } : null; }
    return null;
  }, []);

  const measure = useCallback((fromTick: boolean) => {
    const active = activeTip();
    if (!active) return;
    const { tip, mode } = active;
    if (mode === "walk" && tip.show?.kind === "settings") {
      // The bubble stays docked; the light falls on the rows the step is about, else on its group, else on the window. The
      // window opens with the focus in its search, so only a search that holds text counts as typing.
      const { target: group, rows } = tip.show;
      const searching = typingNow() && !!(document.activeElement as HTMLInputElement | null)?.value;
      const found = searching ? [] : settingsRows(group, rows);
      if (found.length && scrolls.current > 0) {
        const whole = found.every(row => (visiblePart(row)?.height ?? 0) >= row.getBoundingClientRect().height - 1);
        scrolls.current = whole ? 0 : scrolls.current - 1;
        const panel = found[0].closest<HTMLElement>("[data-settings-scroll]");
        if (!whole && panel) {
          const row = found[0].getBoundingClientRect();
          const bounds = panel.getBoundingClientRect();
          panel.scrollTop += row.top + row.height / 2 - bounds.top - bounds.height / 2;
        }
      }
      const part = union(found.map(visiblePart));
      light(found.length === 1 ? found[0] : null);
      putSpot(part ? { at: "dock", hole: holeRound(part) } : { at: "dock" });
      return;
    }
    if (mode === "walk" && ((!tip.anchor && !tip.fallback) || typingNow())) {
      light(null);
      putSpot({ at: "dock" });
      return;
    }
    // An ambient tip stands only by its own control; a walk step also takes its fallback (a view's caption, say).
    const target = (tip.anchor && findAnchor(tip.anchor.selector))
      || (mode === "walk" && tip.fallback && findAnchor(tip.fallback.selector)) || null;
    if (!target) {
      light(null);
      if (mode === "ambient" && (tip.needsAnchor ?? !!tip.anchor)) { hideAmbient(); return; }
      const now = spotRef.current;
      if (mode === "walk" && now.at === "wait" && now.navigated) {
        if (!fromTick) return;
        putSpot(now.passes + 1 >= WAIT_PASSES ? { at: "dock" } : { ...now, passes: now.passes + 1 });
        return;
      }
      putSpot({ at: "dock" });
      return;
    }
    const rect = target.getBoundingClientRect();
    const anchor = { left: rect.left, top: rect.top, width: rect.width, height: rect.height };
    const bubble = bubbleRef.current;
    const size = { width: bubble?.offsetWidth || 320, height: bubble?.offsetHeight || 140 };
    const place = placeBubble(anchor, size, { width: window.innerWidth, height: window.innerHeight }, dockBox(anchor));
    const hole = holeRound(visiblePart(target) ?? anchor);
    light(target);
    putSpot(place ? { at: "anchor", left: Math.round(place.left), top: Math.round(place.top), hole } : { at: "dock", hole });
  }, [activeTip, hideAmbient, light, putSpot]);

  // ── The walk ──
  const enter = useCallback((ids: string[], index: number) => {
    const tip = tipById(ids[index]);
    if (!tip) { endWalk(); return; }
    const { location: loc } = live.current;
    if (isWindowOpen("settings") && tip.show?.kind !== "settings") toggleSettings();
    const navigated = tip.show?.kind === "go" && tourHref(tip.show, loc.pathname, loc.search) !== null;
    if (tip.show) runTarget(tip.show);
    updateTourState(s => markSeen(s, [tip.id]));
    const next = { ids, index };
    scrolls.current = SCROLL_TRIES;
    live.current.walk = next;
    light(null);
    spotRef.current = { at: "wait", passes: 0, navigated };
    setSpot(spotRef.current);
    setWalk(next);
    setAnnounce(`${tip.title}. ${tip.body}`);
  }, [endWalk, light, runTarget]);

  const startWalk = useCallback((id: string) => {
    if (blockersSetup() || !readTourState(getPref("whatsNew"))) return;
    const { profile: prof, desktop: host } = live.current;
    const ids = walkIds(listTips(tipsOf(tourOfTip(id)), prof, host), id);
    if (!ids.length) return;
    hideAmbient();
    setCardOn(false);
    enter(ids, 0);
  }, [enter, hideAmbient]);

  // ── The ticks ──
  const ambientTick = useCallback((now: number) => {
    const a = live.current.ambient;
    const tip = tipById(a?.id);
    if (!a || !tip) return;
    const b = blockers(false);
    if (b.setup || b.surface || b.window || b.asking || b.mix || b.recording || b.visuals || b.typing || b.hidden
      || !relevant(tip, facts(), false)) { hideAmbient(); return; }
    const bubble = bubbleRef.current;
    if (bubble && (bubble.matches(":hover") || bubble.contains(document.activeElement))) a.touchedAt = now;
    if (now - a.touchedAt >= LINGER_MS) { hideAmbient(); return; }
    if (!a.seen && now - a.shownAt >= SEEN_AFTER_MS) {
      a.seen = true;
      updateTourState(s => markSeen(s, [a.id]));
    }
    measure(true);
  }, [blockers, facts, hideAmbient, measure]);

  const walkTick = useCallback(() => {
    const w = live.current.walk;
    const tip = tipById(w?.ids[w.index]);
    if (!w || !tip) return;
    let hidden: boolean;
    // The deck-restore question is wide and waits for an answer: a step under it could not be pressed.
    if (visualsOpen() || blockersSetup() || document.querySelector(".cm-toast-ask") !== null) hidden = true;
    else if (tip.show?.kind === "settings") hidden = OTHER_WINDOWS.some(isWindowOpen);
    else { const b = blockers(false); hidden = b.surface || b.window; }
    setWalkHidden(hidden);
    if (hidden) light(null); else measure(true);
  }, [blockers, light, measure]);

  const slowTick = useCallback((now: number) => {
    const stored = readTourState(getPref("whatsNew"));
    if (!stored) return;
    const cardPending = stored.card === "pending";
    const b = blockers(cardPending);
    if (cardPending) {
      setCardOn(now - mountedAt.current >= CARD_DELAY_MS && !blocked({ ...b, card: false }) && !live.current.walk);
      run.current = stepPacing(run.current, null, true, now).run;
      return;
    }
    if (!stored.hints) return;
    const isBlocked = blocked(b);
    const quiet = now - run.current.startedAt < LAUNCH_QUIET_MS;
    const tip = isBlocked || quiet ? null : candidate(tipsOf(stored.tour), stored, run.current, facts(), now);
    const step = stepPacing(run.current, tip, isBlocked, now);
    run.current = step.run;
    if (!step.show || !tip) return;
    run.current = shownRun(run.current, tip, now);
    const next: Ambient = { id: tip.id, shownAt: now, touchedAt: now, seen: false };
    live.current.ambient = next;
    spotRef.current = { at: "wait", passes: 0, navigated: false };
    setSpot(spotRef.current);
    setAmbient(next);
    setAnnounce(`${tip.title}. ${tip.body}`);
  }, [blockers, facts]);

  const tick = useCallback(() => {
    const now = Date.now();
    if (live.current.walk) walkTick();
    else if (live.current.ambient) ambientTick(now);
    else slowTick(now);
  }, [ambientTick, slowTick, walkTick]);
  const tickRef = useRef(tick);
  tickRef.current = tick;

  // The listeners live as long as the coach, whatever the state (with the tips off, «Δείξε μου» still starts a walk).
  const startRef = useRef(startWalk);
  startRef.current = startWalk;
  const endRef = useRef(endWalk);
  endRef.current = endWalk;
  useEffect(() => onTourWalkRequest(id => startRef.current(id)), []);
  // Opening the tour in progress answers its card; another tour's window (from «Ιστορικό εκδόσεων») leaves it waiting.
  useEffect(() => onWhatsNewRequest(tour => {
    endRef.current();
    setCardOn(false);
    updateTourState(s => s.card === "pending" && (tour === null || tour === s.tour) ? { ...s, card: "done" } : s);
  }), []);

  /** The tour in progress (its card, its toast); the newest before the state exists. */
  const tour = state?.tour ?? TOUR_ID;
  const unseenAmbient = !!state && listTips(tipsOf(state?.tour), profile, desktop).some(tip => tip.ambient && !state.seen.includes(tip.id));
  const fast = !!ambient || !!walk;
  const slow = !fast && !!state && (state.card === "pending" || (state.hints && unseenAmbient));
  useEffect(() => {
    if (!fast && !slow) return;
    const id = window.setInterval(() => tickRef.current(), fast ? FAST_MS : TICK_MS);
    return () => window.clearInterval(id);
  }, [fast, slow]);

  // A window opening or closing is checked at once (the card, an ambient tip's hide rule, a walk step's visibility), only
  // while the timers would run: at rest the coach reads nothing.
  const ticking = useRef(false);
  ticking.current = fast || slow;
  useEffect(() => { if (ticking.current) tickRef.current(); }, [windowOpen]);

  // The card is shown only while it is pending.
  useEffect(() => { if (state?.card !== "pending") setCardOn(false); }, [state?.card]);

  // The tips off from elsewhere (Settings, the window): an ambient bubble goes.
  useEffect(() => { if (state && !state.hints) hideAmbient(); }, [state, hideAmbient]);

  // Measure when a bubble appears, after a page change and when a walk step comes back.
  const activeKey = walk ? walk.ids[walk.index] : ambient?.id ?? null;
  useLayoutEffect(() => {
    if (activeKey && !walkHidden) measure(false);
  }, [activeKey, walkHidden, location.pathname, location.search, measure]);

  useEffect(() => {
    if (!activeKey) return;
    const again = () => measure(false);
    window.addEventListener("resize", again);
    window.addEventListener("scroll", again, { capture: true, passive: true });
    return () => {
      window.removeEventListener("resize", again);
      window.removeEventListener("scroll", again, { capture: true });
    };
  }, [activeKey, measure]);

  // A screenshot harness only: never in a production build.
  useEffect(() => {
    if (!import.meta.env.DEV) return;
    const holder = window as unknown as { __cratemindTour?: unknown };
    holder.__cratemindTour = {
      reset() {
        updateTourState(s => ({ ...s, seen: [], card: "pending", hints: true }));
        mountedAt.current = Date.now() - CARD_DELAY_MS;
        run.current = newRun(Date.now() - LAUNCH_QUIET_MS);
      },
      show(id: string) { startTourWalk(id); },
    };
    return () => { delete holder.__cratemindTour; };
  }, []);

  // ── What the user presses ──
  const ambientDone = (mute: boolean) => {
    const a = live.current.ambient;
    if (!a) return;
    updateTourState(s => mute ? { ...markSeen(s, [a.id]), hints: false } : markSeen(s, [a.id]));
    if (mute) toast.info("Οι συμβουλές έκλεισαν. Ανοίγουν ξανά από Ρυθμίσεις › «Γενικά» › «Βοήθεια».");
    hideAmbient();
  };

  const cardDone = (open: boolean) => {
    updateTourState(s => ({ ...s, card: "done" }));
    setCardOn(false);
    if (open) openWhatsNew();
    else toast.info(`Το «${whatsNewTitle(tour)}» βρίσκεται στην παλέτα (⌘K ή Ctrl+K) και στο κουμπί «Βοήθεια και Ρυθμίσεις» της πάνω μπάρας.`);
  };

  const docked: CSSProperties = { left: 16, bottom: windowOpen ? 16 : "calc(var(--cm-player-height, 64px) + 16px)" };
  const placed: CSSProperties = spot.at === "anchor" ? { left: spot.left, top: spot.top }
    : spot.at === "dock" ? docked : { left: 0, top: 0, visibility: "hidden" };

  let bubble: ReactNode = null;
  if (walk && !walkHidden) {
    const tip = tipById(walk.ids[walk.index]);
    if (tip) {
      const last = walk.index + 1 >= walk.ids.length;
      const action = tip.action && !sameTarget(tip.action.target, tip.show)
        ? { label: tip.action.label, onClick: () => runTarget(tip.action!.target) } : undefined;
      bubble = (
        <TourBubble ref={bubbleRef} key={`walk-${tip.id}`} mode="walk" tour={tourOfTip(tip.id) ?? tour} title={tip.title} body={tip.body}
          step={{ index: walk.index, count: walk.ids.length }} action={action} style={placed}
          onNext={() => (last ? endWalk() : enter(walk.ids, walk.index + 1))} onClose={endWalk} />
      );
    }
  } else if (!walk && ambient) {
    const tip = tipById(ambient.id);
    if (tip) {
      const action = tip.action
        ? { label: tip.action.label, onClick: () => { runTarget(tip.action!.target); ambientDone(false); } } : undefined;
      bubble = (
        <TourBubble ref={bubbleRef} key={`tip-${tip.id}`} mode="ambient" tour={tourOfTip(tip.id) ?? tour} title={tip.title} body={tip.body} action={action}
          style={placed} onOk={() => ambientDone(false)} onMute={() => ambientDone(true)} onClose={() => ambientDone(false)} />
      );
    }
  } else if (!walk && cardOn && state?.card === "pending") {
    bubble = <TourCard tour={tour} onOpen={() => cardDone(true)} onLater={() => cardDone(false)} style={docked} />;
  }

  // The card's appearance is announced too; the ambient tips and walk steps set their own line when they appear.
  const cardShown = !walk && !ambient && cardOn && state?.card === "pending";
  useEffect(() => {
    if (cardShown) setAnnounce(`Το CrateMind ενημερώθηκε στην ${tour}. Πολλά νέα, τα περισσότερα κλειστά μέχρι να τα ανοίξεις.`);
    else if (!live.current.walk && !live.current.ambient) setAnnounce("");
  }, [cardShown, tour]);

  // The dark layer stays for as long as a message shows (the owner, 2026-12-11: it lifted at any press or key, "closes
  // very easily"): only closing the message, or finishing the guide, takes it away. It still takes no pointer.
  const messageKey = bubble ? (walk ? `walk-${walk.ids[walk.index]}` : ambient ? `tip-${ambient.id}` : "card") : null;
  const hole = !cardShown && spot.at !== "wait" ? spot.hole ?? null : null;

  return (
    <>
      <span role="status" className="sr-only">{announce}</span>
      {bubble && typeof document !== "undefined"
        ? createPortal(<TourSpotlight step={messageKey} hole={hole} />, document.body) : null}
      {bubble && typeof document !== "undefined" ? createPortal(bubble, document.body) : null}
    </>
  );
}

/** The `setup` blocker alone: the profile question or the first-run step is open. */
function blockersSetup(): boolean {
  return !getPref("profileChosen") || firstRunOpen();
}
