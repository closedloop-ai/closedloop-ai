"use client";

import { createContext, type ReactNode, useContext } from "react";

const MobileBottomNavPresenceContext = createContext(false);

export function MobileBottomNavPresenceProvider({
  children,
}: {
  children: ReactNode;
}) {
  return (
    <MobileBottomNavPresenceContext.Provider value={true}>
      {children}
    </MobileBottomNavPresenceContext.Provider>
  );
}

export function useMobileBottomNavPresent(): boolean {
  return useContext(MobileBottomNavPresenceContext);
}
