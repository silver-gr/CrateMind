import { describe, expect, test } from "bun:test";
import { fileURLToPath } from "node:url";
import { existsSync, readFileSync } from "node:fs";
import { renderToString } from "react-dom/server";
import { MemoryRouter } from "react-router-dom";
import { Dialog as DialogPrimitive } from "radix-ui";
import { FirstStepsBody } from "../src/components/FirstStepsDialog";
import {
  FIRST_STEPS,
  FIRST_STEPS_SOURCE,
  GLOSSARY_SCHEME,
  GUIDE_GLOSSARY_TERMS,
  linkGlossaryTerms,
  GUIDE_FILES,
  GUIDES,
  PICTURES,
  readGuide,
  REPOSITORY_BLOB,
  TRANSITIONS_GLOSSARY_TERMS,
  TRANSITIONS_GUIDE,
  TRANSITIONS_GUIDE_TITLE,
  TRANSITIONS_SOURCE,
} from "../src/lib/firstSteps";
import { REPOSITORY } from "../src/lib/appInfo";
import { GLOSSARY_ALL } from "../src/lib/glossary";
import { diagram, diagramFile } from "../../scripts/transition_diagrams";
import { GUIDED } from "../src/lib/transitions/presetGuide";
import { leadBars } from "../src/lib/transitions/curves";
import { PRESET_LABELS } from "../src/lib/transitions/copy";
import { PRESET_GRID } from "../src/lib/transitions/presetGroups";
import { applyPreset, swapBars } from "../src/lib/transitions/presets";
import type { TransitionParams } from "../src/lib/transitions/types";
import { guideLink, headingId, parseBlocks, parseInline, plainText, type Block, type Inline } from "../src/lib/guideMarkdown";

const repo = fileURLToPath(new URL("../../", import.meta.url));
const read = (path: string) => readFileSync(repo + path, "utf8");

/** Every inline of the guide, depth first, with the blocks they sit in. */
function inlinesOf(blocks: readonly Block[]): Inline[] {
  const out: Inline[] = [];
  const visit = (parts: readonly Inline[]) => {
    for (const part of parts) {
      out.push(part);
      if (part.kind === "strong" || part.kind === "link") visit(part.children);
    }
  };
  for (const block of blocks) {
    if (block.kind === "paragraph") visit(block.inlines);
    else if (block.kind === "list") for (const item of block.items) out.push(...inlinesOf(item));
    else if (block.kind === "table") for (const row of [block.head, ...block.rows]) for (const cell of row) visit(cell);
  }
  return out;
}

const headingsOf = (blocks: readonly Block[]): Extract<Block, { kind: "heading" }>[] => blocks.flatMap(block =>
  block.kind === "heading" ? [block] : block.kind === "list" ? block.items.flatMap(headingsOf) : []);

