import {
  AgentComponentInvocationAnchorKind,
  AgentComponentInvocationAttributionStatus,
  AgentComponentInvocationEvidenceClass,
  AgentComponentInvocationKind,
  AgentComponentInvocationRelationship,
} from "@repo/api/src/types/agent-component-invocation";
import {
  AGENT_SESSION_SYNC_SCHEMA_VERSION,
  AgentSessionSyncMode,
  DesktopAgentSessionsSyncErrorCode,
} from "@repo/api/src/types/agent-session";
import {
  DESKTOP_CLAUDE_CODE_TELEMETRY_SYNC_PROTOCOL_VERSION,
  DesktopClaudeCodeTelemetrySyncErrorCode,
} from "@repo/api/src/types/desktop-claude-code-telemetry-sync";
import { TranscriptForbiddenCode } from "@repo/api/src/types/desktop-transcripts";
import {
  DesktopAgentComponentInvocationSyncRestErrorCode,
  DesktopAnalyticsRestErrorCode,
  DesktopWriteLaneRestErrorCode,
} from "@repo/api/src/types/desktop-write-lane";
import { SESSION_STATUS } from "@repo/api/src/types/session-status";
import { TranscriptSkipReason } from "@repo/api/src/types/transcript-skip-reason-constants";
import { withDb } from "@repo/database";
import { keys } from "@repo/database/keys";
import { NextRequest } from "next/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import { desktopLaneRequest } from "@/__tests__/support/desktop/desktop-sync-receipt.test-helpers";
import {
  createReceiptRouteHarness,
  receiptRouteParams,
} from "@/__tests__/support/lib/operation-receipt-route.test-helpers";
import {
  computeAgentComponentInvocationGenerationId,
  prepareAgentComponentInvocationSyncParts,
} from "../../../desktop/src/main/agent-sync/agent-component-invocation-sync-payload.js";

vi.mock("@/lib/attribution-evidence-policy-feature", async (importOriginal) =>
  (
    await import("@/__tests__/support/lib/operation-receipt-route.test-mocks")
  ).receiptRouteFlagMock(await importOriginal())
);
vi.mock("@/lib/auth/with-any-auth", async () =>
  (
    await import("@/__tests__/support/lib/operation-receipt-route.test-mocks")
  ).receiptRouteAuthMock()
);
vi.mock("@vercel/functions", async () =>
  (
    await import("@/__tests__/support/lib/operation-receipt-route.test-mocks")
  ).receiptRouteWaitUntilMock()
);

import { POST as syncInvocations } from "@/app/desktop/agent-sessions/invocations/sync/route";
import { POST as syncSessions } from "@/app/desktop/agent-sessions/sync/route";
import { POST as captureAnalytics } from "@/app/desktop/analytics/route";
import { POST as syncClaudeCodeTelemetry } from "@/app/desktop/claude-code-telemetry/sync/route";
import { POST as receiveTelemetry } from "@/app/desktop/telemetry/route";
import { POST as completeTranscript } from "@/app/desktop/transcripts/complete/route";
import { POST as skipTranscript } from "@/app/desktop/transcripts/skip/route";
import { POST as planTranscript } from "@/app/desktop/transcripts/sync-plan/route";

const harness = createReceiptRouteHarness();
const SESSION_ID = "iss14362-sentinel-session";

type LaneCase = {
  route: (request: NextRequest, context: never) => Promise<Response>;
  request: (computeTargetId: string) => NextRequest;
  code: string;
};

const LANES: Record<string, LaneCase> = {
  "agent sessions": {
    route: syncSessions,
    request: (id) =>
      desktopLaneRequest("/desktop/agent-sessions/sync", id, sessionsBody()),
    code: DesktopAgentSessionsSyncErrorCode.TargetNotOwned,
  },
  "component invocations": {
    route: syncInvocations,
    request: (id) =>
      desktopLaneRequest(
        "/desktop/agent-sessions/invocations/sync",
        id,
        invocationsBody()
      ),
    code: DesktopAgentComponentInvocationSyncRestErrorCode.TargetNotOwned,
  },
  telemetry: {
    route: receiveTelemetry,
    request: (id) => desktopLaneRequest("/desktop/telemetry", id, {}),
    code: DesktopWriteLaneRestErrorCode.TargetNotOwned,
  },
  "Claude Code telemetry": {
    route: syncClaudeCodeTelemetry,
    request: (id) =>
      desktopLaneRequest("/desktop/claude-code-telemetry/sync", id, {
        protocolVersion: DESKTOP_CLAUDE_CODE_TELEMETRY_SYNC_PROTOCOL_VERSION,
        sessions: [],
      }),
    code: DesktopClaudeCodeTelemetrySyncErrorCode.Forbidden,
  },
  analytics: {
    route: captureAnalytics,
    request: (id) =>
      new NextRequest(
        `http://localhost:3002/desktop/analytics?computeTargetId=${id}`,
        {
          method: "POST",
          body: "{}",
          headers: {
            "Content-Type": "application/json",
            authorization: "Bearer sk_live_iss14362",
          },
        }
      ),
    code: DesktopAnalyticsRestErrorCode.TargetNotOwned,
  },
  "transcript sync-plan": {
    route: planTranscript,
    request: (id) =>
      desktopLaneRequest("/desktop/transcripts/sync-plan", id, {
        ...transcriptIdentity(id),
        sourceHarness: "claude_code",
        sourcePathHash: "path-hash",
        planEndOffset: 1000,
        sha256: "a".repeat(64),
        crc64nvme: "crc-1",
        sourceMtime: new Date(1_700_000_000_000).toISOString(),
      }),
    code: TranscriptForbiddenCode.NotOwned,
  },
  "transcript complete": {
    route: completeTranscript,
    request: (id) =>
      desktopLaneRequest("/desktop/transcripts/complete", id, {
        ...transcriptIdentity(id),
        mode: "fullPut",
        planEndOffset: 1000,
        sha256: "a".repeat(64),
        crc64nvme: "crc-1",
      }),
    code: TranscriptForbiddenCode.NotOwned,
  },
  "transcript skip": {
    route: skipTranscript,
    request: (id) =>
      desktopLaneRequest("/desktop/transcripts/skip", id, {
        ...transcriptIdentity(id),
        sourceHarness: "claude_code",
        reason: TranscriptSkipReason.TooLarge,
      }),
    code: TranscriptForbiddenCode.NotOwned,
  },
};

