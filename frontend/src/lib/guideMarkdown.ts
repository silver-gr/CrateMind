/**
 * A small Markdown reader for the «Πρώτα βήματα» window (docs/FIRST_STEPS.md). It knows only the forms that guide
 * uses: headings, paragraphs, bullet and numbered lists (nested by indentation, with a paragraph inside an item),
 * pipe tables, and inline **bold**, `code` and [links](…). Anything else stays as plain text, and
 * tests/firstSteps.test.ts fails when the guide gains a form this reader does not know.
 */

export type Inline =
  | { kind: "text"; text: string }
  | { kind: "strong"; children: Inline[] }
  | { kind: "code"; text: string }
  | { kind: "link"; href: string; children: Inline[] };

export type Block =
  | { kind: "heading"; level: number; id: string; text: string }
  | { kind: "paragraph"; inlines: Inline[] }
  | { kind: "list"; ordered: boolean; items: Block[][] }
  | { kind: "table"; head: Inline[][]; rows: Inline[][][] };

const INLINE = /\*\*(.+?)\*\*|`([^`]+)`|\[([^\]]+)\]\(([^)\s]+)\)/g;

export function parseInline(text: string): Inline[] {
  const out: Inline[] = [];
  let at = 0;
  for (const match of text.matchAll(INLINE)) {
    const index = match.index ?? 0;
    if (index > at) out.push({ kind: "text", text: text.slice(at, index) });
    if (match[1] !== undefined) out.push({ kind: "strong", children: parseInline(match[1]) });
    else if (match[2] !== undefined) out.push({ kind: "code", text: match[2] });
    else out.push({ kind: "link", href: match[4], children: parseInline(match[3]) });
    at = index + match[0].length;
  }
  if (at < text.length) out.push({ kind: "text", text: text.slice(at) });
  return out;
}

/** GitHub's heading anchor: lower case, punctuation dropped, spaces to hyphens («7. Εγγραφή» → «7-εγγραφή»). */
export function headingId(text: string): string {
  return text.trim().toLocaleLowerCase("el").replace(/[^\p{L}\p{N}\s_-]/gu, "").replace(/\s/g, "-");
}

/** The text of inlines, with their marks dropped. */
export function plainText(inlines: readonly Inline[]): string {
  return inlines.map(part => (part.kind === "text" || part.kind === "code" ? part.text : plainText(part.children))).join("");
}

const HEADING = /^(#{1,6})\s+(.*)$/;
const ITEM = /^(\d+\.|-)\s+(.*)$/;
const indent = (line: string) => line.length - line.trimStart().length;
const cells = (line: string) => line.trim().replace(/^\||\|$/g, "").split("|").map(cell => parseInline(cell.trim()));

export function parseBlocks(source: string | readonly string[]): Block[] {
  const lines = typeof source === "string" ? source.replace(/\r\n?/g, "\n").split("\n") : source;
  const blocks: Block[] = [];
  let i = 0;
  while (i < lines.length) {
    const line = lines[i];
    if (!line.trim()) { i++; continue; }
    const heading = HEADING.exec(line);
    if (heading) {
      const text = heading[2].trim();
      blocks.push({ kind: "heading", level: heading[1].length, id: headingId(text), text });
      i++;
      continue;
    }
    if (line.startsWith("|")) {
      const rows: string[] = [];
      while (i < lines.length && lines[i].startsWith("|")) rows.push(lines[i++]);
      const body = rows.slice(1).filter(row => !/^\|[\s|:-]+\|$/.test(row.trim()));
      blocks.push({ kind: "table", head: cells(rows[0]), rows: body.map(cells) });
      continue;
    }
    const first = ITEM.exec(line);
    if (first && indent(line) === 0) {
      const ordered = first[1] !== "-";
      const items: Block[][] = [];
      while (i < lines.length) {
        const item = ITEM.exec(lines[i]);
        if (!item || indent(lines[i]) !== 0 || (item[1] !== "-") === !ordered) break;
        // An item is its first line and every following line that is blank or indented, less the marker's width.
        const width = item[1].length + 1;
        const own = [item[2]];
        i++;
        while (i < lines.length && (!lines[i].trim() || indent(lines[i]) > 0)) {
          if (!lines[i].trim() && (i + 1 >= lines.length || indent(lines[i + 1]) === 0)) break;
          own.push(lines[i].slice(Math.min(width, indent(lines[i]))));
          i++;
        }
        items.push(parseBlocks(own));
        while (i < lines.length && !lines[i].trim() && i + 1 < lines.length && ITEM.test(lines[i + 1]) && indent(lines[i + 1]) === 0) i++;
      }
      blocks.push({ kind: "list", ordered, items });
      continue;
    }
    const paragraph: string[] = [];
    while (i < lines.length && lines[i].trim() && !HEADING.test(lines[i]) && !lines[i].startsWith("|")
      && !(ITEM.test(lines[i]) && (paragraph.length === 0 || indent(lines[i]) === 0))) {
      paragraph.push(lines[i].trim());
      i++;
    }
    if (paragraph.length === 0) { paragraph.push(line.trim()); i++; }
    blocks.push({ kind: "paragraph", inlines: parseInline(paragraph.join(" ")) });
  }
  return blocks;
}

export type GuideLink =
  | { kind: "anchor"; id: string }
  | { kind: "external"; href: string };

/**
 * Where a link of a file in `docs/` leads from inside the app: an anchor of the same file scrolls the window, a web
 * address opens outside the app, and a path to another file of the repository opens that file on GitHub.
 */
export function guideLink(href: string, repositoryBlob: string, folder = "docs"): GuideLink {
  if (href.startsWith("#")) return { kind: "anchor", id: decodeURIComponent(href.slice(1)) };
  if (/^[a-z][a-z0-9+.-]*:/i.test(href)) return { kind: "external", href };
  const [path, hash] = href.split("#", 2);
  const parts = folder.split("/").filter(Boolean);
  for (const part of path.split("/")) {
    if (part === "..") parts.pop();
    else if (part && part !== ".") parts.push(part);
  }
  return { kind: "external", href: `${repositoryBlob}${parts.join("/")}${hash ? `#${hash}` : ""}` };
}
