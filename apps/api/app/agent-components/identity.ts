import type { AgentComponentHonestSource } from "@repo/api/src/types/agent-component";
import {
  AgentComponentKind,
  SourceType,
} from "@repo/api/src/types/agent-component";
import {
  encodeComponentSlug,
  fingerprintIdentityKey,
  normalizeComponentKey,
  resolveVersionFingerprint,
  routableComponentHashKey,
  usageVersionIdentityKey,
} from "@repo/api/src/types/agent-component-analytics";
import { ComponentScope } from "@repo/api/src/types/component-scope";
import { stripUrlUserinfo } from "@repo/api/src/types/component-source";
import { z } from "zod";
import {
  createHarnessAccumulator,
  foldUsageHarness,
  type HarnessAccumulator,
} from "./harness-attribution";
import { normalizeSubagentIdentity } from "./subagent-identity";

export type MergedComponent = {
  id: string;
  slug: string;
  routableKey: string;
  kind: string;
  key: string;
  name: string | null;
  versionFingerprint: string | null;
  harness: string | null;
  usageHarnesses: HarnessAccumulator;
  sourceUrl: string | null;
  // carried. FIRST-ROW-WINS, exactly like `sourceUrl` directly above — and
  // Carried as one unit with `sourceUrl` (the family collapse adopts all three
  // newest version's `sourceUrl` beside an older version's `scope`. Null on the
  packId: string | null;
  scope: string | null;
  projectPath: string | null;
  computeTargetIds: string[];
  firstSeenAt: Date | null;
  lastSeenAt: Date | null;
  lastInvokedAt: Date | null;
  packIds: Set<string>;
  totalInvocations: number;
  totalErrors: number;
  sessionIds: Set<string>;
  versionCount?: number;
  familyFingerprints?: (string | null)[];
};

export type InventoryRow = {
  id: string;
  organizationId: string;
  computeTargetId: string;
  componentKind: string;
  externalComponentId: string;
  harness: string | null;
  name: string | null;
  componentKey: string | null;
  contentHash: string | null;
  definitionHash: string | null;
  sourceUrl: string | null;
  installPath: string | null;
  packId: string | null;
  scope: string | null;
  projectPath: string | null;
  firstSeenAt: Date | null;
  lastSeenAt: Date | null;
};

export type OrphanUsageRow = {
  agentSessionId: string;
  componentKind: string;
  componentKey: string;
  harness: string | null;
  invocationCount: number;
  errorCount: number;
  firstInvokedAt: Date | null;
  lastInvokedAt: Date | null;
  componentVersionHash: string | null;
  definitionHash: string | null;
};

export type UsageGroupRow = {
  agentComponentId: string | null;
  agentSessionId: string;
  gitBranch: string;
  harness: string | null;
  componentKind: string | null;
  componentKey: string | null;
  componentVersionHash: string | null;
  definitionHash: string | null;
  _sum: { invocationCount: number | null; errorCount: number | null };
  _max: { lastInvokedAt: Date | null };
};

export function mergeComponentRows(
  inventoryRows: InventoryRow[]
): Map<string, MergedComponent> {
  const mergedMap = new Map<string, MergedComponent>();

  for (const row of inventoryRows) {
    const { key: normKey, name: normName } = normalizeSubagentIdentity(
      row.componentKind,
      row.componentKey,
      row.name
    );
    const slug = encodeComponentSlug(row.componentKind, normKey, normName);
    const fingerprint = resolveVersionFingerprint(
      row.contentHash,
      row.definitionHash
    );
    const identityKey = fingerprintIdentityKey(slug, fingerprint);

    let merged = mergedMap.get(identityKey);
    if (!merged) {
      merged = {
        id: row.id,
        slug,
        routableKey: routableComponentHashKey(
          row.componentKind,
          fingerprint,
          normKey,
          normName
        ),
        kind: row.componentKind,
        key: (normKey ?? normName ?? "").toLowerCase().trim(),
        name: normName,
        versionFingerprint: fingerprint,
        harness: row.harness,
        usageHarnesses: createHarnessAccumulator(),
        sourceUrl: row.sourceUrl,
        // ISS-5009: first-row-wins, matching `sourceUrl` on the line above and
        packId: row.packId,
        scope: row.scope,
        projectPath: row.projectPath,
        computeTargetIds: [],
        firstSeenAt: row.firstSeenAt,
        lastSeenAt: row.lastSeenAt,
        lastInvokedAt: null,
        packIds: new Set(),
        totalInvocations: 0,
        totalErrors: 0,
        sessionIds: new Set(),
      };
      mergedMap.set(identityKey, merged);
    }

    merged.computeTargetIds.push(row.computeTargetId);
    if (row.packId) {
      merged.packIds.add(row.packId);
    }

    if (
      row.firstSeenAt &&
      (!merged.firstSeenAt || row.firstSeenAt < merged.firstSeenAt)
    ) {
      merged.firstSeenAt = row.firstSeenAt;
    }
    if (
      row.lastSeenAt &&
      (!merged.lastSeenAt || row.lastSeenAt > merged.lastSeenAt)
    ) {
      merged.lastSeenAt = row.lastSeenAt;
    }
  }

  return mergedMap;
}

