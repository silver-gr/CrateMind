import { lazy, Suspense, useEffect, useMemo, useRef, useState } from "react";
import { Artwork } from "@/components/ui/Artwork";
import { Button } from "@/components/ui/button";
import { CommandDialog, CommandEmpty, CommandGroup, CommandInput, CommandItem, CommandList } from "@/components/ui/command";
import { Kbd, Keys } from "@/components/ui/KeyboardHint";
import { Tip } from "@/components/ui/tooltip";
import { cn } from "@/lib/cn";
import {
  ArrowRight,
  Check,
  ChevronDown,
  Grid3x3,
  Keyboard,
  ListMusic,
  Moon,
  Search,
  Split,
  Sun,
  type AppIcon,
} from "@/lib/icons";
import { hasOpenSurface, isTypingTarget } from "@/lib/keyboardGuard";
import { getPref, usePref } from "@/lib/prefs";
import { foldText } from "@/lib/queryGrammar";
import { isMacPlatform } from "@/lib/settingsWindow";
import { useTheme } from "@/lib/theme";
import type { Track } from "@/lib/types";
import { cuesFor, tracks as fixtures } from "./fixtures";
import { Player } from "./Player";
import { screenById, screens, sections, type StudioProps } from "./studio";
import { Browse } from "./screens/Browse";
import System from "./screens/System";

const Discovery = lazy(() => import("./screens/Discovery"));
const Collection = lazy(() => import("./screens/Collection"));
const Plans = lazy(() => import("./screens/Plans"));
const Performance = lazy(() => import("./screens/Performance"));

const searchKeys = isMacPlatform() ? "⌘K" : "Ctrl+K";
function Palette({
  open,
  close,
  go,
  tracks,
  pick,
}: {
  open: boolean;
  close: () => void;
  go: (id: string) => void;
  tracks: Track[];
  pick: (t: Track) => void;
}) {
  const [query, search] = useState("");
  const q = foldText(query.trim());
  return (
    <CommandDialog
      open={open}
      onOpenChange={(next) => {
        if (!next) close();
      }}
      title="Αναζήτηση"
      description="Βρες οθόνη, καλλιτέχνη ή κομμάτι"
      commandProps={{ shouldFilter: false, loop: true }}
    >
      <CommandInput value={query} onValueChange={search} placeholder="Οθόνη, καλλιτέχνης ή κομμάτι…" />
      <CommandList className="max-h-[55vh] overscroll-contain">
        <CommandEmpty>Δεν βρέθηκε αποτέλεσμα.</CommandEmpty>
        {q && (
          <CommandGroup heading="Κομμάτια">
            {tracks
              .filter((t) => foldText(t.artist + " " + t.title).includes(q))
              .map((t) => (
                <CommandItem
                  key={t.id}
                  value={"track" + t.id}
                  onSelect={() => {
                    close();
                    pick(t);
                  }}
                >
                  <Artwork seed={t.id} className="size-8" />
                  <span className="truncate">{t.title}</span>
                  <span className="ml-auto text-xs text-cm-muted">{t.artist}</span>
                </CommandItem>
              ))}
          </CommandGroup>
        )}
        {sections.map((group) => (
          <CommandGroup key={group.title} heading={group.title}>
            {group.pages
              .filter((s) => foldText([s.title, s.short, s.id, group.title].join(" ")).includes(q))
              .map((s) => (
                <CommandItem
                  key={s.id}
                  value={s.id}
                  onSelect={() => {
                    close();
                    go(s.id);
                  }}
                >
                  <s.icon />
                  {s.title}
                </CommandItem>
              ))}
          </CommandGroup>
        ))}
      </CommandList>
      <div className="flex items-center gap-2 border-t border-cm-border px-4 py-2 text-xs text-cm-muted">
        <Kbd>↑ ↓</Kbd> Επιλογή <Kbd>Enter</Kbd> Άνοιγμα <Kbd className="ml-auto">Esc</Kbd> Κλείσιμο
      </div>
    </CommandDialog>
  );
}

