/**
 * ISS-13945 #8: `GET /branches/analytics`' `request_completed` line carries the
 * time of each phase the read's critical path names, through the real auth
 * wrapper, the real route, the real `readBranchAnalytics` and its real
 * fail-open snapshot. The reads inside each phase are stubbed to spend a
 * distinct, known time on a stubbed clock, so each field is exact and a field
 * carrying another phase's time cannot pass. The metric facts and the
 * attributed-cost read run side by side, so their clock advances to each one's
 * end, never by their sum.
 */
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

// A request with no bearer token routes to `withAuth`; the other two lanes
// are never reached, so their dependency graphs need not load.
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

vi.mock("@/app/branches/branch-read-service/analytics-row-cohorts", () => ({
  loadBranchAnalyticsRowCohorts: vi.fn(),
}));

vi.mock(
  "@/app/branches/branch-read-service/canonical-metric-populations",
  () => ({ loadCanonicalMetricProjectionInputs: vi.fn() })
);

vi.mock("@/app/branches/branch-metric-facts-start", () => ({
  startMetricFactsOnCohort: vi.fn(),
}));

vi.mock("@/app/branches/branch-pensero-window", () => ({
  cohortPenseroReaderForRequest: vi.fn(),
}));

vi.mock("@/app/branches/branch-attributed-session-cost", () => ({
  readBranchAttributedSessionCost: vi.fn(),
}));

vi.mock("@/app/branches/branch-canonical-metric-projection", () => ({
  projectCloudCanonicalMetrics: vi.fn(),
}));

vi.mock("@/app/branches/branch-analytics-kpis", async (importOriginal) => ({
  ...(await importOriginal<
    typeof import("@/app/branches/branch-analytics-kpis")
  >()),
  withCanonicalSpendKpis: vi.fn(),
}));

import { auth } from "@repo/auth/server";
import { withDb } from "@repo/database";
import { log } from "@repo/observability/log";
import { GET as getBranchAnalytics } from "@/app/branches/analytics/route";
import { withCanonicalSpendKpis } from "@/app/branches/branch-analytics-kpis";
import { readBranchAttributedSessionCost } from "@/app/branches/branch-attributed-session-cost";
import { projectCloudCanonicalMetrics } from "@/app/branches/branch-canonical-metric-projection";
import { startMetricFactsOnCohort } from "@/app/branches/branch-metric-facts-start";
import { cohortPenseroReaderForRequest } from "@/app/branches/branch-pensero-window";
import { loadBranchAnalyticsRowCohorts } from "@/app/branches/branch-read-service/analytics-row-cohorts";
import { loadCanonicalMetricProjectionInputs } from "@/app/branches/branch-read-service/canonical-metric-populations";
import { findOrCreateUser } from "@/lib/auth/find-or-create-user";
import { resolveOrgHeader } from "@/lib/auth/resolve-org-header";
import { evaluateServerFeatureFlagForDistinctId } from "@/lib/feature-flags/server-feature-flag-evaluation";
import { REQUEST_COMPLETED_EVENT } from "@/lib/route-utils";
import {
  createMockRequest,
  createMockRouteContext,
  createTestAuthContext,
} from "../utils/auth-helpers";

const CLERK_ORG_ID = "org_clerk_analytics_timing";
const AUTH_MS = 7.4;
const SNAPSHOT_MS = 40.6;
const PENSERO_MS = 11.2;
const METRIC_FACTS_MS = 23.9;
// Longer than the metric facts it runs beside: the census as the long pole.
const ATTRIBUTED_SESSION_COST_MS = 61.7;
const PROJECTION_MS = 5.3;
const SERIALIZATION_MS = 3.8;

const PHASE_FIELDS = [
  "auth_duration_ms",
  "snapshot_duration_ms",
  "pensero_duration_ms",
  "metric_facts_duration_ms",
  "attributed_session_cost_duration_ms",
  "projection_duration_ms",
  "serialization_duration_ms",
] as const;

const SIDE_BY_SIDE_PHASE_FIELDS: readonly string[] = [
  "metric_facts_duration_ms",
  "attributed_session_cost_duration_ms",
];

let clockMs = 0;
let sideBySide: { endMs: number; end: () => void }[] = [];

function spend<T>(ms: number, value: T): Promise<T> {
  clockMs += ms;
  return Promise.resolve(value);
}

/** Spend `ms` from the shared start of the reads awaited together. */
function spendSideBySide<T>(ms: number, value: T): Promise<T> {
  if (sideBySide.length === 0) {
    setTimeout(endSideBySide, 0);
  }
  return new Promise((resolve) => {
    sideBySide.push({ endMs: clockMs + ms, end: () => resolve(value) });
  });
}

async function endSideBySide(): Promise<void> {
  const ending = [...sideBySide].sort((a, b) => a.endMs - b.endMs);
  sideBySide = [];
  for (const { endMs, end } of ending) {
    clockMs = endMs;
    end();
    // The phase that just ended records its time before the next one ends.
    await new Promise((resolve) => setTimeout(resolve, 0));
  }
}

function requestCompletedLine(): Record<string, unknown> | undefined {
  return [...vi.mocked(log.info).mock.calls, ...vi.mocked(log.error).mock.calls]
    .filter(([message]) => message === REQUEST_COMPLETED_EVENT)
    .map(([, fields]) => fields as Record<string, unknown>)[0];
}

