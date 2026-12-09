import { normalizeRepoFullName } from "@repo/api/src/types/branch";
import {
  CommitProvenanceSource,
  isAuthoritativeCommitSource,
} from "@repo/api/src/types/commit";
import {
  type CommitDetail,
  type TransactionClient,
  withDb,
} from "@repo/database";
import { bindParameterChunkSize } from "@/app/agent-sessions/service/write-chunking";
import type { BranchOwnerAssignment } from "@/app/branches/branch-owner-seed/branch-owner-seed";
import { seedBranchOwners } from "@/app/branches/branch-owner-seed/branch-owner-seed";
import { getPrismaErrorCode } from "@/lib/db-utils";
import { dispatchInferredOwnershipNotifications } from "@/lib/ownership-notifications";
import {
  type CommitUpdateData,
  updateCommitBatch,
} from "./commit-batch-updates";

type CommitTx = TransactionClient;

export type ReconcileCommitInput = {
  organizationId: string;
  repositoryFullName: string;

  sha: string;

  branchArtifactId: string;
  source: CommitProvenanceSource;
  message?: string | null;
  committedAt?: Date | null;
  authoredAt?: Date | null;
  authorName?: string | null;
  authorEmail?: string | null;
  authorLogin?: string | null;
  linesAdded?: number | null;
  linesRemoved?: number | null;
  filesChanged?: number | null;
  isMerge?: boolean | null;
  mergeCommitSha?: string | null;
};

export type WebhookCommitInput = Omit<
  ReconcileCommitInput,
  "organizationId" | "repositoryFullName" | "branchArtifactId" | "source"
>;

export type RecordWebhookCommitsInput = {
  organizationId: string;
  repositoryFullName: string;
  branchArtifactId: string;
  commits: readonly WebhookCommitInput[];
};

function pickField<T>(
  existing: T | null,
  incoming: T | null | undefined,
  authoritative: boolean
): T | null {
  if (incoming === undefined || incoming === null) {
    return existing ?? null;
  }
  if (authoritative) {
    return incoming;
  }
  return existing ?? incoming;
}

function pickIsMerge(
  existing: boolean,
  incoming: boolean | null | undefined,
  authoritative: boolean
): boolean {
  if (incoming === undefined || incoming === null || !authoritative) {
    return existing;
  }
  return incoming;
}

function pickSource(
  existing: string,
  incoming: CommitProvenanceSource
): string {
  if (
    isAuthoritativeCommitSource(existing) &&
    !isAuthoritativeCommitSource(incoming)
  ) {
    return existing;
  }
  return incoming;
}

export function reconcileCommitOnTx(
  tx: CommitTx,
  input: ReconcileCommitInput
): Promise<string[]> {
  return reconcileCommitsOnTx(tx, [input]);
}

/**
 * Reconcile MANY commit observations onto their identity keys (ISS-8145).
 *
 * The desktop sync lane calls this once per session instead of awaiting
 * `reconcileCommitOnTx` per ref. That loop was one read plus one write per
 * commit, serialized inside the session's write transaction and bounded only by
 * what the client sends — not by any server guarantee — so its round-trip count
 * was the producer's to choose. ISS-4445 and
 * ISS-4440 batched this lane's READS; this is the other half.
 *
 * Round trips are now: one prefix read per (org, repo) scope, one `createMany`
 * for everything absent, and a bounded UPDATE FROM VALUES for changed rows. The last part is what makes a re-sync cheap — reconciling is
 * idempotent, so the steady state issues the read and nothing else, where it
 * previously issued 2N statements to write nothing.
 *
 * Semantics are unchanged and deliberately so: git-style prefix identity,
 * expansion to the fuller sha, field-level provenance, and `branchArtifactId`
 * set once. Observations in the SAME call that are prefix-compatible are folded
 * first, so two spellings of one commit still produce one row, exactly as the
 * serial loop produced when the second call read back the first's insert.
 *
 * Returns the distinct Branch ids the reconciled rows live on. A stored row
 * keeps the Branch it was first filed under, so that can be another Branch
 * than the observation names.
 */
