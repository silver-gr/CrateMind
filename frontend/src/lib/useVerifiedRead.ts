import { useCallback, useEffect, useRef, useState } from "react";
import { readWithTimeout } from "./readWithTimeout";

type Read<T> = (signal: AbortSignal) => Promise<T>;
type ReadOptions<T> = {
  key?: string;
  enabled?: boolean;
  delay?: number;
  revision?: number;
  initial?: T | null;
  merge?: (previous: T | null, current: T) => T;
};

/** A refresh retains the last verified answer for the same scope. */
export function useVerifiedRead<T>(read: Read<T>, {
  key = "", enabled = true, delay = 0, revision = 0, initial = null, merge,
}: ReadOptions<T> = {}) {
  const [snapshot, setSnapshot] = useState({ key, data: initial });
  const [attempt, setAttempt] = useState<{ read: Read<T>; revision: number; state: "loading" | "ready" | "failed" }>();
  const active = useRef<AbortController | null>(null);
  const mounted = useRef(false);

  const reload = useCallback(async () => {
    if (!enabled || !mounted.current) return null;
    active.current?.abort();
    const request = new AbortController();
    active.current = request;
    setAttempt({ read, revision, state: "loading" });
    try {
      const data = await readWithTimeout(read, request.signal);
      if (request.signal.aborted) return null;
      setSnapshot(previous => ({ key, data: merge ? merge(previous.key === key ? previous.data : null, data) : data }));
      setAttempt({ read, revision, state: "ready" });
      return data;
    } catch {
      if (!request.signal.aborted) setAttempt({ read, revision, state: "failed" });
      return null;
    }
  }, [enabled, key, read, revision, merge]);

  useEffect(() => {
    if (!enabled) return;
    mounted.current = true;
    const timer = delay ? setTimeout(() => void reload(), delay) : undefined;
    if (!delay) void reload();
    return () => {
      mounted.current = false;
      clearTimeout(timer);
      active.current?.abort();
    };
  }, [delay, enabled, reload]);

  const replace = useCallback((data: T) => setSnapshot({ key, data }), [key]);
  return {
    data: enabled && snapshot.key === key ? snapshot.data : null,
    state: enabled && attempt?.read === read && attempt.revision === revision ? attempt.state : "loading",
    reload, replace,
  };
}
