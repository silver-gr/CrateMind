import { expect, test } from "bun:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { registerMixEdit, registerMixView, useMixEdit, useMixViewOpener } from "../src/lib/mix/mixViewOpener";

function readSlots() {
  const slots: { view: ReturnType<typeof useMixViewOpener>; edit: ReturnType<typeof useMixEdit> } = { view: null, edit: null };
  function Read() {
    slots.view = useMixViewOpener();
    slots.edit = useMixEdit();
    return null;
  }
  renderToStaticMarkup(createElement(Read));
  return slots;
}

test("opener and edit register, publish and unregister independently", () => {
  expect(readSlots()).toEqual({ view: null, edit: null });
  const toggle = () => {};
  const edit = () => {};
  const closeView = registerMixView(toggle, false);
  const closeEditor = registerMixEdit(edit);
  try {
    const slots = readSlots();
    expect(slots).toEqual({ view: { toggle, open: false }, edit });
    expect(readSlots().view).toBe(slots.view);
    closeView();
    expect(readSlots()).toEqual({ view: null, edit });
    closeEditor();
    expect(readSlots()).toEqual({ view: null, edit: null });
  } finally {
    closeView();
    closeEditor();
  }
});

test("the last registration wins, even with the same edit callback, and stale cleanup has no effect", () => {
  const toggle = () => {};
  const edit = () => {};
  const closeOldView = registerMixView(toggle, false);
  const closeOldEditor = registerMixEdit(edit);
  const closeView = registerMixView(toggle, true);
  const closeEditor = registerMixEdit(edit);
  try {
    closeOldView();
    closeOldEditor();
    expect(readSlots()).toEqual({ view: { toggle, open: true }, edit });
    closeView();
    closeEditor();
    expect(readSlots()).toEqual({ view: null, edit: null });
  } finally {
    closeOldView();
    closeOldEditor();
    closeView();
    closeEditor();
  }
});
