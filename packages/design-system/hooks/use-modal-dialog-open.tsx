"use client";

import { useEffect, useSyncExternalStore } from "react";

let openModalDialogCount = 0;
const listeners = new Set<() => void>();

function notify(): void {
  for (const listener of listeners) {
    listener();
  }
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

function getModalDialogOpen(): boolean {
  return openModalDialogCount > 0;
}

export function useModalDialogOpen(): boolean {
  return useSyncExternalStore(subscribe, getModalDialogOpen, () => false);
}

export function ModalDialogOpenMarker() {
  useEffect(() => {
    openModalDialogCount += 1;
    notify();
    return () => {
      openModalDialogCount -= 1;
      notify();
    };
  }, []);
  return null;
}
