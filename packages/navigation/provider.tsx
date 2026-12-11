"use client";

import { createContext, type ReactNode, useContext } from "react";
import type { NavigationAdapter } from "./navigation-adapter";

const NavigationAdapterContext = createContext<NavigationAdapter | null>(null);

export function NavigationProvider({
  adapter,
  children,
}: {
  adapter: NavigationAdapter;
  children: ReactNode;
}) {
  return (
    <NavigationAdapterContext.Provider value={adapter}>
      {children}
    </NavigationAdapterContext.Provider>
  );
}

export function useNavigationAdapter(): NavigationAdapter {
  const adapter = useContext(NavigationAdapterContext);
  if (adapter) {
    return adapter;
  }
  throw new Error(
    "Navigation hooks require a <NavigationProvider> ancestor. Mount one at the app root with a surface adapter (web: nextNavigationAdapter)."
  );
}

export function useNavigationAdapterOptional(): NavigationAdapter | null {
  return useContext(NavigationAdapterContext);
}
