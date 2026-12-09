export type QueryKeyPrefix = readonly unknown[];

export const CacheConvergence = {
  Root: "root",
  Always: "always",
  BroadOnly: "broad-only",
  Excluded: "excluded",
} as const;
export type CacheConvergence =
  (typeof CacheConvergence)[keyof typeof CacheConvergence];

export type CacheConvergenceRule<TFamily extends string = string> =
  | { readonly prefix: typeof CacheConvergence.Root }
  | { readonly prefix: typeof CacheConvergence.Always }
  | { readonly prefix: typeof CacheConvergence.BroadOnly }
  | {
      readonly prefix: typeof CacheConvergence.Excluded;
      readonly reason: string;
    }
  | { readonly coveredBy: TFamily };

export type CacheConvergenceContract<TKeys extends object> = {
  readonly [K in keyof TKeys]-?: CacheConvergenceRule<
    Extract<keyof TKeys, string>
  >;
};

export function isQueryKeyPrefixOf(
  prefix: QueryKeyPrefix,
  key: QueryKeyPrefix
): boolean {
  if (prefix.length > key.length) {
    return false;
  }
  return prefix.every((segment, index) => Object.is(segment, key[index]));
}

function resolvePrefix(familyName: string, member: unknown): QueryKeyPrefix {
  if (Array.isArray(member)) {
    return member;
  }
  if (typeof member === "function" && member.length === 0) {
    const resolved = (member as () => unknown)();
    if (Array.isArray(resolved)) {
      return resolved;
    }
  }
  throw new TypeError(
    `Query-key family "${familyName}" is classified as an invalidation prefix but cannot address a cache subtree. A prefix family must be a key array or a ZERO-ARGUMENT factory returning one; an entity-keyed factory invoked without its arguments yields a key full of \`undefined\` that matches nothing.`
  );
}

const resolvedPrefixCache = new WeakMap<
  object,
  Map<string, readonly QueryKeyPrefix[]>
>();

export function convergingPrefixes(
  keys: Readonly<Record<string, unknown>>,
  contract: Readonly<Record<string, CacheConvergenceRule>>,
  disposition:
    | typeof CacheConvergence.Always
    | typeof CacheConvergence.BroadOnly
): readonly QueryKeyPrefix[] {
  const cached = resolvedPrefixCache.get(contract)?.get(disposition);
  if (cached) {
    return cached;
  }

  const prefixes: QueryKeyPrefix[] = [];
  for (const [familyName, rule] of Object.entries(contract)) {
    if ("prefix" in rule && rule.prefix === disposition) {
      prefixes.push(resolvePrefix(familyName, keys[familyName]));
    }
  }

  let byDisposition = resolvedPrefixCache.get(contract);
  if (!byDisposition) {
    byDisposition = new Map();
    resolvedPrefixCache.set(contract, byDisposition);
  }
  byDisposition.set(disposition, prefixes);
  return prefixes;
}

export function coveringPrefixes(
  keys: Readonly<Record<string, unknown>>,
  contract: Readonly<Record<string, CacheConvergenceRule>>
): ReadonlyMap<string, QueryKeyPrefix> {
  const covering = new Map<string, QueryKeyPrefix>();
  for (const [familyName, rule] of Object.entries(contract)) {
    if (!("coveredBy" in rule)) {
      continue;
    }
    const target = contract[rule.coveredBy];
    if (!(target && "prefix" in target)) {
      throw new TypeError(
        `Query-key family "${familyName}" declares coveredBy "${rule.coveredBy}", which is not a prefix family. A covering family must carry a prefix disposition, or neither is invalidated by anything.`
      );
    }
    if (target.prefix === CacheConvergence.Root) {
      throw new TypeError(
        `Query-key family "${familyName}" declares coveredBy "${rule.coveredBy}", the namespace root. The root is deliberately never invalidated — sweeping it would take the excluded families with it — so a family covered by it converges on nothing while still matching every prefix check. Name the family that actually converges, or classify this one directly.`
      );
    }
    covering.set(
      familyName,
      resolvePrefix(rule.coveredBy, keys[rule.coveredBy])
    );
  }
  return covering;
}

export function excludedFamilies(
  contract: Readonly<Record<string, CacheConvergenceRule>>
): ReadonlyMap<string, string> {
  const excluded = new Map<string, string>();
  for (const [familyName, rule] of Object.entries(contract)) {
    if ("prefix" in rule && rule.prefix === CacheConvergence.Excluded) {
      excluded.set(familyName, rule.reason);
    }
  }
  return excluded;
}
