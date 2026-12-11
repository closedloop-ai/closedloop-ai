"use client";

import { SETTINGS_CLOSE_ROUTE } from "@repo/api/src/types/settings-panel";
import { useNavigation } from "@repo/navigation/use-navigation";
import { useOrgPath } from "@repo/navigation/use-org-path";
import { usePath } from "@repo/navigation/use-path";
import { useSearchParamsValue } from "@repo/navigation/use-search-params-value";
import { type ReactNode, useCallback, useRef } from "react";
import { useSettingsSlotSegments } from "@/lib/navigation/next-adapter";
import { useHideShellInset } from "../components/shell-inset";
import { SettingsSlotOverlayProvider } from "./settings-slot-overlay";

const INTERCEPTED_SETTINGS_SEGMENT = "(.)settings";
const SETTINGS_CHILD_SEGMENT = "settings";

function isSettingsPage(childSegments: readonly string[]): boolean {
  return (
    childSegments.length === 1 && childSegments[0] === SETTINGS_CHILD_SEGMENT
  );
}

export type SettingsSlotHostProps = {
  slot: ReactNode;
  children: ReactNode;
};

export function SettingsSlotHost({ slot, children }: SettingsSlotHostProps) {
  const { slotSegment, childSegments } = useSettingsSlotSegments();
  const intercepting = slotSegment === INTERCEPTED_SETTINGS_SEGMENT;
  const underlyingHref = useUnderlyingHref(intercepting);
  const { replace } = useNavigation();
  const buildOrgPath = useOrgPath();

  const dismissOverlay = useCallback(() => {
    replace(underlyingHref ?? buildOrgPath(SETTINGS_CLOSE_ROUTE));
  }, [buildOrgPath, replace, underlyingHref]);

  const overlaying = intercepting && !isSettingsPage(childSegments);
  const surfaceMounted = !intercepting || overlaying;
  useHideShellInset(overlaying);

  return (
    <>
      {surfaceMounted ? children : null}
      {renderSettingsSlot({ dismissOverlay, intercepting, overlaying, slot })}
    </>
  );
}

function useUnderlyingHref(intercepting: boolean): string | null {
  const pathname = usePath();
  const search = useSearchParamsValue();
  const href = useRef<string | null>(null);
  if (!intercepting) {
    const query = search.toString();
    href.current = query.length > 0 ? `${pathname}?${query}` : pathname;
  }
  return href.current;
}

function renderSettingsSlot({
  dismissOverlay,
  intercepting,
  overlaying,
  slot,
}: {
  dismissOverlay: () => void;
  intercepting: boolean;
  overlaying: boolean;
  slot: ReactNode;
}): ReactNode {
  if (!intercepting) {
    return null;
  }
  if (overlaying) {
    return (
      <SettingsSlotOverlayProvider onDismiss={dismissOverlay}>
        {slot}
      </SettingsSlotOverlayProvider>
    );
  }
  return slot;
}