function Navigation({ screen, go }: Pick<StudioProps, "screen" | "go">) {
  const parent = sections.find((s) => s.pages.some((p) => p.id === screen))?.title;
  const [expanded, expand] = useState(parent);
  useEffect(() => {
    expand(parent);
  }, [parent, screen]);
  return (
    <aside className="flex w-[196px] shrink-0 flex-col border-r border-cm-border bg-cm-bg-2 xl:w-[216px]">
      <a className="flex h-16 shrink-0 items-center gap-2 px-4" href="#studio/library">
        <img className="size-8 rounded-lg" src="/icons/icon-192.png" alt="" />
        <span className="text-base font-semibold">
          CrateMind<span className="block text-2xs font-normal text-cm-muted">Design Lab · Χωρίς ήχο</span>
        </span>
      </a>
      <nav aria-label="Οθόνες" className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-2.5 py-2">
        <Button
          size="sm"
          variant={screen === "map" ? "soft" : "outline"}
          className="mb-3 w-full justify-start text-ui"
          onClick={() => go("map")}
        >
          <Grid3x3 />
          Όλες οι οθόνες<span className="ml-auto text-xs tabular-nums text-cm-muted">{screens.length}</span>
        </Button>
        {sections.map((section) => {
          const open = expanded === section.title;
          return (
            <div key={section.title} className="mb-1">
              <button
                type="button"
                className="flex h-9 w-full items-center justify-between rounded-lg px-2 text-ui font-semibold hover:bg-cm-contrast/5"
                aria-expanded={open}
                onClick={() => expand(open ? undefined : section.title)}
              >
                {section.title}
                <ChevronDown className={cn("size-3.5 text-cm-faint", !open && "-rotate-90")} />
              </button>
              {open &&
                section.pages.map(({ id, title, short, icon: Icon }) => (
                  <a
                    key={id}
                    href={"#studio/" + id}
                    title={title}
                    aria-current={screen === id ? "page" : undefined}
                    className="flex h-8 items-center gap-2.5 rounded-lg px-2 text-ui text-cm-muted hover:bg-cm-contrast/5 hover:text-cm-text aria-[current=page]:bg-cm-cyan/12 aria-[current=page]:font-semibold aria-[current=page]:text-cm-cyan"
                  >
                    <Icon className="size-4 shrink-0" />
                    <span className="truncate">{short}</span>
                  </a>
                ))}
            </div>
          );
        })}
      </nav>
      <a
        href="#balanced"
        className="flex h-11 shrink-0 items-center justify-between border-t border-cm-border px-4 text-xs text-cm-muted hover:text-cm-cyan"
      >
        Σύγκριση διατάξεων <ArrowRight className="size-4" />
      </a>
    </aside>
  );
}

function ScreenMap() {
  return (
    <div className="grid gap-x-6 gap-y-5 md:grid-cols-2 xl:grid-cols-3">
      {sections.map((s) => (
        <section key={s.title}>
          <h2 className="mb-2 flex items-center justify-between font-semibold">
            {s.title}
            <span className="text-xs font-normal text-cm-faint">{s.pages.length}</span>
          </h2>
          <div className="divide-y divide-cm-border overflow-hidden rounded-xl border border-cm-border bg-cm-panel">
            {s.pages.map(({ id, icon: Icon, title }) => (
              <a
                href={"#studio/" + id}
                key={id}
                className="group flex min-h-8 items-center gap-3 px-3 py-1.5 text-ui hover:bg-cm-cyan/10 hover:text-cm-cyan focus-visible:ring-inset"
              >
                <Icon className="size-4 shrink-0 text-cm-muted group-hover:text-cm-cyan" />
                {title}
                <ArrowRight className="ml-auto size-3.5 shrink-0 text-cm-faint" />
              </a>
            ))}
          </div>
        </section>
      ))}
    </div>
  );
}

function Tool({ icon: Icon, label, action }: { icon: AppIcon; label: string; action: () => void }) {
  return (
    <Tip text={label} side="bottom">
      <Button size="icon-sm" variant="ghost" aria-label={label} onClick={action}>
        <Icon />
      </Button>
    </Tip>
  );
}

