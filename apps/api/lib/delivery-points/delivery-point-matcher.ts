import {
  DeliveryArtifactLinkSource,
  DeliveryMatchOutcome,
  withDb,
} from "@repo/database";
import {
  PullRequestResolution,
  type ResolvedDeliveryRow,
} from "@repo/pensero/delivery-interaction-join";
import { pullRequestRefFullName } from "@repo/pensero/delivery-parse";
import {
  type ExternalDeliveryPullRequestCandidate,
  externalDeliveryPullRequestKey,
  readExternalDeliveryPullRequestCandidates,
} from "./external-delivery-pull-request-population";
import { chunked } from "./lookup-chunk";

export type DeliveryArtifactAssociation = {
  readonly artifactId: string;
  readonly source: DeliveryArtifactLinkSource;
};

export type DeliveryMatchTarget = {
  readonly outcome: DeliveryMatchOutcome;
  readonly repositoryFullName: string | null;
  readonly pullRequestNumber: number | null;
  readonly pullRequestDetailId: string | null;
  readonly branchArtifactId: string | null;
  readonly artifacts: readonly DeliveryArtifactAssociation[];
};

export type DeliveryMatchResult = {
  readonly targetsByItemId: ReadonlyMap<string, DeliveryMatchTarget>;
  readonly userIdByEmail: ReadonlyMap<string, string | null>;
};

export async function bridgePeopleByEmail(
  organizationId: string,
  emails: readonly string[]
): Promise<Map<string, string | null>> {
  const wanted = [...new Set(emails)].filter((email) => email.length > 0);
  const bridged = new Map<string, string | null>(
    wanted.map((email) => [email, null])
  );
  for (const chunk of chunked(wanted)) {
    const users = await withDb((db) =>
      db.user.findMany({
        where: {
          organizationId,
          OR: chunk.map((email) => ({
            email: { equals: email, mode: "insensitive" as const },
          })),
        },
        select: { id: true, email: true },
      })
    );
    for (const user of users) {
      const key = user.email.trim().toLowerCase();
      if (bridged.has(key)) {
        bridged.set(key, user.id);
      }
    }
  }
  return bridged;
}

export async function matchDeliveryRows(
  organizationId: string,
  resolved: readonly ResolvedDeliveryRow[]
): Promise<DeliveryMatchResult> {
  const userIdByEmail = await bridgePeopleByEmail(
    organizationId,
    resolved.map((entry) => entry.row.person.email)
  );

  const candidatesByKey = await loadPullRequestCandidates(
    organizationId,
    resolved
  );
  const artifactIdsByPrKey = await loadLinkedArtifacts(
    organizationId,
    candidatesByKey
  );
  const targetsByItemId = new Map<string, DeliveryMatchTarget>();
  for (const entry of resolved) {
    targetsByItemId.set(
      entry.row.itemId,
      buildTarget(entry, candidatesByKey, artifactIdsByPrKey)
    );
  }
  return { targetsByItemId, userIdByEmail };
}

function loadPullRequestCandidates(
  organizationId: string,
  resolved: readonly ResolvedDeliveryRow[]
): Promise<Map<string, ExternalDeliveryPullRequestCandidate[]>> {
  const wanted = new Map<
    string,
    { repositoryFullName: string; number: number }
  >();
  for (const entry of resolved) {
    if (!entry.pullRequest) {
      continue;
    }
    const repositoryFullName = pullRequestRefFullName(entry.pullRequest);
    wanted.set(
      externalDeliveryPullRequestKey(
        repositoryFullName,
        entry.pullRequest.number
      ),
      { repositoryFullName, number: entry.pullRequest.number }
    );
  }
  return readExternalDeliveryPullRequestCandidates(organizationId, [
    ...wanted.values(),
  ]);
}

