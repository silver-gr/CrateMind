// «Πρώτα βήματα»: the guide of docs/FIRST_STEPS.md, shown in a window of the app (components/FirstStepsDialog.tsx).
// The file is read at build time, so the window always says what the guide says: there is no second copy to keep in step.
import source from "../../../docs/FIRST_STEPS.md?raw";
import { REPOSITORY } from "./appInfo";
import { parseBlocks, type Block, type Inline } from "./guideMarkdown";

export const FIRST_STEPS_SOURCE: string = source;

/** Where the guide's links to other files of the repository open (outside the app, in the browser). */
export const REPOSITORY_BLOB = `${REPOSITORY}/blob/main/`;

export interface FirstStepsGuide {
  /** The file's own title («Πρώτα βήματα»), the window's title. */
  title: string;
  /** Everything after the title. */
  blocks: Block[];
  /** The numbered sections, for the window's contents list. */
  sections: { id: string; text: string }[];
}

export function readGuide(markdown: string): FirstStepsGuide {
  const all = parseBlocks(markdown);
  const first = all[0];
  const title = first?.kind === "heading" && first.level === 1 ? first.text : "Πρώτα βήματα";
  const blocks = first?.kind === "heading" && first.level === 1 ? all.slice(1) : all;
  const sections = blocks.flatMap(block => (block.kind === "heading" && block.level === 2 ? [{ id: block.id, text: block.text }] : []));
  return { title, blocks, sections };
}

/**
 * The guide's words that have an entry in «Λεξικό όρων» (lib/glossary.ts, by id): the first time each appears in
 * the guide's text it links there. Only entries of both profiles, so the link always lands on one.
 */
export const GUIDE_GLOSSARY_TERMS: readonly { phrase: string; id: string | null }[] = [
  // null: the glossary itself.
  { phrase: "Λεξικό όρων", id: null },
  { phrase: "beatgrid", id: "beatgrid" },
  { phrase: "Sync", id: "sync" },
  { phrase: "quantize", id: "quantize" },
  { phrase: "crossfader", id: "crossfader" },
  { phrase: "Auto Gain", id: "auto-gain" },
  { phrase: "limiter ασφαλείας", id: "safety-limiter" },
  { phrase: "«εκτός master»", id: "outside-master" },
];

/** A link the guide's text gets to «Λεξικό όρων»: `glossary:` and the entry's id (none for the page itself). */
export const GLOSSARY_SCHEME = "glossary:";

/** The guide with the first appearance of each term linked to its entry (never inside a link or code). */
export function linkGlossaryTerms(blocks: readonly Block[], terms = GUIDE_GLOSSARY_TERMS): Block[] {
  const waiting = new Map(terms.map(term => [term.phrase, term.id]));
  const inlines = (parts: readonly Inline[]): Inline[] => parts.flatMap((part): Inline[] => {
    if (part.kind === "strong") return [{ ...part, children: inlines(part.children) }];
    if (part.kind !== "text") return [part];
    let best: { at: number; phrase: string } | null = null;
    for (const phrase of waiting.keys()) {
      const at = part.text.indexOf(phrase);
      if (at >= 0 && (!best || at < best.at)) best = { at, phrase };
    }
    if (!best) return [part];
    const id = waiting.get(best.phrase);
    waiting.delete(best.phrase);
    const out: Inline[] = [];
    if (best.at > 0) out.push({ kind: "text", text: part.text.slice(0, best.at) });
    out.push({ kind: "link", href: `${GLOSSARY_SCHEME}${id ?? ""}`, children: [{ kind: "text", text: best.phrase }] });
    const rest = part.text.slice(best.at + best.phrase.length);
    return rest ? [...out, ...inlines([{ kind: "text", text: rest }])] : out;
  });
  const walk = (block: Block): Block => {
    switch (block.kind) {
      case "paragraph": return { ...block, inlines: inlines(block.inlines) };
      case "list": return { ...block, items: block.items.map(item => item.map(walk)) };
      case "table": return { ...block, head: block.head.map(inlines), rows: block.rows.map(row => row.map(inlines)) };
      case "heading": return block;
    }
  };
  return blocks.map(walk);
}

/** The guide's language line («Ελληνικά · English», for readers on GitHub). The app is Greek-only until v1.1, so the
 *  window leaves it out. */
export const LANGUAGE_LINE = /^\*\*Ελληνικά\*\* · \[English\]\([^)\n]*\)\n+/m;

/** The guide as the window shows it, read once. */
export const FIRST_STEPS = (() => {
  const guide = readGuide(FIRST_STEPS_SOURCE.replace(LANGUAGE_LINE, ""));
  return { ...guide, blocks: linkGlossaryTerms(guide.blocks) };
})();

const FIRST_STEPS_EVENT = "cm:first-steps";

/** Open the «Πρώτα βήματα» window from anywhere (the macOS menu «Βοήθεια» dispatches the same event). */
export function openFirstSteps(): void {
  window.dispatchEvent(new Event(FIRST_STEPS_EVENT));
}

export function onFirstStepsRequest(listener: () => void): () => void {
  window.addEventListener(FIRST_STEPS_EVENT, listener);
  return () => window.removeEventListener(FIRST_STEPS_EVENT, listener);
}
