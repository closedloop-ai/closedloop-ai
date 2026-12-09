"use client";

import { useEffect, useState } from "react";

export function useCoarseNow(intervalMs: number, enabled = true): Date {
  const [now, setNow] = useState(() => new Date());
  const [wasEnabled, setWasEnabled] = useState(enabled);

  if (wasEnabled !== enabled) {
    setWasEnabled(enabled);
    if (enabled) {
      setNow(new Date());
    }
  }

  useEffect(() => {
    if (!(enabled && Number.isFinite(intervalMs) && intervalMs > 0)) {
      return;
    }
    const timer = setInterval(() => {
      setNow(new Date());
    }, intervalMs);
    return () => {
      clearInterval(timer);
    };
  }, [intervalMs, enabled]);

  return now;
}
