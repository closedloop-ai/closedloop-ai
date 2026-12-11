import type { SessionPR } from "@repo/api/src/types/agent-session";
import { normalizeRepoFullName } from "@repo/api/src/types/branch";
import {
  collectSessionPrEvidence,
  resolveSessionPrAdmissionIdentity,
  type SessionPrEvidence,
  SessionPrRelationType,
  type SyncedSessionPrRef,
  sessionPrIdentityKey,
  toSessionPrEvidenceRecords,
} from "@repo/api/src/types/session-artifact-link";
import type { SyncedAgentSession } from "../agent-sync/agent-session-sync-contract.js";
import { isLocalSessionAuthoredPrGateEnabled } from "./local-session-pr-gate.js";

export function resolveLocalSessionBranch(
  session: SyncedAgentSession
): string | null {
  return session.branch ?? null;
}

function resolvedBranchRepositoryFullName(
  session: SyncedAgentSession
): string | null {
  return session.attribution?.repositoryFullName ?? null;
}

function normalizedRepository(
  repositoryFullName: string | null | undefined
): string | null {
  const trimmed = repositoryFullName?.trim();
  return trimmed ? normalizeRepoFullName(trimmed) : null;
}

function isOrphanedCreatedPrWrite(
  ref: SyncedSessionPrRef,
  resolvedBranch: string | null,
  branchRepositoryFullName: string | null
): boolean {
  if (ref.relationType !== SessionPrRelationType.Created) {
    return false;
  }
  if (resolvedBranch === null) {
    return true;
  }
  const branchRepository = normalizedRepository(branchRepositoryFullName);
  return (
    branchRepository !== null &&
    normalizedRepository(ref.repositoryFullName) !== branchRepository
  );
}

export function localSessionPullRequests(
  session: SyncedAgentSession,
  authoredGateEnabled: boolean = isLocalSessionAuthoredPrGateEnabled()
): SessionPR[] {
  const prs = session.prs ?? [];
  const prRefs = session.prRefs ?? [];
  if (prRefs.length === 0) {
    return prs;
  }
  const evidence = authoredGateEnabled
    ? collectSessionPrEvidence(toSessionPrEvidenceRecords(prRefs))
    : null;
  const resolvedBranch = resolveLocalSessionBranch(session);
  const branchRepositoryFullName = resolvedBranchRepositoryFullName(session);

  const { keptRefs, suppressedPrNumbers } = partitionPrRefs(
    prRefs,
    resolvedBranch,
    branchRepositoryFullName,
    evidence !== null
  );

  const seenIdentities = new Set<string>();
  const legacyNumbers = new Set<string>();
  const merged: SessionPR[] = [];
  for (const pr of prs) {
    const normalizedNumber = String(pr.num).trim();
    if (
      suppressedPrNumbers.has(normalizedNumber) ||
      (evidence !== null && !isAdmittedLegacyPr(pr.num, session, evidence))
    ) {
      continue;
    }
    legacyNumbers.add(normalizedNumber);
    seenIdentities.add(sessionPrIdentityKey(null, normalizedNumber));
    merged.push(pr);
  }
  for (const ref of keptRefs) {
    const normalizedNumber = String(ref.prNumber).trim();
    if (legacyNumbers.has(normalizedNumber)) {
      continue;
    }
    const identity = sessionPrIdentityKey(ref.repositoryFullName, ref.prNumber);
    if (seenIdentities.has(identity)) {
      continue;
    }
    seenIdentities.add(identity);
    merged.push({
      num: ref.prNumber,
      title: `${ref.repositoryFullName}#${ref.prNumber}`,
      status: ref.relationType,
    });
  }
  return merged;
}

export function localSessionHasPr(
  session: SyncedAgentSession,
  authoredGateEnabled: boolean = isLocalSessionAuthoredPrGateEnabled()
): boolean {
  return localSessionPullRequests(session, authoredGateEnabled).length > 0;
}

function isAdmittedLegacyPr(
  prNumber: number | string,
  session: SyncedAgentSession,
  evidence: SessionPrEvidence
): boolean {
  return (
    resolveSessionPrAdmissionIdentity(
      {
        prNumber,
        repositoryFullName: session.attribution?.repositoryFullName ?? null,
      },
      evidence
    ) !== null
  );
}

function partitionPrRefs(
  prRefs: readonly SyncedSessionPrRef[],
  resolvedBranch: string | null,
  branchRepositoryFullName: string | null,
  authoredGateEnabled: boolean
): { keptRefs: SyncedSessionPrRef[]; suppressedPrNumbers: Set<string> } {
  const suppressedPrNumbers = new Set<string>();
  const keptRefs: SyncedSessionPrRef[] = [];
  for (const ref of prRefs) {
    if (
      isOrphanedCreatedPrWrite(ref, resolvedBranch, branchRepositoryFullName)
    ) {
      suppressedPrNumbers.add(String(ref.prNumber).trim());
      continue;
    }
    if (
      authoredGateEnabled &&
      ref.relationType !== SessionPrRelationType.Created
    ) {
      continue;
    }
    keptRefs.push(ref);
  }
  return { keptRefs, suppressedPrNumbers };
}
