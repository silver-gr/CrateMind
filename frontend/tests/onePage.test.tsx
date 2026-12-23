// The made-up page of the «Μία οθόνη» tests (onePage.ts) behaves as a browser does where those tests lean on it.
import { expect, test } from "bun:test";
import { useEffect, useState } from "react";
import { onePage } from "./onePage";

const at = onePage();

test("a press travels through React and gives the focus as a browser does", async () => {
  const seen: string[] = [];
  function Thing() {
    const [n, setN] = useState(0);
    useEffect(() => {
      const hear = (event: Event) => seen.push(`window ${(event.target as unknown as { id: string }).id}`);
      window.addEventListener("click", hear);
      return () => window.removeEventListener("click", hear);
    }, []);
    return <div onClick={() => seen.push("around")} onClickCapture={() => seen.push("first")}>
      <button id="a" className="on w-1.5" data-n={n} onFocus={() => seen.push("focus")} onClick={() => setN(n + 1)}><b>Α {n}</b></button>
      <button id="b" disabled onClick={() => seen.push("never")}>Β</button>
      <button id="c" onMouseDown={event => event.preventDefault()} onClick={event => event.stopPropagation()}>Γ</button>
    </div>;
  }
  await at.render(<Thing />);
  await at.press(at.get("#a b"));
  expect(seen).toEqual(["focus", "first", "around", "window "]);
  expect(at.get('button[data-n="1"]').textContent).toBe("Α 1");
  expect(at.document.activeElement).toBe(at.get("#a"));
  await at.press(at.get("#b"));
  await at.press(at.get("#c"));
  expect(seen).not.toContain("never");
  // Γ keeps the focus where it was, and its click goes no further than itself.
  expect(at.document.activeElement).toBe(at.get("#a"));
  expect(seen.slice(4)).toEqual(["first"]);
  expect(at.window.listeners("click")).toBe(1);
  await at.unmount();
  expect(at.window.listeners("click")).toBe(0);
  expect(at.document.activeElement).toBe(at.document.body);
});

test("keys go to the focus and up, fields take text, frames and sizes come when the test says so", async () => {
  const seen: unknown[] = [];
  function Thing() {
    const [text, setText] = useState("");
    useEffect(() => {
      const first = (event: KeyboardEvent) => { if (event.code === "KeyJ") { event.preventDefault(); event.stopPropagation(); } };
      const box = document.querySelector("section")!, watch = new ResizeObserver(([entry]) => seen.push(entry.contentRect.width));
      window.addEventListener("keydown", first, true);
      watch.observe(box);
      requestAnimationFrame(() => seen.push("frame"));
      return () => { window.removeEventListener("keydown", first, true); watch.disconnect(); };
    }, []);
    return <section onKeyDown={event => seen.push(event.key)}><input value={text} onChange={event => setText(event.target.value)} /><p>{text}</p></section>;
  }
  await at.render(<Thing />);
  await at.type(at.get("input"), "ξύλο");
  expect(at.get("section > p:not(.x)").textContent).toBe("ξύλο");
  at.get("input").focus();
  expect((await at.key("KeyJ", "ξ")).defaultPrevented).toBe(true);
  await at.key("Enter");
  expect(await at.frame()).toBe(1);
  at.get("section").rect = { x: 0, y: 0, width: 640, height: 10 };
  await at.measured(at.get("section"));
  expect(seen).toEqual(["Enter", "frame", 640]);
});

test("selectors", async () => {
  await at.render(<ul className="list-none"><li data-one-row="" aria-label="a, b"><i role="slider" /></li><li data-one-row="" data-cur="true" /></ul>);
  const found = (selector: string) => at.all(selector).length;
  expect(["li", "ul > li", "body li", "ul > i", "ul i", '[aria-label="a, b"]', "li:not([data-cur])", "li:has(> i)", ":is(i, ul)", '[role^="sli"]', ".list-none [data-cur=true]", "li, i"].map(found))
    .toEqual([2, 2, 2, 0, 1, 1, 1, 1, 2, 1, 1, 3]);
  expect(at.get("i").closest("ul")).toBe(at.get("ul"));
  expect(() => at.get(".missing")).toThrow(/nothing matches/);
});
