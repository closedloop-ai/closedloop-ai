import "server-only";

import {
  AgentComponentKind,
  PLUGIN_CHILD_KINDS,
} from "@repo/api/src/types/agent-component";
import { normalizeComponentKey } from "@repo/api/src/types/agent-component-analytics";
import type { Prisma, withDb } from "@repo/database";
import { log } from "@repo/observability/log";
import { chunksOf } from "@/lib/chunks-of";
import { countPredicateBindParameters } from "@/lib/postgres-bind-parameters";
import { orArmsPerStatement } from "./usage-bind-budget";

export const MAX_ORG_ORPHAN_USAGE_ROWS = 20_000;

export type UsageWindow = { start?: Date; end?: Date };

export function usageWindowWhere(window: UsageWindow): {
  lastInvokedAt?: { gte?: Date; lte?: Date };
} {
  const bound: { gte?: Date; lte?: Date } = {};
  if (window.start) {
    bound.gte = window.start;
  }
  if (window.end) {
    bound.lte = window.end;
  }
  return Object.keys(bound).length > 0 ? { lastInvokedAt: bound } : {};
}

export function pluginPackCandidates(merged: {
  packIds: Set<string>;
  key: string | null;
}): Set<string> {
  const candidates = new Set<string>(merged.packIds);
  if (merged.key) {
    candidates.add(merged.key);
  }
  return candidates;
}

export type PackUsageBucket = {
  invocations: number;
  errors: number;
  sessionIds: Set<string>;
  lastInvokedAt: Date | null;
};

function childIdentityKey(
  componentKind: string,
  componentKey: string | null
): string {
  return `${componentKind}::${normalizeComponentKey(componentKey)}`;
}

export type UsageIdentityPredicate = {
  componentKind: string;
  componentKeyNormalized: string;
};

type ChildInventoryJoin = {
  packIdsByIdentity: Map<string, Set<string>>;
  packIdByComponentId: Map<string, string>;
  identityPrefilter: UsageIdentityPredicate[];
};

async function loadChildInventoryJoin(
  db: Parameters<Parameters<typeof withDb>[0]>[0],
  packIds: string[],
  organizationId: string
): Promise<ChildInventoryJoin> {
  const childInventory = await readChildInventory(db, packIds, organizationId);

  const packIdsByIdentity = new Map<string, Set<string>>();
  const packIdByComponentId = new Map<string, string>();
  const prefilterSeen = new Set<string>();
  const identityPrefilter: UsageIdentityPredicate[] = [];
  for (const child of childInventory) {
    if (!(child.packId && child.componentKey)) {
      continue;
    }
    packIdByComponentId.set(child.id, child.packId);
    const identity = childIdentityKey(child.componentKind, child.componentKey);
    let packs = packIdsByIdentity.get(identity);
    if (!packs) {
      packs = new Set<string>();
      packIdsByIdentity.set(identity, packs);
    }
    packs.add(child.packId);
    const normalizedKey = normalizeComponentKey(child.componentKey);
    const prefilterKey = `${child.componentKind}::${normalizedKey}`;
    if (normalizedKey !== "" && !prefilterSeen.has(prefilterKey)) {
      prefilterSeen.add(prefilterKey);
      identityPrefilter.push({
        componentKind: child.componentKind,
        componentKeyNormalized: normalizedKey,
      });
    }
  }
  return { packIdsByIdentity, packIdByComponentId, identityPrefilter };
}

function readChildInventory(
  db: Parameters<Parameters<typeof withDb>[0]>[0],
  packIds: string[],
  organizationId: string
) {
  const whereFor = (
    packIdChunk: string[]
  ): Prisma.AgentComponentWhereInput => ({
    organizationId,
    packId: { in: packIdChunk },
    componentKind: { in: [...PLUGIN_CHILD_KINDS] },
    uninstalledAt: null,
    componentKey: { not: null },
  });
  const chunkSize = orArmsPerStatement(
    countPredicateBindParameters(whereFor([])),
    PACK_ID_BIND_WIDTH,
    1
  );
  return readChunked(packIds, chunkSize, (packIdChunk) =>
    db.agentComponent.findMany({
      where: whereFor(packIdChunk),
      select: {
        id: true,
        componentKind: true,
        componentKey: true,
        packId: true,
      },
    })
  );
}

