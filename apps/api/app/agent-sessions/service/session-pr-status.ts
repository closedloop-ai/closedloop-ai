import type { SessionPR } from "@repo/api/src/types/agent-session";
import { normalizeRepoFullName } from "@repo/api/src/types/branch";
import { hasObservedPullRequestLifecycle } from "@repo/api/src/types/pull-request-lifecycle-observation";
import {
  collectSessionPrEvidence,
  commandDerivedSessionPrRefsFromMetadata,
  deriveSessionPrPurposeFromRelationTypes,
  isProseDerivedSessionPrLink,
  parseSessionPrLinkMetadata,
  resolveSessionPrAdmissionIdentity,
  type SessionPrEvidence,
  SessionPrEvidenceKind,
  type SessionPrEvidenceRecord,
  SessionPrPurpose,
  sessionPrIdentityKey,
} from "@repo/api/src/types/session-artifact-link";
import {
  SessionPrLifecycleStatus,
  sessionPrWithLifecycle,
} from "@repo/lib/session-trace/derivation";
import { branchCandidatePullRequests } from "@/app/branches/branch-canonical-pull-request";
import { sessionPrSchema } from "@/lib/desktop-agent-sessions-schema";
import {
  buildSessionPrAdmissionIndex,
  isSessionLinkedPopulationLink,
  type SessionPrBranchAdmission,
  sessionLinkedBranches,
} from "@/lib/session-pr-links";
import { parseJsonArray } from "./coercion";
import type { AgentSessionListRecord } from "./records";

export type SourceLinkRecord = NonNullable<
  AgentSessionListRecord["artifact"]["sourceLinks"]
>[number];

export const sessionPullRequestIdentityKey = sessionPrIdentityKey;

function resolveTrustedPrDetail(
  link: SourceLinkRecord,
  repositoryFullName: string,
  prNumber: number
):
  | NonNullable<
      SourceLinkRecord["target"]["branch"]
    >["currentPullRequestDetail"]
  | null {
  const detail = link.target?.branch?.currentPullRequestDetail ?? null;
  if (!detail?.isCurrent || detail.lastVerifiedAt == null) {
    return null;
  }
  const branchRepoRaw =
    link.target?.branch?.repository?.fullName ?? repositoryFullName;
  const detailRepoRaw =
    detail.repository?.fullName ?? detail.repositoryFullName;
  if (
    !detailRepoRaw ||
    normalizeRepoFullName(detailRepoRaw) !==
      normalizeRepoFullName(branchRepoRaw) ||
    detail.number !== prNumber
  ) {
    return null;
  }
  return detail;
}

export function resolveAuthoredPrLinkIdentity(
  link: SourceLinkRecord
): { repositoryFullName: string; prNumber: number } | null {
  return resolveAuthoredPrLinkIdentities(link)[0] ?? null;
}

export function resolveAuthoredPrLinkIdentities(
  link: SourceLinkRecord
): { repositoryFullName: string; prNumber: number }[] {
  const metadata = parseSessionPrLinkMetadata(link.metadata);
  return commandDerivedSessionPrRefsFromMetadata(link.metadata).flatMap(
    (ref) =>
      deriveSessionPrPurposeFromRelationTypes(
        ref.relationTypes,
        metadata?.confidence
      ) === SessionPrPurpose.Authored
        ? [
            {
              repositoryFullName: ref.repositoryFullName,
              prNumber: ref.prNumber,
            },
          ]
        : []
  );
}

type SessionPrAccumulator = {
  byIdentity: Map<string, SessionPR>;
  verifiedMergedIdentities: Set<string>;
};

function settleResolvedPr(
  acc: SessionPrAccumulator,
  identityKey: string,
  legacyIdentityKey: string,
  pr: SessionPR,
  verifiedMerged: boolean
): void {
  acc.byIdentity.delete(legacyIdentityKey);
  acc.verifiedMergedIdentities.delete(legacyIdentityKey);
  acc.byIdentity.set(identityKey, pr);
  if (verifiedMerged && pr.status === SessionPrLifecycleStatus.Merged) {
    acc.verifiedMergedIdentities.add(identityKey);
  } else {
    acc.verifiedMergedIdentities.delete(identityKey);
  }
}

