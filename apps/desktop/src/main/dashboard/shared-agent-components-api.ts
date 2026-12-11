import {
  KNOWN_AGENT_COMPONENT_KINDS as KNOWN_KINDS,
  toAgentComponentKind as toKind,
  usageScopeHashForContent,
} from "@repo/api/src/agent-component-usage-scope";

import {
  AGENT_COMPONENT_INVENTORY_CAP,
  type AgentComponent,
  type AgentComponentDetail,
  AgentComponentKind,
  type AgentComponentListResponse,
  type AgentComponentProperties,
  type AgentComponentQueryFilters,
  ComponentResolvedState,
  Harness,
  SourceType,
} from "@repo/api/src/types/agent-component";

import {
  decodeComponentHashKey,
  encodeComponentSlug,
  fingerprintIdentityKey,
  normalizeComponentKey,
  resolveVersionFingerprint,
  routableComponentHashKey,
  shortFingerprint,
  usageVersionIdentityKey,
} from "@repo/api/src/types/agent-component-analytics";
import { buildComponentProperties } from "@repo/api/src/types/agent-component-properties";

import { EMPTY_COHORT_DELIVERY_METRICS } from "@repo/api/src/types/analytics";

import { foldResolvedState } from "@repo/api/src/types/component-resolution";

import { unionComponentSourceProvenance } from "@repo/api/src/types/component-source";
import { harnessMatchesFacet } from "@repo/api/src/utils/agent-component-reduce";
import type { LocPerDollarFold } from "@repo/api/src/utils/agent-component-summary-aggregate";
import type { AgentSessionSyncSource } from "../agent-sync/agent-session-sync-source.js";

import {
  maxIso,
  minIso,
  numberOrZero as toNumber,
} from "../database/db-helpers.js";
import type { DbHostPrisma } from "../database/prisma-client.js";
import type { SharedAgentSessionLocCost } from "../session/session-loc-cost.js";
import {
  getSharedAgentSessionLocCostByIds,
  getSharedAgentSessionsWithLocCostByIds,
} from "../session/shared-agent-sessions-api.js";

import {
  displaySource,
  honestSourceOf,
  noProvenanceHonestSource,
  sourceProvenanceOf,
  toSourceType,
} from "./agent-component-honest-source.js";

import {
  emitPackIdentity,
  pluginPackCandidates,
  resolvePluginUsage,
} from "./agent-component-pack-identity.js";

import { readComponentVersions } from "./agent-component-versions-read.js";
import { collapseLocalFamilies } from "./agent-components-family-collapse.js";
import {
  mergeHarness,
  mergeHarnessSet,
  toHarness,
  usageHarnessFacets,
} from "./agent-components-harness.js";
import {
  type ComponentInventoryRow,
  INVENTORY_SELECT,
  LIST_INVENTORY_SELECT,
} from "./agent-components-inventory-sql.js";

import {
  BETWEEN_GROUP_RANKING_WINDOW_SQL,
  BOTH_INVOKED_BOUNDS,
  FIRST_INVOKED_SORT,
  hasUsageWindow,
  LAST_INVOKED_SORT,
  PLUGIN_USAGE_SESSIONS_SQL,
  type PluginUsageRow,
  type PluginUsageSessionIdRow,
  pluginUsageSessionIdsSql,
  pluginUsageSql,
  toUsageWindow,
  type UsageAggregateRow,
  unresolvedUsageAggregateSql,
  usageAggregateSql,
  usageRecencyRankedSource,
  usageSessionIdsSql,
} from "./agent-components-usage-sql.js";
import { rawKeyInClause } from "./hash-scope-predicates.js";
import { localDetailSessionTabs } from "./local-detail-session-tabs";
import { loadLocalDetailUsageRows } from "./local-detail-usage-reads.js";
import { readAgentComponentInvocationPage } from "./local-invocation-read.js";
import {
  applyDesktopLocPerDollar,
  emitDesktopLocPerDollar,
  foldPopulationLocPerDollar,
} from "./shared-agent-components-loc-per-dollar.js";

export type AgentComponentsReadPrisma = Pick<DbHostPrisma, "client">;

type UsageTotals = {
  invocations: number;
  sessions: number;
  lastInvokedAt: string | null;
};

const KNOWN_HARNESSES: ReadonlySet<string> = new Set(Object.values(Harness));

