"use client";

import { createContext, type ReactNode, useContext } from "react";
import type { SettingsHostAdapter } from "./settings-host-adapter";
import { webSettingsHostAdapter } from "./settings-host-adapter";

const SettingsHostAdapterContext = createContext<SettingsHostAdapter | null>(
  null
);

export function SettingsHostAdapterProvider({
  adapter,
  children,
}: {
  adapter: SettingsHostAdapter;
  children?: ReactNode;
}) {
  return (
    <SettingsHostAdapterContext.Provider value={adapter}>
      {children}
    </SettingsHostAdapterContext.Provider>
  );
}

export function useSettingsHostAdapter(): SettingsHostAdapter {
  return useContext(SettingsHostAdapterContext) ?? webSettingsHostAdapter;
}
