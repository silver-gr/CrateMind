/** «Συλλογή ▾»: every list there is, in three columns, and the search he stands on kept as a crate. */
import { useState, type FormEvent, type KeyboardEvent, type MouseEvent, type SyntheticEvent } from "react";
import { toast } from "sonner";
import { capFirst } from "../../components/ui/StatusBadge";
import { api } from "../../lib/api";
import { cn } from "../../lib/cn";
import { writeListAddress } from "../address";
import { closePop, type PopSpec } from "../blocks/pop";
import { Fit, Word } from "../blocks/word";
import { activePane } from "../keys";
import { openStep } from "../steps";
import { splitSearch } from "./filters";
import { useSourceGroups, type SourceGroup, type SourceRow } from "./sources";
import { here } from "./useListRows";

/** `query`: what «Κράτα το ως crate» would keep, empty where there is nothing to keep. */
export const sourcePop = (query: string): Omit<PopSpec, "id" | "at"> => ({ w: 700, label: "Λίστες", back: activePane, Body: () => <Sources query={query} /> });

const number = new Intl.NumberFormat("el-GR");
const WIDTHS = [206, 224, 238];
const CRATES = "Crates";

const inField = (e: SyntheticEvent) => (e.target as Element).matches("input");
/** For what stands in a pop-up: ↑ and ↓ go through its buttons, and a press of the mouse leaves the focus with the rows, so that Space
 *  stays the deck's. */
export const inPop = {
  onKeyDown(e: KeyboardEvent<HTMLElement>) {
    const by = e.key === "ArrowDown" ? 1 : e.key === "ArrowUp" ? -1 : 0;
    if (!by || e.defaultPrevented || inField(e)) return;
    const all = [...e.currentTarget.querySelectorAll<HTMLElement>("button")];
    e.preventDefault();
    all[Math.max(0, Math.min(all.length - 1, all.indexOf(document.activeElement as HTMLElement) + by))]?.focus();
  },
  onMouseDown(e: MouseEvent) { if (!inField(e)) e.preventDefault(); },
};

/** Another list keeps the order and the groups, and none of the search. */
function open(src: string, q = ""): void {
  openStep(writeListAddress({ ...here(), src, q }));
  closePop();
  // The rows: ↵ means one of them again, also after a key.
  activePane()?.focus({ preventScroll: true });
}

function Sources({ query }: { query: string }) {
  const { src, q } = here();
  const groups = useSourceGroups(true);
  const [naming, setNaming] = useState(false);
  const of = (head: string) => groups.find(group => group.head === head);
  const columns: SourceGroup[][] = [
    groups.filter(({ head }) => head !== CRATES && head !== "Έτοιμα φίλτρα"),
    query || of(CRATES) ? [of(CRATES) ?? { head: CRATES, rows: [] }] : [],
    [of("Έτοιμα φίλτρα")].filter(group => group !== undefined),
  ];
  const lit = (row: SourceRow) => row.src === src && (row.q ?? "") === q.trim();
  return (
    <div {...inPop} className="scroll-fade-y cm-no-scrollbar flex max-h-[round(down,var(--radix-popover-content-available-height),1px)] items-start gap-2 overflow-y-auto px-2 py-2.5">
      {columns.map((column, at) => (
        <div key={at} className="shrink-0" style={{ width: WIDTHS[at] }}>
          {column.map(({ head, rows }) => (
            <div key={head} role="group" aria-label={head ?? undefined} className="pb-2">
              {head && (
                <div className="flex h-[26px] items-center justify-between pl-2">
                  <Fit text={head} className="micro-caption leading-[26px] font-semibold text-cm-faint" />
                  {head === CRATES && query && !naming && <Word small text="Κράτα το ως crate" onClick={() => setNaming(true)}>Κράτα το ως crate</Word>}
                </div>
              )}
              {head === CRATES && query && naming && <NewCrate query={query} />}
              {rows.map(row => (
                <button key={`${row.src} ${row.name}`} type="button" aria-current={lit(row) || undefined} title={row.name} onClick={() => open(row.src, row.q)}
                  className={cn("flex h-7 w-full cursor-pointer items-center gap-2 rounded-[7px] px-2 text-left text-ui leading-7 text-cm-text outline-none hover:bg-(--cm-selected) focus-visible:ring-2 focus-visible:ring-(--cm-focus) focus-visible:ring-inset",
                    lit(row) && "bg-(--cm-selected)", row.src === "all" && row.q === undefined && "font-semibold")}>
                  <span className="min-w-0 flex-1 truncate">{row.name}</span>
                  {row.count !== null && <Fit text={number.format(row.count)} className="font-mono text-xs leading-7 font-normal text-cm-faint" />}
                </button>
              ))}
            </div>
          ))}
        </div>
      ))}
    </div>
  );
}

/** Its name, at first the search in Greek; kept, it is the list he stands on. */
function NewCrate({ query }: { query: string }) {
  const { chips, words } = splitSearch(query);
  const [name, setName] = useState(() => [...chips.map(chip => chip.label), capFirst(words)].filter(Boolean).join(" · ").slice(0, 40));
  const [busy, setBusy] = useState(false);
  const keep = async (e: FormEvent) => {
    e.preventDefault();
    if (busy || !name.trim()) return;
    setBusy(true);
    try {
      const { id } = await api.createSearch(name.trim(), query);
      toast.success(`Δημιουργήθηκε το crate "${name.trim()}"`);
      open(`crate:${id}`);
    } catch {
      toast.error("Δεν ήταν δυνατή η αποθήκευση του crate");
      setBusy(false);
    }
  };
  return (
    <form onSubmit={e => void keep(e)} className="flex items-center gap-1 pb-1">
      <input autoFocus aria-label="Όνομα crate" placeholder="Όνομα" value={name} maxLength={200} onChange={e => setName(e.target.value)} onFocus={e => e.target.select()} autoComplete="off" spellCheck={false}
        className="h-7 min-w-0 flex-1 rounded-md border border-cm-border bg-(--cm-well) px-2 text-ui outline-none focus:border-(--cm-focus)" />
      <Word small act type="submit" text="Κράτα το" disabled={busy || !name.trim()}>Κράτα το</Word>
    </form>
  );
}
