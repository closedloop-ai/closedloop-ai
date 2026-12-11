"use client";

import { createContext, type ReactNode, useContext } from "react";

type ThreadSelected = (threadId: string) => void;

const ThreadSelectionBridgeContext = createContext<ThreadSelected | null>(null);

export function ThreadSelectionBridge({
  onThreadSelected,
  children,
}: {
  onThreadSelected: ThreadSelected;
  children: ReactNode;
}) {
  return (
    <ThreadSelectionBridgeContext.Provider value={onThreadSelected}>
      {children}
    </ThreadSelectionBridgeContext.Provider>
  );
}

export function useThreadSelectionBridge(): ThreadSelected | null {
  return useContext(ThreadSelectionBridgeContext);
}
