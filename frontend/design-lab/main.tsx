import { lazy, Suspense, useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import "@fontsource-variable/ibm-plex-sans";
import "@fontsource-variable/literata/opsz.css";
import "@fontsource-variable/jetbrains-mono";
import "./lab.css";
import { Button } from "@/components/ui/button";
import { TooltipProvider } from "@/components/ui/tooltip";
import { ChoiceSwitch } from "@/components/ui/ChoiceSwitch";
import { useTheme } from "@/lib/theme";
import { Grid3x3, Headphones, LayoutGrid, ListMusic, Moon, Palette, RotateCcw, Split, Sun } from "@/lib/icons";
import { refreshLibraryState } from "@/lib/libraryState";
import { tracks } from "./fixtures";
import { Gallery } from "./Gallery";
import { Workspace } from "./Workspace";

const Studio = lazy(() => import("./StudioShell"));
const views = [
  { value: "dense", label: <><ListMusic />Πυκνή λίστα</> },
  { value: "audition", label: <><Headphones />Ακρόαση</> },
  { value: "balanced", label: <><LayoutGrid />Ισορροπία</> },
  { value: "gallery", label: <><Palette />Στοιχεία</> },
] as const;

function Lab() {
  const [hash, setHash] = useState(location.hash);
  useEffect(() => {
    const changed = () => setHash(location.hash);
    window.addEventListener("hashchange", changed);
    return () => window.removeEventListener("hashchange", changed);
  }, []);
  const view = views.find(v => "#" + v.value === hash)?.value ?? "dense";
  const [theme, setTheme] = useTheme();
  if (hash.startsWith("#studio/")) return <Suspense fallback={<div role="status">Φόρτωση…</div>}><Studio screen={hash.slice(8)} /></Suspense>;
  return <div className="flex h-full min-w-[940px] flex-col bg-cm-bg text-cm-text">
    <header className="flex shrink-0 items-center justify-between gap-3 border-b border-cm-border bg-cm-bg-2 px-6 py-3">
      <div className="flex items-center gap-2 text-sm font-semibold">
        <img src="/icons/icon-192.png" className="size-7 rounded-md" alt="CrateMind" />Design Lab
      </div>
      <ChoiceSwitch className="[&_button]:flex [&_button]:items-center [&_button]:gap-1.5 [&_svg]:size-4" ariaLabel="Προβολή" options={views} value={view} onChange={value => {
        history.replaceState(null, "", "#" + value);
        setHash("#" + value);
      }} />
      <div className="flex items-center gap-1 text-xs text-cm-muted">
        <span className="mr-2 hidden xl:inline">Δείγμα χωρίς ήχο</span>
        {window.self === window.top && <Button asChild size="sm" variant="soft"><a href="#studio/map"><Grid3x3 />Όλες οι οθόνες</a></Button>}
        {window.self === window.top && <Button asChild size="icon-sm" variant="ghost">
          <a href="./compare.html" title="Σύγκριση διαστάσεων" aria-label="Σύγκριση διαστάσεων"><Split /></a>
        </Button>}
        <Button size="icon-sm" variant="ghost" title="Αλλαγή θέματος" aria-label="Αλλαγή θέματος" onClick={() => setTheme(theme === "dark" ? "light" : "dark")}>
          {theme === "dark" ? <Sun /> : <Moon />}
        </Button>
        <Button size="icon-sm" variant="ghost" title="Επαναφορά δείγματος" aria-label="Επαναφορά δείγματος" onClick={() => location.reload()}><RotateCcw /></Button>
      </div>
    </header>
    <Workspace layout={view === "gallery" ? null : view} />
    {view === "gallery" && <Gallery />}
  </div>;
}

// Let the real table render its empty-search state without probing the app's settings or catalog.
await refreshLibraryState(async () => ({ configured: 0, connected: 0, tracks: tracks.length, job: null }));
createRoot(document.getElementById("root")!).render(<TooltipProvider delayDuration={300}><Lab /></TooltipProvider>);