export function buildInventorySlugById(
  inventoryRows: InventoryRow[]
): Map<string, string> {
  const slugById = new Map<string, string>();
  for (const row of inventoryRows) {
    const { key: normKey, name: normName } = normalizeSubagentIdentity(
      row.componentKind,
      row.componentKey,
      row.name
    );
    slugById.set(
      row.id,
      encodeComponentSlug(row.componentKind, normKey, normName)
    );
  }
  return slugById;
}

export function foldFkUsageIntoMerged(
  mergedMap: Map<string, MergedComponent>,
  slugById: Map<string, string>,
  usageByComponentId: Map<string, UsageGroupRow[]>
): void {
  for (const [componentId, groups] of usageByComponentId) {
    const fkRowSlug = slugById.get(componentId);
    for (const group of groups) {
      const slug = usageIdentitySlug(group) ?? fkRowSlug;
      if (slug === undefined) {
        continue;
      }
      const identityKey = usageVersionIdentityKey(
        slug,
        group.componentVersionHash,
        group.definitionHash
      );
      foldUsageGroup(
        resolveUsageBucket(mergedMap, identityKey, slug, group),
        group
      );
    }
  }
}

export function usageIdentitySlug(group: UsageGroupRow): string | undefined {
  return familyIdentitySlug(group.componentKind, group.componentKey);
}

export function familyIdentitySlug(
  kind: string | null | undefined,
  key: string | null | undefined
): string | undefined {
  if (!(kind && key)) {
    return;
  }
  const { key: normKey } = normalizeSubagentIdentity(kind, key, null);
  return encodeComponentSlug(kind, normKey, null);
}

function resolveUsageBucket(
  mergedMap: Map<string, MergedComponent>,
  identityKey: string,
  slug: string,
  group: UsageGroupRow
): MergedComponent {
  const existing = mergedMap.get(identityKey);
  if (existing) {
    return existing;
  }
  const { key: normKey } = normalizeSubagentIdentity(
    slugKind(slug),
    slugKey(slug),
    null
  );
  const fingerprint = resolveVersionFingerprint(
    group.componentVersionHash,
    group.definitionHash
  );
  const merged: MergedComponent = {
    id: identityKey,
    slug,
    routableKey: routableComponentHashKey(
      slugKind(slug),
      fingerprint,
      normKey,
      null
    ),
    kind: slugKind(slug),
    key: (normKey ?? "").toLowerCase().trim(),
    name: null,
    versionFingerprint: fingerprint,
    harness: group.harness,
    usageHarnesses: createHarnessAccumulator(),
    sourceUrl: null,
    packId: null,
    scope: null,
    projectPath: null,
    computeTargetIds: [],
    firstSeenAt: null,
    lastSeenAt: null,
    lastInvokedAt: null,
    packIds: new Set(),
    totalInvocations: 0,
    totalErrors: 0,
    sessionIds: new Set(),
  };
  mergedMap.set(identityKey, merged);
  return merged;
}

function slugKind(slug: string): string {
  const sep = slug.indexOf("::");
  return sep === -1 ? slug : slug.slice(0, sep);
}

function slugKey(slug: string): string {
  const sep = slug.indexOf("::");
  return sep === -1 ? "" : slug.slice(sep + 2);
}

function foldUsageGroup(merged: MergedComponent, group: UsageGroupRow): void {
  merged.totalInvocations += group._sum.invocationCount ?? 0;
  merged.totalErrors += group._sum.errorCount ?? 0;
  merged.sessionIds.add(group.agentSessionId);
  bumpLastInvokedAt(merged, group._max.lastInvokedAt);
  foldUsageHarness(merged.usageHarnesses, group.harness);
}

function bumpLastInvokedAt(
  merged: MergedComponent,
  candidate: Date | null
): void {
  if (
    candidate &&
    (!merged.lastInvokedAt || candidate > merged.lastInvokedAt)
  ) {
    merged.lastInvokedAt = candidate;
  }
}

