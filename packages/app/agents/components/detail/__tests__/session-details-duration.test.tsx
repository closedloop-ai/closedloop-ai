import { SESSION_STATUS } from "@repo/api/src/types/session-status";
import { describe, expect, it } from "vitest";
import { createAgentSessionDetailFixture } from "../agent-session-detail-fixtures";
import {
  renderCanonicalSessionDetails,
  sessionDetailsValue,
} from "./session-details-test-helpers";

describe("ISS-10799 Duration in canonical Session Details", () => {
  it("keeps a missing terminal end distinct from a measured zero", () => {
    renderCanonicalSessionDetails(
      createAgentSessionDetailFixture({
        status: SESSION_STATUS.INACTIVE,
        startedAt: new Date("2026-07-30T10:00:00.000Z"),
        endedAt: null,
      })
    );
    expect(sessionDetailsValue("Duration")).toHaveTextContent("—");
    expect(sessionDetailsValue("Duration")).not.toHaveTextContent("0s");
  });

  it("uses the terminal span rather than later synchronization activity", () => {
    renderCanonicalSessionDetails(
      createAgentSessionDetailFixture({
        status: SESSION_STATUS.INACTIVE,
        startedAt: new Date("2026-07-28T14:58:31.028Z"),
        endedAt: new Date("2026-07-29T22:02:53.365Z"),
        lastActivityAt: new Date("2026-08-04T16:58:31.028Z"),
      })
    );
    expect(sessionDetailsValue("Duration")).toHaveTextContent("31h 4m");
    expect(sessionDetailsValue("Duration")).not.toHaveTextContent("170h");
  });
});
