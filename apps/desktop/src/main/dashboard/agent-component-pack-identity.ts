import { maxIso } from "../database/db-helpers.js";

export type PackUsageTotals = {
  invocations: number;
  sessions: number;
  lastInvokedAt: string | null;
};

export function pluginPackCandidates(merged: {
  packIds: Set<string>;
  representative: { component_key: string | null };
}): Set<string> {
  const candidates = new Set<string>(merged.packIds);
  const key = merged.representative.component_key;
  if (key) {
    candidates.add(key);
  }
  return candidates;
}

export function emitPackIdentity(
  merged: {
    packIds: Set<string>;
    representative: { component_key: string | null };
  },
  isPlugin: boolean
): { packIds?: string[] } {
  const ids = isPlugin ? pluginPackCandidates(merged) : merged.packIds;
  const sorted = [...ids].sort();
  return sorted.length > 0 ? { packIds: sorted } : {};
}

export function resolvePluginUsage(
  merged: {
    packIds: Set<string>;
    representative: { component_key: string | null };
  },
  pluginUsage: Map<string, PackUsageTotals>
): PackUsageTotals | undefined {
  let invocations = 0;
  let sessions = 0;
  let lastInvokedAt: string | null = null;
  let matched = false;
  for (const packId of pluginPackCandidates(merged)) {
    const usage = pluginUsage.get(packId);
    if (usage) {
      matched = true;
      invocations += usage.invocations;
      sessions += usage.sessions;
      lastInvokedAt = maxIso(lastInvokedAt, usage.lastInvokedAt);
    }
  }
  return matched ? { invocations, sessions, lastInvokedAt } : undefined;
}