export function foldOrphanUsageIntoMerged(
  mergedMap: Map<string, MergedComponent>,
  orphanUsages: OrphanUsageRow[]
): void {
  for (const usage of orphanUsages) {
    const { key: normKey } = normalizeSubagentIdentity(
      usage.componentKind,
      usage.componentKey,
      null
    );
    const slug = encodeComponentSlug(usage.componentKind, normKey, null);
    const fingerprint = resolveVersionFingerprint(
      usage.componentVersionHash,
      usage.definitionHash
    );
    const identityKey = fingerprintIdentityKey(slug, fingerprint);
    let merged = mergedMap.get(identityKey);
    if (!merged) {
      merged = {
        id: identityKey,
        slug,
        routableKey: routableComponentHashKey(
          usage.componentKind,
          fingerprint,
          normKey,
          null
        ),
        kind: usage.componentKind,
        key: (normKey ?? "").toLowerCase().trim(),
        name: null,
        versionFingerprint: fingerprint,
        harness: usage.harness,
        usageHarnesses: createHarnessAccumulator(),
        sourceUrl: null,
        packId: null,
        scope: null,
        projectPath: null,
        computeTargetIds: [],
        firstSeenAt: usage.firstInvokedAt,
        lastSeenAt: usage.lastInvokedAt,
        lastInvokedAt: null,
        packIds: new Set(),
        totalInvocations: 0,
        totalErrors: 0,
        sessionIds: new Set(),
      };
      mergedMap.set(identityKey, merged);
    }
    if (
      usage.firstInvokedAt &&
      (!merged.firstSeenAt || usage.firstInvokedAt < merged.firstSeenAt)
    ) {
      merged.firstSeenAt = usage.firstInvokedAt;
    }
    if (
      usage.lastInvokedAt &&
      (!merged.lastSeenAt || usage.lastInvokedAt > merged.lastSeenAt)
    ) {
      merged.lastSeenAt = usage.lastInvokedAt;
    }
    bumpLastInvokedAt(merged, usage.lastInvokedAt);
    merged.totalInvocations += usage.invocationCount;
    merged.totalErrors += usage.errorCount;
    merged.sessionIds.add(usage.agentSessionId);
    foldUsageHarness(merged.usageHarnesses, usage.harness);
  }
}

export function collectNameMatchedIdentities(
  inventoryRows: readonly Pick<
    InventoryRow,
    "componentKind" | "componentKey"
  >[],
  search: string | undefined
): { kind: string; key: string }[] {
  const searchLower = search?.toLowerCase();
  if (!searchLower) {
    return [];
  }
  const identities = new Map<string, { kind: string; key: string }>();
  for (const row of inventoryRows) {
    const key = row.componentKey;
    if (key === null || key.toLowerCase().includes(searchLower)) {
      continue;
    }
    identities.set(encodeComponentSlug(row.componentKind, key, null), {
      kind: row.componentKind,
      key,
    });
  }
  return Array.from(identities.values());
}

/**
 * The cloud Source label for a merged identity: `sourceUrl` when present, else
 * the identity key. Kept identical to the pre-FEA-3982 behavior — deriving the
 * Source column from `SourceOccurrence` provenance is concern D / Slice 5.
 */
export function displaySource(entry: MergedComponent): string {
  return credentialFreeSourceUrl(entry.sourceUrl) ?? entry.key;
}

export function isCloudAuthoredRow(row: CloudAuthoredCandidateRow): boolean {
  return (
    row.computeTarget?.isCloudSentinel === true &&
    CloudAuthoredMetadataSchema.safeParse(row.metadata).success
  );
}

export function resolveDetailSourceType(row: {
  componentKind: string;
  packId: string | null;
  scope: string | null;
  projectPath: string | null;
}): SourceType {
  if (row.componentKind === AgentComponentKind.Mcp) {
    return SourceType.Server;
  }
  if (row.packId) {
    return SourceType.Pack;
  }
  if (row.projectPath || row.scope === "project") {
    return SourceType.Repo;
  }
  return SourceType.Local;
}

export function resolveMergedSourceType(entry: MergedComponent): SourceType {
  if (entry.kind === AgentComponentKind.Mcp) {
    return SourceType.Server;
  }
  if (entry.packIds.size > 0) {
    return SourceType.Pack;
  }
  return SourceType.Repo;
}

export function resolveOrphanSourceType(kind: string): SourceType {
  if (kind === AgentComponentKind.Mcp) {
    return SourceType.Server;
  }
  return SourceType.Repo;
}

