import { AGENT_COMPONENT_INVOCATION_SYNC_PROTOCOL_VERSION } from "@repo/api/src/types/agent-component-invocation";
import { DesktopAgentSessionsSyncErrorCode } from "@repo/api/src/types/agent-session";
import { DesktopClaudeCodeTelemetrySyncErrorCode } from "@repo/api/src/types/desktop-claude-code-telemetry-sync";
import { TranscriptForbiddenCode } from "@repo/api/src/types/desktop-transcripts";
import {
  DesktopAgentComponentInvocationSyncRestErrorCode,
  DesktopAnalyticsRestErrorCode,
  DesktopWriteLaneRestErrorCode,
} from "@repo/api/src/types/desktop-write-lane";
import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { createFakeDelegate } from "@/__tests__/support/prisma-write-semantics.test-fixtures";

const mocks = vi.hoisted(() => ({
  withDb: Object.assign(vi.fn(), { tx: vi.fn() }),
}));

vi.mock("@repo/database", async () => ({
  ...(await vi.importActual<Record<string, unknown>>("@repo/database")),
  withDb: mocks.withDb,
}));

vi.mock("@/lib/auth/with-any-auth", () => ({
  withAnyAuth:
    (handler: (...args: unknown[]) => Promise<Response>) =>
    (request: NextRequest) =>
      handler(
        {
          authMethod: "desktop_session",
          clerkUserId: "clerk-user-1",
          user: { id: "user-1", organizationId: "org-1" },
        },
        request
      ),
}));

import { POST as syncInvocations } from "../agent-sessions/invocations/sync/route";
import { POST as syncSessions } from "../agent-sessions/sync/route";
import { POST as captureAnalytics } from "../analytics/route";
import { POST as syncClaudeTelemetry } from "../claude-code-telemetry/sync/route";
import { POST as receiveTelemetry } from "../telemetry/route";
import { POST as completeTranscript } from "../transcripts/complete/route";
import { POST as skipTranscript } from "../transcripts/skip/route";
import { POST as planTranscript } from "../transcripts/sync-plan/route";

const targetId = "11111111-1111-7111-8111-111111111111";
const fileIdentity = {
  computeTargetId: targetId,
  externalSessionId: "session-1",
  fileKey: "main",
};
const protocolVersion = AGENT_COMPONENT_INVOCATION_SYNC_PROTOCOL_VERSION;

const routes = [
  {
    path: "agent-sessions/sync",
    post: syncSessions,
    body: {},
    code: DesktopAgentSessionsSyncErrorCode.TargetNotOwned,
  },
  {
    path: "agent-sessions/invocations/sync",
    post: syncInvocations,
    body: {
      protocolVersion,
      parts: [
        {
          protocolVersion,
          externalSessionId: "session-1",
          externalGenerationId: "a".repeat(64),
          sourceUpdatedAt: "2026-11-17T00:00:00Z",
          dataRevision: 35,
          sourceSequence: 1,
          partIndex: 0,
          partCount: 1,
          partHash: "b".repeat(64),
          items: [],
        },
      ],
    },
    code: DesktopAgentComponentInvocationSyncRestErrorCode.TargetNotOwned,
  },
  {
    path: "telemetry",
    post: receiveTelemetry,
    body: {},
    code: DesktopWriteLaneRestErrorCode.TargetNotOwned,
  },
  {
    path: "claude-code-telemetry/sync",
    post: syncClaudeTelemetry,
    body: {},
    code: DesktopClaudeCodeTelemetrySyncErrorCode.Forbidden,
  },
  {
    path: "analytics",
    post: captureAnalytics,
    body: {},
    code: DesktopAnalyticsRestErrorCode.TargetNotOwned,
  },
  {
    path: "transcripts/sync-plan",
    post: planTranscript,
    body: {
      ...fileIdentity,
      sourceHarness: "claude_code",
      sourcePathHash: "path-hash",
      planEndOffset: 1000,
      sha256: "a".repeat(64),
      crc64nvme: "crc-1",
      sourceMtime: "2026-11-17T00:00:00Z",
    },
    code: TranscriptForbiddenCode.NotOwned,
  },
  {
    path: "transcripts/complete",
    post: completeTranscript,
    body: {
      ...fileIdentity,
      mode: "multipart",
      uploadId: "upload-1",
      planEndOffset: 1000,
      sha256: "a".repeat(64),
      crc64nvme: "crc-1",
    },
    code: TranscriptForbiddenCode.NotOwned,
  },
  {
    path: "transcripts/skip",
    post: skipTranscript,
    body: {
      ...fileIdentity,
      sourceHarness: "claude-code",
      reason: "too_large",
    },
    code: TranscriptForbiddenCode.NotOwned,
  },
];

describe("ISS-14362: Desktop routes refuse the owner's cloud sentinel", () => {
  beforeEach(() => {
    const now = new Date("2026-11-17T00:00:00Z");
    const db = {
      computeTarget: createFakeDelegate([
        {
          id: targetId,
          userId: "user-1",
          organizationId: "org-1",
          machineName: "__cloud_sentinel__",
          platform: "cloud",
          isCloudSentinel: true,
          capabilities: {},
          supportedOperations: [],
          isOnline: false,
          gatewayId: null,
          lastSeenAt: now,
          createdAt: now,
          updatedAt: now,
          user: null,
        },
      ]),
    };
    mocks.withDb.mockImplementation((fn: (client: unknown) => unknown) =>
      fn(db)
    );
    mocks.withDb.tx.mockImplementation(() => {
      throw new Error(
        "Sentinel rejection must happen before a write transaction"
      );
    });
  });

  it.each(routes)(
    "$path returns its existing 403 without writing",
    async ({ path, post, body, code }) => {
      const request = new NextRequest(
        `https://api.example.test/desktop/${path}?computeTargetId=${targetId}`,
        {
          method: "POST",
          headers: { authorization: "Bearer synthetic-session" },
          body: JSON.stringify(body),
        }
      );

      const response = await post(request, { params: Promise.resolve({}) });

      expect(response.status).toBe(403);
      expect(await response.json()).toMatchObject({ success: false, code });
      expect(mocks.withDb.tx).not.toHaveBeenCalled();
    }
  );
});