function applyAuthoredPrLink(
  acc: SessionPrAccumulator,
  link: SourceLinkRecord
): void {
  for (const {
    repositoryFullName,
    prNumber,
  } of resolveAuthoredPrLinkIdentities(link)) {
    const trustedDetail = resolveTrustedPrDetail(
      link,
      repositoryFullName,
      prNumber
    );
    const identityKey = sessionPullRequestIdentityKey(
      repositoryFullName,
      prNumber
    );
    const legacyIdentityKey = sessionPullRequestIdentityKey(null, prNumber);
    const existingPr =
      acc.byIdentity.get(identityKey) ?? acc.byIdentity.get(legacyIdentityKey);
    const pr = sessionPrWithLifecycle({
      num: prNumber,
      title: trustedDetail?.title ?? existingPr?.title ?? null,
      status: trustedDetail
        ? null
        : sanitizeUnverifiedSessionPrStatus(existingPr?.status),
      prState: trustedDetail?.prState ?? null,
      closedAt: trustedDetail?.closedAt ?? null,
      mergedAt: trustedDetail?.mergedAt ?? null,
    });
    settleResolvedPr(
      acc,
      identityKey,
      legacyIdentityKey,
      pr,
      Boolean(trustedDetail)
    );
  }
}

type VerifiedPrDetail = {
  repositoryFullName: string;
  prNumber: number;
  title: string | null;
  prState: string | null;
  closedAt: Date | null;
  mergedAt: Date | null;
  matchesLinkDeclaredPr: boolean;
};

function sessionPrLinkDeclaredIdentities(
  link: SourceLinkRecord
): { repositoryFullName: string; prNumber: number }[] {
  return commandDerivedSessionPrRefsFromMetadata(link.metadata).map((ref) => ({
    repositoryFullName: ref.repositoryFullName,
    prNumber: ref.prNumber,
  }));
}

function collectVerifiedPrDetailsFromLink(
  link: SourceLinkRecord
): VerifiedPrDetail[] {
  const branch = link.target?.branch;
  if (!branch) {
    return [];
  }
  const candidates = branchCandidatePullRequests(
    branch,
    link.target?.pullRequestDetails
  );
  const branchRepoRaw = branch.repository?.fullName ?? null;
  const declared = sessionPrLinkDeclaredIdentities(link);
  const resolved: VerifiedPrDetail[] = [];
  for (const detail of candidates) {
    if (
      !detail ||
      detail.lastVerifiedAt == null ||
      detail.number == null ||
      !hasObservedPullRequestLifecycle(detail)
    ) {
      continue;
    }
    const repositoryFullName =
      detail.repository?.fullName ?? detail.repositoryFullName ?? branchRepoRaw;
    if (!repositoryFullName) {
      continue;
    }
    resolved.push({
      repositoryFullName,
      prNumber: detail.number,
      title: detail.title ?? null,
      prState: detail.prState ?? null,
      closedAt: detail.closedAt ?? null,
      mergedAt: detail.mergedAt ?? null,
      matchesLinkDeclaredPr: declared.some(
        (identity) =>
          identity.prNumber === detail.number &&
          normalizeRepoFullName(identity.repositoryFullName) ===
            normalizeRepoFullName(repositoryFullName)
      ),
    });
  }
  return resolved;
}

