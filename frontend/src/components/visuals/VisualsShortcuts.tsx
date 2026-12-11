import { Fragment } from "react";
import { X } from "../../lib/icons";
import type { VisualsScene } from "../../lib/visuals";
import { shortcutGroups, type VisualsShortcutRow } from "../../lib/visualsKeys";
import { Button } from "../ui/button";
import { Kbd, shortcutKeys } from "../ui/KeyboardHint";

/** The picture is dark in either app theme; Kbd's default appearance stays unchanged elsewhere. */
export const VISUALS_CAP = "border-white/25 bg-white/10 text-white/90 shadow-[inset_0_-1px_0_rgb(255_255_255/0.15)]";

export interface VisualsShortcutsProps {
  scene: VisualsScene;
  host: "layer" | "window";
  mac: boolean;
  fullscreenKnown: boolean;
  closing: boolean;
  onClose: () => void;
}

/** A note over the picture: no modal surface, focus trap or keyboard listener. The screen owns its lifetime. */
export function VisualsShortcuts({ scene, host, mac, fullscreenKnown, closing, onClose }: VisualsShortcutsProps) {
  return (
    <aside role="note" aria-label="Συντομεύσεις" data-visuals-shortcuts data-closing={closing ? "" : undefined}
      inert={closing} className="cm-visuals-keys absolute inset-0 z-10 flex items-center justify-center p-4 pointer-events-none">
      <div className={`max-h-full w-full max-w-xl overflow-y-auto rounded-xl border border-white/15 bg-black/70 p-5 text-white backdrop-blur-sm ${closing ? "pointer-events-none" : "pointer-events-auto"}`}>
        <div className="mb-4 flex items-center justify-between gap-4">
          <h2 className="text-base font-semibold">Συντομεύσεις</h2>
          <Button type="button" variant="ghost" size="icon-sm" aria-label="Κλείσιμο συντομεύσεων" title="Κλείσιμο συντομεύσεων"
            className="text-white/70 hover:bg-white/10 hover:text-white" disabled={closing} onClick={closing ? undefined : onClose}>
            <X aria-hidden />
          </Button>
        </div>
        {/* Keys on the left, set against the description, as in the list the owner sent (2026-12-11). */}
        <div className="space-y-5">
          {shortcutGroups({ scene, host, mac, fullscreenKnown }).map(group => (
            <section key={group.title}>
              <h3 className="micro-label mb-2 text-white/60">{group.title}</h3>
              <dl className="space-y-1.5">
                {group.rows.map((row, at) => (
                  <div key={at} className="grid grid-cols-[11rem_minmax(0,1fr)] items-center gap-4 text-sm">
                    <dt className="min-w-0 text-white/85">{row.label}</dt>
                    <dd className="order-first flex flex-wrap items-center justify-end gap-1"><ShortcutKeys row={row} /></dd>
                  </div>
                ))}
              </dl>
            </section>
          ))}
        </div>
      </div>
    </aside>
  );
}

function ShortcutKeys({ row }: { row: VisualsShortcutRow }) {
  if (row.kind === "gesture") return <span className="text-white/60">{row.gesture}</span>;
  return row.keys.map((combo, at) => (
    <Fragment key={combo}>
      {at > 0 && <span className="text-2xs text-white/45">{row.kind === "deck" && row.range ? "–" : "ή"}</span>}
      <span className="inline-flex items-center gap-1" data-keys={combo}>
        {shortcutKeys(combo).map((cap, index) => <Kbd key={index} className={VISUALS_CAP}>{cap}</Kbd>)}
      </span>
    </Fragment>
  ));
}
