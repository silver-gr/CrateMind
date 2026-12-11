// Settings › «Σύστημα» › «Έξοδος OSC»: one switch, off by default (`Prefs.oscOut`), and the UDP port (`Prefs.oscPort`,
// 9000). While the switch is on, lib/useOscOut.ts posts both decks' state and the backend sends it as OSC to 127.0.0.1
// only. The folded list names the twelve addresses of a deck.
import { useEffect, useState } from "react";
import { ChevronDown } from "../lib/icons";
import {
  OSC_ADDRESSES, OSC_ADDRESS_HELP, OSC_HELP, OSC_LABEL, OSC_MESSAGES, OSC_MESSAGES_NOTE, OSC_PORT_BAD, OSC_PORT_HELP,
  OSC_PORT_LABEL, OSC_TITLE, OSC_TYPE_WORD, oscPortOf, parseOscPort,
} from "../lib/oscOut";
import { usePref } from "../lib/prefs";
import { anchorDomId } from "../lib/settingsSections";
import { SettingRow, SettingsCard, SettingToggle } from "./settings/SettingRow";
import { Input } from "./ui/input";

export function OscOutView({ on, onChange, port, onPort }: {
  on: boolean; onChange: (on: boolean) => void; port: number; onPort: (port: number) => void;
}) {
  const [text, setText] = useState(String(port));
  const [bad, setBad] = useState(false);
  useEffect(() => { setText(String(port)); setBad(false); }, [port]);

  const commit = (typed: string) => {
    const parsed = parseOscPort(typed);
    if (parsed === null) { setBad(true); return; }
    setBad(false);
    setText(String(parsed));
    if (parsed !== port) onPort(parsed);
  };

  return (
    <SettingsCard id={anchorDomId("osc-out")} title={OSC_TITLE}>
      <SettingToggle label={OSC_LABEL} help={OSC_HELP} checked={on} onCheckedChange={onChange} />
      <SettingRow label={OSC_PORT_LABEL} help={bad ? <span role="alert" className="text-cm-rose">{OSC_PORT_BAD}</span> : OSC_PORT_HELP}>
        <Input
          value={text}
          inputMode="numeric"
          aria-label={OSC_PORT_LABEL}
          aria-invalid={bad || undefined}
          className="h-8 font-mono tabular-nums"
          wrapperClassName="w-28"
          onChange={event => setText(event.target.value)}
          onClear={() => setText("")}
          onBlur={event => commit(event.currentTarget.value)}
          onKeyDown={event => { if (event.key === "Enter") { event.preventDefault(); commit(event.currentTarget.value); } }}
        />
      </SettingRow>
      <div className="px-4">
        <details className="group/osc min-w-0">
          <summary data-setting-row className="flex cursor-pointer list-none items-center gap-1.5 rounded-md py-1 text-ui text-cm-text focus-visible:outline-2 focus-visible:outline-cm-cyan [&::-webkit-details-marker]:hidden">
            <ChevronDown aria-hidden className="size-3.5 shrink-0 -rotate-90 text-cm-muted transition-transform group-open/osc:rotate-0 motion-reduce:transition-none" />
            {OSC_MESSAGES}
          </summary>
          <div className="pb-1 pl-5">
            <dl className="grid min-w-0 grid-cols-[auto_minmax(0,1fr)] gap-x-6 gap-y-1 text-xs">
              {OSC_ADDRESSES.map(([name, tag]) => (
                <div key={name} className="contents">
                  <dt className="font-mono text-cm-text">{"/cratemind/deck/a/" + name}</dt>
                  <dd className="text-cm-muted">{OSC_ADDRESS_HELP[name] + " · " + OSC_TYPE_WORD[tag]}</dd>
                </div>
              ))}
            </dl>
            <p className="mt-1 text-xs text-cm-muted">{OSC_MESSAGES_NOTE}</p>
          </div>
        </details>
      </div>
    </SettingsCard>
  );
}

export function OscOutSettings() {
  const [on, setOn] = usePref("oscOut");
  const [stored, setStored] = usePref("oscPort");
  return <OscOutView on={on} onChange={setOn} port={oscPortOf(stored)} onPort={setStored} />;
}
