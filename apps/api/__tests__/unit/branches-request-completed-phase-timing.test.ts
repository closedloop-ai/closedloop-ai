import { BranchListPageMode } from "@repo/api/src/types/branch-list-contract";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@repo/auth/server", () => ({ auth: vi.fn() }));

vi.mock("@repo/observability/log", () => ({
  log: {
    error: vi.fn(),
    flush: vi.fn(async () => undefined),
    info: vi.fn(),
    warn: vi.fn(),
  },
}));

vi.mock("@vercel/functions", () => ({ waitUntil: vi.fn() }));

vi.mock("@/lib/auth/find-or-create-user", () => ({
  findOrCreateUser: vi.fn(),
}));

vi.mock("@/lib/auth/resolve-org-header", () => ({
  resolveOrgHeader: vi.fn(),
}));

vi.mock("@/lib/auth/with-api-key-auth", () => ({ withApiKeyAuth: vi.fn() }));
vi.mock("@/lib/auth/with-desktop-session-auth", () => ({
  withDesktopSessionAuth: vi.fn(),
}));

vi.mock("@/lib/feature-flags/server-feature-flag-evaluation", () => ({
  evaluateServerFeatureFlagForDistinctId: vi.fn(),
}));

vi.mock("@repo/database", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@repo/database")>()),
  withDb: Object.assign(vi.fn(), { tx: vi.fn() }),
}));

vi.mock("@/app/branches/branch-list-projection", async (importOriginal) => ({
  ...(await importOriginal<
    typeof import("@/app/branches/branch-list-projection")
  >()),
  projectBranchListRows: vi.fn(),
  attachBranchListPageCostMetadata: vi.fn(),
}));

vi.mock("@/lib/identifier-utils", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/identifier-utils")>()),
  resolveArtifactIdentifier: vi.fn(),
}));

vi.mock("@/app/artifact-links/service", () => ({
  artifactLinksService: {
    findResolvedLinksPage: vi.fn(),
    findResolvedLinkTreePage: vi.fn(),
  },
}));

import { auth } from "@repo/auth/server";
import { withDb } from "@repo/database";
import { log } from "@repo/observability/log";
import { GET as getResolvedArtifactLinks } from "@/app/artifact-links/resolved/route";
import { artifactLinksService } from "@/app/artifact-links/service";
import {
  attachBranchListPageCostMetadata,
  projectBranchListRows,
} from "@/app/branches/branch-list-projection";
import { BranchListSqlRowKind } from "@/app/branches/branch-list-sql/branch-server-page-sql";
import { GET as getBranches } from "@/app/branches/route";
import { findOrCreateUser } from "@/lib/auth/find-or-create-user";
import { resolveOrgHeader } from "@/lib/auth/resolve-org-header";
import { evaluateServerFeatureFlagForDistinctId } from "@/lib/feature-flags/server-feature-flag-evaluation";
import { resolveArtifactIdentifier } from "@/lib/identifier-utils";
import { REQUEST_COMPLETED_EVENT } from "@/lib/route-utils";
import {
  createMockRequest,
  createMockRouteContext,
  createTestAuthContext,
} from "../utils/auth-helpers";

const ARTIFACT_UUID = "11111111-1111-1111-1111-111111111111";
const CLERK_ORG_ID = "org_clerk_branches_timing";
const STATEMENT_MS = 40.6;
const HYDRATION_MS = 25.7;
const OUTSIDE_PHASES_MS = 3;

let clockMs = 0;

const statement = vi.fn<() => Promise<unknown[]>>();

function requestCompletedLines(): Record<string, unknown>[] {
  return [...vi.mocked(log.info).mock.calls, ...vi.mocked(log.error).mock.calls]
    .filter(([message]) => message === REQUEST_COMPLETED_EVENT)
    .map(([, fields]) => fields as Record<string, unknown>);
}

function getServerPage(): Promise<Response> {
  return getBranches(
    createMockRequest({
      url: `http://localhost:3002/branches?pageMode=${BranchListPageMode.Server}`,
    }),
    createMockRouteContext({})
  );
}

