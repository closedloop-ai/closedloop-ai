"use client";

import { useCallback, useRef } from "react";
import {
  SettingsDismissMode as DismissMode,
  type SettingsDismissMode,
} from "../components/settings-dismissal";

export function useSettingsFocusRestoration(
  mode: SettingsDismissMode
): (event: Event) => void {
  const invoker = useRef<Element | null | undefined>(undefined);
  if (invoker.current === undefined) {
    invoker.current = globalThis.document?.activeElement ?? null;
  }

  return useCallback(
    (event: Event) => {
      if (mode !== DismissMode.Overlay) {
        return;
      }
      event.preventDefault();
      const element = invoker.current;
      if (element instanceof globalThis.HTMLElement) {
        element.focus();
      }
    },
    [mode]
  );
}
