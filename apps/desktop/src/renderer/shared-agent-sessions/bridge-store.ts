export type BridgeStore<T> = {
  subscribe: (onStoreChange: () => void) => () => void;
  getSnapshot: () => T;
  refresh: () => void;
};

export type BridgeStoreConfig<T> = {
  hasBridge: () => boolean;
  pull: () => Promise<T>;
  subscribe: (onChange: (next: T) => void) => (() => void) | undefined;
  initial: T;
  fallback: T;
};

export function createBridgeStore<T>(
  config: BridgeStoreConfig<T>
): BridgeStore<T> {
  let snapshot: T = config.hasBridge() ? config.initial : config.fallback;
  const listeners = new Set<() => void>();
  let unwire: (() => void) | undefined;
  let pullGeneration = 0;

  const setSnapshot = (next: T) => {
    snapshot = next;
    for (const listener of listeners) {
      listener();
    }
  };

  const pull = () => {
    if (!config.hasBridge()) {
      return;
    }
    pullGeneration += 1;
    const generation = pullGeneration;
    config
      .pull()
      .then((next) => {
        if (generation === pullGeneration) {
          setSnapshot(next);
        }
      })
      .catch(() => {});
  };

  const wire = () => {
    if (!config.hasBridge()) {
      return;
    }
    pull();
    const unsubscribe = config.subscribe(setSnapshot);
    unwire = () => {
      pullGeneration += 1;
      unsubscribe?.();
      unwire = undefined;
    };
  };

  return {
    getSnapshot: () => snapshot,
    refresh: pull,
    subscribe: (onStoreChange) => {
      if (listeners.size === 0) {
        wire();
      }
      listeners.add(onStoreChange);
      return () => {
        listeners.delete(onStoreChange);
        if (listeners.size === 0) {
          unwire?.();
          snapshot = config.hasBridge() ? config.initial : config.fallback;
        }
      };
    },
  };
}
