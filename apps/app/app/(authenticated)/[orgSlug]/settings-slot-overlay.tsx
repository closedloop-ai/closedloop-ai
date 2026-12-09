"use client";

import { createContext, type ReactNode, useContext, useMemo } from "react";

export type SettingsSlotOverlay = {
  onDismiss: () => void;
};

export function SettingsSlotOverlayProvider({
  onDismiss,
  children,
}: {
  onDismiss: () => void;
  children: ReactNode;
}) {
  const value = useMemo(() => ({ onDismiss }), [onDismiss]);
  return (
    <SettingsSlotOverlayContext value={value}>
      {children}
    </SettingsSlotOverlayContext>
  );
}

export function useSettingsSlotOverlay(): SettingsSlotOverlay | null {
  return useContext(SettingsSlotOverlayContext);
}

const SettingsSlotOverlayContext = createContext<SettingsSlotOverlay | null>(
  null
);
