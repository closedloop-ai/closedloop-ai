"use client";

import { createContext, useContext } from "react";

const TraceSessionTintContext = createContext<ReadonlyMap<
  string,
  string
> | null>(null);

export const TraceSessionTintProvider = TraceSessionTintContext.Provider;

export function useTraceSessionTint(
  sessionId: string | null | undefined
): string | undefined {
  const tints = useContext(TraceSessionTintContext);
  return sessionId == null ? undefined : tints?.get(sessionId);
}
