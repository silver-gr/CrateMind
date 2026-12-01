import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { renderToString } from "react-dom/server";
import { FxButtonRows } from "../src/components/FxButtonSettings";
import { setFxButtonPreset } from "../src/lib/fxButtons";
import { resetPrefs } from "../src/lib/prefs";

beforeEach(resetPrefs);
afterEach(resetPrefs);

const rows = () => renderToString(<FxButtonRows />);
const count = (html: string, part: string) => html.split(part).length - 1;
// Each entry is one «Επαναφορά» button's opening tag (an icon button named by its aria-label since 2026-12-01).
const resets = (html: string) => html.match(/<button[^>]*aria-label="Επαναφορά"[^>]*>/g) ?? [];

describe("Settings › Controller: the six FX buttons", () => {
  test("one row per printed button, in order, each with its effect and a reset that is off at the default", () => {
    const html = rows();
    expect(count(html, "data-setting-row")).toBe(6);
    const names = ["Highpass", "Lowpass", "Flanger", "Echo", "Reverb", "Phaser"];
    let at = -1;
    ["HPF", "LPF", "FLANGER", "ECHO", "REVERB", "PHASER"].forEach((label, i) => {
      const next = html.indexOf(`<span class="font-mono">${label}</span>`);
      expect(next).toBeGreaterThan(at);
      at = next;
      expect(html).toContain(`aria-label="Εφέ του κουμπιού ${label}: ${names[i]}"`);
    });
    expect(html).toContain("Κουμπί ");
    expect(resets(html)).toHaveLength(6);
    expect(resets(html).filter(tag => tag.includes('disabled=""'))).toHaveLength(6);
  });

  test("a button with another effect shows it, and only its reset is on", () => {
    setFxButtonPreset(3, "roll");
    const html = rows();
    expect(html).toContain('aria-label="Εφέ του κουμπιού ECHO: Roll"');
    expect(html).not.toContain('aria-label="Εφέ του κουμπιού ECHO: Echo"');
    const tags = resets(html);
    expect(tags.filter(tag => tag.includes('disabled=""'))).toHaveLength(5);
    expect(tags[3]).not.toContain('disabled=""');
  });
});
