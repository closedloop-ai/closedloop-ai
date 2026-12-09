import {
  InsightsGitHubProvenanceState,
  InsightsPeriod,
  InsightsScope,
} from "@repo/api/src/types/insights";
import { describe, expect, it, vi } from "vitest";

vi.mock("@repo/database", async () =>
  (await import("@/__tests__/support/insights/service.test-db")).databaseMock()
);

import { withDb } from "@repo/database";
import {
  makeFakeDb,
  makeInsightsUserGrant,
  ORG,
} from "@/__tests__/support/insights/service.test-db";
import { GITHUB_REPO_SCOPE } from "@/lib/github/github-connection-credential";
import { insightsService } from "./service";

const ORG_CTX = {
  organizationId: ORG,
  userId: "user-1",
  scope: InsightsScope.Org,
};
const NOW = new Date("2026-06-09T12:00:00.000Z");

async function deliveryProvenanceState(scopes: string[]) {
  const { db } = makeFakeDb({
    activeInstallation: null,
    counts: () => 0,
    userGrant: makeInsightsUserGrant({ scopes }),
  });
  vi.mocked(withDb).mockImplementation((cb) =>
    Promise.resolve(cb(db as never))
  );

  const result = await insightsService.getDelivery(
    ORG_CTX,
    InsightsPeriod.Quarter,
    NOW
  );
  return result.githubProvenance?.state;
}

describe("insightsService.getDelivery GitHub provenance scope floor", () => {
  it("reports a grant below the repo floor as disconnected", async () => {
    await expect(
      deliveryProvenanceState(["read:user", "user:email"])
    ).resolves.toBe(InsightsGitHubProvenanceState.Disconnected);
  });

  it("still reports a repo-scoped grant as active", async () => {
    await expect(deliveryProvenanceState([GITHUB_REPO_SCOPE])).resolves.toBe(
      InsightsGitHubProvenanceState.Active
    );
  });

  it("reports a grant with no scopes at all as disconnected", async () => {
    await expect(deliveryProvenanceState([])).resolves.toBe(
      InsightsGitHubProvenanceState.Disconnected
    );
  });
});
