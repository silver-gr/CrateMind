// Settings › «Σύστημα» › «Now playing για streams»: one switch, off by default (`Prefs.nowPlaying`). While it is on,
// lib/useNowPlaying.ts sends the track heard on the master and the backend writes two files into the export folder; this
// card shows their paths and, on desktop, opens the folder.
import { useEffect, useState } from "react";
import { api } from "../lib/api";
import { isDesktopRuntime } from "../lib/desktopRuntime";
import { openExportFolder } from "../lib/exportDone";
import { OPEN_FOLDER } from "../lib/exportFolder";
import { NOW_PLAYING_HELP, NOW_PLAYING_LABEL, NOW_PLAYING_TITLE } from "../lib/nowPlaying";
import { usePref } from "../lib/prefs";
import { anchorDomId } from "../lib/settingsSections";
import { SettingsCard, SettingToggle } from "./settings/SettingRow";
import { Button } from "./ui/button";

type Files = { folder: string; txt: string; json: string };

export function NowPlayingView({ on, onChange, files, desktop, onOpen }: {
  on: boolean; onChange: (on: boolean) => void; files: Files | null; desktop: boolean; onOpen: () => void;
}) {
  return (
    <SettingsCard id={anchorDomId("now-playing")} title={NOW_PLAYING_TITLE}>
      <SettingToggle label={NOW_PLAYING_LABEL} help={NOW_PLAYING_HELP} checked={on} onCheckedChange={onChange} />
      {files && (
        <div className="flex flex-wrap items-end justify-between gap-3 px-4 py-1.5" data-now-playing-files>
          <dl className="grid min-w-0 flex-1 grid-cols-[auto_minmax(0,1fr)] gap-x-6 gap-y-1 text-xs">
            <dt className="text-cm-muted">Κείμενο</dt><dd className="break-all font-mono text-cm-text">{files.txt}</dd>
            <dt className="text-cm-muted">JSON</dt><dd className="break-all font-mono text-cm-text">{files.json}</dd>
          </dl>
          {desktop && <Button variant="outline" size="sm" onClick={onOpen}>{OPEN_FOLDER}</Button>}
        </div>
      )}
    </SettingsCard>
  );
}

/** `folder`: the export folder Settings shows in «Διαδρομές»; the paths are read again whenever it changes there. */
export function NowPlayingSettings({ folder }: { folder?: string }) {
  const [on, setOn] = usePref("nowPlaying");
  const [files, setFiles] = useState<Files | null>(null);
  useEffect(() => {
    let active = true;
    api.nowPlayingFiles().then(value => { if (active) setFiles(value); }, () => {});
    return () => { active = false; };
  }, [folder]);
  return <NowPlayingView on={on} onChange={setOn} files={files} desktop={isDesktopRuntime()} onOpen={openExportFolder} />;
}