export function resolveMergedSource(entry: MergedComponent): string {
  if (resolveMergedSourceType(entry) === SourceType.Pack) {
    const [packId] = entry.packIds;
    if (packId) {
      return packId;
    }
  }
  return displaySource(entry);
}

/**
 * FEA-4374: the detail projection's `{ sourceType, source }` pair, derived
 * together from ONE selected pack id so the two can never disagree. Extracted
 * out of the `service.ts` detail read so that
 * hot file gets smaller as it accretes the fix.
 *
 * `packId` is unioned across every version `row` of the identity (the
 * newest/canonical row may have lost its pack provenance, so the list view
 * already unions it); `componentKind`/`scope`/`projectPath`/`sourceUrl` come
 * from the canonical representative (`rows[0]`, the deterministic newest row) —
 * the same first-row-wins selection the merge fold makes for the list entry.
 * When the resolved type is `Pack`, `source` is that pack id — the pack-first
 * precedence the desktop reader uses and the Install action's
 * `normalizePackId(component.source)` expects — otherwise `sourceUrl`, then the
 * component key.
 */
export function resolveDetailSourceProjection(
  rows: readonly {
    componentKind: string;
    packId: string | null;
    scope: string | null;
    projectPath: string | null;
    sourceUrl: string | null;
  }[],
  componentKey: string
): { sourceType: SourceType; source: string } {
  const canonical = rows[0];
  const packId = rows.find((r) => r.packId)?.packId ?? null;
  const sourceType = resolveDetailSourceType({
    componentKind: canonical.componentKind,
    packId,
    scope: canonical.scope,
    projectPath: canonical.projectPath,
  });
  const source =
    sourceType === SourceType.Pack && packId
      ? packId
      : (credentialFreeSourceUrl(canonical.sourceUrl) ?? componentKey);
  return { sourceType, source };
}

/**
 * ISS-5009: the HONEST Source projection for one component identity — whether
 * real provenance exists and, when it does, what it is together with the source
 * type it actually came from.
 *
 * The legacy chain (`displaySource` → `resolveMergedSource` →
 * `resolveDetailSourceProjection`) ends at the component's own identity key, so
 * a component with no recorded provenance renders the same string the Component
 * column already shows — the Source column echoing the component identifier.
 * This resolver reports that case as `hasProvenance: false` instead of inventing
 * a value, and every legacy resolver above is left byte-identical so the
 * flag-OFF render and old clients are unchanged.
 *
 * ONE ordered switch, deliberately: `source` and `sourceType` are returned from
 * the SAME branch, so the type always describes the value that was produced.
 * Deriving them from two independent chains is what let a cloud-authored agent
 * (a real `sourceUrl`, `scope: "org"`, no `packId`) emit a GitHub URL behind a
 * "Local, builder-specific" glyph — the invariant
 * {@link resolveDetailSourceProjection} already documents for its own pair.
 *
 * Branch order and rationale:
 *  1. `packId`, when it is not just the identity key again. A plugin's scanner
 *     writes `pack_id = component_key = name`, so an un-normalized comparison
 *     would report the plugin's own name as its provenance — the echo wearing a
 *     pack dot. BOTH operands go through {@link normalizeComponentKey} because
 *     the merged `key` is lowercased/trimmed while `packId` is persisted RAW, so
 *     a mixed-case id (`"ClosedLoop"` vs `"closedloop"`) would otherwise escape
 *     the check on cloud while desktop (raw-vs-raw) caught it.
 *  2. `sourceUrl` — the component is checked into that repository. Reached for
 *     MCP too: an MCP tool with a real repo URL is `Repo`, not `Server`, because
 *     the value came from the repo branch. `componentKind` influences ONLY the
 *     no-provenance fallback, never a branch whose value came from elsewhere.
 *  3. A project-scoped row — the provenance is the repo/project it lives in.
 *     Emits the SCOPE, never `projectPath` itself: a project path is an absolute
 *     filesystem location and falls under the same org-wide leak rule the
 *     `installPath` note below states. A row that carries `projectPath` with no
 *     `scope` (the sync boundary nulls the two independently) is still known to
 *     be project-scoped, so it reports {@link ComponentScope.Project}.
 *  4. Any other settings scope (`user`, `org`, …) — builder-local provenance.
 *  5. No provenance: `null`, with the kind-only fallback type (`Server` for an
 *     MCP tool — that is where it comes from — else `Local`).
 *
 * `installPath` is DELIBERATELY absent from this chain. An install path is a
 * LOCATION, not provenance: it says where a file happens to sit on one machine,
 * not where the component came from. The cloud catalog is ORG-WIDE, so
 * terminating the chain there would print one member's absolute local filesystem
 * path to every other member of the org — a privacy and noise regression, and
 * against the repo convention banning machine-specific absolute home paths. A
 * row whose only "provenance" is an install path therefore has none.
 */