async function loadLinkedArtifacts(
  organizationId: string,
  candidatesByKey: ReadonlyMap<string, ExternalDeliveryPullRequestCandidate[]>
): Promise<Map<string, string[]>> {
  const seeds = new Map<string, string[]>();
  for (const [key, candidates] of candidatesByKey) {
    if (candidates.length !== 1) {
      continue;
    }
    const [candidate] = candidates;
    const seedIds = [candidate.branchArtifactId, candidate.artifactId].filter(
      (id): id is string => Boolean(id)
    );
    seeds.set(key, [...new Set(seedIds)]);
  }

  const allSeedIds = [...new Set([...seeds.values()].flat())];
  const neighboursBySeed = new Map<string, Set<string>>();
  for (const chunk of chunked(allSeedIds)) {
    const links = await withDb((db) =>
      db.artifactLink.findMany({
        where: {
          organizationId,
          OR: [{ sourceId: { in: chunk } }, { targetId: { in: chunk } }],
        },
        select: { sourceId: true, targetId: true },
      })
    );
    const chunkSet = new Set(chunk);
    for (const link of links) {
      if (chunkSet.has(link.sourceId)) {
        addNeighbour(neighboursBySeed, link.sourceId, link.targetId);
      }
      if (chunkSet.has(link.targetId)) {
        addNeighbour(neighboursBySeed, link.targetId, link.sourceId);
      }
    }
  }

  const byKey = new Map<string, string[]>();
  for (const [key, seedIds] of seeds) {
    const set = new Set<string>(seedIds);
    for (const seedId of seedIds) {
      for (const neighbour of neighboursBySeed.get(seedId) ?? []) {
        set.add(neighbour);
      }
    }
    byKey.set(key, [...set]);
  }
  return byKey;
}

function addNeighbour(
  map: Map<string, Set<string>>,
  seedId: string,
  neighbourId: string
): void {
  if (seedId === neighbourId) {
    return;
  }
  const bucket = map.get(seedId) ?? new Set<string>();
  bucket.add(neighbourId);
  map.set(seedId, bucket);
}

function buildTarget(
  entry: ResolvedDeliveryRow,
  candidatesByKey: ReadonlyMap<string, ExternalDeliveryPullRequestCandidate[]>,
  artifactIdsByPrKey: ReadonlyMap<string, string[]>
): DeliveryMatchTarget {
  if (entry.resolution === PullRequestResolution.Ambiguous) {
    return unresolvedTarget(DeliveryMatchOutcome.AMBIGUOUS);
  }
  if (!entry.pullRequest) {
    return unresolvedTarget(unresolvedOutcomeFor(entry.resolution));
  }

  const fullName = pullRequestRefFullName(entry.pullRequest);
  const key = externalDeliveryPullRequestKey(
    fullName,
    entry.pullRequest.number
  );
  const candidates = candidatesByKey.get(key) ?? [];

  if (candidates.length !== 1) {
    return {
      outcome:
        candidates.length === 0
          ? DeliveryMatchOutcome.NO_COUNTERPART
          : DeliveryMatchOutcome.AMBIGUOUS,
      repositoryFullName: fullName,
      pullRequestNumber: entry.pullRequest.number,
      pullRequestDetailId: null,
      branchArtifactId: null,
      artifacts: [],
    };
  }

  const [candidate] = candidates;
  return {
    outcome: DeliveryMatchOutcome.MATCHED,
    repositoryFullName: fullName,
    pullRequestNumber: entry.pullRequest.number,
    pullRequestDetailId: candidate.detailId,
    branchArtifactId: candidate.branchArtifactId,
    artifacts: (artifactIdsByPrKey.get(key) ?? []).map((artifactId) => ({
      artifactId,
      source: DeliveryArtifactLinkSource.OUR_LINKS,
    })),
  };
}

function unresolvedTarget(outcome: DeliveryMatchOutcome): DeliveryMatchTarget {
  return {
    outcome,
    repositoryFullName: null,
    pullRequestNumber: null,
    pullRequestDetailId: null,
    branchArtifactId: null,
    artifacts: [],
  };
}

function unresolvedOutcomeFor(
  resolution: ResolvedDeliveryRow["resolution"]
): DeliveryMatchOutcome {
  return resolution === PullRequestResolution.NoCounterpart
    ? DeliveryMatchOutcome.PENDING_REFERENCE
    : DeliveryMatchOutcome.UNMATCHABLE;
}
