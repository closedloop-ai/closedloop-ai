"use client";

import { useEffect, useState } from "react";

export function useAltKeyHeld(enabled: boolean): boolean {
  const [held, setHeld] = useState(false);

  useEffect(() => {
    if (!enabled) {
      return;
    }
    const syncFromKey = (event: Event) => {
      if (event instanceof globalThis.KeyboardEvent) {
        setHeld(event.altKey);
      }
    };
    const clear = () => setHeld(false);
    const onVisibilityChange = () => {
      if (globalThis.document.visibilityState === DOCUMENT_HIDDEN) {
        clear();
      }
    };
    globalThis.addEventListener("keydown", syncFromKey);
    globalThis.addEventListener("keyup", syncFromKey);
    globalThis.addEventListener("blur", clear);
    globalThis.document.addEventListener(
      "visibilitychange",
      onVisibilityChange
    );
    return () => {
      globalThis.removeEventListener("keydown", syncFromKey);
      globalThis.removeEventListener("keyup", syncFromKey);
      globalThis.removeEventListener("blur", clear);
      globalThis.document.removeEventListener(
        "visibilitychange",
        onVisibilityChange
      );
      setHeld(false);
    };
  }, [enabled]);

  return enabled && held;
}

const DOCUMENT_HIDDEN = "hidden";
