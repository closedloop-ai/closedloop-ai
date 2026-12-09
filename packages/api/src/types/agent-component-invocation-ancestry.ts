export const INVOCATION_ANCESTRY_MAX_HOPS = 64;

export type AgentComponentInvocationAncestry = {
  chain: string[];
  depthFromRootInvocation: number;
};

export function walkInvocationAncestry(
  externalInvocationId: string,
  parentByExternalInvocationId: ReadonlyMap<string, string | null>
): AgentComponentInvocationAncestry | undefined {
  const chain: string[] = [];
  const seen = new Set<string>([externalInvocationId]);
  let current = externalInvocationId;
  for (let hop = 0; hop <= INVOCATION_ANCESTRY_MAX_HOPS; hop++) {
    if (!parentByExternalInvocationId.has(current)) {
      return undefined;
    }
    const parent = parentByExternalInvocationId.get(current) ?? null;
    if (parent === null) {
      return { chain, depthFromRootInvocation: chain.length };
    }
    if (seen.has(parent)) {
      return undefined;
    }
    if (chain.length >= INVOCATION_ANCESTRY_MAX_HOPS) {
      return undefined;
    }
    seen.add(parent);
    chain.push(parent);
    current = parent;
  }
  return undefined;
}