const PACK_ID_BIND_WIDTH = countPredicateBindParameters("");

const CHILD_PREFILTER_ARM_BIND_WIDTH = countPredicateBindParameters({
  componentKind: "",
  componentKeyNormalized: "",
} satisfies UsageIdentityPredicate);

async function readChunked<TItem, TRow>(
  items: readonly TItem[],
  chunkSize: number,
  read: (chunk: TItem[]) => Promise<TRow[]>
): Promise<TRow[]> {
  const rows: TRow[] = [];
  for (const chunk of chunksOf(items, chunkSize)) {
    const chunkRows = await read(chunk);
    for (const row of chunkRows) {
      rows.push(row);
    }
  }
  return rows;
}

export async function loadChildUsageByPackId(
  db: Parameters<Parameters<typeof withDb>[0]>[0],
  packIds: string[],
  organizationId: string,
  window: UsageWindow = {}
): Promise<Map<string, PackUsageBucket>> {
  if (packIds.length === 0) {
    return new Map<string, PackUsageBucket>();
  }
  const { packIdsByIdentity, packIdByComponentId, identityPrefilter } =
    await loadChildInventoryJoin(db, packIds, organizationId);
  const fkComponentIds = [...packIdByComponentId.keys()];
  if (fkComponentIds.length === 0 && identityPrefilter.length === 0) {
    return new Map<string, PackUsageBucket>();
  }

  const whereFor = (
    prefilterChunk: Prisma.AgentComponentSessionUsageWhereInput[]
  ): Prisma.AgentComponentSessionUsageWhereInput => ({
    componentKind: { in: [...PLUGIN_CHILD_KINDS] },
    OR: prefilterChunk,
    AND: [usageWithoutTombstonedInventoryWhere()],
    session: {
      artifact: {
        organizationId,
      },
    },
    ...usageWindowWhere(window),
  });
  const readUsage = (
    prefilterChunk: Prisma.AgentComponentSessionUsageWhereInput[]
  ) =>
    db.agentComponentSessionUsage.findMany({
      where: whereFor(prefilterChunk),
      select: {
        id: true,
        agentSessionId: true,
        agentComponentId: true,
        componentKind: true,
        componentKey: true,
        invocationCount: true,
        errorCount: true,
        lastInvokedAt: true,
      },
      orderBy: [
        { lastInvokedAt: { sort: "desc", nulls: "last" } },
        { id: "asc" },
      ],
    });
  const otherBindCount = countPredicateBindParameters(whereFor([]));
  const fkRows = await readChunked(
    fkComponentIds,
    orArmsPerStatement(otherBindCount, PACK_ID_BIND_WIDTH, 1),
    (idChunk) => readUsage([{ agentComponentId: { in: idChunk } }])
  );
  const identityRows = await readChunked(
    identityPrefilter,
    orArmsPerStatement(otherBindCount, CHILD_PREFILTER_ARM_BIND_WIDTH, 1),
    (prefilterChunk) => readUsage(prefilterChunk)
  );
  const childUsage = new Map(
    [...fkRows, ...identityRows].map((row) => [row.id, row])
  );
  warnOnOversizeChildUsage(childUsage.size, organizationId);

  const byPack = new Map<string, PackUsageBucket>();
  for (const usage of childUsage.values()) {
    const packId = resolveUsagePackId(
      usage,
      packIdsByIdentity,
      packIdByComponentId
    );
    if (packId) {
      foldChildUsageIntoPackBucket(byPack, packId, usage);
    }
  }
  return byPack;
}

function resolveUsagePackId(
  usage: {
    agentComponentId: string | null;
    componentKind: string;
    componentKey: string | null;
  },
  packIdsByIdentity: Map<string, Set<string>>,
  packIdByComponentId: Map<string, string>
): string | null {
  if (usage.agentComponentId) {
    const fkPackId = packIdByComponentId.get(usage.agentComponentId);
    if (fkPackId) {
      return fkPackId;
    }
  }
  const identity = childIdentityKey(usage.componentKind, usage.componentKey);
  const packs = packIdsByIdentity.get(identity);
  if (!packs) {
    return null;
  }
  return pickDeterministicPackId(packs);
}

