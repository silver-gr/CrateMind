import { expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import { ChoicePill } from "../src/components/ui/ChoicePill";
import { Crosshair, LogOut } from "../src/lib/icons";

test("the choice pill keeps its box and icon while switching between outline and fill", () => {
  const render = (pressed: boolean) => renderToStaticMarkup(
    <ChoicePill pressed={pressed} tone="chartreuse" icon={Crosshair} title="Για την αιχμή" onClick={() => {}}>
      BANGER
    </ChoicePill>,
  );
  const [off, on] = [render(false), render(true)];
  const classes = (html: string) => html.match(/<button[^>]+class="([^"]+)"/)![1].split(" ");
  const box = [
    "inline-flex", "items-center", "gap-1", "whitespace-nowrap", "rounded-[5px]", "border", "px-1.5",
    "text-ui", "font-bold", "leading-[22px]", "cursor-pointer", "focus-visible:outline-cm-cyan",
  ];
  for (const html of [off, on]) {
    expect(html).toContain('type="button"');
    expect(html).toContain('data-tip="Για την αιχμή"');
    expect(html).not.toContain('title="Για την αιχμή"');
    expect(html).toMatch(/<svg[^>]*stroke-width="2"[^>]*class="[^"]*size-3\.5 shrink-0/);
    expect(html).toContain(">BANGER</button>");
    expect(classes(html)).toEqual(expect.arrayContaining(box));
  }
  expect(off).toContain('aria-pressed="false"');
  expect(classes(off).filter(cls => !box.includes(cls) && !cls.startsWith("focus-visible:")))
    .toEqual(["border-current/25", "bg-transparent", "hover:bg-current/12", "text-cm-chartreuse"]);
  expect(on).toContain('aria-pressed="true"');
  expect(classes(on).filter(cls => !box.includes(cls) && !cls.startsWith("focus-visible:")))
    .toEqual(["bg-cm-chartreuse", "border-transparent", "text-black/85", "light:text-white"]);
});

test("an active closing role uses amber", () => {
  const html = renderToStaticMarkup(
    <ChoicePill pressed tone="amber" icon={LogOut} onClick={() => {}}>Κλείσιμο</ChoicePill>,
  );
  expect(html).toContain("bg-cm-amber");
});
