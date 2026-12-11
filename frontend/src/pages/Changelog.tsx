import { useLayoutEffect, useRef } from "react";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import { Button } from "../components/ui/button";
import { GlassPanel } from "../components/ui/GlassPanel";
import { PageHeader } from "../components/ui/PageHeader";
import { CHANGELOG_PATH, CHANGELOG_TITLE, REPOSITORY } from "../lib/appInfo";
import { cn } from "../lib/cn";
import { ArrowUpRight, HistoryIcon, Waypoints } from "../lib/icons";
import { RELEASE_HISTORY } from "../lib/releaseHistory";
import { openWhatsNew, WHATS_NEW_TITLE } from "../lib/tour";

const archiveDate = new Intl.DateTimeFormat("el-GR", { dateStyle: "short", timeZone: "UTC" });
const articleDate = new Intl.DateTimeFormat("el-GR", { dateStyle: "long", timeZone: "UTC" });

const versionHref = (version: string) => `${CHANGELOG_PATH}?version=${encodeURIComponent(version)}`;

export default function Changelog() {
  const [params] = useSearchParams();
  const navigate = useNavigate();
  const requestedVersion = params.get("version");
  const release = RELEASE_HISTORY.find(({ version }) => version === requestedVersion) ?? RELEASE_HISTORY[0];
  const versionLabel = release.version.includes("-rc.") ? "Υποψήφια έκδοση" : "Έκδοση";
  const bodyRef = useRef<HTMLDivElement>(null);
  const articleRef = useRef<HTMLElement>(null);
  const currentLink = useRef<HTMLAnchorElement>(null);

  useLayoutEffect(() => {
    if (bodyRef.current) bodyRef.current.scrollTop = 0;
    if (articleRef.current) articleRef.current.scrollTop = 0;
    currentLink.current?.scrollIntoView({ block: "nearest" });
  }, [release.version]);

  return (
    <div className="@container/changelog flex h-full min-h-0 flex-col">
      <PageHeader icon={HistoryIcon} title={CHANGELOG_TITLE} className="flex-nowrap px-4 [&>div:last-child]:min-w-0 @min-[28rem]/changelog:px-6" />
      <div ref={bodyRef} className="min-h-0 flex-1 overflow-y-auto @min-[44rem]/changelog:overflow-hidden">
        <div className="mx-auto max-w-5xl px-4 @min-[28rem]/changelog:px-6 @min-[44rem]/changelog:grid @min-[44rem]/changelog:h-full @min-[44rem]/changelog:grid-cols-[13rem_minmax(0,1fr)] @min-[44rem]/changelog:gap-6">
          <div className="pt-5 @min-[44rem]/changelog:hidden">
            <label htmlFor="changelog-version" className="micro-label mb-1.5 block text-cm-muted">Έκδοση</label>
            <select id="changelog-version" value={release.version} onChange={(event) => navigate(versionHref(event.currentTarget.value))}
              className="surface-field h-11 w-full rounded-md border px-3 text-base text-cm-text focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-cm-cyan">
              {RELEASE_HISTORY.map(({ version, date }) => (
                <option key={version} value={version}>{version} · {archiveDate.format(new Date(date))}</option>
              ))}
            </select>
          </div>

          <nav aria-labelledby="changelog-index-heading" className="hidden min-h-0 flex-col border-r border-cm-border @min-[44rem]/changelog:flex">
            <h2 id="changelog-index-heading" className="micro-label px-2 pt-5 pb-2 text-cm-muted">Εκδόσεις</h2>
            <ol className="min-h-0 flex-1 space-y-0.5 overflow-y-auto pr-3 pb-28">
              {RELEASE_HISTORY.map(({ version, date }) => {
                const current = release.version === version;
                return (
                  <li key={version}>
                    <Link to={versionHref(version)} ref={current ? currentLink : undefined} aria-current={current ? "page" : undefined}
                      className={cn("flex min-h-10 items-center justify-between gap-2 rounded-md px-2.5 text-ui text-cm-text tabular-nums focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-cm-cyan",
                        current ? "bg-(--cm-selected) font-semibold shadow-[inset_2px_0_0_var(--color-cm-cyan)]" : "hover:bg-(--cm-hover)")}>
                      <span className="font-mono text-xs">{version}</span>
                      <time dateTime={date} className="text-xs font-normal text-cm-muted">{archiveDate.format(new Date(date))}</time>
                    </Link>
                  </li>
                );
              })}
            </ol>
          </nav>

          <article ref={articleRef} aria-labelledby="changelog-release-title" className="min-h-0 min-w-0 pt-4 pb-28 @min-[44rem]/changelog:overflow-y-auto @min-[44rem]/changelog:pt-5 @min-[44rem]/changelog:pr-2">
            <GlassPanel className="p-4 @min-[28rem]/changelog:p-6">
              <header>
                <p className="flex flex-wrap items-baseline gap-x-2 gap-y-1 text-xs text-cm-muted tabular-nums">
                  <span className="font-medium text-cm-text">{versionLabel} <span className="font-mono">{release.version}</span></span>
                  <span aria-hidden="true">·</span>
                  <time dateTime={release.date}>{articleDate.format(new Date(release.date))}</time>
                </p>
                <h2 id="changelog-release-title" className="title-display mt-2 text-xl leading-snug text-balance text-cm-text @min-[44rem]/changelog:text-2xl">{release.title}</h2>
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
          <span role="status" className="sr-only">{release.title}</span>
        </div>
      </div>
    </div>
  );
}