function pickDeterministicPackId(packs: Set<string>): string | null {
  let picked: string | null = null;
  for (const packId of packs) {
    if (picked === null || packId < picked) {
      picked = packId;
    }
  }
  return picked;
}

function foldChildUsageIntoPackBucket(
  byPack: Map<string, PackUsageBucket>,
  packId: string,
  usage: {
    agentSessionId: string;
    invocationCount: number;
    errorCount: number;
    lastInvokedAt: Date | null;
  }
): void {
  let bucket = byPack.get(packId);
  if (!bucket) {
    bucket = {
      invocations: 0,
      errors: 0,
      sessionIds: new Set(),
      lastInvokedAt: null,
    };
    byPack.set(packId, bucket);
  }
  bucket.invocations += usage.invocationCount;
  bucket.errors += usage.errorCount;
  bucket.sessionIds.add(usage.agentSessionId);
  if (
    usage.lastInvokedAt &&
    (!bucket.lastInvokedAt || usage.lastInvokedAt > bucket.lastInvokedAt)
  ) {
    bucket.lastInvokedAt = usage.lastInvokedAt;
  }
}

export function buildChildIdentityPackLookup(
  packIdsByIdentity: Map<string, Set<string>>
): (componentKind: string, componentKey: string | null) => boolean {
  return (componentKind, componentKey) =>
    packIdsByIdentity.has(childIdentityKey(componentKind, componentKey));
}

export type DetailChildIdentityLookup = {
  packIdsByIdentity: Map<string, Set<string>>;
  identityPrefilter: UsageIdentityPredicate[];
};

export async function loadDetailChildIdentityLookup(
  db: Parameters<Parameters<typeof withDb>[0]>[0],
  packIds: string[],
  organizationId: string
): Promise<DetailChildIdentityLookup> {
  if (packIds.length === 0) {
    return {
      packIdsByIdentity: new Map<string, Set<string>>(),
      identityPrefilter: [],
    };
  }
  const { packIdsByIdentity, identityPrefilter } = await loadChildInventoryJoin(
    db,
    packIds,
    organizationId
  );
  return { packIdsByIdentity, identityPrefilter };
}

export type PluginChildUsageRollup = {
  invocations: number;
  errors: number;
  sessionIds: Set<string>;
  lastInvokedAt: Date | null;
};

export function sumPluginChildUsage(
  candidatePackIds: Iterable<string>,
  byPack: Map<string, PackUsageBucket>
): PluginChildUsageRollup {
  let invocations = 0;
  let errors = 0;
  const sessionIds = new Set<string>();
  let lastInvokedAt: Date | null = null;
  for (const packId of candidatePackIds) {
    const bucket = byPack.get(packId);
    if (!bucket) {
      continue;
    }
    invocations += bucket.invocations;
    errors += bucket.errors;
    for (const sid of bucket.sessionIds) {
      sessionIds.add(sid);
    }
    if (
      bucket.lastInvokedAt &&
      (!lastInvokedAt || bucket.lastInvokedAt > lastInvokedAt)
    ) {
      lastInvokedAt = bucket.lastInvokedAt;
    }
  }
  return { invocations, errors, sessionIds, lastInvokedAt };
}

export async function loadPluginChildUsage(
  db: Parameters<Parameters<typeof withDb>[0]>[0],
  plugins: Array<{ packIds: Set<string>; key: string | null }>,
  organizationId: string,
  window: UsageWindow = {}
): Promise<Map<string, PackUsageBucket>> {
  const allPackIds = new Set<string>();
  for (const plugin of plugins) {
    for (const packId of pluginPackCandidates(plugin)) {
      allPackIds.add(packId);
    }
  }

  return allPackIds.size === 0
    ? new Map<string, PackUsageBucket>()
    : await loadChildUsageByPackId(db, [...allPackIds], organizationId, window);
}

export function emitPackIdentity(merged: {
  kind: string;
  key: string | null;
  packIds: Set<string>;
}): { packIds?: string[] } {
  const ids =
    merged.kind === AgentComponentKind.Plugin
      ? pluginPackCandidates(merged)
      : merged.packIds;
  const sorted = [...ids].sort();
  return sorted.length > 0 ? { packIds: sorted } : {};
}