export function coerceAgentComponentFilters(
  value: unknown
): AgentComponentQueryFilters {
  if (typeof value !== "object" || value === null) {
    return {};
  }
  const raw = value as Record<string, unknown>;
  const filters: AgentComponentQueryFilters = {};
  if (Array.isArray(raw.kinds)) {
    filters.kinds = raw.kinds.filter(
      (k): k is AgentComponentKind =>
        typeof k === "string" && KNOWN_KINDS.has(k)
    );
  }

  if (typeof raw.source === "string") {
    filters.source = raw.source;
  }
  if (typeof raw.harness === "string" && KNOWN_HARNESSES.has(raw.harness)) {
    filters.harness = raw.harness as Harness;
  }
  if (typeof raw.search === "string") {
    filters.search = raw.search;
  }
  if (typeof raw.limit === "number" && raw.limit > 0) {
    filters.limit = Math.min(
      Math.floor(raw.limit),
      AGENT_COMPONENT_INVENTORY_CAP
    );
  }
  if (typeof raw.offset === "number" && raw.offset >= 0) {
    filters.offset = Math.floor(raw.offset);
  }

  const startDate = coerceIsoBound(raw.startDate);
  if (startDate) {
    filters.startDate = startDate;
  }
  const endDate = coerceIsoBound(raw.endDate);
  if (endDate) {
    filters.endDate = endDate;
  }
  return filters;
}

function coerceIsoBound(value: unknown): string | undefined {
  if (typeof value !== "string") {
    return;
  }
  const parsed = Date.parse(value);
  if (!Number.isFinite(parsed)) {
    return;
  }
  return new Date(parsed).toISOString();
}

type MergedComponent = {
  slug: string;

  versionFingerprint: string | null;
  representative: ComponentInventoryRow;
  packIds: Set<string>;
  firstSeenAt: string | null;
  lastSeenAt: string | null;

  resolvedState: ComponentResolvedState;
};

const KNOWN_RESOLVED_STATES: ReadonlySet<string> = new Set<string>(
  Object.values(ComponentResolvedState)
);
function toResolvedState(raw: string | null): ComponentResolvedState {
  return raw !== null && KNOWN_RESOLVED_STATES.has(raw)
    ? (raw as ComponentResolvedState)
    : ComponentResolvedState.Unresolved;
}

function foldInventory(
  rows: ComponentInventoryRow[]
): Map<string, MergedComponent> {
  const merged = new Map<string, MergedComponent>();
  for (const row of rows) {
    const slug = encodeComponentSlug(
      row.component_kind,
      row.component_key,
      row.name
    );
    const fingerprint = resolveVersionFingerprint(row.content_hash);
    const identityKey = fingerprintIdentityKey(slug, fingerprint);
    const existing = merged.get(identityKey);
    if (existing) {
      if (row.pack_id) {
        existing.packIds.add(row.pack_id);
      }
      existing.firstSeenAt = minIso(existing.firstSeenAt, row.first_seen_at);
      existing.lastSeenAt = maxIso(existing.lastSeenAt, row.last_seen_at);
      existing.resolvedState = foldResolvedState(
        existing.resolvedState,
        toResolvedState(row.resolved_state)
      );
      continue;
    }
    merged.set(identityKey, {
      slug,
      versionFingerprint: fingerprint,
      representative: row,
      packIds: new Set(row.pack_id ? [row.pack_id] : []),
      firstSeenAt: row.first_seen_at,
      lastSeenAt: row.last_seen_at,
      resolvedState: toResolvedState(row.resolved_state),
    });
  }
  return merged;
}

function firstBucketForSlug(
  merged: Map<string, MergedComponent>,
  slug: string
): MergedComponent | null {
  const direct = merged.get(slug);
  if (direct) {
    return direct;
  }
  for (const entry of merged.values()) {
    if (entry.slug === slug) {
      return entry;
    }
  }
  return null;
}

function usageBySlug(rows: UsageAggregateRow[]): Map<string, UsageTotals> {
  const byIdentity = new Map<string, UsageTotals>();
  for (const row of rows) {
    const slug = encodeComponentSlug(
      row.component_kind,
      row.component_key,
      null
    );
    const identityKey = usageVersionIdentityKey(
      slug,
      row.component_version_hash
    );
    const existing = byIdentity.get(identityKey);
    if (existing) {
      existing.invocations += toNumber(row.invocations);
      existing.sessions += toNumber(row.session_count);
      existing.lastInvokedAt = maxIso(
        existing.lastInvokedAt,
        row.last_invoked_at
      );
    } else {
      byIdentity.set(identityKey, {
        invocations: toNumber(row.invocations),
        sessions: toNumber(row.session_count),
        lastInvokedAt: row.last_invoked_at,
      });
    }
  }
  return byIdentity;
}

