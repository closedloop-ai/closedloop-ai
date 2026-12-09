import type {
  DesktopAgentSessionsAckReason,
  DesktopAgentSessionsSyncResponse,
} from "@repo/api/src/types/agent-session";
import { Result, Status, type StatusCode } from "@repo/api/src/types/result";
import type { UpsertSessionSliceResult } from "@/app/agent-sessions/service/session-slice-result";
import { computeTargetsService } from "@/app/compute-targets/service";
import { handleDesktopAgentSessionsEvent } from "@/lib/desktop-agent-sessions-handler";
import type { RecordWriteInTransaction } from "@/lib/record-write-in-transaction";

type DesktopAgentSessionsSyncInput = {
  clerkUserId: string | null;
  computeTargetId: string;
  organizationId: string;
  rawBody: unknown;
  userId: string;
};

export type DesktopAgentSessionsSyncFailure = {
  reason: StatusCode | DesktopAgentSessionsAckReason;
  detail?: string;
};

export const desktopAgentSessionsSyncService = {
  async sync(
    input: DesktopAgentSessionsSyncInput,
    recordSessionWrite?: RecordWriteInTransaction<UpsertSessionSliceResult>
  ): Promise<
    Result<DesktopAgentSessionsSyncResponse, DesktopAgentSessionsSyncFailure>
  > {
    const target = await computeTargetsService.findOwnedDeviceById(
      input.computeTargetId,
      input.organizationId,
      input.userId
    );
    if (!target) {
      return Result.err({ reason: Status.Forbidden });
    }

    const ack = await handleDesktopAgentSessionsEvent(input.rawBody, {
      clerkUserId: input.clerkUserId,
      organizationId: input.organizationId,
      targetId: input.computeTargetId,
      userId: input.userId,
      recordSessionWrite,
    });

    if (!ack.accepted) {
      return Result.err({
        reason: ack.reason,
        ...(ack.detail ? { detail: ack.detail } : {}),
      });
    }

    return Result.ok({
      synced: true,
      ...(ack.acceptedSessionIds
        ? { acceptedSessionIds: ack.acceptedSessionIds }
        : {}),
    });
  },
};
