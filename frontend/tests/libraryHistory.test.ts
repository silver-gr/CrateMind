import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";

const history = readFileSync(new URL("../src/components/library/LibraryHistory.tsx", import.meta.url), "utf8");

describe("LibraryHistory panel layout", () => {
  test("day headers stick to the top of an unmasked scroller", () => {
    expect(history).not.toContain("scroll-fade-y");
    expect(history).toContain("sticky top-0 z-10");
    expect(history).toContain('micro-label text-cm-muted">{day.label}');
  });

  test("sessions and play rows have dividers, and inline save-as-set button is removed while context menu remains", () => {
    expect(history).toContain('className="divide-y divide-cm-contrast/8');
    expect(history).toContain("divide-y divide-cm-contrast/6");
    expect(history).not.toContain("ListMusic");
    expect(history).not.toContain("Αποθήκευση ως set:");
    expect(history).toContain("saveAsSet: () => void saveSession(session)");
  });

  test("play rows give the title a full line and put BPM, KeyPill and duration on the artist line", () => {
    expect(history).toContain("<KeyPill track={track}");
    expect(history).toContain("bpmColor(bpm)");
    expect(history).toContain('className="block w-full truncate text-[13px]');
  });
});
