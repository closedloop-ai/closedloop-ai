import {
  AgentComponentInvocationEvidenceClass,
  type AgentComponentInvocationKind,
} from "@repo/api/src/types/agent-component-invocation";
import { DATA_REVISION_IMPORT_PENDING } from "../collectors/engine/data-revision.js";
import { sha256Hex } from "../packs/definition-variant-fold.js";
import { relinkInvocationRows } from "./component-invocation-relink.js";
import {
  bindTranscriptEvidenceToRevisions,
  type RevisionBindingFields,
  type RevisionFamilyCache,
} from "./component-invocation-revision-binding.js";
import {
  deterministicId,
  type EvidencePointer,
} from "./component-invocation-row-writer.js";
import { parseEvidencePointer } from "./component-invocation-sync-item.js";
import { enqueueInvocationGeneration } from "./component-invocations.js";
import { rebuildAgentComponentSessionUsageFromInvocations } from "./component-session-usage-rollup.js";
import type { Prisma } from "./generated/client.js";
import type { DesktopPrisma } from "./prisma-client.js";
import { advanceSessionSyncWatermark } from "./session-sync-watermark.js";

export type RevisionFamily = { componentKind: string; componentKey: string };

type StoredBindingRow = {
  id: string;
  component_kind: AgentComponentInvocationKind;
  component_key: string;
  evidence_pointer: string | EvidencePointer | null;
  definition_hash: string | null;
  normalizer_contract_version: number | bigint | null;
  definition_content: string | null;
  local_component_version_id: string | null;
  attribution_status: string;
};

type StoredBinding = RevisionBindingFields & {
  id: string;
  prior: string;
};

const TWIN_SWEEP_CHUNK = 200;

export async function familySessionIds(
  reader: Pick<Prisma.TransactionClient, "$queryRawUnsafe">,
  families: readonly RevisionFamily[]
): Promise<string[]> {
  const sessionIds = new Set<string>();
  for (const family of families) {
    const rows = await reader.$queryRawUnsafe<{ session_id: string }[]>(
      `SELECT DISTINCT session_id FROM agent_component_invocations
        WHERE evidence_class = $1 AND component_kind = $2 AND component_key = $3`,
      AgentComponentInvocationEvidenceClass.TranscriptSnapshot,
      family.componentKind,
      family.componentKey
    );
    for (const row of rows) {
      sessionIds.add(row.session_id);
    }
  }
  return [...sessionIds];
}

export async function convergeLegacyRevisionBindings(
  prisma: DesktopPrisma,
  now: string,
  log: (message: string) => void
): Promise<{ reboundSessions: number; deletedTwins: number }> {
  const rows = await prisma.client.$queryRawUnsafe<{ session_id: string }[]>(
    `SELECT DISTINCT session_id FROM agent_component_invocations
      WHERE evidence_class = $1
        AND (definition_hash IS NOT NULL OR definition_content IS NOT NULL)
        AND (evidence_pointer IS NULL
             OR json_extract(evidence_pointer, '$.embeddedBodyHash') IS NULL)`,
    AgentComponentInvocationEvidenceClass.TranscriptSnapshot
  );
  const { rebound: reboundSessions } = await rebindSessions(
    prisma,
    rows.map((row) => row.session_id),
    now,
    log
  );
  const deletedTwins = await deleteFingerprintKeyedVersions(prisma);
  if (reboundSessions > 0 || deletedTwins > 0) {
    log(
      `ISS-14281: re-bound ${reboundSessions} session(s) and removed ${deletedTwins} fingerprint-keyed version row(s)`
    );
  }
  return { reboundSessions, deletedTwins };
}

export async function rebindSessions(
  prisma: DesktopPrisma,
  sessionIds: readonly string[],
  now: string,
  log: (message: string) => void
): Promise<{ rebound: number; failed: number }> {
  let rebound = 0;
  let failed = 0;
  for (const sessionId of sessionIds) {
    try {
      const moved = await prisma.write((client) =>
        client.$transaction((tx) =>
          rebindSessionTranscriptInvocations(tx, sessionId, now)
        )
      );
      if (moved) {
        rebound += 1;
      }
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      log(`ISS-14281: revision re-bind failed for ${sessionId}: ${message}`);
      failed += 1;
    }
  }
  return { rebound, failed };
}