function synthesizeUsageVersionBuckets(
  merged: Map<string, MergedComponent>,
  usageRows: UsageAggregateRow[]
): void {
  const representativeBySlug = new Map<string, MergedComponent>();
  for (const entry of merged.values()) {
    if (!representativeBySlug.has(entry.slug)) {
      representativeBySlug.set(entry.slug, entry);
    }
  }
  for (const row of usageRows) {
    const fingerprint = resolveVersionFingerprint(row.component_version_hash);

    if (fingerprint === null) {
      continue;
    }
    const slug = encodeComponentSlug(
      row.component_kind,
      row.component_key,
      null
    );
    const identityKey = fingerprintIdentityKey(slug, fingerprint);
    if (merged.has(identityKey)) {
      continue;
    }

    const base = representativeBySlug.get(slug);
    if (!base) {
      continue;
    }
    merged.set(identityKey, {
      slug,
      versionFingerprint: fingerprint,
      representative: base.representative,
      packIds: new Set(base.packIds),
      firstSeenAt: null,
      lastSeenAt: null,
      resolvedState: base.resolvedState,
    });
  }
}

type UsageSessionIdRow = {
  component_kind: string;
  component_key: string;

  component_version_hash: string | null;
  session_id: string;
};

function addSessionId(
  map: Map<string, Set<string>>,
  key: string,
  sessionId: string
): void {
  const existing = map.get(key);
  if (existing) {
    existing.add(sessionId);
  } else {
    map.set(key, new Set([sessionId]));
  }
}

function usageSessionIdsBySlug(rows: UsageSessionIdRow[]): {
  byVersion: Map<string, Set<string>>;
  byName: Map<string, Set<string>>;
} {
  const byVersion = new Map<string, Set<string>>();
  const byName = new Map<string, Set<string>>();
  for (const row of rows) {
    const slug = encodeComponentSlug(
      row.component_kind,
      row.component_key,
      null
    );
    addSessionId(
      byVersion,
      usageVersionIdentityKey(slug, row.component_version_hash),
      row.session_id
    );
    addSessionId(byName, slug, row.session_id);
  }
  return { byVersion, byName };
}

function buildComponent(
  merged: MergedComponent,
  usage: UsageTotals | undefined,
  pluginUsage: UsageTotals | undefined,
  computeTargetId: string | null
): AgentComponent {
  const row = merged.representative;
  const kind = toKind(row.component_kind);

  const isPlugin = kind === AgentComponentKind.Plugin;
  const resolved = isPlugin ? pluginUsage : usage;

  const routableKey = routableComponentHashKey(
    row.component_kind,
    merged.versionFingerprint,
    row.component_key,
    row.name
  );
  return {
    id: routableKey,
    slug: routableKey,
    name: row.name ?? row.component_key ?? row.external_id,
    kind,
    sourceType: toSourceType(row),
    source: displaySource(row),

    honestSource: honestSourceOf(row, kind),
    harness: toHarness(row.harness),
    invocations: resolved?.invocations ?? 0,
    sessions: resolved?.sessions ?? 0,

    ...emitPackIdentity(merged, isPlugin),
    locPerDollar: null,
    trend: [],

    collaborators: [],

    ...(merged.versionFingerprint
      ? {
          versionId: merged.versionFingerprint,
          fingerprint: shortFingerprint(merged.versionFingerprint) ?? undefined,
        }
      : {}),
    computeTargetIds: computeTargetId ? [computeTargetId] : [],
    firstSeenAt: merged.firstSeenAt ?? row.first_seen_at ?? "",
    lastSeenAt: merged.lastSeenAt ?? row.last_seen_at ?? "",

    ...(resolved?.lastInvokedAt
      ? { lastInvokedAt: resolved.lastInvokedAt }
      : {}),
  };
}

const NON_USAGE_TRACKED_KINDS: ReadonlySet<string> = new Set<string>([
  AgentComponentKind.Hook,
  AgentComponentKind.Config,
]);

function isZeroInWindow(component: AgentComponent, windowed: boolean): boolean {
  if (!windowed || NON_USAGE_TRACKED_KINDS.has(component.kind)) {
    return false;
  }
  return component.invocations === 0 && component.sessions === 0;
}

function matchesFilters(
  component: AgentComponent,
  filters: AgentComponentQueryFilters
): boolean {
  if (
    filters.kinds &&
    filters.kinds.length > 0 &&
    !filters.kinds.includes(component.kind)
  ) {
    return false;
  }
  if (filters.harness && !harnessMatchesFacet(component, [filters.harness])) {
    return false;
  }
  if (filters.source && component.source !== filters.source) {
    return false;
  }
  if (filters.search) {
    const needle = filters.search.toLowerCase();
    if (!component.name.toLowerCase().includes(needle)) {
      return false;
    }
  }
  return true;
}

type UnresolvedUsageRow = {
  component_kind: string;
  component_key: string;
  invocations: bigint | number | null;
  session_count: bigint | number | null;
  first_seen_at: string | null;
  last_seen_at: string | null;
  harness: string | null;
  /** ISS-14341: comma-joined distinct usage harnesses. */
  harness_set?: string | null;
};

