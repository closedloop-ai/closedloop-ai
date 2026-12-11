import type {
  ComponentResolvedState,
  SyncedComponent,
} from "@repo/api/src/types/agent-session";
import type { SyncedComponentVariant } from "@repo/api/src/types/synced-component-content";
import {
  SYNCED_COMPONENT_CONTENT_MAX_CHARS,
  SYNCED_COMPONENT_CONTENT_MAX_SERIALIZED_BYTES,
  SYNCED_COMPONENT_MAX_SERIALIZED_BYTES,
  SYNCED_COMPONENT_VARIANTS_BUDGET_HEADROOM_BYTES,
  SYNCED_COMPONENT_VARIANTS_MAX,
  SYNCED_COMPONENT_VARIANTS_MAX_SERIALIZED_BYTES,
  SyncedComponentVariantsTruncatedReason,
  serializedJsonUtf8ByteSize,
} from "@repo/api/src/types/synced-component-content";
import {
  type RedactedDefinitionBody,
  redactDefinitionBody,
} from "@repo/lib/security/redact-definition-content";
import type { AgentSessionSyncSource } from "../agent-sync/agent-session-sync-source.js";
import { parseJsonObjectText } from "../agent-sync/agent-sync-json-text.js";
import { resolveLocalComponentSessionIds } from "../dashboard/component-session-scope.js";
import { componentCursorCanonicalRankSql } from "./component-cursor-rank.js";
import { listUnreadableAgentComponentCursorRows } from "./component-unreadable-rows-source.js";
import { validIso } from "./db-helpers.js";
import type { SqliteComponentUsageRow } from "./db-row-types.js";
import type {
  DesktopPrisma,
  DesktopPrismaReadClient,
} from "./prisma-client.js";
import { selectRowsByIds } from "./session-detail-mappers.js";

export type SqliteAgentComponentCursorRow = {
  id: string;
  last_seen_at: string | null;
  cursor_key: string;
  uninstalled_at: string | null;
};

type SqliteAgentComponentRow = {
  id: string;
  component_kind: string;
  external_id: string;
  component_key: string | null;
  name: string | null;
  version: string | null;
  harness: string | null;
  description: string | null;
  source_url: string | null;
  install_path: string | null;
  pack_id: string | null;
  scope: string | null;
  project_path: string | null;
  metadata: string | null;
  content: string | null;
  content_hash: string | null;
  resolved_state: string | null;
  first_seen_at: string | null;
  last_seen_at: string | null;
  uninstalled_at: string | null;
};

type SqliteAgentComponentVersionRow = {
  component_kind: string;
  component_key: string;
  content_hash: string;
  content: string;
  format: string | null;
  first_seen_at: string | null;
  last_seen_at: string | null;
};

type SqliteAgentComponentVersionIdentityRow = {
  component_kind: string;
  component_key: string;
  content_hash: string;
  format: string | null;
  first_seen_at: string | null;
  last_seen_at: string | null;
};

const COMPONENT_CURSOR_CANONICAL_RANK_SQL =
  componentCursorCanonicalRankSql("last_seen_at");

export async function listAgentComponentCursorRows(
  prisma: DesktopPrisma,
  sinceTs: string,
  sinceId: string,
  limit: number
): Promise<SqliteAgentComponentCursorRow[]> {
  return await prisma.read((reader) =>
    reader.$queryRawUnsafe<SqliteAgentComponentCursorRow[]>(
      `
      SELECT id, last_seen_at, uninstalled_at,
             ${COMPONENT_CURSOR_CANONICAL_RANK_SQL} AS "cursor_key"
      FROM agent_components
      WHERE ${COMPONENT_CURSOR_CANONICAL_RANK_SQL} > $1
         OR (${COMPONENT_CURSOR_CANONICAL_RANK_SQL} = $1 AND id > $2)
      ORDER BY ${COMPONENT_CURSOR_CANONICAL_RANK_SQL} ASC, id ASC
      LIMIT $3
      `,
      sinceTs,
      sinceId,
      limit
    )
  );
}

async function loadAgentComponents(
  prisma: DesktopPrisma,
  ids: string[]
): Promise<SqliteAgentComponentRow[]> {
  if (ids.length === 0) {
    return [];
  }
  return await prisma.read((reader) =>
    selectRowsByIds<SqliteAgentComponentRow>(
      reader,
      `
      SELECT
        id,
        component_kind,
        external_id,
        component_key,
        name,
        version,
        harness,
        description,
        source_url,
        install_path,
        pack_id,
        scope,
        project_path,
        metadata,
        content,
        content_hash,
        resolved_state,
        first_seen_at,
        last_seen_at,
        uninstalled_at
      FROM agent_components
      WHERE id IN (__IDS__)
      ORDER BY last_seen_at ASC, id ASC
      `,
      ids
    )
  );
}

