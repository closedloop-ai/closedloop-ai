import { randomUUID } from "node:crypto";
import { withDb } from "@repo/database";
import { parseError } from "@repo/observability/error";
import { log } from "@repo/observability/log";
import { allocateSessionUsageForWorkItem } from "@/app/agent-sessions/service/attribution/session-allocation-service";
import { isSessionAllocationTimeout } from "@/app/agent-sessions/service/attribution/session-allocation-sql";
import { measuredSharedUsage } from "./avoidance-usage-values";
import { findMeshSessionArtifact } from "./mesh-session-identity";

export const sessionMeshAvoidanceUsage = {
  async drain(deadline: number, now = () => new Date()) {
    let processed = 0;
    let attempts = 0;
    while (attempts < 20 && now().getTime() < deadline) {
      const token = randomUUID();
      const claimed = await claim(token, now());
      if (!claimed) {
        break;
      }
      attempts += 1;
      try {
        processed += Number(await reconcileClaim(claimed, token, deadline));
      } catch (error) {
        log.error("session_mesh_avoidance_reconciliation_failed", {
          incidentId: claimed.id,
          organizationId: claimed.organizationId,
          error: parseError(error),
        });
        if (isSessionAllocationTimeout(error)) {
          break;
        }
      } finally {
        await withDb((db) =>
          db.sessionMeshAvoidanceIncident.updateMany({
            where: {
              id: claimed.id,
              organizationId: claimed.organizationId,
              usageClaimToken: token,
            },
            data: {
              usageClaimedUntil: null,
              usageClaimToken: null,
              usageClaimGeneration: null,
            },
          })
        );
      }
    }
    return { processed };
  },
};

function claim(token: string, now: Date) {
  return withDb.tx(async (db) => {
    const row = await db.sessionMeshAvoidanceIncident.findFirst({
      where: {
        usageDirty: true,
        deliveredAt: { not: null },
        usageNextAttemptAt: { lte: now },
        OR: [{ usageClaimedUntil: null }, { usageClaimedUntil: { lt: now } }],
      },
      orderBy: [{ usageNextAttemptAt: "asc" }, { id: "asc" }],
    });
    if (!row) {
      return null;
    }
    const result = await db.sessionMeshAvoidanceIncident.updateMany({
      where: {
        id: row.id,
        organizationId: row.organizationId,
        usageNextAttemptAt: row.usageNextAttemptAt,
        OR: [{ usageClaimedUntil: null }, { usageClaimedUntil: { lt: now } }],
      },
      data: {
        usageClaimToken: token,
        usageClaimGeneration: row.usageGeneration,
        usageClaimedUntil: new Date(now.getTime() + 300_000),
        usageNextAttemptAt: new Date(now.getTime() + 300_000),
      },
    });
    return result.count === 1 ? row : null;
  });
}

type ClaimedIncident = NonNullable<Awaited<ReturnType<typeof claim>>>;

async function reconcileClaim(
  incident: ClaimedIncident,
  token: string,
  deadline: number
) {
  if (!incident.deliveredAt) {
    return false;
  }
  const completingSessionId = await resolveCompletingSession(incident);
  if (!completingSessionId) {
    return false;
  }
  const bound = await withDb((db) =>
    db.sessionMeshAvoidanceIncident.updateMany({
      where: {
        id: incident.id,
        organizationId: incident.organizationId,
        usageClaimToken: token,
        usageGeneration: incident.usageGeneration,
      },
      data: { completingSessionId },
    })
  );
  if (bound.count !== 1) {
    return false;
  }
  const result = await allocateSessionUsageForWorkItem(
    {
      organizationId: incident.organizationId,
      agentSessionId: completingSessionId,
    },
    incident.workScope,
    { start: incident.stoppedAt, end: incident.deliveredAt },
    deadline
  );
  const usage = result.ok ? result.value.usage : null;
  const recipientId = result.ok ? result.value.recipientArtifactId : null;
  const share = usage?.allocation.recipients.find(
    (recipient) => recipient.recipientKey === recipientId
  );
  const money = usage?.priced?.recipients.find(
    (recipient) => recipient.recipientKey === recipientId
  );
  const measured = measuredSharedUsage(usage, share, money);
  const settled = await withDb((db) =>
    db.sessionMeshAvoidanceIncident.updateMany({
      where: {
        id: incident.id,
        organizationId: incident.organizationId,
        usageClaimToken: token,
        usageGeneration: incident.usageGeneration,
      },
      data: {
        ...(result.ok
          ? { workArtifactId: result.value.recipientArtifactId }
          : {}),
        completingSessionId,
        measuredTokens: measured.tokens,
        measuredCostUsd: measured.costUsd,
        estimatedAllocationTokens: share?.estimatedTokens ?? null,
        unpricedTokens: usage?.coverage.unpricedTokens ?? null,
        usageUnits: usage?.unitCount ?? 0,
        method: "stop-delivery-proven-allocation-v1",
        usageDirty: !result.ok,
        usageClaimedUntil: null,
        usageClaimToken: null,
        usageClaimGeneration: null,
      },
    })
  );
  return settled.count === 1;
}

async function resolveCompletingSession(incident: ClaimedIncident) {
  const { completingExternalSessionId, completingHarness, completingUserId } =
    incident;
  if (!(completingExternalSessionId && completingHarness && completingUserId)) {
    return incident.completingSessionId;
  }
  const session = await withDb((db) =>
    findMeshSessionArtifact(
      db,
      incident.organizationId,
      completingUserId,
      completingHarness,
      completingExternalSessionId,
      undefined
    )
  );
  return session?.artifactId ?? null;
}