function buildUnresolvedComponent(row: UnresolvedUsageRow): AgentComponent {
  const kind = toKind(row.component_kind);
  const key = row.component_key;
  const slug = encodeComponentSlug(row.component_kind, key, null);
  return {
    id: slug,
    slug,
    name: key,
    kind,

    sourceType:
      kind === AgentComponentKind.Mcp ? SourceType.Server : SourceType.Local,
    source: key,

    honestSource: noProvenanceHonestSource(kind),
    ...usageHarnessFacets(row.harness, row.harness_set),
    invocations: toNumber(row.invocations),
    sessions: toNumber(row.session_count),
    locPerDollar: null,
    trend: [],

    collaborators: [],
    computeTargetIds: [],
    firstSeenAt: row.first_seen_at ?? "",
    lastSeenAt: row.last_seen_at ?? "",

    ...(row.last_seen_at ? { lastInvokedAt: row.last_seen_at } : {}),
  };
}

function foldUnresolvedUsage(
  usageRows: UnresolvedUsageRow[],
  inventorySlugs: ReadonlySet<string>,
  sessionIdsBySlug: Map<string, Set<string>>
): UnresolvedUsageRow[] {
  const bySlug = new Map<string, UnresolvedUsageRow>();
  for (const row of usageRows) {
    const normalizedKey = normalizeComponentKey(row.component_key);
    const slug = encodeComponentSlug(row.component_kind, normalizedKey, null);

    if (inventorySlugs.has(slug)) {
      continue;
    }
    const existing = bySlug.get(slug);
    if (existing) {
      existing.invocations =
        toNumber(existing.invocations) + toNumber(row.invocations);
      existing.first_seen_at = minIso(
        existing.first_seen_at,
        row.first_seen_at
      );
      existing.last_seen_at = maxIso(existing.last_seen_at, row.last_seen_at);
      existing.harness = mergeHarness(existing.harness, row.harness);
      existing.harness_set = mergeHarnessSet(
        existing.harness_set,
        row.harness_set
      );
    } else {
      bySlug.set(slug, {
        component_kind: row.component_kind,

        component_key: normalizedKey,
        invocations: toNumber(row.invocations),
        session_count: 0,
        first_seen_at: row.first_seen_at,
        last_seen_at: row.last_seen_at,
        harness: row.harness,
        harness_set: row.harness_set,
      });
    }
  }

  for (const [slug, row] of bySlug) {
    row.session_count = sessionIdsBySlug.get(slug)?.size ?? 0;
  }
  return [...bySlug.values()];
}

function pluginUsageByPackId(rows: PluginUsageRow[]): Map<string, UsageTotals> {
  const byPack = new Map<string, UsageTotals>();
  for (const row of rows) {
    byPack.set(row.pack_id, {
      invocations: toNumber(row.invocations),
      sessions: toNumber(row.session_count),
      lastInvokedAt: row.last_invoked_at,
    });
  }
  return byPack;
}

function pluginSessionIdsByPackId(
  rows: PluginUsageSessionIdRow[]
): Map<string, Set<string>> {
  const byPack = new Map<string, Set<string>>();
  for (const row of rows) {
    const existing = byPack.get(row.pack_id);
    if (existing) {
      existing.add(row.session_id);
    } else {
      byPack.set(row.pack_id, new Set([row.session_id]));
    }
  }
  return byPack;
}

function resolvePluginSessionIds(
  merged: MergedComponent,
  pluginSessionIds: Map<string, Set<string>>
): Set<string> {
  const ids = new Set<string>();
  for (const packId of pluginPackCandidates(merged)) {
    const set = pluginSessionIds.get(packId);
    if (set) {
      for (const id of set) {
        ids.add(id);
      }
    }
  }
  return ids;
}

function resolveEntrySessionIds(
  component: AgentComponent,
  entry: MergedComponent,
  entryIdentityKey: string,
  isCanonicalPlugin: boolean,
  pluginSessionIds: Map<string, Set<string>>,
  sessionIdsByVersion: Map<string, Set<string>>
): Set<string> {
  if (component.kind === AgentComponentKind.Plugin) {
    return isCanonicalPlugin
      ? resolvePluginSessionIds(entry, pluginSessionIds)
      : new Set();
  }
  return sessionIdsByVersion.get(entryIdentityKey) ?? new Set();
}

async function resolvePluginUsageSessions(
  prisma: AgentComponentsReadPrisma,
  merged: MergedComponent
): Promise<{ session_id: string; invocation_count: number }[]> {
  const bySession = new Map<string, number>();
  const orderRank = new Map<string, number>();
  let rank = 0;
  for (const packId of pluginPackCandidates(merged)) {
    const rows = await prisma.client.$queryRawUnsafe<
      { session_id: string; invocation_count: bigint | number | null }[]
    >(PLUGIN_USAGE_SESSIONS_SQL, packId);
    for (const row of rows) {
      if (!orderRank.has(row.session_id)) {
        orderRank.set(row.session_id, rank++);
      }
      bySession.set(
        row.session_id,
        (bySession.get(row.session_id) ?? 0) + toNumber(row.invocation_count)
      );
    }
  }
  return [...bySession.entries()]
    .sort((a, b) => (orderRank.get(a[0]) ?? 0) - (orderRank.get(b[0]) ?? 0))
    .map(([session_id, invocation_count]) => ({
      session_id,
      invocation_count,
    }));
}

