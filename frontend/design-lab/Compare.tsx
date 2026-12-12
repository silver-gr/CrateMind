import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import "@fontsource-variable/ibm-plex-sans";
import "@fontsource-variable/literata/opsz.css";
import "./lab.css";
import { Button } from "@/components/ui/button";
import { screenById, screens, sections } from "./studio";
import { ArrowUpRight, ChevronLeft, ChevronRight } from "@/lib/icons";

// Give each preview a real viewport so media queries, virtualization and canvas sizing all agree.
function Preview({ width, height, view, title }: { width: number; height: number; view: string; title: string }) {
  const frame = useRef<HTMLIFrameElement>(null);
  useLayoutEffect(() => {
    const element = frame.current!;
    const observer = new ResizeObserver(([entry]) => {
      element.style.transform = "scale(" + entry.contentRect.width / width + ")";
    });
    observer.observe(element.parentElement!);
    return () => observer.disconnect();
  }, [width]);
  return (
    <div className="relative overflow-hidden rounded-lg border border-cm-border" style={{ aspectRatio: width / height }}>
      <iframe
        ref={frame}
        title={title + " · " + width}
        src={"./#" + view}
        className="absolute top-0 left-0 origin-top-left"
        style={{ width, height }}
      />
    </div>
  );
}

function Compare() {
  const [hash, setHash] = useState(location.hash);
  useEffect(() => {
    const changed = () => setHash(location.hash);
    window.addEventListener("hashchange", changed);
    return () => window.removeEventListener("hashchange", changed);
  }, []);
  const current = screenById(hash.slice(8));
  function step(delta: number) {
    if (current) location.hash = "studio/" + screens[(screens.indexOf(current) + delta + screens.length) % screens.length].id;
  }
  const pairs = current
    ? [["studio/" + current.id, current.title]]
    : [
        ["dense", "Πυκνή λίστα"],
        ["audition", "Ακρόαση"],
        ["balanced", "Ισορροπία"],
      ];
  return (
    <main className="mx-auto max-w-[2520px] px-6 py-5">
      <div className="flex items-center justify-between">
        <h1 className="title-display text-xl">Design Lab · Σύγκριση διαστάσεων</h1>
        <div className="flex items-center gap-2">
          {current && (
            <Button variant="outline" size="icon-sm" aria-label="Προηγούμενη οθόνη" onClick={() => step(-1)}>
              <ChevronLeft />
            </Button>
          )}
          <select
            aria-label="Οθόνη"
            className="surface-field h-8 rounded-md border px-2 text-ui"
            value={current?.id ?? ""}
            onChange={(event) => {
              location.hash = event.target.value ? "studio/" + event.target.value : "";
            }}
          >
            <option value="">Τρεις διατάξεις</option>
            {sections.map((s) => (
              <optgroup key={s.title} label={s.title}>
                {s.pages.map((page) => (
                  <option key={page.id} value={page.id}>
                    {page.title}
                  </option>
                ))}
              </optgroup>
            ))}
          </select>
          {current && (
            <Button variant="outline" size="icon-sm" aria-label="Επόμενη οθόνη" onClick={() => step(1)}>
              <ChevronRight />
            </Button>
          )}
          <Button asChild variant="outline" size="sm">
            <a href="./#studio/map">
              Όλες οι οθόνες <ArrowUpRight />
            </a>
          </Button>
          <Button asChild variant="outline" size="sm">
            <a href="./#gallery">
              Στοιχεία <ArrowUpRight />
            </a>
          </Button>
        </div>
      </div>
      <div className="sticky top-0 z-10 grid grid-cols-[1440fr_1024fr] gap-5 bg-cm-bg py-3 font-mono text-ui text-cm-muted">
        <span>1440 × 900</span>
        <span>1024 × 768</span>
      </div>
      {pairs.map(([view, title]) => (
        <section key={view} className="mb-5">
          <h2 className="mb-2">
            <Button asChild variant="link" size="xs">
              <a href={"./#" + view}>
                {title}
                <ArrowUpRight />
              </a>
            </Button>
          </h2>
          <div className="grid grid-cols-[1440fr_1024fr] items-start gap-5">
            <Preview view={view} title={title} width={1440} height={900} />
            <Preview view={view} title={title} width={1024} height={768} />
          </div>
        </section>
      ))}
    </main>
  );
}

createRoot(document.getElementById("root")!).render(<Compare />);
