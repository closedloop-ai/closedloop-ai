import { log } from "@repo/observability/log";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  type MeshDb,
  resetMeshDb,
} from "@/__tests__/support/session-mesh/session-mesh-db.test-helpers";
import { sessionMeshService } from "./service";
import { SESSION_MESH_DELIVERY_OUTCOME_EVENT } from "./service/delivery-outcome-log";

vi.mock("@repo/database", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  withDb: (
    await import(
      "@/__tests__/support/session-mesh/session-mesh-db.test-helpers"
    )
  ).meshWithDb(),
}));

const ORG = "0199a1b2-0000-7000-8000-000000000001";
const USER = "0199a1b2-0000-7000-8000-000000000002";
const MESSAGE_ID = "0199a1b2-0000-7000-8000-0000000000aa";

let db: MeshDb;
let info: ReturnType<typeof spyOnInfo>;

beforeEach(() => {
  db = resetMeshDb();
  info = spyOnInfo();
});
afterEach(() => {
  info.mockRestore();
});

function outcomes(): unknown[] {
  return info.mock.calls
    .map(([line]) => line)
    .filter((line): line is string => typeof line === "string")
    .map((line) => JSON.parse(line))
    .filter((payload) => payload.event === SESSION_MESH_DELIVERY_OUTCOME_EVENT);
}

describe("Session Mesh delivery outcome log (ISS-11432)", () => {
  it("logs a dismissal that changed a row, and nothing for a no-op transition", async () => {
    db.sessionMeshDelivery.updateMany
      .mockResolvedValueOnce({ count: 1 })
      .mockResolvedValueOnce({ count: 0 });
    const input = {
      organizationId: ORG,
      userId: USER,
      agentId: "agent-1",
      messageId: MESSAGE_ID,
      status: "dismissed" as const,
    };

    await sessionMeshService.disposition(input);
    await sessionMeshService.disposition(input);

    expect(outcomes()).toEqual([
      {
        level: "info",
        status: "ok",
        event: "session_mesh_delivery_outcome",
        organizationId: ORG,
        outcome: "dismissed",
        count: 1,
      },
    ]);
  });

  it("logs the number of deliveries a batch acknowledgement changed", async () => {
    db.sessionMeshDelivery.updateManyAndReturn.mockResolvedValue([
      { id: "d-1" },
      { id: "d-2" },
    ]);

    await sessionMeshService.acknowledge({
      organizationId: ORG,
      userId: USER,
      ack: { agentId: "agent-1", messageIds: [MESSAGE_ID] },
    });

    expect(outcomes()).toMatchObject([{ outcome: "acknowledged", count: 2 }]);
  });

  it("logs new feedback by kind and does not log an idempotent replay", async () => {
    const event = { id: "e-1", userId: USER };
    db.sessionMeshMetricEvent.findUnique
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce(event);
    db.sessionMeshMetricEvent.createMany.mockResolvedValueOnce({ count: 1 });
    db.sessionMeshMetricEvent.findUniqueOrThrow.mockResolvedValue(event);
    const input = {
      organizationId: ORG,
      userId: USER,
      idempotencyKey: "fb-1",
      rationale: "read it; did not change the plan",
      kind: "not_useful" as const,
    };

    await sessionMeshService.recordFeedback(input);
    await sessionMeshService.recordFeedback(input);

    expect(outcomes()).toMatchObject([{ outcome: "not_useful", count: 1 }]);
  });
});

function spyOnInfo() {
  return vi.spyOn(log, "info").mockImplementation(() => undefined);
}
