/** A line of counts with every number bold and coloured (the import and job-end toasts): «Προστέθηκαν: **12**, …»,
 *  amber on a failure or a missing file that is not 0, as the Traktor toast marks what it could not give. A number inside
 *  a word («M3U8») is not a count, and the counts end at the first "; ": what follows is a warning that names a folder. */
export function CountText({ text }: { text: string }) {
  const cut = text.indexOf("; ");
  const parts = (cut < 0 ? text : text.slice(0, cut)).split(/(\d+(?:\.\d+)*)/);
  return (
    <span>
      {parts.map((part, i) => {
        if (i % 2 === 0 || /[\p{L}\d]$/u.test(parts[i - 1]) || /^[\p{L}\d]/u.test(parts[i + 1])) return part;
        const gap = part !== "0" && /(Αποτυχ|Απέτυχαν|Λείπουν)[^,·:]*:\s*$/.test(parts[i - 1]);
        return <b key={i} className={gap ? GAP_NUMBER : COUNT_NUMBER}>{part}</b>;
      })}
      {cut < 0 ? null : text.slice(cut)}
    </span>
  );
}

export const COUNT_NUMBER = "font-bold tabular-nums text-cm-cyan";
const GAP_NUMBER = "font-bold tabular-nums text-cm-amber";

/** One count in a card's grid of counts: bold and cyan, faint at 0 (as the «Καθαρά ονόματα» counts). */
export function CountCell({ value }: { value: number }) {
  return (
    <span className={value > 0 ? `font-mono ${COUNT_NUMBER}` : "font-mono tabular-nums text-cm-faint"}>
      {value.toLocaleString("el-GR")}
    </span>
  );
}
