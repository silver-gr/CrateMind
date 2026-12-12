export interface ReadingSection {
  id: string;
  top: number;
}

/** The last section to reach the reading line, or the last section at the bottom of a scrollable list. */
export function sectionInView(
  sections: readonly ReadingSection[],
  { scrollTop, clientHeight, scrollHeight }: { scrollTop: number; clientHeight: number; scrollHeight: number },
): string | null {
  if (!sections.length) return null;
  if (scrollTop > 0 && scrollTop + clientHeight >= scrollHeight - 2) return sections[sections.length - 1].id;
  const line = scrollTop + clientHeight / 3;
  let current = sections[0].id;
  for (const section of sections) {
    if (section.top > line) break;
    current = section.id;
  }
  return current;
}

/** The heading's offset is relative to the positioned contents scroller. Leave room above it when it can reach the top. */
export function sectionScrollTop(top: number, clientHeight: number, scrollHeight: number): number {
  return Math.max(0, Math.min(top - 16, scrollHeight - clientHeight));
}
