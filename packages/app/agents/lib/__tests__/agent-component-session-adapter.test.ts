import type { AgentSessionListItem } from "@repo/api/src/types/agent-session";
import { SESSION_STATUS } from "@repo/api/src/types/session-status";
import { createAgentSessionListItemFixture } from "@repo/app/agents/components/sessions/session-list-fixtures";
import { makeComponent } from "@repo/app/agents/components/workspace/agent-component-fixtures";
import { describe, expect, it } from "vitest";
import { adaptAgentComponentSessions } from "../agent-component-session-adapter";

describe("adaptAgentComponentSessions — pass-through cardinality and order", () => {
  it.each([0, 1, 3])(
    "emits exactly one row per delivered session (%i)",
    (count) => {
      const sessions = Array.from({ length: count }, (_unused, index) =>
        createAgentSessionListItemFixture({
          id: `session-${index}`,
          name: `Session ${index}`,
        })
      );

      const rows = adaptAgentComponentSessions(COMPONENT, sessions);

      expect(rows.map((row) => row.id)).toEqual(
        sessions.map((session) => session.id)
      );
    }
  );

  it("keeps a session whose optional references are all absent", () => {
    const dangling = createAgentSessionListItemFixture({
      id: "dangling-session",
      name: null,
      project: null,
      repositoryFullName: null,
      sourceArtifactId: null,
      sourceLoopId: null,
    });

    const rows = adaptAgentComponentSessions(COMPONENT, [dangling]);

    expect(rows).toHaveLength(1);
    expect(rows[0]?.id).toBe("dangling-session");
    expect(rows[0]?.name).not.toBe("");
  });
});

describe("adaptAgentComponentSessions — row options reach the row mapper", () => {
  it("resolves a running session's Duration against the injected clock (ISS-4979)", () => {
    const sessions = [runningSession()];

    const early = adaptAgentComponentSessions(COMPONENT, sessions, {
      now: NOW_EARLY,
    });
    const late = adaptAgentComponentSessions(COMPONENT, sessions, {
      now: NOW_LATE,
    });

    expect(early[0]?.durationLabel).not.toBe(late[0]?.durationLabel);
    expect(early[0]?.durationLabel).toBeTruthy();
    expect(late[0]?.durationLabel).toBeTruthy();
  });
});

const COMPONENT = makeComponent({
  id: "component-1",
  name: "Test component",
  sessions: 3,
});

const RUNNING_STARTED_AT = new Date("2026-06-01T12:00:00.000Z");
const RUNNING_LAST_ACTIVITY_AT = new Date("2026-06-01T12:00:00.000Z");
const NOW_EARLY = new Date("2026-06-01T12:05:00.000Z");
const NOW_LATE = new Date("2026-06-01T12:47:00.000Z");

function runningSession(): AgentSessionListItem {
  return createAgentSessionListItemFixture({
    endedAt: null,
    id: "running-session",
    lastActivityAt: RUNNING_LAST_ACTIVITY_AT,
    name: "Still running",
    startedAt: RUNNING_STARTED_AT,
    status: SESSION_STATUS.ACTIVE,
    wallClock: null,
  });
}
