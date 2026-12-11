// The embedded queue is a tagging screen only while its split is visible.
let shown = false;

export function setTaggingShown(on: boolean) {
  shown = on;
}

export function taggingShown(): boolean {
  return shown;
}