export async function listAgentComponentsLocalWithLocPerDollarFold(
  prisma: AgentComponentsReadPrisma,
  filters: AgentComponentQueryFilters,
  computeTargetId: string | null = null,
  sessionSource?: AgentSessionSyncSource | null
): Promise<
  AgentComponentListResponse & { foldLocPerDollar: LocPerDollarFold }
> {
  const window = toUsageWindow(filters);
  const usageAggregateQuery = usageAggregateSql(window);
  const pluginUsageQuery = pluginUsageSql(window);
  const unresolvedUsageQuery = unresolvedUsageAggregateSql(window);
  const usageSessionIdsQuery = usageSessionIdsSql(window);
  const pluginSessionIdsQuery = pluginUsageSessionIdsSql(window);
  const [
    inventoryRows,
    usageRows,
    pluginRows,
    unresolvedUsageRows,
    usageSessionIdRows,
    pluginSessionIdRows,
  ] = await Promise.all([
    prisma.client.$queryRawUnsafe<ComponentInventoryRow[]>(
      `${LIST_INVENTORY_SELECT} ORDER BY component_kind, component_key, last_seen_at DESC`
    ),
    prisma.client.$queryRawUnsafe<UsageAggregateRow[]>(
      usageAggregateQuery.sql,
      ...usageAggregateQuery.params
    ),
    prisma.client.$queryRawUnsafe<PluginUsageRow[]>(
      pluginUsageQuery.sql,
      ...pluginUsageQuery.params
    ),

    prisma.client.$queryRawUnsafe<UnresolvedUsageRow[]>(
      unresolvedUsageQuery.sql,
      ...unresolvedUsageQuery.params
    ),

    prisma.client.$queryRawUnsafe<UsageSessionIdRow[]>(
      usageSessionIdsQuery.sql,
      ...usageSessionIdsQuery.params
    ),
    prisma.client.$queryRawUnsafe<PluginUsageSessionIdRow[]>(
      pluginSessionIdsQuery.sql,
      ...pluginSessionIdsQuery.params
    ),
  ]);
  const windowed = hasUsageWindow(window);

  const merged = foldInventory(inventoryRows);

  synthesizeUsageVersionBuckets(merged, usageRows);
  const usage = usageBySlug(usageRows);
  const pluginUsage = pluginUsageByPackId(pluginRows);

  const { byVersion: sessionIdsByVersion, byName: sessionIdsByName } =
    usageSessionIdsBySlug(usageSessionIdRows);
  const pluginSessionIds = pluginSessionIdsByPackId(pluginSessionIdRows);

  const inventorySlugs = new Set<string>();
  for (const entry of merged.values()) {
    inventorySlugs.add(entry.slug);
  }
  const unresolvedUsage = foldUnresolvedUsage(
    unresolvedUsageRows,
    inventorySlugs,
    sessionIdsByName
  );

  const sessionIdsByIdentityKey = new Map<string, Set<string>>();

  const identityKeyByRow = new Map<AgentComponent, string>();

  const familyKeyByRow = new Map<AgentComponent, string>();

  const seenPluginSlugs = new Set<string>();

  const all: AgentComponent[] = [];
  for (const entry of merged.values()) {
    const entryIdentityKey = fingerprintIdentityKey(
      entry.slug,
      entry.versionFingerprint
    );
    const isPluginEntry =
      toKind(entry.representative.component_kind) === AgentComponentKind.Plugin;

    let entryPluginUsage: UsageTotals | undefined;
    if (isPluginEntry && !seenPluginSlugs.has(entry.slug)) {
      seenPluginSlugs.add(entry.slug);
      entryPluginUsage = resolvePluginUsage(entry, pluginUsage);
    }
    const component = buildComponent(
      entry,
      usage.get(entryIdentityKey),
      entryPluginUsage,
      computeTargetId
    );
    if (
      matchesFilters(component, filters) &&
      !isZeroInWindow(component, windowed)
    ) {
      sessionIdsByIdentityKey.set(
        entryIdentityKey,
        resolveEntrySessionIds(
          component,
          entry,
          entryIdentityKey,
          entryPluginUsage !== undefined,
          pluginSessionIds,
          sessionIdsByVersion
        )
      );
      identityKeyByRow.set(component, entryIdentityKey);

      familyKeyByRow.set(component, entry.slug);
      all.push(component);
    }
  }

  for (const row of unresolvedUsage) {
    const component = buildUnresolvedComponent(row);

    if (
      matchesFilters(component, filters) &&
      !isZeroInWindow(component, windowed)
    ) {
      const unresolvedIdentityKey = fingerprintIdentityKey(
        component.slug,
        null
      );
      sessionIdsByIdentityKey.set(
        unresolvedIdentityKey,
        sessionIdsByName.get(component.id) ?? new Set()
      );
      identityKeyByRow.set(component, unresolvedIdentityKey);

      familyKeyByRow.set(component, component.slug);
      all.push(component);
    }
  }

  const { rows: collapsed, sessionIdsByComponentId } = collapseLocalFamilies(
    all,
    identityKeyByRow,
    sessionIdsByIdentityKey,
    familyKeyByRow
  );

  collapsed.sort((a, b) => a.name.localeCompare(b.name));

  const total = collapsed.length;
  const offset = filters.offset ?? 0;
  const limit = filters.limit ?? total;
  const items = collapsed.slice(offset, offset + limit);

  const locCost = await attachLocPerDollar(
    sessionSource,
    items,
    sessionIdsByComponentId
  );

  const sessionIdsBySlug = new Map<string, Iterable<string>>(
    items.map((item) => [item.slug, sessionIdsByComponentId.get(item.id) ?? []])
  );

  return {
    items,
    total,
    hasMore: offset + items.length < total,
    foldLocPerDollar: (components) =>
      foldPopulationLocPerDollar(components, sessionIdsBySlug, locCost),
  };
}

