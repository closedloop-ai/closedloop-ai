let flips = 0;
let derived = false;

export function attributionOwnersDerived(): boolean {
  return derived;
}

export function noteParsePolicyFlipForOwners(): void {
  flips += 1;
  derived = false;
}

export function beginAttributionOwnersRebuild(): () => void {
  const at = flips;
  return () => {
    if (at !== flips || derived) {
      return;
    }
    derived = true;
    for (const listener of derivedListeners) {
      try {
        listener();
      } catch {}
    }
  };
}

const derivedListeners = new Set<() => void>();

export function subscribeAttributionOwnersDerived(
  listener: () => void
): () => void {
  derivedListeners.add(listener);
  return () => {
    derivedListeners.delete(listener);
  };
}

export function parsePolicyFlipCount(): number {
  return flips;
}
