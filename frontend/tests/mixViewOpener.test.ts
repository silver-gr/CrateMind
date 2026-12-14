import { expect, test } from "bun:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { registerMixEdit, useMixEdit } from "../src/lib/mix/mixViewOpener";

function readEdit(): ReturnType<typeof useMixEdit> {
  let edit: ReturnType<typeof useMixEdit> = null;
  function Read() {
    edit = useMixEdit();
    return null;
  }
  renderToStaticMarkup(createElement(Read));
  return edit;
}

test("the editor slot publishes a stable callback until it unregisters", () => {
  expect(readEdit()).toBeNull();
  const edit = () => {};
  const closeEditor = registerMixEdit(edit);
  try {
    const registered = readEdit();
    expect(registered).toBe(edit);
    expect(readEdit()).toBe(registered);
    closeEditor();
    expect(readEdit()).toBeNull();
  } finally {
    closeEditor();
  }
});

test("the last registration wins, even with the same edit callback, and stale cleanup has no effect", () => {
  const edit = () => {};
  const closeOldEditor = registerMixEdit(edit);
  const closeEditor = registerMixEdit(edit);
  try {
    closeOldEditor();
    expect(readEdit()).toBe(edit);
    closeEditor();
    expect(readEdit()).toBeNull();
  } finally {
    closeOldEditor();
    closeEditor();
  }
});