export async function listAgentComponentsLocal(
  prisma: AgentComponentsReadPrisma,
  filters: AgentComponentQueryFilters,
  computeTargetId: string | null = null,
  sessionSource?: AgentSessionSyncSource | null
): Promise<AgentComponentListResponse> {
  const { foldLocPerDollar: _fold, ...response } =
    await listAgentComponentsLocalWithLocPerDollarFold(
      prisma,
      filters,
      computeTargetId,
      sessionSource
    );
  return response;
}

async function attachLocPerDollar(
  sessionSource: AgentSessionSyncSource | null | undefined,
  items: AgentComponent[],
  sessionIdsByComponentId: Map<string, Set<string>>
): Promise<Map<string, SharedAgentSessionLocCost>> {
  const noLocCost = new Map<string, SharedAgentSessionLocCost>();
  if (!sessionSource || items.length === 0) {
    applyDesktopLocPerDollar(items, sessionIdsByComponentId, noLocCost);
    return noLocCost;
  }
  const pageSessionIds = new Set<string>();
  for (const item of items) {
    for (const id of sessionIdsByComponentId.get(item.id) ?? []) {
      pageSessionIds.add(id);
    }
  }
  if (pageSessionIds.size === 0) {
    applyDesktopLocPerDollar(items, sessionIdsByComponentId, noLocCost);
    return noLocCost;
  }
  const locCost = await getSharedAgentSessionLocCostByIds(sessionSource, [
    ...pageSessionIds,
  ]);
  applyDesktopLocPerDollar(items, sessionIdsByComponentId, locCost);
  return locCost;
}

function buildProperties(row: ComponentInventoryRow): AgentComponentProperties {
  return buildComponentProperties({
    kind: row.component_kind,
    path: row.install_path ?? row.project_path ?? "",
    metadata: parseMetadata(row.metadata),
  });
}

function parseMetadata(raw: string | null): Record<string, unknown> | null {
  if (!raw) {
    return null;
  }
  try {
    const parsed = JSON.parse(raw) as unknown;
    return typeof parsed === "object" && parsed !== null
      ? (parsed as Record<string, unknown>)
      : null;
  } catch {
    return null;
  }
}

export async function matchingUsageRawKeys(
  prisma: AgentComponentsReadPrisma,
  kind: string,
  normalizedKey: string
): Promise<string[]> {
  const rows = await prisma.client.$queryRawUnsafe<
    { component_key: string | null }[]
  >(
    `SELECT DISTINCT component_key
      FROM agent_component_session_usage
      WHERE component_kind = ?`,
    kind
  );
  const matched: string[] = [];
  for (const row of rows) {
    if (normalizeComponentKey(row.component_key) === normalizedKey) {
      matched.push(row.component_key ?? "");
    }
  }
  return matched;
}

function resolvedUsageScopeHash(
  resolvedByHash: boolean,
  content: string | null | undefined,
  kind: string
): string | null {
  if (!resolvedByHash) {
    return null;
  }
  return usageScopeHashForContent(content, kind);
}

