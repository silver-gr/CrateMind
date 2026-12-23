/** «Φόντο»: what stands behind the screen and how much of it shows. */
import { ChoiceSwitch } from "../../components/ui/ChoiceSwitch";
import { Switch } from "../../components/ui/switch";
import { BACKGROUND_OPTIONS } from "../../components/backgrounds/backgrounds";
import { cn } from "../../lib/cn";
import { useSeeThroughOn } from "../../lib/seeThrough";
import { isMacPlatform } from "../../lib/settingsWindow";
import { useTheme } from "../../lib/theme";
import { openVisuals, visualsShortcutText } from "../../lib/visuals";
import { closePop, opens, type PopSpec } from "../blocks/pop";
import { Fit, Word } from "../blocks/word";
import { Fader } from "../decks/controls";
import { activePane } from "../keys";
import { inPop } from "../list/SourcePop";
import { SCENES, WHITE_FROM, type OneLook, type SceneId } from "./levels";
import { useStillWish } from "./Scene";
import { setLook, useOneLook } from "./useLook";

const nameOf = (scene: SceneId): string => BACKGROUND_OPTIONS.find(one => one.value === scene)!.label;
const lookPop = (): Omit<PopSpec, "id" | "at"> => ({ w: 432, title: "Φόντο", note: <Note />, back: activePane, Body: Look });

/** The word in the title bar. */
export const LookWord = () => <Word text="Φόντο" className="pointer-events-auto" {...opens("look", lookPop)}>Φόντο</Word>;

function Note() {
  const { id, scene } = useOneLook();
  return <>{id === "solid" ? "καθόλου" : nameOf(scene)}</>;
}

const Row = ({ name, children, off }: { name: string; children: React.ReactNode; off?: boolean }) => (
  <div className={cn("flex h-[34px] items-center gap-3 text-ui text-cm-muted", off && "opacity-40")}><span className="min-w-0 flex-1">{name}</span>{children}</div>
);
const SWITCH = "[&>button]:px-0";

function Look() {
  const look = useOneLook(), { id, scene, lv, mark, edge, music, move } = look, set = (patch: Partial<OneLook>) => setLook(look, patch);
  const [theme] = useTheme(), desktop = useSeeThroughOn(), still = useStillWish();
  const solid = id === "solid", stands = solid || still || move === "never";
  return (
    <div {...inPop} className="scroll-fade-y cm-no-scrollbar max-h-[round(down,calc(var(--radix-popover-content-available-height)-42px),1px)] overflow-y-auto">
      <div className="px-3.5 pb-2">
        <Row name="Οθόνη">
          <ChoiceSwitch<OneLook["id"]> size="xs" ariaLabel="Οθόνη" value={id} options={[{ value: "glass", label: "Διάφανη" }, { value: "solid", label: "Στέρεη" }]} onChange={next => set({ id: next })} className={cn(SWITCH, "[&>button]:w-[92px]")} />
        </Row>
        {theme !== "dark" && !solid && <Line>Η διάφανη όψη είναι για το σκούρο θέμα. Στο φωτεινό η οθόνη μένει στέρεη.</Line>}
        <Row name="Διαφάνεια" off={solid}>
          <span className="relative h-7 w-[220px]"><Fader className="one-fader" way={220} cap={16} min={0} max={100} step={1} value={lv} why={solid ? "Η στέρεη οθόνη δεν έχει διαφάνεια" : null} onChange={next => set({ lv: next })} aria-label="Διαφάνεια" /></span>
          <span className="w-8 text-right font-mono text-cm-text">{lv}</span>
        </Row>
        {!solid && desktop && lv > WHITE_FROM && <Line className="text-cm-amber">Πάνω από το {WHITE_FROM}, με κάτι λευκό πίσω, κάποιοι τίτλοι διαβάζονται δύσκολα.</Line>}
      </div>
      <div role="group" aria-label="Τι φαίνεται πίσω" className={cn("grid grid-cols-3 gap-px border-t border-cm-border px-2 py-2", solid && "opacity-40")}>
        {SCENES.map(one => (
          <button key={one} type="button" aria-pressed={!solid && one === scene} onClick={() => set({ id: "glass", scene: one })}
            className={cn("h-7 cursor-pointer rounded-md px-1.5 text-left text-ui leading-7 whitespace-nowrap outline-none hover:bg-(--cm-hover) focus-visible:ring-2 focus-visible:ring-(--cm-focus) focus-visible:ring-inset",
              !solid && one === scene ? "bg-(--cm-selected) text-cm-text" : "text-cm-muted")}>
            <Fit text={nameOf(one).replace("Prismatic Burst · ", "Burst · ")} />
          </button>
        ))}
      </div>
      <div className="border-t border-cm-border px-3.5 py-1.5">
        <Row name="Κινείται" off={solid}>
          <ChoiceSwitch<OneLook["move"]> size="xs" ariaLabel="Κινείται" value={move} disabled={solid} options={[{ value: "always", label: "Πάντα" }, { value: "playing", label: "Με μουσική" }, { value: "never", label: "Ποτέ" }]} onChange={next => set({ move: next })} className={cn(SWITCH, "[&>button]:w-[82px]")} />
        </Row>
        {!solid && still && <Line>Η «Μειωμένη κίνηση» είναι ανοιχτή: το φόντο μένει ακίνητο.</Line>}
        <Row name="Ακολουθεί τη μουσική" off={stands}><Switch checked={music} disabled={stands} onCheckedChange={next => set({ music: next })} aria-label="Ακολουθεί τη μουσική" /></Row>
        <Row name="Έμβλημα πίσω από τις λίστες" off={solid}><Switch checked={mark} disabled={solid} onCheckedChange={next => set({ mark: next })} aria-label="Έμβλημα πίσω από τις λίστες" /></Row>
        <Row name="Φως στο deck που παίζει" off={solid}><Switch checked={edge} disabled={solid} onCheckedChange={next => set({ edge: next })} aria-label="Φως στο deck που παίζει" /></Row>
      </div>
      <div className="border-t border-cm-border p-1.5">
        <Word text="Οπτικά σε όλο το παράθυρο" keys={visualsShortcutText(isMacPlatform())} onClick={() => { closePop(); openVisuals(); }}>Οπτικά σε όλο το παράθυρο</Word>
      </div>
    </div>
  );
}

const Line = ({ className, children }: { className?: string; children: React.ReactNode }) => <p className={cn("pb-1.5 text-xs leading-4 text-cm-faint", className)}>{children}</p>;