const RESOLVED_STATES: ReadonlySet<string> = new Set<ComponentResolvedState>([
  "resolved",
  "unresolved",
  "inaccessible",
  "missing",
]);

function isResolvedState(
  value: string | null
): value is ComponentResolvedState {
  return value != null && RESOLVED_STATES.has(value);
}

export function clampSyncedComponentContent(content: string): string {
  if (
    content.length <= SYNCED_COMPONENT_CONTENT_MAX_SERIALIZED_BYTES &&
    serializedJsonUtf8ByteSize(content) <=
      SYNCED_COMPONENT_CONTENT_MAX_SERIALIZED_BYTES
  ) {
    return content;
  }
  let serialized = 0;
  let cut = 0;
  for (const codePoint of content) {
    const cost = serializedJsonUtf8ByteSize(codePoint);
    if (serialized + cost > SYNCED_COMPONENT_CONTENT_MAX_SERIALIZED_BYTES) {
      break;
    }
    serialized += cost;
    cut += codePoint.length;
  }
  const truncated = content.slice(0, cut);
  return truncated.length > SYNCED_COMPONENT_CONTENT_MAX_CHARS
    ? truncated.slice(0, SYNCED_COMPONENT_CONTENT_MAX_CHARS)
    : truncated;
}

function mapAgentComponentToSynced(
  row: SqliteAgentComponentRow
): SyncedComponent {
  return {
    externalId: row.external_id,
    componentKind: row.component_kind,
    harness: row.harness ?? null,
    name: row.name ?? null,
    componentKey: row.component_key ?? null,
    version: row.version ?? null,
    description: row.description ?? null,
    sourceUrl: row.source_url ?? null,
    installPath: row.install_path ?? null,
    packId: row.pack_id ?? null,
    scope: row.scope ?? null,
    projectPath: row.project_path ?? null,
    metadata: row.metadata ? (parseJsonObjectText(row.metadata) ?? null) : null,
    ...(row.content == null
      ? { content: null }
      : syncedComponentContent(row.content, row.component_kind)),
    contentHash: row.content_hash ?? null,
    resolvedState: isResolvedState(row.resolved_state)
      ? row.resolved_state
      : "unresolved",
    firstSeenAt: row.first_seen_at ?? null,
    // ISS-11446 (tamsinb review): the API's isoDateSchema rejects the whole
    // batch over one unreadable stamp; null leaves the cloud's stored value.
    lastSeenAt: validIso(row.last_seen_at),
    uninstalledAt: row.uninstalled_at ?? null,
  };
}

function versionFamilyKey(componentKind: string, componentKey: string): string {
  return `${componentKind}\u0000${componentKey}`;
}

const VERSION_CANDIDATES_PER_FAMILY = SYNCED_COMPONENT_VARIANTS_MAX + 1;

async function loadAgentComponentVersions(
  prisma: DesktopPrisma,
  families: readonly { componentKind: string; componentKey: string }[]
): Promise<LoadedAgentComponentVersions> {
  const grouped = new Map<string, SqliteAgentComponentVersionRow[]>();
  const cappedFamilies = new Set<string>();
  if (families.length === 0) {
    return { grouped, cappedFamilies };
  }
  const probed = await loadVersionIdentities(prisma, families);
  const identities = partitionCappedFamilies(probed, cappedFamilies);
  if (identities.length === 0) {
    return { grouped, cappedFamilies };
  }
  const bodyByKey = await loadVersionBodies(prisma, identities);
  for (const identity of identities) {
    const rowKey = versionRowKey(identity);
    const content = bodyByKey.get(rowKey);
    if (content === undefined) {
      continue;
    }
    const key = versionFamilyKey(
      identity.component_kind,
      identity.component_key
    );
    const row: SqliteAgentComponentVersionRow = { ...identity, content };
    const bucket = grouped.get(key);
    if (bucket) {
      bucket.push(row);
    } else {
      grouped.set(key, [row]);
    }
  }
  return { grouped, cappedFamilies };
}

function versionRowKey(row: {
  component_kind: string;
  component_key: string;
  content_hash: string;
}): string {
  return `${row.component_kind}\u0000${row.component_key}\u0000${row.content_hash}`;
}

const VERSION_CANDIDATE_PROBE_PER_FAMILY = VERSION_CANDIDATES_PER_FAMILY + 1;