export async function reconcileCommitsOnTx(
  tx: CommitTx,
  inputs: readonly ReconcileCommitInput[]
): Promise<string[]> {
  if (inputs.length === 0) {
    return [];
  }
  const branchArtifactIds = new Set<string>();
  const scopes = foldCommitObservations(inputs);
  const creates: CommitCreateData[] = [];
  const updates: {
    id: string;
    organizationId: string;
    data: CommitUpdateData;
  }[] = [];
  for (const [, scope] of scopes) {
    const existingRows = await loadExistingCommits(tx, scope);

    const claimedRowIds = new Set<string>();
    for (const observation of scope.observations) {
      const existing = selectPrefixMatch(existingRows, observation.sha);
      if (existing === null || claimedRowIds.has(existing.id)) {
        creates.push(buildCommitCreateData(observation));
        branchArtifactIds.add(observation.branchArtifactId);
        continue;
      }
      claimedRowIds.add(existing.id);
      branchArtifactIds.add(existing.branchArtifactId);
      const data = buildCommitUpdateData(existing, observation);

      if (data !== null) {
        updates.push({
          id: existing.id,
          organizationId: scope.organizationId,
          data,
        });
      }
    }
  }
  if (creates.length > 0) {
    // call. `creates` is as wide as the producer's ref set, which nothing on
    // the server bounds, so at

    for (let index = 0; index < creates.length; index += COMMIT_CREATE_CHUNK) {
      await tx.commitDetail.createMany({
        data: creates.slice(index, index + COMMIT_CREATE_CHUNK),
      });
    }
  }
  await updateCommitBatch(tx, updates);
  return [...branchArtifactIds];
}

async function recordWebhookCommits(
  input: RecordWebhookCommitsInput
): Promise<{ written: number }> {
  if (input.commits.length === 0) {
    return { written: 0 };
  }
  const run = async (): Promise<{ written: number }> => {
    const assigned: BranchOwnerAssignment[] = [];
    const result = await withDb.tx(async (tx) => {
      const branchArtifactIds = new Set<string>();
      for (const commit of input.commits) {
        const filedUnder = await reconcileCommitOnTx(tx, {
          organizationId: input.organizationId,
          repositoryFullName: input.repositoryFullName,
          branchArtifactId: input.branchArtifactId,
          source: CommitProvenanceSource.PushWebhook,
          ...commit,
        });
        for (const branchArtifactId of filedUnder) {
          branchArtifactIds.add(branchArtifactId);
        }
      }

      await seedBranchOwners(
        tx,
        input.organizationId,
        [...branchArtifactIds],
        (rows) => assigned.push(...rows)
      );
      return { written: input.commits.length };
    });
    dispatchInferredOwnershipNotifications(input.organizationId, assigned);
    return result;
  };
  try {
    return await run();
  } catch (error) {
    if (getPrismaErrorCode(error) !== "P2002") {
      throw error;
    }
    return run();
  }
}

export const commitService = {
  recordWebhookCommits,
};

type CommitCreateData = {
  organizationId: string;
  repositoryFullName: string;
  sha: string;
  branchArtifactId: string;
  source: string;
  message: string | null;
  committedAt: Date | null;
  authoredAt: Date | null;
  authorName: string | null;
  authorEmail: string | null;
  authorLogin: string | null;
  linesAdded: number | null;
  linesRemoved: number | null;
  filesChanged: number | null;
  isMerge: boolean;
  mergeCommitSha: string | null;
};

type CommitObservation = ReconcileCommitInput & { sha: string };

type CommitScope = {
  organizationId: string;
  repositoryFullName: string;
  observations: CommitObservation[];
};

const COMMIT_SHA_PREFIX_LENGTH = 7;

export const COMMIT_PREFIX_QUERY_CHUNK = 100;

