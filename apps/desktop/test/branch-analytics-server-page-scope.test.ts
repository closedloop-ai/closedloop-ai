import { encodeBranchId } from "@repo/api/src/types/branch";
import { BranchListPageMode } from "@repo/api/src/types/branch-list-contract";
import { ArtifactRefRelation } from "@repo/api/src/types/session-artifact-link";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { getSharedBranchAnalytics } from "../src/main/branch/branch-analytics-read.js";
import { projectDesktopCanonicalMetrics } from "../src/main/branch/branch-canonical-metric-projection.js";
import { readBranchCostMetricFacts } from "../src/main/database/branch-cost-window-reads.js";
import { BRANCH_WRITE_METHOD_VALUES } from "../src/main/database/db-constants.js";
import type { SharedBranchesQuery } from "../src/shared/shared-branches-contract.js";
import { type AcDb, seeder, withAcDb } from "./branch-reads-ac-test-helpers.js";

vi.mock(
  "../src/main/branch/shared-branches-default-eligibility.js",
  async (importOriginal) =>
    (
      await import("./helpers/complete-eligibility-snapshot.js")
    ).withCompleteEligibility(await importOriginal())
);

vi.mock(
  "../src/main/branch/branch-canonical-metric-projection.js",
  async (importOriginal) => {
    const actual =
      await importOriginal<
        typeof import("../src/main/branch/branch-canonical-metric-projection.js")
      >();
    return {
      ...actual,
      projectDesktopCanonicalMetrics: vi.fn(
        actual.projectDesktopCanonicalMetrics
      ),
    };
  }
);

vi.mock(
  "../src/main/database/branch-cost-window-reads.js",
  async (importOriginal) => {
    const actual =
      await importOriginal<
        typeof import("../src/main/database/branch-cost-window-reads.js")
      >();
    return {
      ...actual,
      readBranchCostMetricFacts: vi.fn(actual.readBranchCostMetricFacts),
    };
  }
);

const EVENT_AT = "2026-06-01T12:00:00.000Z";
const WRITE = BRANCH_WRITE_METHOD_VALUES[0];
const WEB = { repo: "acme/web", branch: "feature/alpha", cost: 3 };
const API = { repo: "acme/api", branch: "feature/beta", cost: 7 };
const DENOMINATOR_ITEMS_ARG = 10;
const DENOMINATOR_LINK_ROWS_ARG = 11;

describe("Desktop Branch analytics server-page scope", () => {
  beforeEach(() => {
    vi.mocked(projectDesktopCanonicalMetrics).mockClear();
    vi.mocked(readBranchCostMetricFacts).mockClear();
  });

  const requests: [string, SharedBranchesQuery][] = [
    [
      "a server-page repository facet",
      {
        pageMode: BranchListPageMode.Server,
        repositories: [WEB.repo],
      },
    ],
    ["the single-value repo field", { repo: WEB.repo }],
  ];

  for (const [label, request] of requests) {
    it(`scopes the LOC per $ and spend inputs to ${label}`, async () => {
      await withAcDb(async (db) => {
        await seedTwoRepos(db);

        const analytics = await getSharedBranchAnalytics(db, request);

        const webId = encodeBranchId({
          repoFullName: WEB.repo,
          branchName: WEB.branch,
        });
        const call = vi.mocked(projectDesktopCanonicalMetrics).mock.calls[0];
        const denominatorItems = call?.[DENOMINATOR_ITEMS_ARG] as
          | readonly { id: string }[]
          | undefined;
        const denominatorLinks = call?.[DENOMINATOR_LINK_ROWS_ARG] as
          | readonly { sessionId: string }[]
          | undefined;
        expect(denominatorItems?.map((item) => item.id)).toEqual([webId]);
        expect(
          [...new Set(denominatorLinks?.map((link) => link.sessionId))].sort()
        ).toEqual(["session-web"]);

        const costRead = vi.mocked(readBranchCostMetricFacts).mock.calls[0];
        expect(costRead?.[1].cohort).toEqual([
          { repoFullName: WEB.repo, branchName: WEB.branch },
        ]);
        expect(
          costRead?.[1].eligible.map((row) => row.repoFullName).sort()
        ).toEqual([API.repo, WEB.repo]);
        expect(analytics.canonicalMetrics?.aiSpendUsd.current.value).toBe(
          WEB.cost
        );
      });
    });
  }
});

async function seedTwoRepos(db: AcDb): Promise<void> {
  const seed = seeder(db);
  for (const [suffix, fixture] of [
    ["web", WEB],
    ["api", API],
  ] as const) {
    const session = `session-${suffix}`;
    await seed.session(session);
    const artifactId = await seed.branch({
      branch: fixture.branch,
      repo: fixture.repo,
    });
    await seed.link({
      session,
      artifactId,
      method: WRITE,
      relation: ArtifactRefRelation.Created,
      observedAt: "2026-01-01T00:00:00.000Z",
    });
    await db.run(
      `INSERT INTO token_events
         (session_id, transport_id, model, created_at, input_tokens,
          output_tokens, cache_read_tokens, cache_write_tokens,
          cost_usd_estimated)
       VALUES ($1, $2, 'm1', $3, 10, 0, 0, 0, $4)`,
      session,
      `${session}:event`,
      EVENT_AT,
      fixture.cost
    );
  }
}