describe.skipIf(!keys().DATABASE_URL)(
  "ISS-14362 Desktop ingest lanes refuse the cloud sentinel",
  () => {
    afterEach(async () => {
      vi.restoreAllMocks();
      await harness.cleanup();
    });

    it.each(Object.entries(LANES))(
      "%s answers 403 and stores no session, transcript or drop-counter row",
      async (_lane, lane) => {
        const world = await harness.seedWorld();
        const sentinelId = await seedOwnCloudSentinel(world);

        const response = await lane.route(
          lane.request(sentinelId),
          receiptRouteParams({}) as never
        );

        expect(response.status).toBe(403);
        expect((await response.json()).code).toBe(lane.code);
        expect(await countRowsOn(sentinelId)).toEqual({
          sessions: 0,
          transcripts: 0,
          signalDropCounters: 0,
        });
      }
    );
  }
);

async function seedOwnCloudSentinel(world: {
  organizationId: string;
  userId: string;
}): Promise<string> {
  const sentinel = await withDb((db) =>
    db.computeTarget.create({
      data: {
        organizationId: world.organizationId,
        userId: world.userId,
        machineName: "__cloud_sentinel__",
        platform: "cloud",
        isCloudSentinel: true,
      },
      select: { id: true },
    })
  );
  return sentinel.id;
}

function countRowsOn(computeTargetId: string) {
  return withDb(async (db) => ({
    sessions: await db.sessionDetail.count({ where: { computeTargetId } }),
    transcripts: await db.sessionTranscript.count({
      where: { computeTargetId },
    }),
    signalDropCounters: await db.claudeCodeSignalDropCounter.count({
      where: { computeTargetId },
    }),
  }));
}

function sessionsBody() {
  return {
    schemaVersion: AGENT_SESSION_SYNC_SCHEMA_VERSION,
    batchId: "00000000-0000-4000-8000-000000014362",
    syncMode: AgentSessionSyncMode.Backfill,
    sessionCount: 1,
    sessions: [
      {
        externalSessionId: SESSION_ID,
        name: SESSION_ID,
        status: SESSION_STATUS.ACTIVE,
        harness: "claude",
        startedAt: "2026-06-12T09:00:00.000Z",
        updatedAt: "2026-06-12T11:00:00.000Z",
        agents: [],
        events: [],
        tokenUsageByModel: [],
      },
    ],
  };
}

function invocationsBody() {
  const items = [
    {
      externalInvocationId: "iss14362-a",
      sourceSessionId: SESSION_ID,
      kind: AgentComponentInvocationKind.Skill,
      componentKey: "code-review",
      relationship: AgentComponentInvocationRelationship.Direct,
      invokedAt: "2026-06-12T10:15:00.000Z",
      sequence: 0,
      anchor: {
        kind: AgentComponentInvocationAnchorKind.Event,
        eventId: "iss14362-a-event",
      },
      status: AgentComponentInvocationAttributionStatus.Unresolved,
      evidenceClass: AgentComponentInvocationEvidenceClass.None,
    },
  ];
  const [part] = prepareAgentComponentInvocationSyncParts({
    externalSessionId: SESSION_ID,
    externalGenerationId: computeAgentComponentInvocationGenerationId(
      SESSION_ID,
      items
    ),
    sourceUpdatedAt: "2026-06-12T11:05:00.000Z",
    dataRevision: 1,
    sourceSequence: 1,
    items,
  });
  if (!part) {
    throw new Error("ISS-14362 invocation fixture produced no part");
  }
  return { protocolVersion: part.protocolVersion, parts: [part] };
}

function transcriptIdentity(computeTargetId: string) {
  return { computeTargetId, externalSessionId: SESSION_ID, fileKey: "main" };
}
