/** A line of counts with every number bold and coloured (the import toasts): «Αντιστοιχίστηκαν: **3.442**, …». */
export function CountText({ text }: { text: string }) {
  return (
    <span>
      {text.split(/(\d+(?:\.\d+)*)/).map((part, i) =>
        i % 2 ? <b key={i} className={COUNT_NUMBER}>{part}</b> : part)}
    </span>
  );
}

export const COUNT_NUMBER = "font-bold tabular-nums text-cm-cyan";

/** One count in a card's grid of counts: bold and cyan, faint at 0 (as the «Καθαρά ονόματα» counts). */
export function CountCell({ value }: { value: number }) {
  return (
    <span className={value > 0 ? `font-mono ${COUNT_NUMBER}` : "font-mono tabular-nums text-cm-faint"}>
      {value.toLocaleString("el-GR")}
    </span>
  );
}
