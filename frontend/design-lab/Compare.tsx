import { useLayoutEffect, useRef } from "react";
import { createRoot } from "react-dom/client";
import "@fontsource-variable/ibm-plex-sans";
import "@fontsource-variable/literata/opsz.css";
import "./lab.css";
import { Button } from "@/components/ui/button";
import { ArrowUpRight } from "@/lib/icons";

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
  return <div className="relative overflow-hidden rounded-lg border border-cm-border" style={{ aspectRatio: width / height }}>
    <iframe ref={frame} title={title + " · " + width} src={"./#" + view}
      className="absolute top-0 left-0 origin-top-left" style={{ width, height }} />
  </div>;
}

function Compare() {
  return <main className="mx-auto max-w-[2520px] px-6 py-5">
    <div className="flex items-center justify-between">
      <h1 className="title-display text-xl">Design Lab · Σύγκριση διαστάσεων</h1>
      <Button asChild variant="outline" size="sm"><a href="./#gallery">Στοιχεία <ArrowUpRight /></a></Button>
    </div>
    <div className="sticky top-0 z-10 grid grid-cols-[1440fr_1024fr] gap-5 bg-cm-bg py-3 font-mono text-ui text-cm-muted">
      <span>1440 × 900</span><span>1024 × 768</span>
    </div>
    {[["dense", "Πυκνή λίστα"], ["audition", "Ακρόαση"], ["balanced", "Ισορροπία"]].map(([view, title]) =>
      <section key={view} className="mb-5">
        <h2 className="mb-2"><Button asChild variant="link" size="xs"><a href={"./#" + view}>{title}<ArrowUpRight /></a></Button></h2>
        <div className="grid grid-cols-[1440fr_1024fr] items-start gap-5">
          <Preview view={view} title={title} width={1440} height={900} />
          <Preview view={view} title={title} width={1024} height={768} />
        </div>
      </section>)}
  </main>;
}

createRoot(document.getElementById("root")!).render(<Compare />);
