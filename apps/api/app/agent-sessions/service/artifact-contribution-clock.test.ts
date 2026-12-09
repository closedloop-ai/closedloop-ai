import type { SyncedAgentSession } from "@repo/api/src/types/agent-session";
import { describe, expect, it } from "vitest";
import { resolveArtifactContributionAt } from "./session-slice-links";

const UPDATED_AT = "2026-08-22T12:00:00.000Z";
const ENDED_AT = "2026-08-22T11:00:00.000Z";
const LAST_ACTIVITY_AT = "2026-08-22T10:00:00.000Z";

function session(overrides: Partial<SyncedAgentSession>): SyncedAgentSession {
  return {
    externalSessionId: "ext-1",
    startedAt: "2026-08-22T08:00:00.000Z",
    updatedAt: UPDATED_AT,
    ...overrides,
  } as SyncedAgentSession;
}

describe("resolveArtifactContributionAt (ISS-7669)", () => {
  it("prefers the genuine-activity clock over every other tier", () => {
    expect(
      resolveArtifactContributionAt(
        session({
          lastActivityAt: LAST_ACTIVITY_AT,
          endedAt: ENDED_AT,
          updatedAt: UPDATED_AT,
        })
      )
    ).toEqual(new Date("2026-08-22T10:00:00.000Z"));
  });

  it("falls to the end instant when no activity clock was sent", () => {
    expect(
      resolveArtifactContributionAt(
        session({ endedAt: ENDED_AT, updatedAt: UPDATED_AT })
      )
    ).toEqual(new Date("2026-08-22T11:00:00.000Z"));
  });

  it("falls to the update instant when the session states neither", () => {
    expect(resolveArtifactContributionAt(session({}))).toEqual(
      new Date("2026-08-22T12:00:00.000Z")
    );
  });

  it("skips a null activity clock rather than treating it as a value", () => {
    expect(
      resolveArtifactContributionAt(
        session({ lastActivityAt: null, endedAt: ENDED_AT })
      )
    ).toEqual(new Date("2026-08-22T11:00:00.000Z"));
  });

  it("returns a backlogged session's own instant, not the ingest wall-clock", () => {
    expect(
      resolveArtifactContributionAt(
        session({ lastActivityAt: "2026-07-01T09:00:00.000Z" })
      )
    ).toEqual(new Date("2026-07-01T09:00:00.000Z"));
  });
});
