import { usePref } from "../../lib/prefs";
import { editorFit, editorLimits, editorWidth, type EditorScreen } from "../../lib/transitions/editorLayout";
import { useResizable } from "../../lib/useResizable";
import { ResizeHandle } from "../ui/ResizeHandle";

type Drag = ReturnType<typeof useResizable>;

/**
 * The editor's size in this window: what a running drag gives, else what was set by hand on this device, else the default.
 * `width` is the most it may take, `fit` its height with the lanes that fill it. The editor stays centred, so its right edge moves by half of what the width gains: the drag
 * runs on half the width, and the edge stays under the pointer.
 */
export function useEditorSize(screen: EditorScreen) {
  const [width, setWidth] = usePref("transitionEditorWidth");
  const [height, setHeight] = usePref("transitionEditorHeight");
  const start = editorLimits(screen);
  const x = useResizable({
    direction: "horizontal", initial: start.halfWidth, min: start.minHalfWidth, max: start.maxHalfWidth,
    controlled: { size: Math.floor(editorWidth(screen.width, width) / 2), onCommit: half => setWidth(half === start.halfWidth ? null : 2 * half) },
  });
  const y = useResizable({
    direction: "vertical", initial: start.height, min: start.minHeight, max: start.maxHeight,
    controlled: { size: editorFit(screen.height, screen.titlebar, height).height, onCommit: px => setHeight(px === start.height ? null : px) },
  });
  return {
    width: editorWidth(screen.width, x.isDragging ? 2 * x.size : width),
    fit: editorFit(screen.height, screen.titlebar, y.isDragging ? y.size : height), x, y,
  };
}

/** The right edge, the bottom edge and the corner between them. A double or right click puts the default back. */
export function EditorResizeHandles({ x, y }: { x: Drag; y: Drag }) {
  return <>
    <ResizeHandle orientation="vertical" isDragging={x.isDragging} ariaLabel="Πλάτος παραθύρου" className="absolute top-14 right-0 bottom-5 z-10 justify-end" {...x.handleProps} />
    <ResizeHandle orientation="horizontal" isDragging={y.isDragging} ariaLabel="Ύψος παραθύρου" className="absolute right-5 bottom-0 left-5 z-10 items-end" {...y.handleProps} />
    <div aria-hidden="true" data-editor-corner title="Σύρε για αλλαγή μεγέθους · διπλό ή δεξί κλικ για επαναφορά"
      className="absolute right-0 bottom-0 z-10 size-5 cursor-nwse-resize touch-none text-cm-faint/60 transition-colors hover:text-cm-cyan"
      onPointerDown={e => {
        x.handleProps.onPointerDown(e);
        y.handleProps.onPointerDown(e);
        if (e.button === 0 && !e.ctrlKey) document.body.style.cursor = "nwse-resize";
      }}
      onDoubleClick={() => { x.reset(); y.reset(); }}
      onContextMenu={e => { x.handleProps.onContextMenu(e); y.handleProps.onContextMenu(e); }}>
      <svg width="20" height="20" viewBox="0 0 20 20" className="fill-none stroke-current" strokeWidth="1.5" strokeLinecap="round">
        <path d="M14.5 7.5 7.5 14.5M14.5 11.5 11.5 14.5" />
      </svg>
    </div>
  </>;
}
