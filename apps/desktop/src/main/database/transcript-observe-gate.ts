import { TranscriptSyncStatus } from "../../shared/transcript-sync-status-contract.js";
import {
  isForeignOwnedSession,
  type SignedInUserIdentity,
} from "../util/user-identity.js";
import type { Prisma } from "./generated/client.js";
import {
  TRANSCRIPT_FINGERPRINT_SELECT,
  type TranscriptRow,
} from "./transcript-sync-rows.js";
import {
  CLEARED_LANE_STALL,
  CLEARED_UPLOAD_LEASE,
} from "./transcript-sync-settle.js";
import type { TranscriptObserveInput } from "./transcript-sync-store.js";

async function sessionIsForeignOwned(
  client: Prisma.TransactionClient,
  externalSessionId: string,
  identity: SignedInUserIdentity
): Promise<boolean> {
  const owner = await client.session.findUnique({
    where: { id: externalSessionId },
    select: { userId: true, organizationId: true },
  });
  return isForeignOwnedSession(owner, identity);
}

export function observedFileIdentity(
  input: TranscriptObserveInput,
  mtime: bigint | null,
  size: bigint | null
) {
  return {
    externalSessionId: input.externalSessionId,
    fileKey: input.fileKey,
    sourceHarness: input.sourceHarness,
    sourcePath: input.sourcePath,
    sourcePathHash: input.sourcePathHash,
    lastMtimeMs: mtime,
    lastSize: size,
  };
}

export const FOREIGN_IDLE_STATE = {
  status: TranscriptSyncStatus.Idle,
  retryCount: 0,
  missingSourceCount: 0,
  nextAttemptAt: null,
  lastError: null,
  ...CLEARED_UPLOAD_LEASE,
  ...CLEARED_LANE_STALL,
} as const;

export const ObservationWithhold = {
  Foreign: "foreign",
  Held: "held",
} as const;
export type ObservationWithhold =
  (typeof ObservationWithhold)[keyof typeof ObservationWithhold];

export async function resolveObservationWithhold(
  client: Prisma.TransactionClient,
  input: TranscriptObserveInput
): Promise<ObservationWithhold | null> {
  if (input.heldForAccount) {
    return ObservationWithhold.Held;
  }
  if (
    input.signedInIdentity &&
    (await sessionIsForeignOwned(
      client,
      input.externalSessionId,
      input.signedInIdentity
    ))
  ) {
    return ObservationWithhold.Foreign;
  }
  return null;
}

const HELD_FINGERPRINT = { lastMtimeMs: null, lastSize: null } as const;

export function recordWithheldObservation<Row>(
  client: Prisma.TransactionClient,
  options: {
    input: TranscriptObserveInput;
    where: Prisma.TranscriptSyncStateWhereUniqueInput;
    existingRow: Row | null;
    existingStatus: TranscriptSyncStatus | undefined;
    withhold: ObservationWithhold;
    identity: ReturnType<typeof observedFileIdentity>;
  }
): Promise<Row | TranscriptRow> {
  const { input, where, existingRow, existingStatus, withhold } = options;
  const heldFingerprint =
    withhold === ObservationWithhold.Held ? HELD_FINGERPRINT : {};
  if (existingRow === null) {
    return client.transcriptSyncState.create({
      data: {
        ...options.identity,
        syncClass: input.syncClass,
        ...FOREIGN_IDLE_STATE,
        ...heldFingerprint,
        createdAt: input.now,
        updatedAt: input.now,
      },
      select: TRANSCRIPT_FINGERPRINT_SELECT,
    });
  }
  if (
    existingStatus !== TranscriptSyncStatus.Queued &&
    existingStatus !== TranscriptSyncStatus.Failed
  ) {
    return Promise.resolve(existingRow);
  }
  return client.transcriptSyncState.update({
    where,
    data: { ...FOREIGN_IDLE_STATE, ...heldFingerprint, updatedAt: input.now },
    select: TRANSCRIPT_FINGERPRINT_SELECT,
  });
}
