export const OPENCODE_SESSION_ID_PREFIX = "opencode-";

export function rawSessionId(sessionId: string): string {
  return sessionId.startsWith(OPENCODE_SESSION_ID_PREFIX)
    ? sessionId.slice(OPENCODE_SESSION_ID_PREFIX.length)
    : sessionId;
}

export function isChildSession(
  rawId: string,
  parentById: ReadonlyMap<string, string | null>
): boolean {
  const parent = parentById.get(rawId);
  return parent != null && parent !== rawId && parentById.has(parent);
}

export function resolveRootRawId(
  rawId: string,
  parentById: ReadonlyMap<string, string | null>,
  rootCache: Map<string, string>
): string {
  const cached = rootCache.get(rawId);
  if (cached !== undefined) {
    return cached;
  }
  const chainIndexById = new Map<string, number>();
  const chain: string[] = [];
  let current = rawId;
  let root = rawId;
  for (;;) {
    const memo = rootCache.get(current);
    if (memo !== undefined) {
      root = memo;
      break;
    }
    const cycleStart = chainIndexById.get(current);
    if (cycleStart !== undefined) {
      root = smallestCycleMember(chain, cycleStart, current);
      break;
    }
    chainIndexById.set(current, chain.length);
    chain.push(current);
    const parent = parentById.get(current);
    if (parent == null || parent === current || !parentById.has(parent)) {
      root = current;
      break;
    }
    current = parent;
  }
  for (const id of chain) {
    rootCache.set(id, root);
  }
  return root;
}

function smallestCycleMember(
  chain: readonly string[],
  cycleStart: number,
  entry: string
): string {
  let smallest = entry;
  for (let index = cycleStart; index < chain.length; index += 1) {
    const id = chain[index];
    if (id !== undefined && id < smallest) {
      smallest = id;
    }
  }
  return smallest;
}