async function buildUnresolvedOnlyDetail(
  prisma: AgentComponentsReadPrisma,
  kind: string,
  key: string,
  sessionSource?: AgentSessionSyncSource | null
): Promise<AgentComponentDetail | null> {
  if (kind === AgentComponentKind.Plugin) {
    return null;
  }

  const rawKeys = await matchingUsageRawKeys(prisma, kind, key);

  const usagePredicate = rawKeyInClause(rawKeys);
  const [aggregateRows, usageSessionRows, invocationRows] = await Promise.all([
    prisma.client.$queryRawUnsafe<UnresolvedUsageRow[]>(
      `SELECT component_kind,
          lower(trim(COALESCE(component_key, ''))) AS component_key,
          COALESCE(SUM(invocations), 0) AS invocations,
          COUNT(DISTINCT session_id) AS session_count,
          -- ISS-7663: the sort keys, for the reason spelled out in
          -- unresolvedUsageAggregateSql — three min/max aggregates here, so the
          -- bare-column rule does not apply. The detail must agree with the
          -- list, so it ranks the same way the list does.
          MIN(${FIRST_INVOKED_SORT}) AS first_seen_at,
          MAX(${LAST_INVOKED_SORT}) AS last_seen_at,
          -- Collapse mixed harnesses to the contract 'both' (see
          -- UNRESOLVED_USAGE_AGGREGATE_SQL) so the detail agrees with the list.
          CASE
            WHEN COUNT(DISTINCT harness)
              FILTER (WHERE harness IS NOT NULL) > 1 THEN 'both'
            ELSE MAX(harness)
          END AS harness,
          GROUP_CONCAT(DISTINCT harness) AS harness_set
        FROM ${usageRecencyRankedSource({
          partitionSql: "PARTITION BY component_kind",
          rankedColumns: BOTH_INVOKED_BOUNDS,
          fromSql: `FROM agent_component_session_usage acsu
        WHERE component_kind = ?
          AND ${usagePredicate.clause}`,
        })}
        GROUP BY component_kind`,
      kind,
      ...usagePredicate.params
    ),
    prisma.client.$queryRawUnsafe<
      { session_id: string; invocation_count: bigint | number | null }[]
    >(
      `SELECT session_id, COALESCE(SUM(invocations), 0) AS invocation_count
        FROM ${usageRecencyRankedSource({
          partitionSql: BETWEEN_GROUP_RANKING_WINDOW_SQL,
          fromSql: `FROM agent_component_session_usage acsu
        WHERE component_kind = ?
          AND ${usagePredicate.clause}`,
        })}
        GROUP BY session_id
        ORDER BY MAX(${LAST_INVOKED_SORT}) DESC, session_id ASC`,
      kind,
      ...usagePredicate.params
    ),
    readAgentComponentInvocationPage(prisma, kind, key, []),
  ]);

  const aggregate = aggregateRows[0];
  if (!aggregate || toNumber(aggregate.session_count) === 0) {
    return null;
  }

  aggregate.component_key = key;
  const base = buildUnresolvedComponent(aggregate);
  const usageSessions = usageSessionRows.map((row) => ({
    sessionId: row.session_id,
    invocationCount: toNumber(row.invocation_count),
  }));
  const sessionIds = usageSessions.map((s) => s.sessionId);

  const { items: sessionsTab, locCost } =
    await getSharedAgentSessionsWithLocCostByIds(sessionSource, sessionIds);

  return {
    ...base,
    ...emitDesktopLocPerDollar(base.kind, sessionIds, locCost),

    properties: buildComponentProperties({
      kind: base.kind,
      path: base.source,
    }),

    prompt: null,
    versions: [],

    resolvedState: ComponentResolvedState.Unresolved,
    ...(invocationRows ? { invocationRows } : {}),
    ...localDetailSessionTabs(sessionsTab, sessionIds),

    provenance: [],
    usageSessions,

    ...(key ? { analyticsKey: key } : {}),

    ...EMPTY_COHORT_DELIVERY_METRICS,
  };
}