function applyVerifiedPrDetails(
  acc: SessionPrAccumulator,
  details: readonly VerifiedPrDetail[]
): void {
  const seen = new Set<string>();
  for (const detail of details) {
    const identityKey = sessionPullRequestIdentityKey(
      detail.repositoryFullName,
      detail.prNumber
    );
    if (seen.has(identityKey)) {
      continue;
    }
    const legacyIdentityKey = detail.matchesLinkDeclaredPr
      ? sessionPullRequestIdentityKey(null, detail.prNumber)
      : identityKey;
    const existingPr =
      acc.byIdentity.get(identityKey) ?? acc.byIdentity.get(legacyIdentityKey);
    if (!existingPr) {
      continue;
    }
    seen.add(identityKey);
    const pr = sessionPrWithLifecycle({
      num: detail.prNumber,
      title: detail.title ?? existingPr.title ?? null,
      status: null,
      prState: detail.prState,
      closedAt: detail.closedAt,
      mergedAt: detail.mergedAt,
    });
    settleResolvedPr(acc, identityKey, legacyIdentityKey, pr, true);
  }
}

type SessionPrLinkEvidence = SessionPrEvidence;

function collectBranchReachablePrEvidence(
  link: SourceLinkRecord
): SessionPrEvidenceRecord[] {
  const branch = link.target?.branch;
  if (!branch) {
    return [];
  }
  const branchRepoRaw = branch.repository?.fullName ?? null;
  const records: SessionPrEvidenceRecord[] = [];
  const candidates = branchCandidatePullRequests(
    branch,
    link.target?.pullRequestDetails
  );
  for (const detail of candidates) {
    if (!detail || detail.number == null) {
      continue;
    }
    records.push({
      kind: SessionPrEvidenceKind.Adjudicated,
      prNumber: detail.number,
      repositoryFullName:
        detail.repository?.fullName ??
        detail.repositoryFullName ??
        branchRepoRaw,
    });
  }
  return records;
}

function collectSessionPrLinkEvidence(
  links: readonly SourceLinkRecord[]
): SessionPrLinkEvidence {
  const records: SessionPrEvidenceRecord[] = [];
  for (const link of links) {
    for (const declared of sessionPrLinkDeclaredIdentities(link)) {
      records.push({
        kind: SessionPrEvidenceKind.Adjudicated,
        prNumber: declared.prNumber,
        repositoryFullName: declared.repositoryFullName,
      });
    }
    records.push(...collectBranchReachablePrEvidence(link));
    for (const authored of resolveAuthoredPrLinkIdentities(link)) {
      records.push({
        kind: SessionPrEvidenceKind.Authored,
        prNumber: authored.prNumber,
        repositoryFullName: authored.repositoryFullName,
      });
    }
  }
  return collectSessionPrEvidence(records);
}

function resolveLegacyBlobAdmissionIdentity(
  pr: SessionPR,
  repositoryFullName: string | null | undefined,
  evidence: SessionPrLinkEvidence
): string | null {
  return resolveSessionPrAdmissionIdentity(
    { prNumber: pr.num, repositoryFullName },
    evidence
  );
}

export function toSessionPullRequestProjection(
  record: AgentSessionListRecord
): {
  prs: SessionPR[];
  verifiedMergedCount: number;
} {
  const legacyPrs = parseJsonArray<SessionPR>(
    record.pullRequests,
    sessionPrSchema
  );
  const acc: SessionPrAccumulator = {
    byIdentity: new Map<string, SessionPR>(),
    verifiedMergedIdentities: new Set<string>(),
  };
  const links = (record.artifact.sourceLinks ?? []).filter(
    (link) => !isProseDerivedSessionPrLink(link.metadata)
  );
  const linkEvidence = collectSessionPrLinkEvidence(links);
  for (const pr of legacyPrs) {
    const admittedIdentity = resolveLegacyBlobAdmissionIdentity(
      pr,
      record.repositoryFullName,
      linkEvidence
    );
    if (admittedIdentity === null) {
      continue;
    }
    acc.byIdentity.set(admittedIdentity, toUnverifiedSessionPullRequest(pr));
  }
  for (const link of links) {
    applyAuthoredPrLink(acc, link);
  }
  const verifiedDetails = links.flatMap(collectVerifiedPrDetailsFromLink);
  applyVerifiedPrDetails(acc, verifiedDetails);
  return {
    prs: [...acc.byIdentity.values()],
    verifiedMergedCount: [...acc.verifiedMergedIdentities].filter((identity) =>
      acc.byIdentity.has(identity)
    ).length,
  };
}

