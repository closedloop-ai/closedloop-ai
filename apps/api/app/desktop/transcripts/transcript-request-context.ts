import { SyncLane } from "@closedloop-ai/telemetry-contract/sync";
import { Prisma } from "@repo/database";
import { computeTargetsService } from "@/app/compute-targets/service";
import { reportComputeTargetOwnershipRefusal } from "@/app/compute-targets/service/ownership-refusal-telemetry";
import type { AuthContext as RouteAuthContext } from "@/lib/auth/with-auth";
import {
  projectTranscriptIdentity,
  reportTranscriptIndexKeyProjections,
} from "./transcript-index-keys";
import { resolveTranscriptObjectKey } from "./transcript-plan";
import type { TranscriptRateLimiter } from "./transcript-rate-limit";
import type { TranscriptS3Port } from "./transcript-s3-port";
import { TranscriptSyncErrorReason } from "./transcript-sync-error-reason";

export type AuthContext = {
  organizationId: string;
  userId: string;
  clerkUserId: string | null;
  authMethod?: RouteAuthContext["authMethod"];
};

export type ResolvedDeps = {
  s3: TranscriptS3Port;
  now: () => number;
  rateLimiter: TranscriptRateLimiter;
};

export type FileIdentity = {
  computeTargetId: string;
  externalSessionId: string;
  fileKey: string;
};

export function lockKey(identity: FileIdentity): string {
  return `transcript:${identity.computeTargetId}:${identity.externalSessionId}:${identity.fileKey}`;
}

export const advisoryLockKeySql = (key: string) =>
  Prisma.sql`SELECT pg_advisory_xact_lock(hashtext(${key})), pg_advisory_xact_lock(hashtextextended(${key}, 0::bigint))`;

export function identityWhere(identity: FileIdentity) {
  const projected = projectTranscriptIdentity(identity);
  return {
    computeTargetId_externalSessionId_fileKey: {
      computeTargetId: projected.computeTargetId,
      externalSessionId: projected.externalSessionId,
      fileKey: projected.fileKey,
    },
  };
}

export async function authorizeTranscriptRequest(
  input: AuthContext & { request: FileIdentity },
  deps: ResolvedDeps
): Promise<{ objectKey: string } | { error: TranscriptSyncErrorReason }> {
  const { request } = input;
  const target = await computeTargetsService.findOwnedDeviceById(
    request.computeTargetId,
    input.organizationId,
    input.userId
  );
  if (!target) {
    await reportComputeTargetOwnershipRefusal({
      lane: SyncLane.TranscriptArchive,
      computeTargetId: request.computeTargetId,
      organizationId: input.organizationId,
      userId: input.userId,
      authMethod: input.authMethod,
    });
    return { error: TranscriptSyncErrorReason.Forbidden };
  }
  if (!deps.rateLimiter.attempt(request.computeTargetId, deps.now())) {
    return { error: TranscriptSyncErrorReason.RateLimited };
  }
  const projected = projectTranscriptIdentity(request);
  reportTranscriptIndexKeyProjections(input.organizationId, projected);
  const objectKey = resolveTranscriptObjectKey({
    organizationId: input.organizationId,
    computeTargetId: projected.computeTargetId,
    externalSessionId: projected.externalSessionId,
    fileKey: projected.fileKey,
  });
  return { objectKey };
}
