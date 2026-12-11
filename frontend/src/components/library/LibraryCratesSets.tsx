import { useLayoutEffect, useRef, useState, type ComponentProps } from "react";
import { ExternalLink, Plus } from "../../lib/icons";
import {
  cratesSetsPixels, cratesShareFromPixels, DEFAULT_CRATES_SHARE, MIN_CRATES_SETS_HEIGHT, readCratesShare,
} from "../../lib/cratesSetsSplit";
import { preferenceStorage } from "../../lib/preferenceStorage";
import { useResizable } from "../../lib/useResizable";
import ManageSetsDialog from "../ManageSetsDialog";
import { ManageSetsList } from "../ManageSetsList";
import { Button } from "../ui/button";
import { ResizeHandle } from "../ui/ResizeHandle";
import { Tip } from "../ui/tooltip";
import LibraryCrates from "./LibraryCrates";

const SHARE_KEY = "cm:library-crates-share";

function loadShare() {
  try {
    return readCratesShare(preferenceStorage.getItem(SHARE_KEY));
  } catch {
    return DEFAULT_CRATES_SHARE;
  }
}

export function LibraryCratesSets({ active, crates, activeSetId, onSelectSet, onCreateSet, onSetsChanged }: {
  active: boolean;
  crates: Omit<ComponentProps<typeof LibraryCrates>, "active">;
  activeSetId: number | null;
  onSelectSet(id: number): void;
  onCreateSet(): void;
  onSetsChanged(deleted: number[]): void;
}) {
  const box = useRef<HTMLDivElement>(null);
  const [height, setHeight] = useState(MIN_CRATES_SETS_HEIGHT);
  const [share, setShare] = useState(loadShare);
  const [managing, setManaging] = useState(false);

  useLayoutEffect(() => {
    const el = box.current;
    if (!active || !el) return;
    const measure = () => setHeight(el.clientHeight);
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
  }, [active]);

  const { available, min, max, top } = cratesSetsPixels(height, share);
  const { size, isDragging, handleProps } = useResizable({
    direction: "vertical",
    initial: Math.round(available * DEFAULT_CRATES_SHARE),
    min,
    max,
    controlled: {
      size: top,
      onCommit(pixels) {
        const next = cratesShareFromPixels(pixels, available);
        setShare(next);
        preferenceStorage.setItem(SHARE_KEY, String(next));
      },
    },
  });
  const cratesHeight = Math.max(min, Math.min(max, size));

  return (
    <div className="min-h-0 flex-1 overflow-y-auto">
      <div ref={box} data-crates-sets className="grid h-full min-w-0"
        style={{ minHeight: MIN_CRATES_SETS_HEIGHT, gridTemplateRows: `${cratesHeight}px auto minmax(0, 1fr)` }}>
        <LibraryCrates active={active} {...crates} />
        <Tip text="Σύρε για αλλαγή ύψους · δεξί κλικ ή Enter για επαναφορά στο 50%" off={isDragging}>
          <ResizeHandle orientation="horizontal" isDragging={isDragging} title={undefined}
            ariaLabel="Αλλαγή ύψους για crates και sets" aria-controls="library-crates"
            aria-valuetext={`${Math.round(cratesHeight / available * 100)}% για τα crates`}
            className="relative z-10 bg-cm-contrast/[0.03] ring-1 ring-inset ring-cm-border/60" {...handleProps} />
        </Tip>
        <section aria-label="Διαχείριση sets" className="flex min-h-0 min-w-0 flex-col">
          <div className="panel-head-edge flex shrink-0 flex-wrap items-center gap-x-1 gap-y-0.5 px-3 py-1.5">
            <h2 className="mr-auto text-sm font-semibold">Διαχείριση sets</h2>
            <Button type="button" size="xs" variant="outline" onClick={onCreateSet}>
              <Plus aria-hidden="true" /> Νέο set
            </Button>
            <Tip text="Άνοιγμα σε παράθυρο">
              <Button type="button" size="icon-xs" variant="ghost" aria-label="Άνοιγμα διαχείρισης sets σε παράθυρο"
                onClick={() => setManaging(true)}>
                <ExternalLink aria-hidden="true" />
              </Button>
            </Tip>
          </div>
          <ManageSetsList active={active} openSetId={activeSetId} onSelectSet={onSelectSet} onChanged={onSetsChanged} />
        </section>
      </div>
      <ManageSetsDialog open={managing} onOpenChange={setManaging} openSetId={activeSetId} onChanged={onSetsChanged} />
    </div>
  );
}