export function resolveHonestSource(input: {
  componentKind: string;
  packId: string | null;
  sourceUrl: string | null;
  scope: string | null;
  projectPath: string | null;
  identityKey: string;
}): AgentComponentHonestSource {
  const { componentKind, packId, sourceUrl, scope, projectPath, identityKey } =
    input;
  if (
    packId &&
    normalizeComponentKey(packId) !== normalizeComponentKey(identityKey)
  ) {
    return { hasProvenance: true, source: packId, sourceType: SourceType.Pack };
  }
  if (sourceUrl) {
    return {
      hasProvenance: true,
      source: stripUrlUserinfo(sourceUrl),
      sourceType: SourceType.Repo,
    };
  }
  if (scope && scope !== ComponentScope.Project) {
    return { hasProvenance: true, source: scope, sourceType: SourceType.Local };
  }
  if (projectPath || scope === ComponentScope.Project) {
    return {
      hasProvenance: true,
      source: scope ?? ComponentScope.Project,
      sourceType: SourceType.Repo,
    };
  }
  return {
    hasProvenance: false,
    source: null,
    sourceType:
      componentKind === AgentComponentKind.Mcp
        ? SourceType.Server
        : SourceType.Local,
  };
}

/**
 * ISS-5009: {@link resolveHonestSource} for a merged LIST row. EVERY provenance
 * input — `packId`, `sourceUrl`, `scope`, `projectPath` — comes from the canonical
 * representative row the merge fold retained (see `MergedComponent`), so the list
 * resolves provenance from the same revision the detail read does.
 *
 * Deliberately NOT the first member of the `packIds` union, which is what the
 * legacy {@link resolveMergedSource} reads: the union spans versions, so its
 * first member can belong to a revision this row is not displaying. A family
 * whose representative dropped its pack would otherwise keep flying a pack dot
 * naming the superseded version — a different flavour of the same dishonesty
 * this projection exists to remove.
 */
export function resolveMergedHonestSource(
  entry: MergedComponent
): AgentComponentHonestSource {
  return resolveHonestSource({
    componentKind: entry.kind,
    packId: entry.packId,
    sourceUrl: entry.sourceUrl,
    scope: entry.scope,
    projectPath: entry.projectPath,
    identityKey: entry.key,
  });
}

export function resolveDetailHonestSource(
  rows: readonly {
    componentKind: string;
    packId: string | null;
    scope: string | null;
    projectPath: string | null;
    sourceUrl: string | null;
  }[],
  componentKey: string
): AgentComponentHonestSource {
  const canonical = rows[0];
  return resolveHonestSource({
    componentKind: canonical.componentKind,
    packId: canonical.packId,
    sourceUrl: canonical.sourceUrl,
    scope: canonical.scope,
    projectPath: canonical.projectPath,
    identityKey: componentKey,
  });
}

/**
 * ISS-5009: {@link resolveHonestSource} for an orphan-only identity (usage rows
 * but NO inventory row — see `buildOrphanOnlyDetail`), the counterpart of
 * {@link resolveOrphanSourceType}. Such a detail's legacy `source` IS the
 * identity key, unavoidably: with no inventory row there is no `packId`,
 * `sourceUrl`, `scope` or `projectPath` to read. Routed through the shared
 * resolver with all-null provenance rather than hand-writing the literal, so the
 * orphan and canonical paths can never drift on what "no provenance" emits.
 */
export function resolveOrphanHonestSource(
  kind: string,
  key: string
): AgentComponentHonestSource {
  return resolveHonestSource({
    componentKind: kind,
    packId: null,
    sourceUrl: null,
    scope: null,
    projectPath: null,
    identityKey: key,
  });
}

export const CLOUD_AUTHORED_METADATA_KEY = "cloudAuthored";

const CloudAuthoredMetadataSchema = z.object({
  [CLOUD_AUTHORED_METADATA_KEY]: z.literal(true),
});

/**
 * ISS-14303: a stored `sourceUrl` predating the ingest-side strip can still
 * carry `user:token@`, and every Source value built from it is org-visible.
 */
export function credentialFreeSourceUrl(
  sourceUrl: string | null | undefined
): string | null {
  return sourceUrl == null ? null : stripUrlUserinfo(sourceUrl);
}

export type CloudAuthoredCandidateRow = {
  metadata?: unknown;
  computeTarget?: { isCloudSentinel: boolean } | null;
};
