import { areDataRevisionPolicyPeers } from "@repo/api/src/types/data-revision-policy-pairs";

export type ChunkGatingInput = {
  incomingRevision: number | null | undefined;
  chunk: { index: number; total: number } | null | undefined;
  existingRevision: number | null | undefined;
  existingPendingRevision: number | null | undefined;
  existingPendingTotal: number | null | undefined;
  existingPendingReceived: number | null | undefined;
  existingRevisionDiverged?: boolean | null;
};

export type PendingChunkPatch = {
  pendingChunkRevision?: number | null;
  pendingChunkTotal?: number | null;
  pendingChunkReceived?: number | null;
  dataRevisionDiverged?: boolean;
};

export type ChunkGatingDecision = {
  shouldReplace: boolean;
  isForeignChunk: boolean;
  shouldCommitRevision: boolean;
  revisionlessMidSequence: boolean;
  pendingChunkPatch: PendingChunkPatch;
};

export function resolveChunkGating(
  input: ChunkGatingInput
): ChunkGatingDecision {
  const chunkIndex = input.chunk?.index ?? 0;
  const chunkTotal = input.chunk?.total ?? 1;
  const isFirstChunk = chunkIndex === 0;
  const isLastChunk = isFinalChunkDelivery(input.chunk);
  const isUnchunked = isFirstChunk && isLastChunk;

  const { opensSequence, isStaleRevision, reopensCommittedSequence } =
    resolveRevisionStanding(input, isUnchunked);
  const startsSequence = opensSequence && isFirstChunk;
  const shouldReplace = startsSequence && !reopensCommittedSequence;

  const stagedRevision = startsSequence
    ? (input.incomingRevision ?? null)
    : (input.existingPendingRevision ?? null);

  const matchesStagedSequence =
    stagedRevision != null &&
    input.incomingRevision === stagedRevision &&
    input.existingPendingTotal === chunkTotal;
  const isFollowingChunk = !isFirstChunk;
  const isForeignChunk =
    isStaleRevision || (isFollowingChunk && !matchesStagedSequence);

  const priorReceived = input.existingPendingReceived ?? 0;
  const receivedAfter = resolveReceivedAfter({
    isForeignChunk,
    startsSequence,
    isUnchunked,
    chunkIndex,
    priorReceived,
  });

  const sequenceComplete = receivedAfter >= chunkTotal;

  const shouldCommitRevision =
    !isForeignChunk &&
    input.incomingRevision != null &&
    isLastChunk &&
    (isUnchunked ? opensSequence : matchesStagedSequence && sequenceComplete);

  const revisionlessMidSequence =
    input.incomingRevision == null &&
    input.existingPendingRevision != null &&
    !isForeignChunk;

  return {
    shouldReplace,
    isForeignChunk,
    shouldCommitRevision,
    revisionlessMidSequence,
    pendingChunkPatch: {
      ...resolvePendingChunkPatch({
        isForeignChunk,
        isUnchunked,
        startsSequence,
        shouldCommitRevision,
        incomingRevision: input.incomingRevision ?? null,
        chunkTotal,
        receivedAfter,
      }),
      ...(shouldReplace && input.existingRevisionDiverged === true
        ? { dataRevisionDiverged: false }
        : {}),
    },
  };
}

function resolveRevisionStanding(
  input: ChunkGatingInput,
  isUnchunked: boolean
): {
  opensSequence: boolean;
  isStaleRevision: boolean;
  reopensCommittedSequence: boolean;
} {
  const highWaterRevision = resolveHighWaterRevision(
    input.existingRevision,
    input.existingPendingRevision
  );
  const incoming = input.incomingRevision;
  const flipsParsePolicy =
    incoming != null &&
    highWaterRevision != null &&
    incoming !== highWaterRevision &&
    areDataRevisionPolicyPeers(incoming, highWaterRevision);

  const revisionAdvances =
    incoming != null &&
    (highWaterRevision == null ||
      incoming > highWaterRevision ||
      flipsParsePolicy);
  const isStaleRevision =
    incoming != null &&
    highWaterRevision != null &&
    incoming < highWaterRevision &&
    !flipsParsePolicy;
  const restartsStagedSequence =
    incoming != null &&
    input.existingPendingRevision != null &&
    incoming === input.existingPendingRevision;
  const atCommittedRevision =
    incoming != null &&
    input.existingRevision != null &&
    incoming === input.existingRevision;
  const repairsDivergedRevision =
    atCommittedRevision && input.existingRevisionDiverged === true;
  const reopensCommittedSequence =
    !isUnchunked &&
    atCommittedRevision &&
    !repairsDivergedRevision &&
    !flipsParsePolicy;

  return {
    opensSequence:
      (revisionAdvances ||
        restartsStagedSequence ||
        reopensCommittedSequence ||
        repairsDivergedRevision) &&
      !isStaleRevision,
    isStaleRevision,
    reopensCommittedSequence: reopensCommittedSequence && !isStaleRevision,
  };
}

function resolveHighWaterRevision(
  committed: number | null | undefined,
  pending: number | null | undefined
): number | null {
  if (committed == null) {
    return pending ?? null;
  }
  if (pending == null) {
    return committed;
  }
  if (areDataRevisionPolicyPeers(committed, pending)) {
    return pending;
  }
  return Math.max(committed, pending);
}

function resolveReceivedAfter(args: {
  isForeignChunk: boolean;
  startsSequence: boolean;
  isUnchunked: boolean;
  chunkIndex: number;
  priorReceived: number;
}): number {
  if (args.isUnchunked) {
    return 1;
  }
  if (args.isForeignChunk) {
    return args.priorReceived;
  }
  if (args.startsSequence) {
    return 1;
  }
  if (args.chunkIndex === args.priorReceived) {
    return args.priorReceived + 1;
  }
  return args.priorReceived;
}

function resolvePendingChunkPatch(args: {
  isForeignChunk: boolean;
  isUnchunked: boolean;
  startsSequence: boolean;
  shouldCommitRevision: boolean;
  incomingRevision: number | null;
  chunkTotal: number;
  receivedAfter: number;
}): PendingChunkPatch {
  if (args.isForeignChunk) {
    return {};
  }
  if (args.isUnchunked && args.incomingRevision == null) {
    return {};
  }
  if (args.shouldCommitRevision || args.isUnchunked) {
    return {
      pendingChunkRevision: null,
      pendingChunkTotal: null,
      pendingChunkReceived: null,
    };
  }
  if (args.startsSequence) {
    return {
      pendingChunkRevision: args.incomingRevision,
      pendingChunkTotal: args.chunkTotal,
      pendingChunkReceived: args.receivedAfter,
    };
  }
  return { pendingChunkReceived: args.receivedAfter };
}

export function isFinalChunkDelivery(
  chunk: { index: number; total: number } | null | undefined
): boolean {
  return (chunk?.index ?? 0) === (chunk?.total ?? 1) - 1;
}
