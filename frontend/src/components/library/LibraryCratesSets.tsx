import { useLayoutEffect, useRef, useState, type ComponentProps } from "react";
import {
  cratesSetsPixels, cratesShareFromPixels, DEFAULT_CRATES_SHARE, MIN_CRATES_SETS_HEIGHT, readCratesShare,
} from "../../lib/cratesSetsSplit";
import { preferenceStorage } from "../../lib/preferenceStorage";
import { useResizable } from "../../lib/useResizable";
import { ManageSetsList } from "../ManageSetsList";
import { TipWithKey } from "../ui/KeyboardHint";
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
    <div className="min-h-0 flex-1 cm-no-scrollbar overflow-y-auto overscroll-y-contain">
      <div ref={box} data-crates-sets className="grid h-full min-w-0"
        style={{ minHeight: MIN_CRATES_SETS_HEIGHT, gridTemplateRows: `${cratesHeight}px auto minmax(0, 1fr)` }}>
        <LibraryCrates active={active} {...crates} />
        <Tip text={<TipWithKey shortcut="Enter">Σύρε για αλλαγή ύψους · δεξί κλικ για επαναφορά στο 50%</TipWithKey>} off={isDragging}>
          <ResizeHandle orientation="horizontal" isDragging={isDragging} title={undefined}
            ariaLabel="Αλλαγή ύψους για crates και sets" aria-controls="library-crates"
            aria-valuetext={`${Math.round(cratesHeight / available * 100)}% για τα crates`}
            className="relative z-10 bg-cm-contrast/[0.03] ring-1 ring-inset ring-cm-border/60" {...handleProps} />
        </Tip>
        <section aria-label="Sets" className="flex min-h-0 min-w-0 flex-col">
          <ManageSetsList active={active} openSetId={activeSetId} onSelectSet={onSelectSet} onCreateSet={onCreateSet} onChanged={onSetsChanged} />
        </section>
      </div>
    </div>
  );
}
