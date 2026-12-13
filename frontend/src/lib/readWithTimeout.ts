/** Give an abortable read a deadline and cancel it when the owner leaves or changes query. */
export async function readWithTimeout<T>(
  read: (signal: AbortSignal) => Promise<T>,
  parent?: AbortSignal,
  timeoutMs = 15_000,
): Promise<T> {
  const controller = new AbortController();
  const cancel = () => controller.abort(parent?.reason);
  parent?.addEventListener("abort", cancel, { once: true });
  if (parent?.aborted) cancel();
  const timer = setTimeout(() => controller.abort(new DOMException("Έληξε ο χρόνος ανάγνωσης", "TimeoutError")), timeoutMs);
  try {
    if (controller.signal.aborted) throw controller.signal.reason;
    return await read(controller.signal);
  } finally {
    clearTimeout(timer);
    parent?.removeEventListener("abort", cancel);
    // A group of reads can settle while some of its requests are still in flight.
    controller.abort();
  }
}

export function verifiedList<T>(rows: T[]): T[] {
  if (!Array.isArray(rows)) throw new Error("Δεν ήταν δυνατή η ανάγνωση της λίστας.");
  return rows;
}

export function verifiedCount(value: { count: number }): number {
  if (!Number.isSafeInteger(value?.count) || value.count < 0) throw new Error("Ο αριθμός είναι άγνωστος.");
  return value.count;
}