async function loadVersionIdentities(
  prisma: DesktopPrisma,
  families: readonly { componentKind: string; componentKey: string }[]
): Promise<SqliteAgentComponentVersionIdentityRow[]> {
  const params: (string | number)[] = [];
  const predicates: string[] = [];
  for (const family of families) {
    predicates.push(
      `(component_kind = $${params.length + 1} AND component_key = $${params.length + 2})`
    );
    params.push(family.componentKind, family.componentKey);
  }
  params.push(VERSION_CANDIDATE_PROBE_PER_FAMILY);
  return await prisma.read((reader) =>
    reader.$queryRawUnsafe<SqliteAgentComponentVersionIdentityRow[]>(
      `
      SELECT component_kind, component_key, content_hash, format,
             first_seen_at, last_seen_at
      FROM (
        SELECT component_kind, component_key, content_hash, format,
               first_seen_at, last_seen_at,
               ROW_NUMBER() OVER (
                 PARTITION BY component_kind, component_key
                 ORDER BY COALESCE(last_seen_at, '') DESC, content_hash ASC
               ) AS family_rank
        FROM agent_component_versions
        WHERE (${predicates.join(" OR ")})
          AND content IS NOT NULL
          AND content_hash IS NOT NULL
          AND content_hash <> ''
      )
      WHERE family_rank <= $${params.length}
      ORDER BY component_kind ASC, component_key ASC,
               COALESCE(last_seen_at, '') DESC, content_hash ASC
      `,
      ...params
    )
  );
}

function partitionCappedFamilies(
  probed: readonly SqliteAgentComponentVersionIdentityRow[],
  cappedFamilies: Set<string>
): SqliteAgentComponentVersionIdentityRow[] {
  const kept: SqliteAgentComponentVersionIdentityRow[] = [];
  const seenPerFamily = new Map<string, number>();
  for (const identity of probed) {
    const key = versionFamilyKey(
      identity.component_kind,
      identity.component_key
    );
    const seen = seenPerFamily.get(key) ?? 0;
    seenPerFamily.set(key, seen + 1);
    if (seen >= VERSION_CANDIDATES_PER_FAMILY) {
      cappedFamilies.add(key);
      continue;
    }
    kept.push(identity);
  }
  return kept;
}

async function loadVersionBodies(
  prisma: DesktopPrisma,
  identities: readonly SqliteAgentComponentVersionIdentityRow[]
): Promise<Map<string, string>> {
  const params: string[] = [];
  const predicates: string[] = [];
  for (const identity of identities) {
    predicates.push(
      `(component_kind = $${params.length + 1} AND component_key = $${params.length + 2} AND content_hash = $${params.length + 3})`
    );
    params.push(
      identity.component_kind,
      identity.component_key,
      identity.content_hash
    );
  }
  const rows = await prisma.read((reader) =>
    reader.$queryRawUnsafe<
      {
        component_kind: string;
        component_key: string;
        content_hash: string;
        content: string | null;
      }[]
    >(
      `
      SELECT component_kind, component_key, content_hash, content
      FROM agent_component_versions
      WHERE ${predicates.join(" OR ")}
      `,
      ...params
    )
  );
  const bodyByKey = new Map<string, string>();
  for (const row of rows) {
    if (row.content !== null && row.content !== undefined) {
      bodyByKey.set(versionRowKey(row), row.content);
    }
  }
  return bodyByKey;
}

function selectSyncedVariants(
  rows: readonly SqliteAgentComponentVersionRow[],
  primaryContentHash: string | null,
  budgetBytes: number
): SelectedSyncedVariants {
  const variants: SyncedComponentVariant[] = [];
  let budget = 0;
  for (const row of rows) {
    if (!row.content_hash || row.content_hash === primaryContentHash) {
      continue;
    }
    if (row.content === null || row.content === undefined) {
      continue;
    }
    if (variants.length >= SYNCED_COMPONENT_VARIANTS_MAX) {
      return {
        variants,
        truncatedBy: SyncedComponentVariantsTruncatedReason.FamilyCap,
      };
    }
    const variant: SyncedComponentVariant = {
      contentHash: row.content_hash,
      ...syncedComponentContent(row.content, row.component_kind),
      format: row.format ?? null,
      firstSeenAt: row.first_seen_at ?? null,
      lastSeenAt: row.last_seen_at ?? null,
    };
    const cost = serializedVariantByteSize(variant);
    if (budget + cost > budgetBytes) {
      return {
        variants,
        truncatedBy: SyncedComponentVariantsTruncatedReason.ByteBudget,
      };
    }
    budget += cost;
    variants.push(variant);
  }
  return { variants, truncatedBy: null };
}

function serializedVariantByteSize(variant: SyncedComponentVariant): number {
  return Buffer.byteLength(JSON.stringify(variant), "utf8") + 1;
}

function remainingVariantBudgetBytes(component: SyncedComponent): number {
  const ownBytes = Buffer.byteLength(JSON.stringify(component), "utf8");
  const remaining =
    SYNCED_COMPONENT_MAX_SERIALIZED_BYTES -
    SYNCED_COMPONENT_VARIANTS_BUDGET_HEADROOM_BYTES -
    ownBytes;
  if (remaining <= 0) {
    return 0;
  }
  return Math.min(remaining, SYNCED_COMPONENT_VARIANTS_MAX_SERIALIZED_BYTES);
}

