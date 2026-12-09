import { SESSION_MESH_WAKES_PER_AGENT } from "@repo/api/src/types/session-mesh";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  type MeshDb,
  resetMeshDb,
} from "@/__tests__/support/session-mesh/session-mesh-db.test-helpers";
import { readPendingWakes } from "./wake";

vi.mock("@repo/database", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  withDb: (
    await import(
      "@/__tests__/support/session-mesh/session-mesh-db.test-helpers"
    )
  ).meshWithDb(),
}));

const NOW = new Date("2026-09-25T12:00:00.000Z");
const ORG = "0199a1b2-0000-7000-8000-000000000001";
const USER = "0199a1b2-0000-7000-8000-000000000002";

let db: MeshDb;

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(NOW);
  db = resetMeshDb();
});
afterEach(() => {
  vi.useRealTimers();
});

describe("readPendingWakes", () => {
  it("reads, in one statement, the caller's own sessions with the per-session bound and the current time", async () => {
    db.$queryRaw.mockResolvedValue([]);

    await readPendingWakes({
      organizationId: ORG,
      userId: USER,
      agentIds: ["claude:a", "claude:b"],
    });

    expect(db.$queryRaw).toHaveBeenCalledTimes(1);
    expect(db.sessionMeshDelivery.findMany).not.toHaveBeenCalled();
    expect(db.$queryRaw.mock.calls[0]?.[0]?.values).toEqual([
      ORG,
      USER,
      "claude:a",
      "claude:b",
      NOW,
      SESSION_MESH_WAKES_PER_AGENT,
    ]);
  });

  it("groups the message ids by session in the order read, and leaves out a session with none", async () => {
    db.$queryRaw.mockResolvedValue([
      { agentId: "claude:a", messageId: "m-1" },
      { agentId: "claude:b", messageId: "m-2" },
      { agentId: "claude:a", messageId: "m-3" },
    ]);

    expect(
      await readPendingWakes({
        organizationId: ORG,
        userId: USER,
        agentIds: ["claude:a", "claude:b", "claude:c"],
      })
    ).toEqual([
      { agentId: "claude:a", messageIds: ["m-1", "m-3"] },
      { agentId: "claude:b", messageIds: ["m-2"] },
    ]);
  });

  it("asks the database nothing when no session can be woken", async () => {
    expect(
      await readPendingWakes({
        organizationId: ORG,
        userId: USER,
        agentIds: [],
      })
    ).toEqual([]);
    expect(db.$queryRaw).not.toHaveBeenCalled();
  });
});