function toUnverifiedSessionPullRequest(pr: SessionPR): SessionPR {
  return {
    ...pr,
    status: sanitizeUnverifiedSessionPrStatus(pr.status),
  };
}

function sanitizeUnverifiedSessionPrStatus(
  status: string | null | undefined
): SessionPR["status"] {
  if (status?.trim().toLowerCase() === SessionPrLifecycleStatus.Merged) {
    return SessionPrLifecycleStatus.Unknown;
  }
  return sessionPrWithLifecycle({
    num: 0,
    title: null,
    status: status ?? null,
    prState: null,
    closedAt: null,
    mergedAt: null,
  }).status;
}

type BranchOwnedPrDetail = NonNullable<
  SourceLinkRecord["target"]["pullRequestDetails"]
>[number];

export type SessionLinkedBranchPr = {
  repositoryFullName: string;
  prNumber: number;
  detail: BranchOwnedPrDetail;
};

export function sessionLinkedBranchPrs(
  links: readonly SourceLinkRecord[]
): SessionLinkedBranchPr[] {
  const populationLinks = links.filter(admitsAuthoredPopulation);
  const detailsByBranchId = new Map<string, readonly BranchOwnedPrDetail[]>();
  const repoByBranchId = new Map<string, string | null>();
  for (const link of populationLinks) {
    if (link.target?.branch && link.target.id) {
      detailsByBranchId.set(
        link.target.id,
        link.target.pullRequestDetails ?? []
      );
      repoByBranchId.set(
        link.target.id,
        link.target.branch.repository?.fullName ?? null
      );
    }
  }
  const admissionByBranchId = buildSessionPrAdmissionIndex(
    populationLinks.flatMap((link) =>
      detailsByBranchId.has(link.target.id)
        ? [
            {
              targetId: link.target.id,
              metadata: link.metadata,
              branchParticipation: link.branchParticipation,
            },
          ]
        : []
    ),
    new Map(
      [...detailsByBranchId].map(([branchId, details]) => [
        branchId,
        details.length,
      ])
    )
  );
  restrictExactAdmissionToAuthoredRefs(admissionByBranchId, populationLinks);
  const admitted: SessionLinkedBranchPr[] = [];
  for (const [branchId, details] of detailsByBranchId) {
    for (const detail of details) {
      const repositoryFullName =
        detail.repository?.fullName ??
        detail.repositoryFullName ??
        repoByBranchId.get(branchId) ??
        null;
      if (detail.number == null || repositoryFullName === null) {
        continue;
      }
      const linked = sessionLinkedBranches(
        {
          ...detail,
          branchArtifact: {
            id: branchId,
            _count: { pullRequestDetails: details.length },
          },
        },
        admissionByBranchId
      );
      if (linked.length > 0) {
        admitted.push({ repositoryFullName, prNumber: detail.number, detail });
      }
    }
  }
  return admitted;
}

function admitsAuthoredPopulation(link: SourceLinkRecord): boolean {
  if (!isSessionLinkedPopulationLink(link.metadata)) {
    return false;
  }
  return (
    commandDerivedSessionPrRefsFromMetadata(link.metadata).length === 0 ||
    resolveAuthoredPrLinkIdentities(link).length > 0
  );
}

function restrictExactAdmissionToAuthoredRefs(
  admissionByBranchId: ReadonlyMap<string, SessionPrBranchAdmission>,
  links: readonly SourceLinkRecord[]
): void {
  const authoredIdentities = new Set(
    links.flatMap((link) =>
      resolveAuthoredPrLinkIdentities(link).map((ref) =>
        sessionPrIdentityKey(ref.repositoryFullName, ref.prNumber)
      )
    )
  );
  for (const admission of admissionByBranchId.values()) {
    for (const identity of admission.exactIdentities) {
      if (!authoredIdentities.has(identity)) {
        admission.exactIdentities.delete(identity);
      }
    }
  }
}
