import {
  AGENT_SESSION_SYNC_SCHEMA_VERSION,
  AgentSessionSyncMode,
} from "@repo/api/src/types/agent-session";
import { SESSION_STATUS } from "@repo/api/src/types/session-status";
import { describe, expect, it } from "vitest";
import { toNonNullAttributionPatch } from "@/app/agent-sessions/service/persist-session-children";
import { toIndexBoundAttributionColumns } from "@/app/agent-sessions/service/session-slice-detail-columns";
import { parseDesktopAgentSessionsPayload } from "./desktop-agent-sessions-schema";

const OLD_DESKTOP_SOURCE_ARTIFACT_ID = "0199e7a2-1374-4000-a000-000000013749";
const OLD_DESKTOP_BASE_BRANCH = "release/iss-13749";
const REPOSITORY_FULL_NAME = "acme/web";
const WORKTREE_PATH = "/work/acme-web/src";

function parsedOldDesktopSession() {
  const parsed = parseDesktopAgentSessionsPayload({
    schemaVersion: AGENT_SESSION_SYNC_SCHEMA_VERSION,
    batchId: "0199e7a2-1374-4000-a000-000000000002",
    syncMode: AgentSessionSyncMode.Incremental,
    sessionCount: 1,
    sessions: [
      {
        externalSessionId: "iss-13749-session",
        name: "iss-13749-session",
        status: SESSION_STATUS.INACTIVE,
        startedAt: "2026-10-01T12:00:00.000Z",
        updatedAt: "2026-10-01T12:00:00.000Z",
        agents: [],
        events: [],
        tokenUsageByModel: [],
        attribution: {
          repositoryFullName: REPOSITORY_FULL_NAME,
          worktreePath: WORKTREE_PATH,
          sourceArtifactId: OLD_DESKTOP_SOURCE_ARTIFACT_ID,
          sourceLoopId: null,
          baseBranch: OLD_DESKTOP_BASE_BRANCH,
        },
      },
    ],
  });
  if (!parsed.ok) {
    throw new Error(`expected the payload to parse: ${parsed.reason}`);
  }
  if (parsed.kind !== "batch") {
    throw new Error(`expected a batch payload, got ${parsed.kind}`);
  }
  return parsed.payload.sessions[0];
}

describe("ISS-13749 old Desktop attribution.sourceArtifactId / baseBranch", () => {
  it("accepts a batch whose session carries both retired lineage keys", () => {
    const session = parsedOldDesktopSession();

    expect(session.attribution?.sourceArtifactId).toBe(
      OLD_DESKTOP_SOURCE_ARTIFACT_ID
    );
    expect(session.attribution?.baseBranch).toBe(OLD_DESKTOP_BASE_BRANCH);
  });

  it("keeps both values out of the create and update arms of the detail upsert", () => {
    const session = parsedOldDesktopSession();

    const { columns } = toIndexBoundAttributionColumns(session);
    const updatePatch = toNonNullAttributionPatch(columns);

    expect(columns).not.toHaveProperty("sourceArtifactId");
    expect(columns).not.toHaveProperty("baseBranch");
    expect(Object.values(columns)).not.toContain(
      OLD_DESKTOP_SOURCE_ARTIFACT_ID
    );
    expect(Object.values(columns)).not.toContain(OLD_DESKTOP_BASE_BRANCH);
    expect(updatePatch).toEqual({
      repositoryFullName: REPOSITORY_FULL_NAME,
      worktreePath: WORKTREE_PATH,
    });
  });
});
