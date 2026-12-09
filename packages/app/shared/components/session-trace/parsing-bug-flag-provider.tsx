"use client";

import { createContext, type ReactNode, useContext } from "react";

const CanFlagParsingBugContext = createContext<boolean>(false);

export function ParsingBugFlagProvider({
  canFlagParsingBug,
  children,
}: {
  canFlagParsingBug: boolean;
  children?: ReactNode;
}) {
  return (
    <CanFlagParsingBugContext.Provider value={canFlagParsingBug}>
      {children}
    </CanFlagParsingBugContext.Provider>
  );
}

export function useCanFlagParsingBug(): boolean {
  return useContext(CanFlagParsingBugContext);
}