function foldCommitObservations(
  inputs: readonly ReconcileCommitInput[]
): Map<string, CommitScope> {
  const scopes = new Map<string, CommitScope>();
  for (const input of inputs) {
    const repositoryFullName = normalizeRepoFullName(input.repositoryFullName);
    const observation: CommitObservation = {
      ...input,
      repositoryFullName,
      sha: input.sha.toLowerCase(),
    };
    const key = `${input.organizationId}\u0000${repositoryFullName}`;
    const scope = scopes.get(key);
    if (!scope) {
      scopes.set(key, {
        organizationId: input.organizationId,
        repositoryFullName,
        observations: [observation],
      });
      continue;
    }
    const sibling = scope.observations.findIndex((candidate) =>
      isShaPrefixCompatible(candidate.sha, observation.sha)
    );
    if (sibling === -1) {
      scope.observations.push(observation);
      continue;
    }
    scope.observations[sibling] = mergeCommitObservations(
      scope.observations[sibling],
      observation
    );
  }
  return scopes;
}

function isShaPrefixCompatible(left: string, right: string): boolean {
  return left.startsWith(right) || right.startsWith(left);
}

function mergeCommitObservations(
  base: CommitObservation,
  incoming: CommitObservation
): CommitObservation {
  const authoritative = isAuthoritativeCommitSource(incoming.source);
  return {
    ...base,
    sha: incoming.sha.length > base.sha.length ? incoming.sha : base.sha,
    message: pickField(base.message ?? null, incoming.message, authoritative),
    committedAt: pickField(
      base.committedAt ?? null,
      incoming.committedAt,
      authoritative
    ),
    authoredAt: pickField(
      base.authoredAt ?? null,
      incoming.authoredAt,
      authoritative
    ),
    authorName: pickField(
      base.authorName ?? null,
      incoming.authorName,
      authoritative
    ),
    authorEmail: pickField(
      base.authorEmail ?? null,
      incoming.authorEmail,
      authoritative
    ),
    authorLogin: pickField(
      base.authorLogin ?? null,
      incoming.authorLogin,
      authoritative
    ),
    linesAdded: pickField(
      base.linesAdded ?? null,
      incoming.linesAdded,
      authoritative
    ),
    linesRemoved: pickField(
      base.linesRemoved ?? null,
      incoming.linesRemoved,
      authoritative
    ),
    filesChanged: pickField(
      base.filesChanged ?? null,
      incoming.filesChanged,
      authoritative
    ),
    isMerge: pickIsMerge(
      base.isMerge ?? false,
      incoming.isMerge,
      authoritative
    ),
    mergeCommitSha: pickField(
      base.mergeCommitSha ?? null,
      incoming.mergeCommitSha,
      authoritative
    ),
    source: pickSource(base.source, incoming.source) as CommitProvenanceSource,
  };
}

async function loadExistingCommits(
  tx: CommitTx,
  scope: CommitScope
): Promise<CommitDetail[]> {
  const prefixes = [
    ...new Set(
      scope.observations.map((observation) =>
        observation.sha.slice(0, COMMIT_SHA_PREFIX_LENGTH)
      )
    ),
  ];
  const rows: CommitDetail[] = [];
  for (
    let index = 0;
    index < prefixes.length;
    index += COMMIT_PREFIX_QUERY_CHUNK
  ) {
    const chunk = prefixes.slice(index, index + COMMIT_PREFIX_QUERY_CHUNK);
    const shaWhere =
      chunk.length === 1
        ? { sha: { startsWith: chunk[0] } }
        : { OR: chunk.map((prefix) => ({ sha: { startsWith: prefix } })) };
    const found = await tx.commitDetail.findMany({
      where: {
        organizationId: scope.organizationId,
        repositoryFullName: scope.repositoryFullName,
        ...shaWhere,
      },
    });
    rows.push(...found);
  }
  return rows;
}

function selectPrefixMatch(
  candidates: readonly CommitDetail[],
  sha: string
): CommitDetail | null {
  let match: CommitDetail | null = null;
  for (const candidate of candidates) {
    if (
      isShaPrefixCompatible(candidate.sha, sha) &&
      (match === null || candidate.sha.length > match.sha.length)
    ) {
      match = candidate;
    }
  }
  return match;
}