describe("GET /branches request_completed SQL and hydration time (ISS-13152)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    clockMs = 1000;
    vi.spyOn(globalThis.performance, "now").mockImplementation(() => clockMs);
    vi.mocked(auth).mockResolvedValue({
      userId: "user_clerk_branches_timing",
      orgId: CLERK_ORG_ID,
      orgRole: "org:member",
    } as Awaited<ReturnType<typeof auth>>);
    vi.mocked(resolveOrgHeader).mockResolvedValue({
      kind: "session",
      clerkOrgId: CLERK_ORG_ID,
      orgRole: "org:member",
    });
    vi.mocked(findOrCreateUser).mockResolvedValue(createTestAuthContext().user);

    vi.mocked(evaluateServerFeatureFlagForDistinctId).mockImplementation(() => {
      clockMs += OUTSIDE_PHASES_MS;
      return Promise.resolve(null);
    });
    vi.mocked(withDb.tx).mockImplementation((read) =>
      read({ $queryRaw: statement } as unknown as Parameters<typeof read>[0])
    );
    statement.mockImplementation(() => {
      clockMs += STATEMENT_MS;
      return Promise.resolve([
        {
          kind: BranchListSqlRowKind.Total,
          facet: null,
          value: null,
          label: null,
          count: 0,
          ord: null,
        },
      ]);
    });
    vi.mocked(projectBranchListRows).mockImplementation(() => {
      clockMs += HYDRATION_MS;
      return Promise.resolve({
        items: [],
        usageByBranch: { windowed: new Map(), lifetime: new Map() },
      });
    });
    vi.mocked(attachBranchListPageCostMetadata).mockResolvedValue({
      items: [],
    });
    vi.mocked(resolveArtifactIdentifier).mockResolvedValue(ARTIFACT_UUID);
    vi.mocked(artifactLinksService.findResolvedLinksPage).mockResolvedValue({
      items: [],
    });
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("carries the page statement's time and the hydration after it, within the request's duration", async () => {
    const response = await getServerPage();

    expect(response.status).toBe(200);
    expect(statement).toHaveBeenCalledTimes(1);
    const [line] = requestCompletedLines();
    expect(line).toMatchObject({
      path: "/branches",
      status_code: 200,
      sql_duration_ms: Math.floor(STATEMENT_MS),
      sql_attempt_count: 1,
      hydration_duration_ms: Math.floor(HYDRATION_MS),
    });
    expect(
      Number(line?.sql_duration_ms) + Number(line?.hydration_duration_ms)
    ).toBeLessThan(Number(line?.duration_ms));
  });

  it("sums the statement over both fail-open attempts", async () => {
    vi.mocked(projectBranchListRows).mockImplementationOnce(
      (_db, _organizationId, _rows, _query, _permissions, options) => {
        if (options?.enrichment) {
          options.enrichment.failed = true;
        }
        return Promise.reject(new Error("canceling statement"));
      }
    );

    const response = await getServerPage();

    expect(response.status).toBe(200);
    expect(statement).toHaveBeenCalledTimes(2);
    const [line] = requestCompletedLines();
    expect(line).toHaveProperty(
      "sql_duration_ms",
      Math.floor(2 * STATEMENT_MS)
    );
    expect(line).toHaveProperty("sql_attempt_count", 2);
    expect(line).toHaveProperty(
      "hydration_duration_ms",
      Math.floor(HYDRATION_MS)
    );
  });

  it("leaves the phase fields off a route that times no phase, served after /branches", async () => {
    await getServerPage();
    const response = await getResolvedArtifactLinks(
      createMockRequest({
        url: `http://localhost:3002/artifact-links/resolved?artifactId=${ARTIFACT_UUID}&paginated=true`,
      }),
      createMockRouteContext({})
    );

    expect(response.status).toBe(200);
    const lines = requestCompletedLines();
    expect(lines.map((line) => line.path)).toEqual([
      "/branches",
      "/artifact-links/resolved",
    ]);
    expect(lines[0]).toHaveProperty("sql_duration_ms");
    expect(lines[1]).not.toHaveProperty("sql_duration_ms");
    expect(lines[1]).not.toHaveProperty("sql_attempt_count");
    expect(lines[1]).not.toHaveProperty("hydration_duration_ms");
    expect(lines[1]).not.toHaveProperty("invalid_duration_fields");
  });
});
