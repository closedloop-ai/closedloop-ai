import { AgentComponentInvocationEvidenceClass } from "@repo/api/src/types/agent-component-invocation";
import { stampOtelInvocationAttribution } from "../otel/claude-code-otel-invocation-attribution.js";
import { enqueueInvocationGeneration } from "./component-invocations.js";
import type { Prisma } from "./generated/client.js";

type StoredAttributionRow = {
  id: string;
  component_kind: string;
  raw_name: string | null;
  normalized_name: string | null;
  evidence_class: string;
  attribution_source: string | null;
};

type RefreshCandidate = {
  id: string;
  componentKind: string;
  rawName: string | null;
  normalizedName: string | null;
  evidenceClass: AgentComponentInvocationEvidenceClass;
  attributionSource: string | null;
  priorEvidenceClass: string;
  priorAttributionSource: string | null;
};

export async function refreshOtelInvocationAttribution(
  tx: Prisma.TransactionClient,
  sessionId: string,
  now: string,
  log: (message: string) => void
): Promise<boolean> {
  const rows = await tx.$queryRawUnsafe<StoredAttributionRow[]>(
    `SELECT id, component_kind, raw_name, normalized_name, evidence_class,
            attribution_source
       FROM agent_component_invocations
      WHERE session_id = $1`,
    sessionId
  );
  if (rows.length === 0) {
    return false;
  }
  const candidates = refreshCandidates(rows, sessionId, log);
  if (candidates.length === 0) {
    return false;
  }
  await stampOtelInvocationAttribution(tx, sessionId, candidates, log);
  const moved = candidates.filter(
    (candidate) =>
      candidate.attributionSource !== candidate.priorAttributionSource ||
      candidate.evidenceClass !== candidate.priorEvidenceClass
  );
  if (moved.length === 0) {
    return false;
  }
  for (const candidate of moved) {
    await tx.$executeRawUnsafe(
      `UPDATE agent_component_invocations
          SET attribution_source = $1, evidence_class = $2, updated_at = $3
        WHERE id = $4`,
      candidate.attributionSource,
      candidate.evidenceClass,
      now,
      candidate.id
    );
  }
  await enqueueInvocationGeneration(tx, sessionId, now);
  return true;
}

function refreshCandidates(
  rows: readonly StoredAttributionRow[],
  sessionId: string,
  log: (message: string) => void
): RefreshCandidate[] {
  const candidates: RefreshCandidate[] = [];
  for (const row of rows) {
    const evidenceClass = Object.values(
      AgentComponentInvocationEvidenceClass
    ).find((member) => member === row.evidence_class);
    if (evidenceClass === undefined) {
      log(
        `otel_invocation_attribution ${sessionId}: invocation ${row.id} holds an unreadable evidence_class ${row.evidence_class}; excluded from the attribution refresh`
      );
      continue;
    }
    candidates.push({
      id: row.id,
      componentKind: row.component_kind,
      rawName: row.raw_name,
      normalizedName: row.normalized_name,
      evidenceClass,
      attributionSource: row.attribution_source,
      priorEvidenceClass: row.evidence_class,
      priorAttributionSource: row.attribution_source,
    });
  }
  return candidates;
}
