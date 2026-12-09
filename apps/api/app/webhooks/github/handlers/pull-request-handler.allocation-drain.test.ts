import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@repo/database", async () => {
  const { createDatabaseMockModule } = await import(
    "@/__tests__/fixtures/mock-modules"
  );
  return createDatabaseMockModule({
    ChecksStatus: { UNKNOWN: "UNKNOWN", PENDING: "PENDING" },
  });
});
vi.mock("./pull-request-label-reconciliation", () => ({
  reconcilePullRequestLabelsForWebhook: vi.fn().mockResolvedValue(undefined),
}));

import { getMockWithDb } from "@/__tests__/utils/db-helpers";
import {
  recordSessionAllocationInvalidation,
  type SessionAllocationInvalidation,
  setAllocationInvalidationEnqueuer,
} from "@/app/agent-sessions/service/attribution/allocation-invalidation-sink";
import { handlePullRequest } from "./pull-request-handler";

const ORGANIZATION = "aaaaaaaa-aaaa-7aaa-8aaa-aaaaaaaaaaaa";
const SESSION = "cccccccc-cccc-7ccc-8ccc-cccccccccccc";

const event = {
  action: "synchronize",
  installation: { id: 4242 },
  pull_request: { number: 7, node_id: "PR_kwnode" },
  repository: { id: 909, full_name: "closedloop-ai/closedloop-ai" },
} as unknown as Parameters<typeof handlePullRequest>[0];

describe("handlePullRequest allocation drain", () => {
  const mockWithDb = getMockWithDb();
  const order: string[] = [];
  const enqueued: SessionAllocationInvalidation[] = [];

  beforeEach(() => {
    order.length = 0;
    enqueued.length = 0;
    setAllocationInvalidationEnqueuer((input) => {
      order.push("enqueue");
      enqueued.push(input);
      return Promise.resolve();
    });
    mockWithDb.tx = vi.fn(async () => {
      await recordSessionAllocationInvalidation({
        organizationId: ORGANIZATION,
        sessionIds: [SESSION],
      });
      order.push("tx");
    });
  });

  it("enqueues the sessions it invalidated before its transaction returns", async () => {
    await handlePullRequest(event);

    expect(order).toEqual(["enqueue", "tx"]);
    expect(enqueued).toEqual([
      { organizationId: ORGANIZATION, sessionIds: [SESSION] },
    ]);
  });
});
