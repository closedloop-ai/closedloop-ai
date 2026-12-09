import {
  type AgentComponentInvocationAnchorKind,
  AgentComponentInvocationAttributionStatus,
  AgentComponentInvocationEvidenceClass,
  type AgentComponentInvocationKind,
  AgentComponentInvocationRelationship,
} from "@repo/api/src/types/agent-component-invocation";
import type { DesktopPrisma } from "../src/main/database/prisma-client.js";

export type SeedComponentRow = {
  id: string;
  kind: string;
  externalId: string;
  key: string | null;
  name?: string | null;
  harness?: string | null;
  packId?: string | null;
  scope?: string | null;
  projectPath?: string | null;
  installPath?: string | null;
  /**
   * The LEGACY `source` column. Despite the name, NO desktop writer populates
   * it — the scanners all write `source_url` (see {@link SeedComponentRow.sourceUrl}).
   * It is bound rather than hardcoded NULL only so a test can seed the
   * legacy-shaped row that the honest chain's trailing `source` fallback exists
   * to keep honouring. Do not reach for it to mean "this component came from a
   * repo"; that is `sourceUrl`.
   */
  source?: string | null;
  /**
   * ISS-5009: the `source_url` column — the repository/remote the desktop
   * ACTUALLY records (`component-scanner.ts`'s plugin-row upserts). This is
   * the desktop twin of the cloud's `sourceUrl`, so it is the column a realistic
   * repo-provenance fixture must set.
   */
  sourceUrl?: string | null;
  description?: string | null;
  uninstalledAt?: string | null;
  contentHash?: string | null;
  content?: string | null;
};

export type SeedUsageRow = {
  sessionId: string;
  kind: string;
  key: string;
  invocations: number;
  lastInvokedAt?: string | null;
  firstInvokedAt?: string | null;
  harness?: string | null;
  versionHash?: string | null;
  agentComponentId?: string | null;
};

export async function insertComponent(
  prisma: DesktopPrisma,
  row: SeedComponentRow
): Promise<void> {
  await prisma.write((client) =>
    client.$executeRawUnsafe(
      `INSERT INTO agent_components
         (id, component_kind, external_id, component_key, name, harness,
          source, source_url, description, install_path, pack_id, scope,
          project_path, content_hash, content, first_seen_at, last_seen_at,
          uninstalled_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15,
               '2026-01-01T00:00:00.000Z', '2026-06-01T00:00:00.000Z', $16)`,
      row.id,
      row.kind,
      row.externalId,
      row.key,
      row.name ?? row.key,
      row.harness ?? "claude",
      row.source ?? null,
      row.sourceUrl ?? null,
      row.description ?? null,
      row.installPath ?? null,
      row.packId ?? null,
      row.scope ?? null,
      row.projectPath ?? null,
      row.contentHash ?? null,
      row.content ?? null,
      row.uninstalledAt ?? null
    )
  );
}

export async function insertUsage(
  prisma: DesktopPrisma,
  row: SeedUsageRow
): Promise<void> {
  const lastInvokedAt =
    row.lastInvokedAt === undefined
      ? "2026-06-01T00:00:00.000Z"
      : row.lastInvokedAt;
  const firstInvokedAt =
    row.firstInvokedAt === undefined ? lastInvokedAt : row.firstInvokedAt;
  await prisma.write((client) =>
    client.$executeRawUnsafe(
      `INSERT INTO agent_component_session_usage
         (session_id, component_kind, component_key, agent_component_id,
          invocations, error_count,
          harness, component_version_hash, first_invoked_at, last_invoked_at, started_day)
       VALUES ($1, $2, $3, $9, $4, 0, $5, $6, $7, $8, '2026-06-01')`,
      row.sessionId,
      row.kind,
      row.key,
      row.invocations,
      row.harness ?? null,
      row.versionHash ?? null,
      firstInvokedAt,
      lastInvokedAt,
      row.agentComponentId ?? null
    )
  );
}

export type InvocationSeed = {
  id: string;
  sessionId: string;
  componentKind: AgentComponentInvocationKind;
  componentKey: string;
  rawName?: string | null;
  normalizedName?: string | null;
  relationship?: AgentComponentInvocationRelationship;
  childSessionId?: string | null;
  invokedAt?: string | null;
  sequence?: number;
  anchorKind: AgentComponentInvocationAnchorKind;
  anchorValue: string;
  providerToolUseId?: string | null;
  status?: AgentComponentInvocationAttributionStatus;
  evidenceClass?: AgentComponentInvocationEvidenceClass;
  evidencePointer?: Record<string, unknown> | null;
  definitionHash?: string | null;
  normalizerContractVersion?: number | null;
  localComponentId?: string | null;
  localComponentVersionId?: string | null;
  gitBranch?: string | null;
  repositoryFullName?: string | null;
};

const INVOCATION_SEED_INSERT = `INSERT INTO agent_component_invocations
   (id, session_id, external_invocation_id, external_source_id,
    child_session_id, agent_id, parent_agent_id, component_kind,
    component_key, raw_name, normalized_name, relationship, invoked_at,
    sequence, anchor_kind, anchor_value, provider_tool_use_id,
    attribution_status, evidence_class, evidence_pointer,
    definition_hash, normalizer_contract_version, definition_content,
    local_component_id, local_component_version_id, git_branch,
    repository_full_name, created_at, updated_at)
 VALUES ($1, $2, $3, NULL, $4, NULL, NULL, $5, $6, $7, $8, $9,
         $10, $11, $12, $13, $14, $15, $16, $17, $18, $19, NULL,
         $20, $21, $22, $23, $24, $24)`;

function invocationSeedParams(
  row: InvocationSeed
): Array<string | number | null> {
  return [
    row.id,
    row.sessionId,
    row.id,
    row.childSessionId ?? null,
    row.componentKind,
    row.componentKey,
    row.rawName ?? null,
    row.normalizedName ?? null,
    row.relationship ?? AgentComponentInvocationRelationship.Direct,
    row.invokedAt ?? "2026-07-22T07:00:00.000Z",
    row.sequence ?? 0,
    row.anchorKind,
    row.anchorValue,
    row.providerToolUseId ?? null,
    row.status ?? AgentComponentInvocationAttributionStatus.Unresolved,
    row.evidenceClass ?? AgentComponentInvocationEvidenceClass.None,
    row.evidencePointer ? JSON.stringify(row.evidencePointer) : null,
    row.definitionHash ?? null,
    row.normalizerContractVersion ?? null,
    row.localComponentId ?? null,
    row.localComponentVersionId ?? null,
    row.gitBranch ?? null,
    row.repositoryFullName ?? null,
    "2026-07-22T13:00:00.000Z",
  ];
}

export async function insertInvocations(
  prisma: DesktopPrisma,
  rows: InvocationSeed[]
): Promise<void> {
  await prisma.write(async (client) => {
    for (const sessionId of new Set(rows.map((row) => row.sessionId))) {
      await client.$executeRawUnsafe(
        `INSERT OR IGNORE INTO sessions
           (id, name, status, started_at, updated_at, harness, billing_mode)
         VALUES ($1, $1, 'completed', $2, $2, 'claude', 'api')`,
        sessionId,
        "2026-07-22T00:00:00.000Z"
      );
    }
    for (const row of rows) {
      await client.$executeRawUnsafe(
        INVOCATION_SEED_INSERT,
        ...invocationSeedParams(row)
      );
    }
  });
}
