// The app's two guides, «Πρώτα βήματα» (docs/FIRST_STEPS.md) and «Automix και μεταβάσεις» (docs/TRANSITIONS.md), shown in
// one window (components/FirstStepsDialog.tsx). The files are read at build time, so the window always says what they say on
// GitHub: there is no second copy to keep in step.
import source from "../../../docs/FIRST_STEPS.md?raw";
import transitionsSource from "../../../docs/TRANSITIONS.md?raw";
import { REPOSITORY } from "./appInfo";
import { parseBlocks, type Block, type Inline } from "./guideMarkdown";

export const FIRST_STEPS_SOURCE: string = source;
export const TRANSITIONS_SOURCE: string = transitionsSource;

export type GuideId = "first-steps" | "transitions";
export const TRANSITIONS_GUIDE_TITLE = "Automix και μεταβάσεις";
/** The guides' files: a link from one to the other changes the guide in the window instead of opening GitHub. */
export const GUIDE_FILES: Readonly<Record<string, GuideId>> = { "FIRST_STEPS.md": "first-steps", "TRANSITIONS.md": "transitions" };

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

/** The same for «Automix και μεταβάσεις». */
export const TRANSITIONS_GLOSSARY_TERMS: typeof GUIDE_GLOSSARY_TERMS = [
  { phrase: "Bar", id: "beat-bar" },
  { phrase: "Φράση", id: "phrase" },
  { phrase: "beatgrid", id: "beatgrid" },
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

/** The pictures of a guide with what is said about them, for readers on GitHub: the window stands over the real screen. */
export const PICTURES = /<!-- images -->\n[\s\S]*?<!-- \/images -->\n+/g;

/** A guide as the window shows it. */
function shownGuide(markdown: string, terms = GUIDE_GLOSSARY_TERMS): FirstStepsGuide {
  const guide = readGuide(markdown.replace(LANGUAGE_LINE, "").replace(PICTURES, ""));
  return { ...guide, blocks: linkGlossaryTerms(guide.blocks, terms) };
}

/** Each read once. */
export const FIRST_STEPS = shownGuide(FIRST_STEPS_SOURCE);
export const TRANSITIONS_GUIDE = shownGuide(TRANSITIONS_SOURCE, TRANSITIONS_GLOSSARY_TERMS);
export const GUIDES: Readonly<Record<GuideId, FirstStepsGuide>> = { "first-steps": FIRST_STEPS, transitions: TRANSITIONS_GUIDE };

const FIRST_STEPS_EVENT = "cm:first-steps";

/** Open the «Πρώτα βήματα» window from anywhere (the macOS menu «Βοήθεια» dispatches the same event). */
export function openFirstSteps(): void {
  window.dispatchEvent(new Event(FIRST_STEPS_EVENT));
}

/** The same window on «Automix και μεταβάσεις». */
export function openTransitionsGuide(): void {
  window.dispatchEvent(new CustomEvent<GuideId>(FIRST_STEPS_EVENT, { detail: "transitions" }));
}

export function onFirstStepsRequest(listener: (guide: GuideId) => void): () => void {
  const asked = (event: Event) => listener((event as CustomEvent<GuideId | undefined>).detail ?? "first-steps");
  window.addEventListener(FIRST_STEPS_EVENT, asked);
  return () => window.removeEventListener(FIRST_STEPS_EVENT, asked);
}