export async function getAgentComponentDetailLocal(
  prisma: AgentComponentsReadPrisma,
  slug: string,
  computeTargetId: string | null = null,

  sessionSource?: AgentSessionSyncSource | null
): Promise<AgentComponentDetail | null> {
  const scope = await resolveDetailInventoryScope(prisma, slug);
  if (!scope) {
    return null;
  }
  const { resolvedByHash, inventoryRows, parts } = scope;
  if (inventoryRows.length === 0) {
    return buildUnresolvedOnlyDetail(
      prisma,
      parts.kind,
      parts.key,
      sessionSource
    );
  }

  const foldedInventory = foldInventory(inventoryRows);
  const merged = resolvedByHash
    ? foldedInventory.values().next().value
    : firstBucketForSlug(foldedInventory, slug);
  if (!merged) {
    return null;
  }

  const isPlugin =
    toKind(merged.representative.component_kind) === AgentComponentKind.Plugin;

  const rawUsageKeys = await matchingUsageRawKeys(
    prisma,
    parts.kind,
    parts.key
  );
  const usageKeyIn = rawKeyInClause(rawUsageKeys);

  const usageScopeHash = resolvedUsageScopeHash(
    resolvedByHash,
    merged.representative.content,
    parts.kind
  );

  const { usageRows, pluginRows, usageSessionRows } =
    await loadLocalDetailUsageRows(prisma, {
      isPlugin,
      kind: parts.kind,
      usageKeyIn,
    });

  const usageRow = usageRows[0];
  const usage: UsageTotals | undefined = usageRow
    ? {
        invocations: toNumber(usageRow.invocations),
        sessions: toNumber(usageRow.session_count),
        lastInvokedAt: usageRow.last_invoked_at,
      }
    : undefined;
  const pluginUsage = pluginUsageByPackId(pluginRows);
  const base = buildComponent(
    merged,
    usage,
    resolvePluginUsage(merged, pluginUsage),
    computeTargetId
  );

  const pluginUsageSessions =
    base.kind === AgentComponentKind.Plugin
      ? await resolvePluginUsageSessions(prisma, merged)
      : null;

  const provenance = inventoryRows.map((row) => ({
    computeTargetId: computeTargetId ?? "",
    ...(row.install_path ? { installPath: row.install_path } : {}),
    ...(row.scope ? { scope: row.scope } : {}),
    ...(row.project_path ? { projectPath: row.project_path } : {}),
  }));

  const usageSessions = (pluginUsageSessions ?? usageSessionRows).map(
    (row) => ({
      sessionId: row.session_id,
      invocationCount: toNumber(row.invocation_count),

      versionHash:
        "component_version_hash" in row
          ? (row.component_version_hash ?? null)
          : null,
    })
  );

  const sessionIds = usageSessions.map((s) => s.sessionId);

  const { items: sessionsTab, locCost } =
    await getSharedAgentSessionsWithLocCostByIds(sessionSource, sessionIds);

  const [versions, invocationRows] = await Promise.all([
    readComponentVersions(
      prisma,
      merged.representative.component_kind,
      merged.representative.component_key,
      merged.representative.content_hash,

      unionComponentSourceProvenance(
        [merged.representative, ...inventoryRows].map(sourceProvenanceOf),
        [merged.representative.component_key, merged.representative.external_id]
      )
    ),
    readAgentComponentInvocationPage(
      prisma,
      parts.kind,
      parts.key,
      inventoryRows.map((row) => row.id)
    ),
  ]);

  return {
    ...base,
    ...emitDesktopLocPerDollar(base.kind, sessionIds, locCost),
    properties: buildProperties(merged.representative),
    versions,

    prompt:
      merged.representative.content ??
      (base.kind === AgentComponentKind.Hook ||
      base.kind === AgentComponentKind.Config
        ? null
        : (merged.representative.description ?? null)),

    resolvedState: merged.resolvedState,
    ...(invocationRows ? { invocationRows } : {}),
    ...localDetailSessionTabs(sessionsTab, sessionIds),
    provenance,
    usageSessions,

    analyticsKey: parts.key,

    ...(usageScopeHash ? { analyticsFingerprint: usageScopeHash } : {}),
    ...EMPTY_COHORT_DELIVERY_METRICS,
  };
}

export type DetailInventoryScope = {
  resolvedByHash: boolean;
  inventoryRows: ComponentInventoryRow[];
  parts: { kind: string; key: string };
};

export async function resolveDetailInventoryScope(
  prisma: AgentComponentsReadPrisma,
  slug: string
): Promise<DetailInventoryScope | null> {
  const decoded = decodeComponentHashKey(slug);
  if (!decoded) {
    return null;
  }
  const { kind: decodedKind, fingerprint } = decoded;

  const kindInventoryRows = await prisma.client.$queryRawUnsafe<
    ComponentInventoryRow[]
  >(
    `${INVENTORY_SELECT}
      AND component_kind = ?
      ORDER BY component_kind, component_key, last_seen_at DESC`,
    decodedKind
  );

  const nameSlugMatches = (row: ComponentInventoryRow) =>
    encodeComponentSlug(row.component_kind, row.component_key, row.name) ===
    slug;
  const hashMatches = fingerprint
    ? kindInventoryRows.filter((row) => row.content_hash === fingerprint)
    : [];

  const resolvedByHash = fingerprint != null && hashMatches.length > 0;
  const inventoryRows = resolvedByHash
    ? hashMatches
    : kindInventoryRows.filter(nameSlugMatches);

  const parts = {
    kind: decodedKind,
    key: resolvedByHash
      ? normalizeComponentKey(
          inventoryRows[0]?.component_key,
          inventoryRows[0]?.name
        )
      : (decoded.key ??
        normalizeComponentKey(
          inventoryRows[0]?.component_key,
          inventoryRows[0]?.name
        )),
  };
  return { resolvedByHash, inventoryRows, parts };
}
