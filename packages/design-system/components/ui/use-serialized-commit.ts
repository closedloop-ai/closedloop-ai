"use client";

import { useCallback, useRef } from "react";

export function useSerializedCommit<T>(
  onCommit: (next: T) => Promise<unknown> | void
): (next: T) => Promise<unknown> {
  const onCommitRef = useRef(onCommit);
  onCommitRef.current = onCommit;
  const tailRef = useRef<Promise<unknown>>(Promise.resolve());

  return useCallback((next: T) => {
    const dispatched = tailRef.current.then(() => onCommitRef.current(next));
    tailRef.current = dispatched.then(ignore, ignore);
    return dispatched;
  }, []);
}

function ignore(): void {
  return undefined;
}