export async function rebindSessionTranscriptInvocations(
  tx: Prisma.TransactionClient,
  sessionId: string,
  now: string,
  cache: RevisionFamilyCache = new Map()
): Promise<boolean> {
  const sessions = await tx.$queryRawUnsafe<
    { data_revision: number | bigint | null }[]
  >("SELECT data_revision FROM sessions WHERE id = $1", sessionId);
  const revision = sessions[0]?.data_revision;
  if (
    sessions.length === 0 ||
    Number(revision) === DATA_REVISION_IMPORT_PENDING
  ) {
    return false;
  }
  const rows = await tx.$queryRawUnsafe<StoredBindingRow[]>(
    `SELECT id, component_kind, component_key, evidence_pointer,
            definition_hash, normalizer_contract_version, definition_content,
            local_component_version_id, attribution_status
       FROM agent_component_invocations
      WHERE session_id = $1 AND evidence_class = $2`,
    sessionId,
    AgentComponentInvocationEvidenceClass.TranscriptSnapshot
  );
  const bindings = rows.map(toStoredBinding);
  await bindTranscriptEvidenceToRevisions(tx, bindings, cache);
  const moved = bindings.filter(
    (binding) => bindingSignature(binding) !== binding.prior
  );
  if (moved.length === 0) {
    return false;
  }
  for (const binding of moved) {
    await tx.$executeRawUnsafe(
      `UPDATE agent_component_invocations
          SET evidence_pointer = $1, definition_hash = $2,
              normalizer_contract_version = $3, definition_content = $4,
              local_component_version_id = $5, attribution_status = $6,
              updated_at = $7
        WHERE id = $8`,
      binding.evidencePointer ? JSON.stringify(binding.evidencePointer) : null,
      binding.definitionHash,
      binding.normalizerContractVersion,
      binding.definitionContent,
      binding.localComponentVersionId,
      binding.attributionStatus,
      now,
      binding.id
    );
  }
  await relinkInvocationRows(tx, [sessionId]);
  await rebuildAgentComponentSessionUsageFromInvocations(tx, [sessionId]);
  await advanceSessionSyncWatermark(tx, sessionId, now);
  await enqueueInvocationGeneration(tx, sessionId, now);
  return true;
}

function toStoredBinding(row: StoredBindingRow): StoredBinding {
  const binding: StoredBinding = {
    id: row.id,
    prior: "",
    componentKind: row.component_kind,
    componentKey: row.component_key,
    evidenceClass: AgentComponentInvocationEvidenceClass.TranscriptSnapshot,
    evidencePointer: parseEvidencePointer(row.evidence_pointer),
    definitionHash: row.definition_hash,
    normalizerContractVersion:
      row.normalizer_contract_version === null
        ? null
        : Number(row.normalizer_contract_version),
    definitionContent: row.definition_content,
    localComponentVersionId: row.local_component_version_id,
    attributionStatus: row.attribution_status,
  };
  binding.prior = bindingSignature(binding);
  return binding;
}

function bindingSignature(binding: RevisionBindingFields): string {
  return JSON.stringify([
    binding.evidencePointer?.embeddedBodyHash ?? null,
    binding.definitionHash,
    binding.normalizerContractVersion,
    binding.definitionContent,
    binding.localComponentVersionId,
  ]);
}

async function deleteFingerprintKeyedVersions(
  prisma: DesktopPrisma
): Promise<number> {
  let deleted = 0;
  let after = "";
  for (;;) {
    const chunk = await prisma.read((reader) =>
      reader.$queryRawUnsafe<VersionRow[]>(
        `SELECT id, component_kind, component_key, content_hash, content,
                format, first_seen_at, last_seen_at
           FROM agent_component_versions
          WHERE id > $1 ORDER BY id LIMIT $2`,
        after,
        TWIN_SWEEP_CHUNK
      )
    );
    if (chunk.length === 0) {
      return deleted;
    }
    after = chunk.at(-1)?.id ?? after;
    for (const twin of chunk) {
      if (
        twin.content !== null &&
        sha256Hex(twin.content) !== twin.content_hash
      ) {
        deleted += await prisma.write((client) =>
          client.$transaction((tx) => replaceTwin(tx, twin, twin.content ?? ""))
        );
      }
    }
  }
}

type VersionRow = {
  id: string;
  component_kind: string;
  component_key: string;
  content_hash: string;
  content: string | null;
  format: string | null;
  first_seen_at: string | null;
  last_seen_at: string | null;
};

async function replaceTwin(
  tx: Prisma.TransactionClient,
  twin: VersionRow,
  content: string
): Promise<number> {
  const linked = await tx.$queryRawUnsafe<{ id: string }[]>(
    `SELECT id FROM agent_component_invocations
      WHERE local_component_version_id = $1 AND evidence_class <> $2 LIMIT 1`,
    twin.id,
    AgentComponentInvocationEvidenceClass.TranscriptSnapshot
  );
  if (linked.length > 0) {
    const contentHash = sha256Hex(content);
    await tx.$executeRawUnsafe(
      `INSERT INTO agent_component_versions
         (id, component_kind, component_key, source, content_hash, content,
          format, first_seen_at, last_seen_at)
       VALUES ($1, $2, $3, '', $4, $5, $6, $7, $8)
       ON CONFLICT (component_kind, component_key, source, content_hash)
       DO NOTHING`,
      deterministicId(
        `${twin.component_kind}|${twin.component_key}||${contentHash}`
      ),
      twin.component_kind,
      twin.component_key,
      contentHash,
      content,
      twin.format,
      twin.first_seen_at,
      twin.last_seen_at
    );
    await tx.$executeRawUnsafe(
      `UPDATE agent_component_invocations
          SET local_component_version_id = (
                SELECT id FROM agent_component_versions
                 WHERE component_kind = $2 AND component_key = $3
                   AND source = '' AND content_hash = $4)
        WHERE local_component_version_id = $1 AND evidence_class <> $5`,
      twin.id,
      twin.component_kind,
      twin.component_key,
      contentHash,
      AgentComponentInvocationEvidenceClass.TranscriptSnapshot
    );
  }
  return await tx.$executeRawUnsafe(
    "DELETE FROM agent_component_versions WHERE id = $1",
    twin.id
  );
}
