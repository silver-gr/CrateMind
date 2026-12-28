import { useEffect, useLayoutEffect } from "react";
import { Navigate, useSearchParams } from "react-router-dom";
import { Button } from "../components/ui/button";
import { DialogTitle } from "../components/ui/dialog";
import { ReadingContents } from "../components/ReadingContents";
import { CHANGELOG_TITLE, openReleaseHistory, REPOSITORY } from "../lib/appInfo";
import { ArrowUpRight, Waypoints } from "../lib/icons";
import { RELEASE_HISTORY } from "../lib/releaseHistory";
import { openWhatsNew, whatsNewTitle } from "../lib/tour";

/** The releases with a tour of «Τι νέο», and which one. */
const RELEASE_TOUR: Readonly<Record<string, string>> = { "1.0.0-rc.4": "1.0", "1.0.0-rc.5": "1.0", "1.0.0": "1.0", "1.1.0": "1.1", "1.2.0": "1.2", "1.3.0": "1.4", "1.4.0": "1.4" };
import { useReadingContents } from "../lib/useReadingContents";

const archiveDate = new Intl.DateTimeFormat("el-GR", { dateStyle: "short", timeZone: "UTC" });
const articleDate = new Intl.DateTimeFormat("el-GR", { dateStyle: "long", timeZone: "UTC" });
const versions = RELEASE_HISTORY.map(release => release.version);
const contents = RELEASE_HISTORY.map(({ version, date }) => ({
  id: version,
  label: (
    <span className="cm-release-date flex items-center justify-between gap-2 tabular-nums">
      <span className="font-mono text-xs">{version}</span>
      <time dateTime={date} className="text-xs font-normal text-cm-muted">{archiveDate.format(new Date(date))}</time>
    </span>
  ),
}));

function Release({ release }: { release: (typeof RELEASE_HISTORY)[number] }) {
  const versionLabel = release.version.includes("-rc.") ? "Υποψήφια έκδοση" : "Έκδοση";
  return (
    <article data-reading-section={release.version} aria-labelledby={`release-${release.version}-title`}>
      <header>
        <p className="cm-release-meta flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-cm-muted tabular-nums">
          <span className="font-semibold text-cm-cyan">{versionLabel} <span className="font-mono">{release.version}</span></span>
          <time dateTime={release.date}>{articleDate.format(new Date(release.date))}</time>
        </p>
        <h2 id={`release-${release.version}-title`} className="title-display mt-2.5 text-xl leading-snug text-balance text-cm-text sm:text-2xl">{release.title}</h2>
        <p className="mt-3 text-sm leading-6 text-pretty text-cm-text">{release.summary}</p>
      </header>

      {release.changes.length > 0 && (
        <ul role="list" className="mt-5 grid gap-x-6 gap-y-5 border-t border-cm-border pt-5 @min-[40rem]/notes:grid-cols-2">
          {release.changes.map(({ title, body, icon: Icon, tone }) => (
            <li key={title} className="flex items-start gap-3 only:col-span-full">
              <span aria-hidden="true" className={`grid size-8 shrink-0 place-items-center rounded-lg bg-current/10 ring-1 ring-current/20 ring-inset ${tone}`}>
                <Icon className="size-4" />
              </span>
              <div>
                <h3 className="text-sm leading-5 font-semibold text-pretty text-cm-text">{title}</h3>
                <p className="mt-1 text-ui leading-5 text-pretty text-cm-muted">{body}</p>
              </div>
            </li>
          ))}
        </ul>
      )}

      <footer className="mt-5 flex flex-wrap items-center gap-x-5 gap-y-2">
        {RELEASE_TOUR[release.version] && (
          <Button type="button" variant="outline" size="sm" onClick={() => openWhatsNew(RELEASE_TOUR[release.version])}>
            <Waypoints aria-hidden="true" />
            {whatsNewTitle(RELEASE_TOUR[release.version])}
          </Button>
        )}
        <a href={`${REPOSITORY}/releases`} target="_blank" rel="noopener noreferrer"
          className="inline-flex min-h-8 max-w-full items-center gap-1.5 rounded-sm text-ui font-medium text-cm-cyan underline-offset-4 hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-cm-cyan">
          Πλήρεις σημειώσεις στο GitHub
          <ArrowUpRight aria-hidden="true" className="size-3.5 shrink-0" />
        </a>
      </footer>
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
      <header className="cm-about-stage cm-release-stage">
        <div className="cm-about-logo" aria-hidden="true">
          <span className="cm-about-disc" />
          <img src="/about-emblem.webp" alt="" draggable={false} className="cm-about-emblem-glow" />
          <img src="/about-emblem.webp" alt="" draggable={false} className="cm-about-emblem" />
        </div>
        <div className="cm-about-rise min-w-0">
          <span className="cm-about-name">CrateMind</span>
          <DialogTitle className="title-display mt-2 text-base leading-tight text-balance text-cm-text sm:text-xl">{CHANGELOG_TITLE}</DialogTitle>
        </div>
      </header>
      <div className="cm-release-reader cm-about-rise flex min-h-0 flex-1 flex-col sm:flex-row">
        <ReadingContents label="Εκδόσεις" items={contents} current={current} onSelect={showSection} compactOnMobile
          className="cm-no-scrollbar scroll-fade-y bg-cm-bg/25 sm:py-5" />
        <div ref={scroller} data-release-history-body tabIndex={0} role="region" aria-label="Σημειώσεις εκδόσεων"
          className="cm-no-scrollbar scroll-fade-y @container/notes relative min-h-0 min-w-0 flex-1 overflow-y-auto overscroll-contain px-4 py-5 outline-none sm:px-7 sm:py-6">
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
