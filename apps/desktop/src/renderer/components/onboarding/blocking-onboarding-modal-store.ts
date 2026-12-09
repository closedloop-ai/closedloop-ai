import { useSyncExternalStore } from "react";

let blockingOnboardingModalOpen = false;
const listeners = new Set<() => void>();

export function setBlockingOnboardingModalOpen(open: boolean): void {
  if (blockingOnboardingModalOpen === open) {
    return;
  }
  blockingOnboardingModalOpen = open;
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

export function getBlockingOnboardingModalOpen(): boolean {
  return blockingOnboardingModalOpen;
}

export function useBlockingOnboardingModalOpen(): boolean {
  return useSyncExternalStore(
    subscribe,
    getBlockingOnboardingModalOpen,
    () => false
  );
}
