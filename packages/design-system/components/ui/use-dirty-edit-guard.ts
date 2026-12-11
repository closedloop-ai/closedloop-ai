"use client";

import { useEffect, useRef } from "react";

export function useDirtyEditGuard({
  hasUncommittedEdit,
  commit,
}: DirtyEditGuard): void {
  const latestRef = useRef({ hasUncommittedEdit, commit });

  useEffect(() => {
    latestRef.current = { hasUncommittedEdit, commit };
  });

  useEffect(
    () => () => {
      latestRef.current.commit();
    },
    []
  );

  useEffect(() => {
    if (globalThis.navigator.userAgent.includes("Electron")) {
      return;
    }
    const warnBeforeUnload = (event: BeforeUnloadEvent) => {
      if (latestRef.current.hasUncommittedEdit()) {
        event.preventDefault();
      }
    };
    globalThis.window.addEventListener("beforeunload", warnBeforeUnload);
    return () =>
      globalThis.window.removeEventListener("beforeunload", warnBeforeUnload);
  }, []);
}

export type DirtyEditGuard = Readonly<{
  hasUncommittedEdit: () => boolean;
  commit: () => void;
}>;
