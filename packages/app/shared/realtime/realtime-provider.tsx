"use client";

import type { RealtimeClientPort } from "@repo/realtime-client/port";
import { createContext, type ReactNode, useContext } from "react";

const RealtimeClientContext = createContext<RealtimeClientPort | null>(null);

export function RealtimeProvider({
  client,
  children,
}: {
  client: RealtimeClientPort | null;
  children: ReactNode;
}) {
  return (
    <RealtimeClientContext.Provider value={client}>
      {children}
    </RealtimeClientContext.Provider>
  );
}

export function useRealtimeClient(): RealtimeClientPort | null {
  return useContext(RealtimeClientContext);
}
