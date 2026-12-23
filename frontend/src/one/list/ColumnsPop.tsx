/** «Στήλες»: which columns stand in the list, which of them find no room now, and how its rows look. */
import { ChoiceSwitch } from "../../components/ui/ChoiceSwitch";
import { cn } from "../../lib/cn";
import { Check } from "../../lib/icons";
import { CLOSED_AT_FIRST, setOne, useOne, type OnePrefs } from "../../lib/onePrefs";
import type { PopSpec } from "../blocks/pop";
import { Word } from "../blocks/word";
import { activePane } from "../keys";
import { COLUMNS, type ColumnKey } from "../layout";
import { useOneLayout } from "../useLayout";
import { useReference } from "./fit";
import { inPop } from "./SourcePop";

export const columnsPop = (): Omit<PopSpec, "id" | "at"> => ({ w: 360, title: "Στήλες", note: <Shown />, back: activePane, Body: Columns });

/** Where a title says less than the choice should. */
const NAMES: Partial<Record<ColumnKey, string>> = { fit: "Μετά, πόσο ταιριάζει", mix: "Έτοιμο για μίξη", plays: "Φορές που παίχτηκε", lufs: "Ένταση, LUFS" };
const atFirst = (key: ColumnKey) => !CLOSED_AT_FIRST.includes(key);
type Look = Pick<OnePrefs["list"], "rows" | "letters" | "marks">;
const LOOKS: { [K in keyof Look]: { key: K; name: string; options: { value: Look[K]; label: string }[] } }[keyof Look][] = [
  { key: "rows", name: "Ύψος γραμμών", options: [{ value: "dense", label: "Πυκνές" }, { value: "wide", label: "Άνετες" }] },
  { key: "letters", name: "Γράμματα", options: [{ value: "normal", label: "Κανονικά" }, { value: "big", label: "Μεγάλα" }] },
  { key: "marks", name: "Βαθμοί", options: [{ value: "bands", label: "Ζώνες" }, { value: "digits", label: "Αριθμοί" }] },
];

function Shown() {
  const { C } = useOneLayout();
  return <>{COLUMNS.filter(({ key }) => C[key]).length} στην οθόνη, η τελευταία φεύγει πρώτη</>;
}

function Columns() {
  const { C } = useOneLayout();
  const { list } = useOne(), { hide } = list;
  const compares = useReference() !== null;
  const toggle = (key: ColumnKey) => setOne({ list: { hide: hide.includes(key) ? hide.filter(one => one !== key) : [...hide, key] } });
  return (
    <div {...inPop} className="scroll-fade-y cm-no-scrollbar max-h-[round(down,calc(var(--radix-popover-content-available-height)-42px),1px)] overflow-y-auto">
      <div className="px-1.5 pb-1.5">
        {COLUMNS.filter(({ key }) => atFirst(key)).map(({ key, name }) => {
          const on = !hide.includes(key), room = !!C[key];
          return (
            <button key={key} type="button" role="checkbox" aria-checked={on} onClick={() => toggle(key)}
              className={cn("flex h-6 w-full cursor-pointer items-center gap-2 rounded-md px-2 text-left text-ui leading-6 outline-none hover:bg-(--cm-hover) focus-visible:ring-2 focus-visible:ring-(--cm-focus) focus-visible:ring-inset",
                room ? "text-cm-text" : "text-cm-faint")}>
              <span className="size-4 shrink-0">{on && <Check aria-hidden className="size-4" />}</span>
              <span className="min-w-0 flex-1 truncate">{NAMES[key] ?? name}</span>
              {on && !room && <span className="w-[120px] shrink-0 text-right text-xs leading-6 text-cm-faint">{key === "fit" && !compares ? "θέλει track σε deck" : "δεν χωρά τώρα"}</span>}
            </button>
          );
        })}
      </div>
      <div className="border-t border-cm-border px-2 pt-1.5 pb-2">
        <div className="px-1.5 micro-caption leading-5 text-cm-faint">Κλειστές στην αρχή</div>
        <div className="flex flex-wrap gap-x-0.5">
          {COLUMNS.filter(({ key }) => !atFirst(key)).map(({ key, name }) => (
            <Word key={key} small text={name} on={!hide.includes(key)} aria-pressed={!hide.includes(key)} onClick={() => toggle(key)}>{name}</Word>
          ))}
        </div>
      </div>
      <div className="border-t border-cm-border px-3.5 pt-2 pb-2.5">
        {LOOKS.map(({ key, name, options }) => (
          <div key={key} className="flex h-[34px] items-center text-ui text-cm-muted">
            <span className="flex-1">{name}</span>
            <ChoiceSwitch<string> size="xs" ariaLabel={name} value={list[key]} options={options} onChange={value => setOne({ list: { [key]: value } })} className="[&>button]:w-[72px] [&>button]:px-0" />
          </div>
        ))}
      </div>
    </div>
  );
}