export default function Studio({ screen }: { screen: string }) {
  const page = screenById(screen);
  const [tracks, setTracks] = useState<Track[]>(fixtures);
  const [selectedId, choose] = useState(fixtures[3].id);
  const [playingId, load] = useState(fixtures[2].id);
  const [playing, run] = useState(true);
  const [time, setTime] = useState(152);
  const [lists, setLists] = useState([
    { title: "Forest → Dawn", ids: [1, 2, 3, 5, 6, 7] },
    { title: "Twilight Garden", ids: [8, 1, 10, 3, 11] },
    { title: "Midnight Echo", ids: [6, 4, 15, 20, 7, 12, 9] },
  ]);
  const [prepared, prepare] = useState<number[]>([]);
  const [activeSet, openSet] = useState(0);
  const { title: setTitle, ids: order } = lists[activeSet];
  function patchSet(patch: Partial<(typeof lists)[number]>) {
    setLists((previous) => previous.map((set, index) => (index === activeSet ? { ...set, ...patch } : set)));
  }
  function createSet(title: string, items: Track[]) {
    setLists((previous) => [...previous, { title, ids: items.map((t) => t.id) }]);
    openSet(lists.length);
    go("sets");
  }
  const [filter, setFilter] = useState("");
  const [palette, showPalette] = useState(false);
  const [notice, notify] = useState("");
  const [theme, setTheme] = useTheme();
  const [reduced] = usePref("reduceMotion");
  const body = useRef<HTMLElement>(null);
  const selected = tracks.find((t) => t.id === selectedId)!;
  const current = tracks.find((t) => t.id === playingId)!;
  const setTracksNow = useMemo(() => order.map((id) => tracks.find((t) => t.id === id)!), [tracks, order]);
  const go = (id: string) => {
    location.hash = "studio/" + id;
  };
  function browse(q: string) {
    setFilter(q);
    go("library");
  }
  function select(t: Track) {
    choose(t.id);
  }
  function play(t: Track, seconds?: number) {
    const start = seconds ?? (getPref("loadStartPoint") === "cue" ? cuesFor(t)[0].position_ms / 1000 : 0);
    load(t.id);
    setTime(Math.max(0, Math.min(start, t.duration!)));
    run(true);
  }
  function toggle() {
    if (time >= current.duration!) setTime(0);
    run(!playing);
  }
  function seek(t: number) {
    setTime(Math.max(0, Math.min(t, current.duration!)));
  }
  function add(t: Track) {
    if (order.includes(t.id)) {
      notify("Υπάρχει ήδη στο set · " + t.title);
      return;
    }
    patchSet({ ids: [...order, t.id] });
    notify("Στο set · " + t.title);
  }
  function update(t: Track) {
    setTracks((prev) => prev.map((item) => (t.id === item.id ? t : item)));
  }
  useEffect(() => {
    document.documentElement.toggleAttribute("data-reduce-motion", reduced);
    return () => document.documentElement.removeAttribute("data-reduce-motion");
  }, [reduced]);
  useEffect(() => {
    if (!notice) return;
    const id = setTimeout(() => notify(""), 3000);
    return () => clearTimeout(id);
  }, [notice]);
  useEffect(() => {
    if (!playing) return;
    const timer = setInterval(() => setTime((t) => Math.min(t + 1, current.duration!)), 1000);
    return () => clearInterval(timer);
  }, [playing, current.id, current.duration]);
  useEffect(() => {
    if (time >= current.duration!) run(false);
  }, [time, current.duration]);
  useEffect(() => {
    document.title = (page?.title ?? "Όλες οι οθόνες") + " · CrateMind Design Lab";
    body.current?.scrollTo(0, 0);
    body.current?.focus({ preventScroll: true });
    return () => {
      document.title = "CrateMind · Design Lab";
    };
  }, [screen]);
  useEffect(() => {
    function key(e: KeyboardEvent) {
      if (e.defaultPrevented || e.repeat || e.isComposing || hasOpenSurface()) return;
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        showPalette(true);
        return;
      }
      if (e.metaKey || e.ctrlKey || e.altKey || isTypingTarget(e.target)) return;
      if (e.key === "?") {
        e.preventDefault();
        go("shortcuts");
      }
      if (e.key === "/" && screen !== "library") {
        e.preventDefault();
        showPalette(true);
      }
      if (e.key === " " && !(e.target as Element).closest("button,a,[role=button]")) {
        e.preventDefault();
        toggle();
      }
    }
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  });

  const props: StudioProps = {
    screen,
    tracks,
    selected,
    current,
    time,
    playing,
    select,
    play,
    toggle,
    seek,
    go,
    browse,
    add,
    setTitle,
    lists,
    activeSet,
    prepared,
    markReady: (id) => prepare((prev) => (prev.includes(id) ? prev : [...prev, id])),
    openSet,
    createSet,
    renameSet: (title) => patchSet({ title }),
    setTracks: setTracksNow,
    arrange: (list) => patchSet({ ids: list.map((t) => t.id) }),
    update,
  };
  return (
    <div data-studio={screen} className="flex h-full min-w-[960px] flex-col bg-cm-bg text-sm text-cm-text">
      <div className="flex min-h-0 flex-1">
        <Navigation screen={screen} go={go} />
        <div className="relative flex min-w-0 flex-1 flex-col">
          <header className="flex h-16 shrink-0 items-center gap-2 border-b border-cm-border px-5">
            <h1 className="title-display mr-auto truncate text-xl">{page?.title ?? "Όλες οι οθόνες"}</h1>
            <Button
              size="sm"
              variant="outline"
              aria-label="Αναζήτηση σε όλες τις οθόνες"
              onClick={() => showPalette(true)}
              className="min-w-44 justify-start text-ui font-normal text-cm-muted xl:min-w-64"
            >
              <Search />
              Οθόνες και tracks <Keys combo={searchKeys} className="ml-auto" />
            </Button>
            <Button size="sm" variant={screen === "sets" ? "soft" : "ghost"} onClick={() => go("sets")}>
              <ListMusic />
              Set · {order.length}
            </Button>
            {window.self === window.top && (
              <Tip text="Σύγκριση διαστάσεων" side="bottom">
                <Button asChild variant="ghost" size="icon-sm">
                  <a aria-label="Σύγκριση διαστάσεων" href={"./compare.html#studio/" + (page?.id ?? "library")}>
                    <Split />
                  </a>
                </Button>
              </Tip>
            )}
            <Tool icon={Keyboard} label="Συντομεύσεις" action={() => go("shortcuts")} />
            <Tool
              icon={theme === "dark" ? Sun : Moon}
              label="Αλλαγή θέματος"
              action={() => setTheme(theme === "dark" ? "light" : "dark")}
            />
          </header>
          <main ref={body} tabIndex={-1} className="@container min-h-0 flex-1 overflow-auto overscroll-contain p-5 outline-none">
            <Suspense fallback={<div role="status">Φόρτωση…</div>}>
              {!page ? (
                <ScreenMap />
              ) : page.area === "library" ? (
                <Browse key={screen} {...props} filter={filter} setFilter={setFilter} />
              ) : page.area === "collection" ? (
                <Collection key={screen} {...props} />
              ) : page.area === "discovery" ? (
                <Discovery key={screen} {...props} />
              ) : page.area === "plans" ? (
                <Plans key={screen} {...props} />
              ) : page.area === "performance" ? (
                <Performance key={screen} {...props} />
              ) : (
                <System key={screen} {...props} />
              )}
            </Suspense>
          </main>
          {notice && (
            <div
              role="status"
              className="pointer-events-none absolute bottom-3 left-1/2 z-40 flex max-w-[90%] -translate-x-1/2 items-center gap-2 rounded-lg border border-cm-border bg-cm-panel-2 px-3 py-2 text-ui shadow-cm-3"
            >
              <Check className="size-4 shrink-0 text-cm-cyan" />
              <span className="truncate">{notice}</span>
            </div>
          )}
        </div>
      </div>
      <Player
        track={current}
        playing={playing}
        time={time}
        layout="dense"
        controls={{
          onSeek: seek,
          onToggle: toggle,
          onSkip: (delta) => play(tracks[(tracks.indexOf(current) + delta + tracks.length) % tracks.length]),
          onReveal: () => {
            select(current);
            browse("");
          },
        }}
      />
      {palette && (
        <Palette
          open
          close={() => showPalette(false)}
          go={go}
          tracks={tracks}
          pick={(t) => {
            select(t);
            browse('title:"' + t.title + '"');
          }}
        />
      )}
    </div>
  );
}
