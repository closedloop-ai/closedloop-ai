import { BranchStatus } from "@repo/api/src/types/branch";
import {
  BranchListPullRequestPresence,
  BranchListSortDirection,
  BranchListSortKey,
} from "@repo/api/src/types/branch-list-contract";
import { buildBranchListQueryIpcRequest } from "@repo/api/src/types/list-query-client-requests";
import { buildBranchServerPageSnapshot } from "@repo/lib/branches/branch-list-page.js";
import {
  branchRow,
  branchServerPageQuery,
} from "@repo/lib/branches/branch-list-page.test-fixtures.js";
import { test } from "vitest";
import { toDesktopBranchServerPageQuery } from "../src/main/branch/branch-server-page-query.js";
import { coerceSharedBranchesQuery } from "../src/main/dashboard/agent-dashboard-ipc-coercion.js";

const NOW = "2026-10-22T12:00:00.000Z";
const STORE_BRANCHES = { small: 500, medium: 5000, large: 20_000 } as const;
const REPOSITORIES = ["acme/web", "acme/api", "acme/desktop", "acme/infra"];
const STATUSES = Object.values(BranchStatus);

const QUERIES = {
  unfiltered: branchServerPageQuery(),
  repoAndStatus: branchServerPageQuery({
    repositories: ["acme/web", "acme/api"],
    statuses: [BranchStatus.Open, BranchStatus.Review],
    sortKey: BranchListSortKey.Changes,
    sortDir: BranchListSortDirection.Asc,
  }),
  linkedPullRequestWindow: branchServerPageQuery({
    pullRequests: [BranchListPullRequestPresence.Linked],
    startDate: "2026-10-01T00:00:00.000Z",
    locMin: 10,
  }),
} as const;

test.for(Object.entries(STORE_BRANCHES))(
  "desktop Branches list read at the %s store size",
  { timeout: 0 },
  async ([size, branches], { bench }) => {
    const rows = syntheticRows(branches);
    for (const [name, legacy] of Object.entries(QUERIES)) {
      const canonical = buildBranchListQueryIpcRequest(legacy) ?? legacy;
      for (const [spelling, request] of [
        ["legacy", legacy],
        ["listQuery", canonical],
      ] as const) {
        const read = () =>
          buildBranchServerPageSnapshot(
            rows,
            toDesktopBranchServerPageQuery(coerceSharedBranchesQuery(request)),
            NOW
          );
        const { page } = read();
        const result = await bench(`${size} ${name} ${spelling}`, read).run({
          retainSamples: true,
        });
        record({
          storeSize: size,
          rows: rows.length,
          query: name,
          spelling,
          samples: result.latency.samplesCount,
          meanMs: result.latency.mean,
          p50Ms: result.latency.p50,
          p75Ms: result.latency.p75,
          p99Ms: result.latency.p99,
          total: page.total,
          pageItems: page.items.length,
          responseBytes: Buffer.byteLength(JSON.stringify(page)),
        });
      }
    }
  }
);

function syntheticRows(count: number) {
  return Array.from({ length: count }, (_, index) =>
    branchRow({
      id: `branch-${index}`,
      branchName: `feature/branch-${index}`,
      repoFullName: REPOSITORIES[index % REPOSITORIES.length] ?? null,
      status: STATUSES[index % STATUSES.length],
      prNumber: index % 3 === 0 ? index : null,
      additions: index % 400,
      deletions: index % 50,
      lastActivityAt: new Date(
        Date.parse(NOW) - (index % 60) * 86_400_000
      ).toISOString(),
    })
  );
}

function record(entry: Record<string, unknown>): void {
  console.info(JSON.stringify(entry));
}