function getAnalytics(query = ""): Promise<Response> {
  return getBranchAnalytics(
    createMockRequest({
      url: `http://localhost:3002/branches/analytics${query}`,
    }),
    createMockRouteContext({})
  );
}

describe("GET /branches/analytics request_completed phase time (ISS-13945)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    clockMs = 1000;
    sideBySide = [];
    vi.spyOn(globalThis.performance, "now").mockImplementation(() => clockMs);
    vi.mocked(auth).mockImplementation(() =>
      spend(AUTH_MS, {
        userId: "user_clerk_analytics_timing",
        orgId: CLERK_ORG_ID,
        orgRole: "org:member",
      } as Awaited<ReturnType<typeof auth>>)
    );
    vi.mocked(resolveOrgHeader).mockResolvedValue({
      kind: "session",
      clerkOrgId: CLERK_ORG_ID,
      orgRole: "org:member",
    });
    vi.mocked(findOrCreateUser).mockResolvedValue(createTestAuthContext().user);
    vi.mocked(evaluateServerFeatureFlagForDistinctId).mockResolvedValue(null);
    vi.mocked(withDb.tx).mockImplementation((read) =>
      read({} as Parameters<typeof read>[0])
    );
    vi.mocked(loadBranchAnalyticsRowCohorts).mockImplementation(() =>
      spend(SNAPSHOT_MS, { rows: [], canonicalRows: [] })
    );
    vi.mocked(loadCanonicalMetricProjectionInputs).mockResolvedValue({
      orgMergedPullRequestAdmissionByBranchId: new Map(),
      pushLocEvidence: {} as Awaited<
        ReturnType<typeof loadCanonicalMetricProjectionInputs>
      >["pushLocEvidence"],
    });
    vi.mocked(cohortPenseroReaderForRequest).mockReturnValue(() =>
      spend(PENSERO_MS, null)
    );
    vi.mocked(startMetricFactsOnCohort).mockReturnValue({
      provide: vi.fn(),
      settle: () =>
        spendSideBySide(METRIC_FACTS_MS, [undefined, undefined] as const),
    });
    vi.mocked(readBranchAttributedSessionCost).mockImplementation(() =>
      spendSideBySide(ATTRIBUTED_SESSION_COST_MS, undefined)
    );
    vi.mocked(projectCloudCanonicalMetrics).mockImplementation(() => {
      clockMs += PROJECTION_MS;
      return {} as ReturnType<typeof projectCloudCanonicalMetrics>;
    });
    // The analytics spend their time when the response serializes them.
    vi.mocked(withCanonicalSpendKpis).mockImplementation((analytics) =>
      Object.assign(analytics, {
        toJSON: () => {
          clockMs += SERIALIZATION_MS;
          return {};
        },
      })
    );
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("carries each phase's own time, within the request's duration", async () => {
    const response = await getAnalytics();

    expect(response.status).toBe(200);
    const line = requestCompletedLine();
    expect(line).toMatchObject({
      path: "/branches/analytics",
      status_code: 200,
      auth_duration_ms: Math.floor(AUTH_MS),
      snapshot_duration_ms: Math.floor(SNAPSHOT_MS),
      pensero_duration_ms: Math.floor(PENSERO_MS),
      metric_facts_duration_ms: Math.floor(METRIC_FACTS_MS),
      attributed_session_cost_duration_ms: Math.floor(
        ATTRIBUTED_SESSION_COST_MS
      ),
      projection_duration_ms: Math.floor(PROJECTION_MS),
      serialization_duration_ms: Math.floor(SERIALIZATION_MS),
    });
    expect(line).not.toHaveProperty("invalid_duration_fields");
    const oneAfterAnotherTotal = PHASE_FIELDS.filter(
      (field) => !SIDE_BY_SIDE_PHASE_FIELDS.includes(field)
    ).reduce((total, field) => total + Number(line?.[field]), 0);
    const sideBySideLongest = Math.max(
      ...SIDE_BY_SIDE_PHASE_FIELDS.map((field) => Number(line?.[field]))
    );
    expect(oneAfterAnotherTotal + sideBySideLongest).toBeLessThanOrEqual(
      Number(line?.duration_ms)
    );
  });

  it("omits the phases after a snapshot that failed", async () => {
    vi.mocked(loadBranchAnalyticsRowCohorts).mockImplementation(() => {
      clockMs += SNAPSHOT_MS;
      return Promise.reject(new Error("snapshot failed"));
    });

    const response = await getAnalytics();

    expect(response.status).toBe(500);
    const line = requestCompletedLine();
    expect(line).toMatchObject({
      auth_duration_ms: Math.floor(AUTH_MS),
      snapshot_duration_ms: Math.floor(SNAPSHOT_MS),
    });
    for (const field of PHASE_FIELDS.slice(2)) {
      expect(line).not.toHaveProperty(field);
    }
  });

  it("carries only the auth phase for a query it refuses before reading", async () => {
    const response = await getAnalytics("?limit=not-a-number");

    expect(response.status).toBe(400);
    const line = requestCompletedLine();
    expect(line).toHaveProperty("auth_duration_ms", Math.floor(AUTH_MS));
    for (const field of PHASE_FIELDS.slice(1)) {
      expect(line).not.toHaveProperty(field);
    }
    expect(loadBranchAnalyticsRowCohorts).not.toHaveBeenCalled();
  });
});