describe("one source: the window reads docs/FIRST_STEPS.md itself", () => {
  test("the text the build imports is the file, byte for byte", () => {
    expect(FIRST_STEPS_SOURCE).toBe(read("docs/FIRST_STEPS.md"));
    expect(read("frontend/src/lib/firstSteps.ts")).toContain('from "../../../docs/FIRST_STEPS.md?raw"');
  });

  test("the dev server may serve the file (vite's fs.allow), and nothing else of docs/", () => {
    const vite = read("frontend/vite.config.ts");
    expect(vite).toContain('path.resolve(frontendRoot, "../docs/FIRST_STEPS.md")');
  });

  test("the guide's title, and its numbered sections in order", () => {
    expect(FIRST_STEPS.title).toBe("Πρώτα βήματα");
    const numbers = FIRST_STEPS.sections.map(section => Number(section.text.split(".")[0]));
    expect(numbers.length).toBeGreaterThanOrEqual(5);
    expect(numbers).toEqual(numbers.map((_, i) => i + 1));
    expect(FIRST_STEPS.blocks.some(block => block.kind === "heading" && block.level === 1)).toBe(false);
  });

  test("the reader knows every form the guide uses: no Markdown mark is left in the text", () => {
    const texts = inlinesOf(FIRST_STEPS.blocks).flatMap(part => (part.kind === "text" ? [part.text] : []));
    expect(texts.length).toBeGreaterThan(100);
    // A new form in the guide (italics, a quote, an image, a heading inside a list, a third list level) fails here
    // until guideMarkdown.ts reads it.
    const left = texts.filter(text => /\*|`|\]\(|!\[|^\s*(#|>|\||-\s|\d+\.\s)/.test(text));
    expect(left).toEqual([]);
    expect(headingsOf(FIRST_STEPS.blocks).every(heading => FIRST_STEPS.blocks.includes(heading))).toBe(true);
  });

  test("every link of the guide leads somewhere: a section of it, a file of the repository, or a web address", () => {
    const links = inlinesOf(FIRST_STEPS.blocks).flatMap(part => (part.kind === "link" && !part.href.startsWith(GLOSSARY_SCHEME) ? [part.href] : []));
    expect(links.length).toBeGreaterThan(0);
    const ids = new Set(FIRST_STEPS.sections.map(section => section.id));
    for (const href of links) {
      const target = guideLink(href, REPOSITORY_BLOB);
      if (target.kind === "anchor") expect(ids.has(target.id)).toBe(true);
      else if (target.href.startsWith(REPOSITORY_BLOB)) expect(existsSync(repo + target.href.slice(REPOSITORY_BLOB.length).split("#")[0])).toBe(true);
      else expect(target.href).toMatch(/^https:\/\//);
    }
  });
});

describe("links to «Λεξικό όρων»", () => {
  test("each term is in the guide, has an entry of both profiles, and links once", () => {
    const ids = new Map(GLOSSARY_ALL.map(term => [term.id, term]));
    const linked = inlinesOf(FIRST_STEPS.blocks).flatMap(part => (part.kind === "link" && part.href.startsWith(GLOSSARY_SCHEME) ? [part] : []));
    for (const { phrase, id } of GUIDE_GLOSSARY_TERMS) {
      expect(FIRST_STEPS_SOURCE).toContain(phrase);
      if (id !== null) {
        expect(ids.has(id)).toBe(true);
        expect(ids.get(id)?.djOnly).toBeUndefined();
      }
      const hits = linked.filter(link => link.href === `${GLOSSARY_SCHEME}${id ?? ""}`);
      expect(hits.length).toBe(1);
      expect(plainText(hits[0].children)).toBe(phrase);
    }
  });

  test("only the first appearance links, never inside a link or code, and the text reads the same", () => {
    const blocks = parseBlocks("Sync και **Sync** με `Sync` και [Sync](#x)\n\nSync ξανά");
    const linked = linkGlossaryTerms(blocks, [{ phrase: "Sync", id: "sync" }]);
    const parts = inlinesOf(linked);
    expect(parts.filter(part => part.kind === "link" && part.href === "glossary:sync").length).toBe(1);
    expect(parts.filter(part => part.kind === "link").length).toBe(2);
    const text = (list: readonly Block[]) => list.map(block => (block.kind === "paragraph" ? plainText(block.inlines) : "")).join("|");
    expect(text(linked)).toBe(text(blocks));
  });
});

describe("«Automix και μεταβάσεις»: the second guide", () => {
  const english = read("docs/TRANSITIONS.en.md");
  const none: TransitionParams = { preset: "custom", bars: 0, volume_curve: "smooth", eq_curve: "none", filter_curve: "none", loop_beats: null, out_anchor_s: null, in_anchor_s: null, tempo_match: true };
  /** The rows of a guide's tables, each cell without its gloss: «Ταξίδι» (Journey) → «Ταξίδι». */
  const rows = (markdown: string) => markdown.split("\n").filter(line => line.startsWith("| ")).map(line => line.slice(2, -2).split(" | "));

  test("the window reads docs/TRANSITIONS.md itself, every form of it, and the dev server may serve it", () => {
    expect(TRANSITIONS_SOURCE).toBe(read("docs/TRANSITIONS.md"));
    expect(read("frontend/vite.config.ts")).toContain('path.resolve(frontendRoot, "../docs/TRANSITIONS.md")');
    expect(TRANSITIONS_GUIDE.title).toBe(TRANSITIONS_GUIDE_TITLE);
    expect(GUIDES).toEqual({ "first-steps": FIRST_STEPS, transitions: TRANSITIONS_GUIDE });
    const texts = inlinesOf(TRANSITIONS_GUIDE.blocks).flatMap(part => (part.kind === "text" ? [part.text] : []));
    expect(texts.filter(text => /\*|`|\]\(|!\[|^\s*(#|>|\||-\s|\d+\.\s)/.test(text))).toEqual([]);
    expect(TRANSITIONS_SOURCE).toContain("[English](TRANSITIONS.en.md)");
    expect(english).toContain("[Ελληνικά](TRANSITIONS.md)");
  });

  test("its links lead somewhere, its terms have entries, and «Πρώτα βήματα» leads to it", () => {
    const links = (blocks: readonly Block[]) => inlinesOf(blocks).flatMap(part => (part.kind === "link" ? [part.href] : []));
    for (const href of links(TRANSITIONS_GUIDE.blocks).filter(link => !link.startsWith(GLOSSARY_SCHEME))) {
      const target = guideLink(href, REPOSITORY_BLOB);
      expect(target.kind === "external" && existsSync(repo + target.href.slice(REPOSITORY_BLOB.length).split("#")[0])).toBe(true);
    }
    for (const { id } of TRANSITIONS_GLOSSARY_TERMS) {
      expect(GLOSSARY_ALL.find(term => term.id === id)?.djOnly).toBeUndefined();
      expect(links(TRANSITIONS_GUIDE.blocks).filter(href => href === `${GLOSSARY_SCHEME}${id}`)).toHaveLength(1);
    }
    expect(links(FIRST_STEPS.blocks).filter(href => GUIDE_FILES[href] === "transitions")).toHaveLength(1);
  });

  test("the types and their bars are the picker's, and the bars of «Αλλαγή μπάσου» are the planner's, in both languages", () => {
    for (const markdown of [TRANSITIONS_SOURCE, english]) {
      const table = rows(markdown);
      for (const preset of PRESET_GRID.flat().filter(name => name !== "auto")) {
        const row = table.find(cells => cells[0].startsWith(`«${PRESET_LABELS[preset]}»`) && /^\d/.test(cells[1]));
        expect([preset, row?.[1].match(/\d+/g)?.map(Number)]).toEqual([preset, preset === "bass_swap" ? [16, 48] : [applyPreset(preset, none).bars]]);
      }
      const shares = table.filter(cells => /^\d+ bars$/.test(cells[0])).map(cells => [parseInt(cells[0]), Number(cells[1]), Number(cells[2])]);
      expect(shares).toEqual([8, 16, 24, 32, 48, 64].map(bars => [bars, leadBars(bars), bars - leadBars(bars)]));
    }
    expect([124, 125, 142, 143, 172, 173].map(swapBars)).toEqual([16, 48, 48, 24, 24, 16]);
    expect(TRANSITIONS_SOURCE).toContain("16 bars κάτω από 125, 48 από 125 ως 143, 24 από 143 ως 173, και 16 από εκεί και πάνω");
  });

  test("the English twin has the same headings, tables and pictures, line for line", () => {
    const shape = (markdown: string) => markdown.split("\n").flatMap(line => /^#+ |^\|/.exec(line)?.[0] ?? /^!\[.+\]\((.+)\)$/.exec(line)?.[1] ?? []);
    expect(shape(english)).toEqual(shape(TRANSITIONS_SOURCE));
  });

  test("its pictures exist and stay on GitHub; each type's drawing is what its curves give today", () => {
    const pictures = [...TRANSITIONS_SOURCE.matchAll(/!\[[^\]]+\]\(([^)]+)\)/g)].map(match => match[1]);
    for (const picture of pictures) expect([picture, existsSync(`${repo}docs/${picture}`)]).toEqual([picture, true]);
    expect(TRANSITIONS_SOURCE.replace(PICTURES, "")).not.toMatch(/!\[|<!--/);
    // After a change to a type: `bun scripts/transition_diagrams.ts`.
    for (const preset of GUIDED) {
      expect(pictures).toContain(`images/transitions/${diagramFile(preset)}`);
      expect(read(`docs/images/transitions/${diagramFile(preset)}`)).toBe(diagram(preset));
    }
  });
});

describe("the Markdown reader", () => {
  test("inline marks: bold, code, links whose text holds code", () => {
    expect(parseInline("a **b** `c` [`d`](e.md#f) g")).toEqual([
      { kind: "text", text: "a " },
      { kind: "strong", children: [{ kind: "text", text: "b" }] },
      { kind: "text", text: " " },
      { kind: "code", text: "c" },
      { kind: "text", text: " " },
      { kind: "link", href: "e.md#f", children: [{ kind: "code", text: "d" }] },
      { kind: "text", text: " g" },
    ]);
  });

  test("nested lists, a paragraph inside an item, and a table", () => {
    const blocks = parseBlocks([
      "1. ένα",
      "2. δύο:",
      "   - α",
      "   - β",
      "3. τρία",
      "",
      "- **x:** σε:",
      "  - γ,",
      "",
      "  Μετά.",
      "",
      "Τέλος",
      "συνεχίζει.",
      "",
      "| A | B |",
      "|---|---|",
      "| 1 | `2` |",
    ].join("\n"));
    expect(blocks.map(block => block.kind)).toEqual(["list", "list", "paragraph", "table"]);
    const [ordered, bullets, paragraph, table] = blocks as [
      Extract<Block, { kind: "list" }>, Extract<Block, { kind: "list" }>, Extract<Block, { kind: "paragraph" }>, Extract<Block, { kind: "table" }>,
    ];
    expect(ordered.ordered).toBe(true);
    expect(ordered.items.length).toBe(3);
    expect(ordered.items[1].map(block => block.kind)).toEqual(["paragraph", "list"]);
    expect(bullets.ordered).toBe(false);
    expect(bullets.items[0].map(block => block.kind)).toEqual(["paragraph", "list", "paragraph"]);
    expect(plainText(paragraph.inlines)).toBe("Τέλος συνεχίζει.");
    expect(table.head.map(plainText)).toEqual(["A", "B"]);
    expect(table.rows).toEqual([[[{ kind: "text", text: "1" }], [{ kind: "code", text: "2" }]]]);
  });

  test("heading anchors are GitHub's", () => {
    expect(headingId("7. Εγγραφή")).toBe("7-εγγραφή");
    expect(headingId("9. Όταν κάτι πάει στραβά")).toBe("9-όταν-κάτι-πάει-στραβά");
  });

  test("a link of docs/ opens outside the app; an anchor stays in the window", () => {
    const blob = "https://example.test/blob/main/";
    expect(guideLink("#7-εγγραφή", blob)).toEqual({ kind: "anchor", id: "7-εγγραφή" });
    expect(guideLink("../README.md#εγκατάσταση", blob)).toEqual({ kind: "external", href: `${blob}README.md#εγκατάσταση` });
    expect(guideLink("SEARCH_SYNTAX.md", blob)).toEqual({ kind: "external", href: `${blob}docs/SEARCH_SYNTAX.md` });
    expect(guideLink("https://github.com/x/issues", blob)).toEqual({ kind: "external", href: "https://github.com/x/issues" });
  });

  test("a guide without its own title still has one", () => {
    expect(readGuide("## 1. Α\n\nκείμενο").title).toBe("Πρώτα βήματα");
  });
});

describe("the window", () => {
  const html = renderToString(
    <MemoryRouter>
      <DialogPrimitive.Root open>
        <FirstStepsBody guide={FIRST_STEPS} />
      </DialogPrimitive.Root>
    </MemoryRouter>,
  );

  test("shows the title in the display face, the sections and the whole text in one scrolling region", () => {
    expect(html).toContain("title-display");
    expect(html).toContain(">Πρώτα βήματα<");
    expect(html).toMatch(/data-guide-body[^>]*class="scroll-fade-y/);
    for (const section of FIRST_STEPS.sections) expect(html).toContain(`data-reading-section="${section.id}"`);
    const contents = html.match(/<nav\b[^>]*aria-label="Ενότητες"[\s\S]*?<\/nav>/)![0];
    expect(contents.match(/<button\b/g)).toHaveLength(FIRST_STEPS.sections.length);
    expect(contents.match(/aria-current="location"/g)).toHaveLength(1);
    expect(contents).toContain("row-current");
    expect(contents).toContain("hidden sm:block");
    expect(html).toContain("<table");
    expect(html).toContain("δεν αλλάζει ποτέ τα αρχεία της μουσικής σου");
  });

  test("links: outside the app in a new window, «Λεξικό όρων» inside it, sections as buttons", () => {
    for (const anchor of html.match(/<a\b[^>]*>/g) ?? []) {
      if (anchor.includes('href="/glossary')) continue;
      expect(anchor).toContain('target="_blank"');
      expect(anchor).toContain('rel="noopener noreferrer"');
    }
    expect(html).toContain('href="/glossary#beatgrid"');
    expect(html).toContain('href="/glossary"');
    expect(html).toContain(`href="${REPOSITORY_BLOB}docs/SEARCH_SYNTAX.el.md"`);
    // The language line is for GitHub readers: the window, Greek-only until v1.1, leaves it out.
    expect(read("docs/FIRST_STEPS.md")).toContain("[English](FIRST_STEPS.en.md)");
    expect(html).not.toContain("FIRST_STEPS.en.md");
    expect(html).not.toContain('href="#');
  });
});

describe("the window on the second guide", () => {
  const html = renderToString(
    <MemoryRouter>
      <DialogPrimitive.Root open>
        <FirstStepsBody guide={TRANSITIONS_GUIDE} />
      </DialogPrimitive.Root>
    </MemoryRouter>,
  );

  test("sections are in the contents; a type's heading is smaller and unmarked, so the contents never lose their place", () => {
    for (const section of TRANSITIONS_GUIDE.sections) expect(html).toContain(`data-reading-section="${section.id}"`);
    expect(html.match(/data-reading-section=/g)).toHaveLength(TRANSITIONS_GUIDE.sections.length);
    expect(html).toMatch(/<h4\b[^>]*>Ταξίδι<\/h4>/);
    expect(html).not.toContain("TRANSITIONS.en.md");
  });
});

describe("where it opens from", () => {
  const src = (path: string) => read(`frontend/src/${path}`);

  test("mounted once in AppShell beside the About window, reporting to openWindows", () => {
    const shell = src("components/layout/AppShell.tsx");
    expect(shell.match(/<FirstStepsDialog \/>/g)?.length).toBe(1);
    expect(shell.indexOf("<FirstStepsDialog />")).toBe(shell.indexOf("<AboutDialog />") + "<AboutDialog />\n        ".length);
    const dialog = src("components/FirstStepsDialog.tsx");
    expect(dialog).toContain('noteWindowOpen("guide", open)');
    expect(dialog).not.toContain("navigate(");
  });

  test("the palette, Settings › «Σύστημα», the first-run step and the macOS menu «Βοήθεια»", () => {
    expect(src("components/CommandPalette.tsx")).toContain("openFirstSteps()");
    expect(src("components/CommandPalette.tsx")).toContain("openTransitionsGuide()");
    expect(src("pages/Settings.tsx")).toMatch(/<HelpCell [^\n]*title="Πρώτα βήματα"[^\n]*onClick=\{openFirstSteps\}/);
    expect(src("components/FirstRun.tsx")).toContain("onClick={openFirstSteps}");
    expect(src("components/layout/NativeMenu.tsx")).toContain("firstSteps: openFirstSteps");
  });

  test("one repository address: the guide's links and the About window both build on appInfo's REPOSITORY", () => {
    expect(REPOSITORY_BLOB).toBe(`${REPOSITORY}/blob/main/`);
    for (const file of ["components/AboutDialog.tsx", "components/FirstStepsDialog.tsx", "lib/firstSteps.ts"]) {
      expect(src(file)).not.toContain("github.com/");
    }
  });
});