export function usageWithoutLiveInventoryWhere(): Prisma.AgentComponentSessionUsageWhereInput {
  return {
    OR: [
      { agentComponentId: null },
      { agentComponent: { uninstalledAt: { not: null } } },
    ],
  };
}

export function usageWithoutTombstonedInventoryWhere(): Prisma.AgentComponentSessionUsageWhereInput {
  return {
    OR: [
      { agentComponentId: null },
      { agentComponent: { uninstalledAt: null } },
    ],
  };
}

function warnOnOversizeChildUsage(
  rowCount: number,
  organizationId: string
): void {
  if (rowCount < OVERSIZE_CHILD_USAGE_ROWS) {
    return;
  }
  log.error("agent_components_child_usage_oversize", {
    organizationId,
    rowCount,
    threshold: OVERSIZE_CHILD_USAGE_ROWS,
  });
}

const OVERSIZE_CHILD_USAGE_ROWS = MAX_ORG_ORPHAN_USAGE_ROWS;

export async function loadDetailChildUsageRows(
  db: Parameters<Parameters<typeof withDb>[0]>[0],
  identityPrefilter: UsageIdentityPredicate[],
  organizationId: string
): Promise<DetailChildUsageLanes> {
  const rows: DetailChildUsageRow[] = [];
  let truncated = false;
  for (const where of detailChildUsageStatementWheres(
    identityPrefilter,
    organizationId
  )) {
    const sliceRows = await db.agentComponentSessionUsage.findMany({
      where,
      select: {
        id: true,
        lastInvokedAt: true,
        agentSessionId: true,
        componentKind: true,
        componentKey: true,
        invocationCount: true,
      },
      orderBy: [
        { lastInvokedAt: { sort: "desc", nulls: "last" } },
        { id: "asc" },
      ],
      take: MAX_ORG_ORPHAN_USAGE_ROWS,
    });
    truncated ||= sliceRows.length >= MAX_ORG_ORPHAN_USAGE_ROWS;
    for (const row of sliceRows) {
      rows.push(row);
    }
  }
  const mergedPastCap = rows.length > MAX_ORG_ORPHAN_USAGE_ROWS;
  rows.sort(compareChildUsageRecency);
  return {
    rows: rows.slice(0, MAX_ORG_ORPHAN_USAGE_ROWS),
    truncated: truncated || mergedPastCap,
  };
}

export type DetailChildUsageRow = {
  id: string;
  lastInvokedAt: Date | null;
  agentSessionId: string;
  componentKind: string;
  componentKey: string;
  invocationCount: number;
};

export type DetailChildUsageLanes = {
  rows: DetailChildUsageRow[];
  truncated: boolean;
};

export function detailChildUsageStatementWheres(
  identityPrefilter: readonly UsageIdentityPredicate[],
  organizationId: string
): Prisma.AgentComponentSessionUsageWhereInput[] {
  const whereFor = (
    prefilterChunk: UsageIdentityPredicate[]
  ): Prisma.AgentComponentSessionUsageWhereInput => ({
    componentKind: { in: [...PLUGIN_CHILD_KINDS] },
    OR: prefilterChunk,
    AND: [usageWithoutTombstonedInventoryWhere()],
    session: {
      artifact: {
        organizationId,
      },
    },
  });
  const chunkSize = orArmsPerStatement(
    countPredicateBindParameters(whereFor([])),
    CHILD_PREFILTER_ARM_BIND_WIDTH,
    1
  );
  return chunksOf(identityPrefilter, chunkSize).map(whereFor);
}

function compareChildUsageRecency(
  a: { id: string; lastInvokedAt: Date | null },
  b: { id: string; lastInvokedAt: Date | null }
): number {
  const aTime = a.lastInvokedAt?.getTime() ?? null;
  const bTime = b.lastInvokedAt?.getTime() ?? null;
  if (aTime !== null && bTime !== null && aTime !== bTime) {
    return bTime - aTime;
  }
  if (aTime === null && bTime !== null) {
    return 1;
  }
  if (bTime === null && aTime !== null) {
    return -1;
  }
  return a.id < b.id ? -1 : 1;
}
