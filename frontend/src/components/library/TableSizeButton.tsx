import { useState } from "react";
import { usePref } from "../../lib/prefs";
import { FONT_SIZE_LABEL, FONT_SIZE_OPTIONS, ROW_SIZE_LABEL, ROW_SIZE_OPTIONS, TABLE_SIZE_HELP, fontSizeOf, rowSizeOf } from "../../lib/tableLook";
import { ChoiceSwitch } from "../ui/ChoiceSwitch";
import { Popover, PopoverContent, PopoverTrigger } from "../ui/popover";
import { Button } from "../ui/button";
import { Tip } from "../ui/tooltip";
import { TextSize } from "../../lib/icons";

/** Table text size and row height, shared with the preferences in Settings. */
export function TableSizeButton() {
  const [open, setOpen] = useState(false);
  const [font, setFont] = usePref("libraryFontSize");
  const [row, setRow] = usePref("libraryRowSize");
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <Tip side="bottom" off={open} text="Μέγεθος γραμμάτων και ύψος γραμμών του πίνακα">
        <PopoverTrigger asChild>
          <Button type="button" data-head-tool variant="ghost" size="icon-xs" aria-label="Μέγεθος γραμμάτων και ύψος γραμμών"
            className="bg-cm-bg-2/80 text-cm-muted opacity-0 backdrop-blur-sm transition-opacity hover:opacity-100 focus-visible:opacity-100 aria-expanded:bg-cm-cyan/18 aria-expanded:text-cm-cyan aria-expanded:opacity-100">
            <TextSize aria-hidden="true" />
          </Button>
        </PopoverTrigger>
      </Tip>
      <PopoverContent side="bottom" align="end" collisionPadding={8} className="w-auto max-w-[calc(100vw-1rem)] space-y-3" data-table-size>
        <div className="space-y-1.5">
          <div className="micro-caption text-cm-faint">{FONT_SIZE_LABEL}</div>
          <ChoiceSwitch size="xs" ariaLabel={FONT_SIZE_LABEL} value={fontSizeOf(font)} onChange={setFont} options={FONT_SIZE_OPTIONS} />
        </div>
        <div className="space-y-1.5">
          <div className="micro-caption text-cm-faint">{ROW_SIZE_LABEL}</div>
          <ChoiceSwitch size="xs" ariaLabel={ROW_SIZE_LABEL} value={rowSizeOf(row)} onChange={setRow} options={ROW_SIZE_OPTIONS} />
        </div>
        <p className="max-w-72 text-2xs text-cm-muted">{TABLE_SIZE_HELP}</p>
      </PopoverContent>
    </Popover>
  );
}
