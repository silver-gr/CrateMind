import { useEffect, useLayoutEffect } from "react";
import { Navigate, useSearchParams } from "react-router-dom";
import { Button } from "../components/ui/button";
import { DialogTitle } from "../components/ui/dialog";
import { GlassPanel } from "../components/ui/GlassPanel";
import { ReadingContents } from "../components/ReadingContents";
import { CHANGELOG_TITLE, openReleaseHistory, REPOSITORY } from "../lib/appInfo";
import { ArrowUpRight, HistoryIcon, Waypoints } from "../lib/icons";
import { RELEASE_HISTORY } from "../lib/releaseHistory";
import { openWhatsNew, WHATS_NEW_TITLE } from "../lib/tour";
import { useReadingContents } from "../lib/useReadingContents";

const archiveDate = new Intl.DateTimeFormat("el-GR", { dateStyle: "short", timeZone: "UTC" });
const articleDate = new Intl.DateTimeFormat("el-GR", { dateStyle: "long", timeZone: "UTC" });
const versions = RELEASE_HISTORY.map(release => release.version);
const contents = RELEASE_HISTORY.map(({ version, date }) => ({
  id: version,
  label: (
    <span className="flex items-center justify-between gap-2 tabular-nums">
      <span className="font-mono text-xs">{version}</span>
      <time dateTime={date} className="text-xs font-normal text-cm-muted">{archiveDate.format(new Date(date))}</time>
    </span>
  ),
}));

function Release({ release }: { release: (typeof RELEASE_HISTORY)[number] }) {
  const versionLabel = release.version.includes("-rc.") ? "Υποψήφια έκδοση" : "Έκδοση";
  return (
    <article data-reading-section={release.version} aria-labelledby={`release-${release.version}-title`}>
      <GlassPanel className="p-4 sm:p-6">
        <header>
          <p className="flex flex-wrap items-baseline gap-x-2 gap-y-1 text-xs text-cm-muted tabular-nums">
            <span className="font-medium text-cm-text">{versionLabel} <span className="font-mono">{release.version}</span></span>
            <span aria-hidden="true">·</span>
            <time dateTime={release.date}>{articleDate.format(new Date(release.date))}</time>
          </p>
          <h2 id={`release-${release.version}-title`} className="title-display mt-2 text-xl leading-snug text-balance text-cm-text sm:text-2xl">{release.title}</h2>
          <p className="mt-3 max-w-[65ch] text-sm leading-6 text-cm-text">{release.summary}</p>
        </header>

        {release.changes.length > 0 && (
          <ul role="list" className="mt-5 divide-y divide-cm-border border-t border-cm-border">
            {release.changes.map(({ title, body }) => (
              <li key={title} className="py-3.5">
                <h3 className="text-ui leading-5 font-semibold text-cm-text">{title}</h3>
                <p className="mt-1 max-w-[65ch] text-sm leading-6 text-cm-muted">{body}</p>
              </li>
            ))}
          </ul>
        )}

        <footer className="mt-3 flex flex-wrap items-center gap-x-5 gap-y-2 border-t border-cm-border pt-4">
          {(release.version === "1.0.0-rc.4" || release.version === "1.0.0") && (
            <Button type="button" variant="outline" size="sm" onClick={openWhatsNew}>
              <Waypoints aria-hidden="true" />
              {WHATS_NEW_TITLE}
            </Button>
          )}
          <a href={`${REPOSITORY}/releases`} target="_blank" rel="noopener noreferrer"
            className="inline-flex min-h-8 max-w-full items-center gap-1.5 rounded-sm text-sm font-medium text-cm-cyan underline-offset-4 hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-cm-cyan">
            Πλήρεις σημειώσεις στο GitHub
            <ArrowUpRight aria-hidden="true" className="size-3.5 shrink-0" />
          </a>
        </footer>
      </GlassPanel>
    </article>
  );
}

export function ReleaseHistoryBody({ version }: { version?: string }) {
  const { current, scroller, showSection } = useReadingContents(versions);
  useLayoutEffect(() => {
    if (version) showSection(version, true);
  }, [version, showSection]);

  return (
    <>
      <header className="flex shrink-0 items-center gap-3 border-b border-cm-border px-6 pt-5 pb-4 pr-14">
        <span aria-hidden="true" className="grid size-9 shrink-0 place-items-center rounded-lg bg-cm-cyan/10 text-cm-cyan ring-1 ring-inset ring-cm-cyan/20">
          <HistoryIcon className="size-5" />
        </span>
        <DialogTitle className="title-display text-xl leading-7 text-cm-text">{CHANGELOG_TITLE}</DialogTitle>
      </header>
      <div className="flex min-h-0 flex-1 flex-col sm:flex-row">
        <ReadingContents label="Εκδόσεις" items={contents} current={current} onSelect={showSection} compactOnMobile />
        <div ref={scroller} data-release-history-body tabIndex={0} role="region" aria-label="Σημειώσεις εκδόσεων"
          className="scroll-fade-y relative min-h-0 min-w-0 flex-1 space-y-4 overflow-y-auto overscroll-contain px-4 py-5 outline-none sm:px-6">
          {RELEASE_HISTORY.map(release => <Release key={release.version} release={release} />)}
        </div>
      </div>
    </>
  );
}

/** Open the archive over the Library, honouring older bookmarks to a specific version. */
export default function ReleaseHistoryRoute() {
  const [params] = useSearchParams();
  const version = params.get("version") ?? undefined;
  useEffect(() => { openReleaseHistory(version); }, [version]);
  return <Navigate to="/library" replace />;
}
