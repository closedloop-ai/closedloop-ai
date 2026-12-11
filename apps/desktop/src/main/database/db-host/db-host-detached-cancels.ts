const DETACHED_CANCEL_LIMIT = 64;

export type DetachedCancelRing = {
  remember(token: string): void;
  has(token: string): boolean;
};

export function createDetachedCancelRing(): DetachedCancelRing {
  const tokens = new Set<string>();
  return {
    has(token: string): boolean {
      return tokens.has(token);
    },
    remember(token: string): void {
      if (tokens.has(token)) {
        return;
      }
      tokens.add(token);
      if (tokens.size <= DETACHED_CANCEL_LIMIT) {
        return;
      }
      const oldest = tokens.values().next();
      if (!oldest.done) {
        tokens.delete(oldest.value);
      }
    },
  };
}