export async function loadSyncedComponentRows(
  prisma: DesktopPrisma,
  ids: string[]
): Promise<SyncedComponent[]> {
  const rows = await loadAgentComponents(prisma, ids);
  const components = rows.map(mapAgentComponentToSynced);
  const { grouped: versionsByFamily, cappedFamilies } =
    await loadAgentComponentVersions(
      prisma,
      components.map((component) => ({
        componentKind: component.componentKind,
        componentKey: component.componentKey ?? component.externalId,
      }))
    );
  for (const component of components) {
    const familyKey = versionFamilyKey(
      component.componentKind,
      component.componentKey ?? component.externalId
    );
    applyVariantsTruncation(
      component,
      cappedFamilies.has(familyKey)
        ? SyncedComponentVariantsTruncatedReason.FamilyCap
        : null
    );
    const family = versionsByFamily.get(familyKey);
    if (!family) {
      continue;
    }
    const primary = component.contentHash
      ? family.find((row) => row.content_hash === component.contentHash)
      : undefined;
    if (primary?.first_seen_at) {
      component.contentFirstSeenAt = primary.first_seen_at;
    }
    const selected = selectSyncedVariants(
      family,
      component.contentHash ?? null,
      remainingVariantBudgetBytes(component)
    );
    if (selected.variants.length > 0) {
      component.variants = selected.variants;
    }
    applyVariantsTruncation(component, selected.truncatedBy);
  }
  return components;
}

type LoadedAgentComponentVersions = {
  grouped: Map<string, SqliteAgentComponentVersionRow[]>;
  cappedFamilies: Set<string>;
};

type SelectedSyncedVariants = {
  variants: SyncedComponentVariant[];
  truncatedBy: SyncedComponentVariantsTruncatedReason | null;
};

function applyVariantsTruncation(
  component: SyncedComponent,
  reason: SyncedComponentVariantsTruncatedReason | null
): void {
  if (reason === null) {
    component.variantsTruncated = component.variantsTruncated === true;
    return;
  }
  const keepsFamilyCap =
    component.variantsTruncatedReason ===
    SyncedComponentVariantsTruncatedReason.FamilyCap;
  component.variantsTruncated = true;
  component.variantsTruncatedReason = keepsFamilyCap
    ? SyncedComponentVariantsTruncatedReason.FamilyCap
    : reason;
}

export async function selectComponentUsageRows(
  reader: DesktopPrismaReadClient,
  ids: string[]
): Promise<Map<string, SqliteComponentUsageRow[]>> {
  if (ids.length === 0) {
    return new Map();
  }
  const rows = await selectRowsByIds<SqliteComponentUsageRow>(
    reader,
    `
    SELECT
      session_id,
      component_kind,
      component_key,
      git_branch,
      agent_component_id,
      harness,
      invocations,
      error_count,
      component_version_hash,
      first_invoked_at,
      last_invoked_at
    FROM agent_component_session_usage
    WHERE session_id IN (__IDS__)
    ORDER BY session_id ASC, component_kind ASC, component_key ASC, git_branch ASC
    `,
    ids
  );
  const grouped = new Map<string, SqliteComponentUsageRow[]>();
  for (const row of rows) {
    const existing = grouped.get(row.session_id);
    if (existing) {
      existing.push(row);
    } else {
      grouped.set(row.session_id, [row]);
    }
  }
  return grouped;
}

function syncedComponentContent(
  content: string,
  componentKind: string
): RedactedDefinitionBody {
  const body = redactDefinitionBody(content, componentKind);
  return { ...body, content: clampSyncedComponentContent(body.content) };
}

export function createComponentSyncReaders(
  prisma: DesktopPrisma
): Pick<
  AgentSessionSyncSource,
  | "resolveComponentSessionIds"
  | "listComponentCursorRows"
  | "listUnreadableComponentCursorRows"
  | "loadComponentRows"
> {
  return {
    resolveComponentSessionIds(slug) {
      return prisma.read((reader) =>
        resolveLocalComponentSessionIds({ client: reader }, slug)
      );
    },
    async listComponentCursorRows(
      sinceTs: string,
      sinceId: string,
      limit: number
    ) {
      return await listAgentComponentCursorRows(
        prisma,
        sinceTs,
        sinceId,
        limit
      );
    },
    async listUnreadableComponentCursorRows(afterId: string, limit: number) {
      return await listUnreadableAgentComponentCursorRows(
        prisma,
        afterId,
        limit
      );
    },
    async loadComponentRows(ids: string[]): Promise<SyncedComponent[]> {
      return await loadSyncedComponentRows(prisma, ids);
    },
  };
}
