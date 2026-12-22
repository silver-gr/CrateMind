/** The small cards of Settings › «Συλλογή»: a tool with what it does in a sentence or two (`SettingsTile`), and one that
 *  opens its full settings under the row at a press (`SettingsFold`). They stand two in a row (`SettingsPair`). */
import { createContext, useContext, type ComponentType, type ReactNode } from "react";
import { cn } from "../../lib/cn";
import { ChevronDown } from "../../lib/icons";
import { anchorDomId } from "../../lib/settingsSections";

type Icon = ComponentType<{ className?: string; "aria-hidden"?: boolean }>;

/** Which folds are open: held by the Settings page, so a link or the search opens the one it lands in. */
export type Folds = { open: ReadonlySet<string>; toggle: (id: string) => void };
export const FoldsContext = createContext<Folds>({ open: new Set(), toggle: () => {} });

/** Two groups side by side in a window with the room, one under the other else (`.cm-settings-pair`, styles/pages.css).
 *  `tiles`: small cards, closer together. */
export function SettingsPair({ tiles = false, children }: { tiles?: boolean; children: ReactNode }) {
  return <div className={cn("cm-settings-pair", tiles && "cm-settings-tiles")}>{children}</div>;
}

const TITLE = "min-w-0 flex-1 text-ui leading-5 font-semibold text-cm-text transition-colors duration-500";

function Tile({ id, icon: Icon, title, text, foot, open, className }: {
  id?: string; icon: Icon; title: ReactNode; text: ReactNode; foot?: ReactNode; open?: boolean; className?: string;
}) {
  return (
    <section id={id && anchorDomId(id)} data-settings-tile={id} className={cn(
      "relative flex min-w-0 scroll-mt-3 flex-col rounded-xl border border-cm-border bg-cm-contrast/[0.03] px-4 py-3.5", className)}>
      <div className="flex items-center gap-2.5">
        <Icon aria-hidden className="size-4 shrink-0 text-cm-cyan" />
        <h2 data-settings-heading className={TITLE}>{title}</h2>
        {open !== undefined && <ChevronDown aria-hidden className={cn("size-4 shrink-0 text-cm-muted transition-transform motion-reduce:transition-none", open && "rotate-180")} />}
      </div>
      <div className="mt-1.5 mb-3 text-xs leading-5 text-pretty text-cm-muted">{text}</div>
      {foot && <div className="mt-auto flex min-h-6 min-w-0 flex-wrap items-center gap-x-3 gap-y-2 text-xs leading-5 text-cm-muted">{foot}</div>}
    </section>
  );
}

/** A tool that is used as it stands: its buttons are in `foot`. */
export function SettingsTile(props: { id?: string; icon: Icon; title: string; text: ReactNode; foot?: ReactNode }) {
  return <Tile {...props} />;
}

/** A tool folded to its card: a press anywhere on it opens `children` across both columns, under the row. `state` is what
 *  the closed card says about it: the last import, the model that is set. */
export function SettingsFold({ id, icon, title, text, state, children }: {
  id: string; icon: Icon; title: string; text: ReactNode; state?: ReactNode; children: ReactNode;
}) {
  const { open, toggle } = useContext(FoldsContext);
  const shown = open.has(id);
  const body = `${anchorDomId(id)}-body`;
  return (
    <>
      <Tile id={id} icon={icon} text={text} foot={state || <span aria-hidden>&nbsp;</span>} open={shown}
        className={shown ? "border-cm-cyan/45" : "hover:border-cm-border-hi hover:bg-cm-contrast/[0.06]"}
        title={
          <button type="button" aria-expanded={shown} aria-controls={body} onClick={() => toggle(id)}
            className="cursor-pointer text-left outline-none after:absolute after:inset-0 after:rounded-xl focus-visible:after:outline-2 focus-visible:after:outline-offset-2 focus-visible:after:outline-cm-cyan">
            {title}
          </button>
        } />
      <div id={body} data-settings-fold={id} hidden={!shown} className="min-w-0">{children}</div>
    </>
  );
}
