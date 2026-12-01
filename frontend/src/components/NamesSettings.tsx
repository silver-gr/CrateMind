/** Settings › «Metadata» › «Καθαρά ονόματα»: the switch, the counts per status, unread tracks and the names job.
 *  Mounted by pages/Settings.tsx (section `metadata`, group `names`). The rules live in lib/namesSettings.ts. */
import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { SettingsLink } from "./SettingsLink";
import { clearBlankList } from "../lib/libraryListCache";
import { api } from "../lib/api";
import { apiMessage } from "../lib/facets";
import {
  NAMES_POLL_MS,
  SCAN_SECTION_HREF,
  canRunNow,
  countRows,
  lastRunText,
  newChangesView,
  runText,
  shouldPoll,
  switchView,
  unreadText,
  unreadableText,
} from "../lib/namesSettings";
import type { NamesStatus } from "../lib/types";
import { GlossaryLink } from "./GlossaryLink";
import { SettingRow, SettingsCard, SettingToggle } from "./settings/SettingRow";
import { LoadingLine } from "./ui/LoadingLine";
import { Button } from "./ui/button";
import { StatusMark } from "./ui/StatusMark";

export function NamesSettings() {
  const [status, setStatus] = useState<NamesStatus | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let active = true;
    api.namesStatus()
      .then(value => { if (active) setStatus(value); })
      .catch(reason => { if (active) setLoadError(apiMessage(reason)); });
    return () => { active = false; };
  }, []);

  // Re-read while a run is queued or running, so its end (and the new counts) shows without a reload.
  const polling = shouldPoll(status);
  useEffect(() => {
    if (!polling) return;
    let active = true;
    const timer = setInterval(() => {
      api.namesStatus().then(value => { if (active) setStatus(value); }).catch(() => { /* the next tick tries again */ });
    }, NAMES_POLL_MS);
    return () => { active = false; clearInterval(timer); };
  }, [polling]);

  async function act(call: () => Promise<NamesStatus>) {
    setBusy(true); setError(null);
    try { setStatus(await call()); }
    catch (reason) {
      setError(apiMessage(reason));
      api.namesStatus().then(setStatus).catch(() => { /* keep the last status */ });
    } finally { setBusy(false); }
  }

  if (loadError) return <SettingsCard title="Καθαρά ονόματα"><p role="alert" className="px-4 py-1.5 text-xs text-cm-rose">{loadError}</p></SettingsCard>;
  // No short card first: the line is invisible for 200 ms, so a local answer shows the whole block at once.
  if (!status) return <LoadingLine />;
  return (
    <NamesSettingsView
      status={status}
      busy={busy}
      error={error}
      // Every shown name changes with the switch: the Library's remembered list must not show the old ones first.
      onSwitch={on => void act(async () => { const next = await api.setNamesSwitch(on); clearBlankList(); return next; })}
      onRun={() => void act(() => api.runNames())}
    />
  );
}

/** The section for one status reply; separate from the fetching so it renders in tests. */
export function NamesSettingsView({
  status,
  busy = false,
  error = null,
  onSwitch,
  onRun,
}: {
  status: NamesStatus;
  busy?: boolean;
  error?: string | null;
  onSwitch: (on: boolean) => void;
  onRun: () => void;
}) {
  const toggle = switchView(status, busy);
  const changes = newChangesView(status);
  const running = runText(status.run);
  const lastRun = lastRunText(status.last_run, status.ruleset);
  return (
    <SettingsCard title="Καθαρά ονόματα" action={<GlossaryLink id="clean-names" />}>
      <SettingToggle
        label="Καθαρά ονόματα"
        help={
          <>
            Καθαρά ονόματα καλλιτεχνών και τίτλων στη Βιβλιοθήκη, στα sets, στο ιστορικό και στην αναζήτηση. Τα αρχεία
            και τα tags τους δεν αλλάζουν ποτέ· κλειστός, όλα είναι όπως πριν. Ένα deck κρατά τα ονόματα που φόρτωσε ως
            την επόμενη φόρτωση. Με τον διακόπτη ανοιχτό, και η λίστα «Καλλιτέχνες» ακολουθεί τα καθαρά ονόματα: ένας
            καλλιτέχνης ανά φάκελο.
            {toggle.reason && (
              <span className="mt-1 block text-cm-amber">
                {toggle.reason} <SettingsLink to={SCAN_SECTION_HREF} className="underline underline-offset-2">Άνοιγμα σάρωσης</SettingsLink>
              </span>
            )}
          </>
        }
        checked={toggle.checked}
        disabled={toggle.disabled}
        onCheckedChange={onSwitch}
      />
      {error && <p role="alert" className="px-4 py-1.5 text-xs text-cm-rose">{error}</p>}

      <div className="px-4 pt-2 pb-1.5">
        <p className="pb-1 text-xs text-cm-muted">Κομμάτια</p>
        <ul className="grid w-full grid-cols-3 gap-x-8 gap-y-1 text-[13px]">
          {countRows(status).map(row => (
            <li key={row.status} className="flex min-w-0 items-baseline justify-between gap-3">
              <span className="text-cm-text">{row.label}</span>
              {row.count > 0
                ? <Link to={row.href} className="text-right font-mono text-xs leading-5 font-bold tabular-nums text-cm-cyan underline-offset-2 hover:underline">{row.count.toLocaleString("el-GR")}</Link>
                : <span className="text-right font-mono text-xs leading-5 tabular-nums text-cm-faint">0</span>}
            </li>
          ))}
        </ul>
        <div className="mt-2 space-y-1 text-xs">
          {changes.href
            ? <Link to={changes.href} className="block text-cm-cyan underline-offset-2 hover:underline">{changes.text}</Link>
            : <p className="text-cm-muted">{changes.text}</p>}
          {status.unread > 0 && !toggle.reason && (
            <p className="text-cm-amber">
              {unreadText(status.unread)}: <SettingsLink to={SCAN_SECTION_HREF} className="underline underline-offset-2">κάνε σάρωση</SettingsLink>
            </p>
          )}
          {status.unreadable > 0 && (
            <p className="text-cm-muted">
              {unreadableText(status.unreadable)}· τα ονόματά τους βγαίνουν από ό,τι έχει ήδη η βιβλιοθήκη.
            </p>
          )}
        </div>
      </div>

      <SettingRow
        label="Ενημέρωση ονομάτων"
        help="Υπολογίζει ξανά τα ονόματα τώρα. Με ανοιχτό τον διακόπτη γίνεται και μόνη της, μετά από κάθε σάρωση, ανάλυση ή απάντησή σου."
      >
        <Button type="button" variant="outline" size="sm" disabled={!canRunNow(status, busy)} onClick={onRun}>
          Ενημέρωση ονομάτων
        </Button>
      </SettingRow>
      {(running || lastRun || status.refusal_text) && (
        <div className="space-y-1 px-4 py-1.5 text-xs">
          {running && (
            <p role="status" className="text-cm-cyan">
              {/* Queued: still dashes. Running: the arc turns (never under reduced motion). The words say the rest. */}
              <StatusMark size={12} status={status.run.state === "running" ? "running" : "pending"} srText="" className="mr-1.5 -mt-px" />
              {running}
            </p>
          )}
          {status.refusal_text && <p role="alert" className="text-cm-amber">{status.refusal_text}</p>}
          {lastRun && <p className="text-cm-muted">{lastRun}</p>}
        </div>
      )}
    </SettingsCard>
  );
}