function buildCommitCreateData(
  observation: CommitObservation
): CommitCreateData {
  return {
    organizationId: observation.organizationId,
    repositoryFullName: observation.repositoryFullName,
    sha: observation.sha,
    branchArtifactId: observation.branchArtifactId,
    source: observation.source,
    message: observation.message ?? null,
    committedAt: observation.committedAt ?? null,
    authoredAt: observation.authoredAt ?? null,
    authorName: observation.authorName ?? null,
    authorEmail: observation.authorEmail ?? null,
    authorLogin: observation.authorLogin ?? null,
    linesAdded: observation.linesAdded ?? null,
    linesRemoved: observation.linesRemoved ?? null,
    filesChanged: observation.filesChanged ?? null,
    isMerge: observation.isMerge ?? false,
    mergeCommitSha: observation.mergeCommitSha ?? null,
  };
}

function buildCommitUpdateData(
  existing: CommitDetail,
  observation: CommitObservation
): CommitUpdateData | null {
  const authoritative = isAuthoritativeCommitSource(observation.source);
  const data: CommitUpdateData = {
    sha:
      observation.sha.length > existing.sha.length
        ? observation.sha
        : existing.sha,
    message: pickField(existing.message, observation.message, authoritative),
    committedAt: pickField(
      existing.committedAt,
      observation.committedAt,
      authoritative
    ),
    authoredAt: pickField(
      existing.authoredAt,
      observation.authoredAt,
      authoritative
    ),
    authorName: pickField(
      existing.authorName,
      observation.authorName,
      authoritative
    ),
    authorEmail: pickField(
      existing.authorEmail,
      observation.authorEmail,
      authoritative
    ),
    authorLogin: pickField(
      existing.authorLogin,
      observation.authorLogin,
      authoritative
    ),
    linesAdded: pickField(
      existing.linesAdded,
      observation.linesAdded,
      authoritative
    ),
    linesRemoved: pickField(
      existing.linesRemoved,
      observation.linesRemoved,
      authoritative
    ),
    filesChanged: pickField(
      existing.filesChanged,
      observation.filesChanged,
      authoritative
    ),
    isMerge: pickIsMerge(existing.isMerge, observation.isMerge, authoritative),
    mergeCommitSha: pickField(
      existing.mergeCommitSha,
      observation.mergeCommitSha,
      authoritative
    ),
    source: pickSource(existing.source, observation.source),
  };
  return commitRowMatches(existing, data) ? null : data;
}

function commitRowMatches(
  existing: CommitDetail,
  data: CommitUpdateData
): boolean {
  return (
    existing.sha === data.sha &&
    existing.message === data.message &&
    sameInstant(existing.committedAt, data.committedAt) &&
    sameInstant(existing.authoredAt, data.authoredAt) &&
    existing.authorName === data.authorName &&
    existing.authorEmail === data.authorEmail &&
    existing.authorLogin === data.authorLogin &&
    existing.linesAdded === data.linesAdded &&
    existing.linesRemoved === data.linesRemoved &&
    existing.filesChanged === data.filesChanged &&
    existing.isMerge === data.isMerge &&
    existing.mergeCommitSha === data.mergeCommitSha &&
    existing.source === data.source
  );
}

function sameInstant(left: Date | null, right: Date | null): boolean {
  if (left === null || right === null) {
    return left === right;
  }
  return left.getTime() === right.getTime();
}

const COMMIT_CREATE_BIND_FIELDS: Record<keyof CommitCreateData, true> = {
  organizationId: true,
  repositoryFullName: true,
  sha: true,
  branchArtifactId: true,
  source: true,
  message: true,
  committedAt: true,
  authoredAt: true,
  authorName: true,
  authorEmail: true,
  authorLogin: true,
  linesAdded: true,
  linesRemoved: true,
  filesChanged: true,
  isMerge: true,
  mergeCommitSha: true,
};

export const COMMIT_CREATE_CHUNK = bindParameterChunkSize(
  Object.keys(COMMIT_CREATE_BIND_FIELDS).length,
  0
);
