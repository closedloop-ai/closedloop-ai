"use client";

import { useEffect, useState } from "react";

export function useResolvedOrDeadline(
  resolved: boolean,
  deadlineMs: number
): boolean {
  const [deadlinePassed, setDeadlinePassed] = useState(false);

  useEffect(() => {
    if (resolved) {
      setDeadlinePassed(false);
      return;
    }
    const timer = setTimeout(() => setDeadlinePassed(true), deadlineMs);
    return () => clearTimeout(timer);
  }, [resolved, deadlineMs]);

  return resolved || deadlinePassed;
}
