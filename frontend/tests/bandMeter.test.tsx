import { describe, expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import { BandMeter, bandMeterText, bandPress } from "../src/components/ui/BandMeter";
import { BANDS } from "../src/lib/tasteProfile";

const noop = () => {};
const pressed = (html: string) => [...html.matchAll(/aria-label="([^"]+)" aria-pressed="true"/g)].map(m => m[1]);
const buttons = (html: string) => html.match(/<button/g)?.length ?? 0;

describe("BandMeter", () => {
  test("a press gives the band, and the lit band gives null (clear)", () => {
    expect(bandPress("energy", 7, 4)).toBeNull();
    expect(bandPress("energy", 8, 4)).toBeNull();
    expect(bandPress("energy", 7, 5)).toBe(5);
    expect(bandPress("energy", 0, 1)).toBeNull();
    expect(bandPress("melody", null, 3)).toBe(3);
    expect(bandPress("melody", undefined, 1)).toBe(1);
  });

  test("a stored 0 lights the lowest band", () => {
    const html = renderToStaticMarkup(<BandMeter scale="energy" label="Ενέργεια" value={0} onChange={noop} />);
    expect(buttons(html)).toBe(5);
    expect(pressed(html)).toEqual(["Ενέργεια: ηρεμία"]);
    expect(html).toContain("αποθηκευμένη τιμή 0");
  });

  test("an older 7 lights «ώθηση» and the text names the stored value; an 8 does not", () => {
    const seven = renderToStaticMarkup(<BandMeter scale="energy" label="Ενέργεια" value={7} onChange={noop} />);
    expect(pressed(seven)).toEqual(["Ενέργεια: ώθηση"]);
    expect(seven).toContain('data-tip="Ενέργεια: ώθηση · αποθηκευμένη τιμή 7 — ');
    expect(seven).toContain("Πάτα ξανά τη φωτισμένη ζώνη για καθάρισμα.");
    const eight = renderToStaticMarkup(<BandMeter scale="energy" label="Ενέργεια" value={8} onChange={noop} />);
    expect(pressed(eight)).toEqual(["Ενέργεια: ώθηση"]);
    expect(eight).not.toContain("αποθηκευμένη");
  });

  test("the fill is cumulative up to the lit band", () => {
    const html = renderToStaticMarkup(<BandMeter scale="darkness" label="Σκοτεινότητα" value={6} onChange={noop} />);
    expect(html.match(/background:oklch/g)).toHaveLength(3);
    expect(html.match(/background:var\(--cm-track\)/g)).toHaveLength(2);
  });

  test("no rating lights nothing, and the text lists the bands a press can give", () => {
    for (const value of [null, undefined]) {
      const html = renderToStaticMarkup(<BandMeter scale="energy" label="Ενέργεια" value={value} onChange={noop} />);
      expect(pressed(html)).toEqual([]);
      expect(html).not.toContain("background:oklch");
      expect(html).toContain('data-tip="Ενέργεια: χωρίς τιμή. Ζώνες: ηρεμία · ζέσταμα · ροή · ώθηση · αιχμή."');
    }
  });

  test("melody has three bands", () => {
    const html = renderToStaticMarkup(<BandMeter scale="melody" label="Μελωδία" value={5} onChange={noop} />);
    expect(buttons(html)).toBe(3);
    expect(pressed(html)).toEqual(["Μελωδία: μοτίβα"]);
    expect(html).toContain("var(--color-cm-chartreuse)");
  });

  test("read-only it is a meter that says the band's name", () => {
    const html = renderToStaticMarkup(<BandMeter scale="energy" label="Ενέργεια" value={6} />);
    expect(buttons(html)).toBe(0);
    expect(html).toContain('role="meter"');
    expect(html).toContain('aria-valuemin="1"');
    expect(html).toContain('aria-valuemax="5"');
    expect(html).toContain('aria-valuenow="3"');
    expect(html).toContain('aria-valuetext="ροή"');
    expect(html).not.toContain("Πάτα ξανά");
    const empty = renderToStaticMarkup(<BandMeter scale="energy" label="Ενέργεια" value={null} />);
    expect(empty).not.toContain('role="meter"');
    expect(empty).not.toContain("aria-valuenow");
    expect(empty).toContain(">χωρίς τιμή</");
    expect(empty).toContain('data-tip="Ενέργεια: χωρίς τιμή"');
  });

  test("on a list row the same text is a native title, with no bubble", () => {
    const html = renderToStaticMarkup(<BandMeter scale="energy" label="Ενέργεια" value={4} onChange={noop} nativeTitle />);
    expect(html).toContain('role="group" aria-label="Ενέργεια"');
    expect(html).toContain(`title="${bandMeterText("energy", 4, "Ενέργεια", true).replace(/'/g, "&#x27;")}"`);
    expect(html).not.toContain("data-tip");
    expect(html).not.toContain("tooltip-trigger");
  });

  test("the labelled layout prints every band's name, each with its meaning in a tooltip", () => {
    const html = renderToStaticMarkup(<BandMeter scale="energy" label="Ενέργεια" value={8} onChange={noop} layout="labelled" />);
    expect(buttons(html)).toBe(5);
    expect(pressed(html)).toEqual(["Ενέργεια: ώθηση"]);
    for (const band of BANDS.energy) {
      expect(html).toContain(`>${band.name}</span>`);
      expect(html).toContain(`data-tip="${band.name}: ${band.meaning.replace(/'/g, "&#x27;")}`);
    }
    expect(html.match(/Πάτα ξανά για καθάρισμα\./g)).toHaveLength(1);
    const readOnly = renderToStaticMarkup(<BandMeter scale="melody" label="Μελωδία" value={2} layout="labelled" />);
    expect(buttons(readOnly)).toBe(0);
    expect(readOnly).toMatch(/role="meter" aria-label="Μελωδία"[^>]+aria-valuenow="1"/);
    expect(readOnly).not.toContain("Πάτα ξανά");
    for (const band of BANDS.melody) expect(readOnly).toContain(`>${band.name}</span>`);
  });

  test("nothing internal reaches the page", () => {
    for (const scale of ["energy", "darkness", "melody"] as const) for (const value of [null, 0, 3, 7, 10]) {
      for (const layout of ["meter", "labelled"] as const) {
        const html = renderToStaticMarkup(<BandMeter scale={scale} label="Τιμή" value={value} onChange={noop} layout={layout} />);
        expect(html).not.toMatch(/undefined|null|NaN|\b(energy|darkness|melody|opener|weapon)\b/);
      }
    }
  });
});
