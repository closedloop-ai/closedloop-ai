"use client";

import { type Dispatch, type SetStateAction, useCallback, useRef } from "react";

export function useRememberedSetter<T>(
  current: T,
  remember: (next: T) => void
): Dispatch<SetStateAction<T>> {
  const latest = useRef(current);
  latest.current = current;
  return useCallback(
    (update: SetStateAction<T>) => {
      const next =
        typeof update === "function"
          ? (update as (previous: T) => T)(latest.current)
          : update;
      latest.current = next;
      remember(next);
    },
    [remember]
  );
}
