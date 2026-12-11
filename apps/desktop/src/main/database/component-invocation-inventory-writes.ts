import {
  AgentComponentInvocationEvidenceClass,
  AgentComponentInvocationKind,
} from "@repo/api/src/types/agent-component-invocation";
import { sha256Hex } from "../packs/definition-variant-fold.js";
import { bindTranscriptEvidenceToRevisions } from "./component-invocation-revision-binding.js";
import type { RevisionFamily } from "./component-invocation-revision-rebind.js";
import {
  type AgentComponentInvocationCandidate,
  deterministicId,
} from "./component-invocation-row-writer.js";
import { repointSkillInvokedCommandCandidates } from "./component-invocation-skill-repoint.js";
import { recordOwedRevisionRebind } from "./component-revision-rebind-owed.js";
import type { Prisma } from "./generated/client.js";

export async function ensureInvocationComponents(
  tx: Prisma.TransactionClient,
  candidates: AgentComponentInvocationCandidate[],
  now: string,
  log?: (message: string) => void
): Promise<void> {
  const repointed = await repointSkillInvokedCommandCandidates(tx, candidates);
  if (repointed.length > 0 && log) {
    log(
      `ISS-5260: re-pointed ${repointed.length} slash invocation(s) onto their skill: ${repointed.join(", ")}`
    );
  }
  const seen = new Set<string>();
  for (const candidate of candidates) {
    if (!shouldEnsureInvocationComponent(candidate)) {
      continue;
    }
    const identity = `${candidate.componentKind}\u0000${candidate.componentKey}`;
    if (seen.has(identity)) {
      continue;
    }
    seen.add(identity);
    const componentId = deterministicId(
      `${candidate.componentKind}|${candidate.componentKey}`
    );
    await tx.$executeRawUnsafe(
      `INSERT INTO agent_components
         (id, component_kind, external_id, component_key, resolved_state,
          first_seen_at, last_seen_at)
       VALUES ($1, $2, $3, $3, 'unresolved', $4, $4)
       ON CONFLICT (component_kind, external_id) DO UPDATE SET
         component_key = COALESCE(agent_components.component_key, excluded.component_key),
         resolved_state = COALESCE(agent_components.resolved_state, 'unresolved'),
         last_seen_at = excluded.last_seen_at`,
      componentId,
      candidate.componentKind,
      candidate.componentKey,
      now
    );
  }
}

export async function ensureInvocationVersions(
  tx: Prisma.TransactionClient,
  candidates: AgentComponentInvocationCandidate[],
  now: string
): Promise<void> {
  const revised = new Map<string, RevisionFamily>();
  const seen = new Set<string>();
  for (const candidate of candidates) {
    const content = wholeFileDefinition(candidate);
    if (content === null) {
      continue;
    }
    const contentHash = sha256Hex(content);
    const versionId = deterministicId(
      `${candidate.componentKind}|${candidate.componentKey}||${contentHash}`
    );
    candidate.localComponentVersionId = versionId;
    if (seen.has(versionId)) {
      continue;
    }
    seen.add(versionId);
    if (
      await recordInvocationRevision(
        tx,
        candidate,
        versionId,
        contentHash,
        content,
        now
      )
    ) {
      revised.set(versionId, {
        componentKind: candidate.componentKind,
        componentKey: candidate.componentKey,
      });
    }
  }
  await bindTranscriptEvidenceToRevisions(tx, candidates);
  for (const family of revised.values()) {
    await recordOwedRevisionRebind(tx, family, now);
  }
}

function shouldEnsureInvocationComponent(
  candidate: AgentComponentInvocationCandidate
): boolean {
  if (candidate.componentKind !== AgentComponentInvocationKind.Subagent) {
    return true;
  }
  return (
    candidate.evidenceClass ===
      AgentComponentInvocationEvidenceClass.TranscriptSnapshot ||
    (candidate.definitionHash !== null &&
      candidate.normalizerContractVersion !== null)
  );
}

function wholeFileDefinition(
  candidate: AgentComponentInvocationCandidate
): string | null {
  if (
    candidate.evidenceClass ===
      AgentComponentInvocationEvidenceClass.TranscriptSnapshot ||
    !candidate.definitionHash
  ) {
    return null;
  }
  return candidate.definitionContent;
}

async function recordInvocationRevision(
  tx: Prisma.TransactionClient,
  candidate: AgentComponentInvocationCandidate,
  versionId: string,
  contentHash: string,
  content: string,
  now: string
): Promise<boolean> {
  const refreshed = await tx.$executeRawUnsafe(
    `UPDATE agent_component_versions SET last_seen_at = $1
      WHERE component_kind = $2 AND component_key = $3 AND source = ''
        AND content_hash = $4`,
    now,
    candidate.componentKind,
    candidate.componentKey,
    contentHash
  );
  if (refreshed > 0) {
    return false;
  }
  const inserted = await tx.$executeRawUnsafe(
    `INSERT INTO agent_component_versions
       (id, component_kind, component_key, source, content_hash, content,
        format, first_seen_at, last_seen_at)
     VALUES ($1, $2, $3, '', $4, $5, 'md', $6, $6)
     ON CONFLICT (component_kind, component_key, source, content_hash)
     DO NOTHING`,
    versionId,
    candidate.componentKind,
    candidate.componentKey,
    contentHash,
    content,
    now
  );
  return inserted > 0;
}
