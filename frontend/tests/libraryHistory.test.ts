import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";

const history = readFileSync(new URL("../src/components/library/LibraryHistory.tsx", import.meta.url), "utf8");

describe("LibraryHistory panel layout", () => {
  test("uses scroll-fade-y with the rounded top cap and a pinned day overlay outside the mask", () => {
    expect(history).toContain("scroll-fade-y");
    expect(history).toContain("data-list-top");
    expect(history).toContain("rounded-t-2xl border-x border-t border-cm-border");
    expect(history).toContain('micro-label text-cm-muted">{day.label}');
    expect(history).toContain("data-day-heading={day.label}");
    expect(history).toContain("data-pinned-day");
    expect(history).toContain("[--fade-t-offset:32px]");
    expect(history).toContain("shadow-[0_10px_24px_-12px_oklch(0_0_0/0.55)]");
    expect(history).not.toContain("sticky top-0");
  });

  test("sessions and play rows have dividers that hide around hovered/selected entries, play rows have rounded corners, and inline save-as-set button stays removed", () => {
    expect(history).toContain("[&>li:not(:first-child)]:border-t [&>li:not(:first-child)]:border-cm-contrast/8");
    expect(history).toContain("[&>li:has(>[data-session-key]:hover)]:border-t-transparent [&>li:has(>[data-session-key]:hover)+li]:border-t-transparent");
    expect(history).toContain("[&>li:not(:first-child)]:border-t [&>li:not(:first-child)]:border-cm-contrast/6");
    expect(history).toContain("[&>li:hover]:border-t-transparent [&>li:hover+li]:border-t-transparent");
    expect(history).toContain("group/play flex items-stretch rounded-md");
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
