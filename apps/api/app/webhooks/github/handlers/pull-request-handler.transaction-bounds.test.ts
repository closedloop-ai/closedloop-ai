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
import { pullRequestProviderLockTxOptions } from "@/app/branches/pull-request-provider-lock";
import { handlePullRequest } from "./pull-request-handler";

const event = {
  action: "synchronize",
  installation: { id: 4242 },
  pull_request: { number: 7, node_id: "PR_kwnode" },
  repository: { id: 909, full_name: "closedloop-ai/closedloop-ai" },
} as unknown as Parameters<typeof handlePullRequest>[0];

describe("handlePullRequest transaction bounds", () => {
  const mockWithDb = getMockWithDb();

  beforeEach(() => {
    vi.clearAllMocks();
    mockWithDb.tx = vi.fn().mockResolvedValue(null);
  });

  it("sizes the webhook transaction to the PR-provider lock's worst-case holder", async () => {
    await handlePullRequest(event);

    expect(mockWithDb.tx).toHaveBeenCalledWith(
      expect.any(Function),
      pullRequestProviderLockTxOptions
    );
  });
});
