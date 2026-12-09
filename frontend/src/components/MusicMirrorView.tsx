// Settings › «Συλλογή» › «Αντίγραφο μουσικής»: the card as drawn (components/MusicMirrorSettings.tsx feeds it).
// It imports nothing that plays or records, so tests render it as it is.
import {
  CHANGE,
  CHOOSE,
  COPY_NOW,
  DEST_HELP,
  DEST_LABEL,
  DEST_NONE,
  destinationAway,
  failureLine,
  folderLines,
  FOLDERS_LABEL,
  IDLE_HELP,
  LAST_COPY,
  LAST_VERIFY,
  MIRROR_DESCRIPTION,
  MIRROR_TITLE,
  NO_FOLDERS,
  ONLY_IN_COPY,
  PROBLEMS,
  progressShare,
  progressText,
  recordCounts,
  recordHead,
  recordMark,
  recordNotes,
  RUN_LABEL,
  STOP,
  VERIFY,
  type MirrorRecord,
  type MusicMirror,
} from "../lib/musicMirror";
import { anchorDomId } from "../lib/settingsSections";
import { SettingRow, SettingsCard } from "./settings/SettingRow";
import { Button } from "./ui/button";
import { CountText } from "./ui/CountText";
import { StatusMark } from "./ui/StatusMark";

function List({ title, lines, total }: { title: string; lines: string[]; total: number }) {
  if (total === 0) return null;
  return (
    <details className="mt-1.5">
      <summary className="cursor-pointer text-cm-text">{title}: {total.toLocaleString("el-GR")}</summary>
      <ul className="mt-1 max-h-48 overflow-y-auto font-mono text-2xs leading-relaxed break-all">
        {lines.map(line => <li key={line}>{line}</li>)}
        {total > lines.length && <li className="text-cm-faint">… και {(total - lines.length).toLocaleString("el-GR")} ακόμη</li>}
      </ul>
    </details>
  );
}

function Last({ label, record }: { label: string; record: MirrorRecord }) {
  const failures = record.failures ?? [];
  const problems = record.kind === "copy" ? record.failed ?? 0 : (record.differs ?? 0) + (record.missing ?? 0) + (record.failed ?? 0);
  return (
    <SettingRow label={label} mark={<StatusMark status={recordMark(record)} srText="" />} help={<>
      <span className="block">{recordHead(record)}</span>
      {record.status !== "failed" && record.status !== "no_room" && <span className="block"><CountText text={recordCounts(record)} /></span>}
      {recordNotes(record).map(note => <span key={note} className="mt-1 block text-cm-amber">{note}</span>)}
      <List title={PROBLEMS} lines={failures.map(failureLine)} total={problems} />
      <List title={ONLY_IN_COPY} lines={record.only_in_copy_list ?? []} total={record.only_in_copy ?? 0} />
    </>} />
  );
}

/** The card as drawn, from its state alone (tests render it). */
export function MusicMirrorView({ state, busy, error, onChoose, onCopy, onVerify, onStop }: {
  state: MusicMirror | null;
  busy: boolean;
  error: string;
  onChoose: () => void;
  onCopy: () => void;
  onVerify: () => void;
  onStop: () => void;
}) {
  const run = state?.running ?? null;
  const away = destinationAway(state);
  const ready = !!state?.destination?.available && state.folders.length > 0;
  const locked = busy || state === null || run !== null;
  return (
    <SettingsCard id={anchorDomId("mirror")} title={MIRROR_TITLE} description={MIRROR_DESCRIPTION}>
      <SettingRow label={DEST_LABEL} help={<>
        {state?.destination
          ? <span className="block font-mono text-xs break-all text-cm-text">{state.destination.path}</span>
          : <span className="block">{DEST_NONE}</span>}
        <span className="block">{DEST_HELP}</span>
        {away && <span role="alert" className="mt-1 block text-cm-amber">{away}</span>}
        {error && <span role="alert" className="mt-1 block text-cm-rose">{error}</span>}
      </>}>
        <Button variant="outline" size="sm" disabled={locked} onClick={onChoose}>{state?.destination ? CHANGE : CHOOSE}</Button>
      </SettingRow>
      <SettingRow label={FOLDERS_LABEL} help={<>
        {state && state.folders.length === 0 && <span className="block">{NO_FOLDERS}</span>}
        {state && folderLines(state).map(line => <span key={line} className="block font-mono text-xs break-all">{line}</span>)}
        {state && state.away.length > 0 && (
          <span className="mt-1 block text-cm-amber">Δεν είναι συνδεδεμένοι τώρα: {state.away.join(", ")}.</span>
        )}
      </>} />
      <SettingRow label={RUN_LABEL}
        mark={run ? <StatusMark status="running" progress={progressShare(run)} srText="" /> : undefined}
        help={run
          ? <span role="status" className="block"><span className="block text-cm-text">{progressText(run)}</span>
              {run.current && <span className="block font-mono text-2xs break-all text-cm-faint">{run.current}</span>}</span>
          : IDLE_HELP}>
        {run
          ? <Button variant="outline" size="sm" disabled={run.stopping} onClick={onStop}>{STOP}</Button>
          : <>
              <Button variant="outline" size="sm" disabled={locked || !ready || !state?.last_copy} onClick={onVerify}>{VERIFY}</Button>
              <Button size="sm" disabled={locked || !ready} onClick={onCopy}>{COPY_NOW}</Button>
            </>}
      </SettingRow>
      {state?.last_copy && <Last label={LAST_COPY} record={state.last_copy} />}
      {state?.last_verify && <Last label={LAST_VERIFY} record={state.last_verify} />}
    </SettingsCard>
  );
}
