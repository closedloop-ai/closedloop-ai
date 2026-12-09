export type AmbientTransactionOptionsDiscard = {
  readonly discarded: { readonly maxWait?: number; readonly timeout?: number };
  readonly stack: string | undefined;
};

type Observer = (discard: AmbientTransactionOptionsDiscard) => void;

const observers = new Set<Observer>();

export function observeAmbientTransactionOptionDiscards(
  observer: Observer
): () => void {
  observers.add(observer);
  return () => {
    observers.delete(observer);
  };
}

export function hasAmbientTransactionOptionObserver(): boolean {
  return observers.size > 0;
}

export function reportAmbientTransactionOptionDiscard(
  discard: AmbientTransactionOptionsDiscard
): void {
  for (const observer of observers) {
    try {
      observer(discard);
    } catch {}
  }
}
