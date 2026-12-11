import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { renderToString } from "react-dom/server";
import Curve from "../src/components/Curve";

const render = (props: Parameters<typeof Curve>[0]) => renderToString(<Curve {...props} />);
const lines = (html: string) => [...html.matchAll(/<polyline points="([^"]*)"/g)].map(match => match[1]);
const areas = (html: string) => [...html.matchAll(/<polygon points="([^"]*)"/g)].map(match => match[1]);

describe("Curve", () => {
  test("without breaks it is one line and one area, the same with an empty list", () => {
    const plain = render({ values: [1, 3, 2, 5], min: 1, max: 5, height: 40 });
    expect(lines(plain)).toEqual(["0,40 33.33333333333333,20 66.66666666666666,30 100,0"]);
    expect(areas(plain)).toEqual(["0,40 33.33333333333333,20 66.66666666666666,30 100,0 100,40 0,40"]);
    const strip = (html: string) => html.replace(/curve-[A-Za-z0-9_]+/g, "curve");
    expect(strip(render({ values: [1, 3, 2, 5], min: 1, max: 5, height: 40, breaks: [] }))).toBe(strip(plain));
  });

  test("a break starts a new line at that point: nothing is drawn across it", () => {
    const html = render({ values: [1, 3, 2, 5], min: 1, max: 5, height: 40, breaks: [2] });
    expect(lines(html)).toEqual(["0,40 33.33333333333333,20", "66.66666666666666,30 100,0"]);
    expect(areas(html)).toHaveLength(2);
    expect(areas(html)[1]).toBe("66.66666666666666,30 100,0 100,40 66.66666666666666,40");
  });

  test("a break on an unrated row breaks at the next rated one", () => {
    const html = render({ values: [1, null, 2, 5], min: 1, max: 5, height: 40, breaks: [1] });
    expect(lines(html)).toEqual(["0,40 1,40", "66.66666666666666,30 100,0"]);
  });

  test("a run of one point is a short flat mark, kept inside the plot", () => {
    const html = render({ values: [1, 3, 5], min: 1, max: 5, height: 40, breaks: [1, 2] });
    expect(lines(html)).toEqual(["0,40 1,40", "49,20 51,20", "99,0 100,0"]);
  });

  test("a single rated track still draws its full-width line; no ratings say so", () => {
    expect(lines(render({ values: [null, 4, null], min: 1, max: 5, height: 40, breaks: [1] }))).toEqual(["0,10 100,10"]);
    expect(render({ values: [null, null], breaks: [1] })).toContain("Χωρίς δεδομένα");
  });

  test("Set Builder plots bands and breaks the energy line in the DJ profile, raw values in therapy", () => {
    const page = readFileSync(new URL("../src/components/SetInfoCards.tsx", import.meta.url), "utf8");
    expect(page).toContain('<Curve values={analysis.energy_curve.map(value => bandOf("energy", value))} min={1} max={5} breaks={analysis.style_breaks}');
    expect(page).toContain('values={analysis.darkness_curve.map(value => bandOf("darkness", value))} min={1} max={5}');
    expect(page).toContain('<Curve values={analysis.energy_curve} min={0} max={10} color="var(--color-cm-chartreuse)" height={64} />');
    expect(page).toContain("Η γραμμή σπάει όπου το είδος αλλάζει πάνω από ένα σκαλί: η ενέργεια βαθμολογείται μέσα στο είδος κάθε κομματιού.");
    expect(page.match(/breaks=\{/g)).toHaveLength(1); // the darkness and BPM lines never break
  });
});
