import { AttributionRelationshipKind } from "@repo/api/src/types/attribution-evidence";
import { DocumentType } from "@repo/api/src/types/document";
import {
  type DocumentCostsResponse,
  documentCostsResponseSchema,
} from "@repo/api/src/types/document-costs";
import { TokenCostCompleteness } from "@repo/api/src/types/token-cost-provenance";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  createDocumentCostDb,
  type DocumentCostDbState,
  emptyDocumentCostState,
  fakeAllocateSessionUsageWindows,
  fakeScopedCostPopulation,
  fakeStoredSessionShares,
  readScopedDocumentCosts,
} from "@/__tests__/support/documents/document-cost.test-db";
import { allocateSessionUsageWindows } from "@/app/agent-sessions/service/attribution/session-allocation-service";
import {
  foldLogicalSessionShare,
  summarizeCostCoverage,
} from "../document-cost-coverage";
import { readScopedCostPopulation } from "../document-cost-population";
import { documentCostService } from "../document-cost-service";
import { readStoredSessionShares } from "../document-cost-stored-shares";

vi.mock("@repo/database", async (importActual) => {
  const actual = await importActual<typeof import("@repo/database")>();
  return {
    ...actual,
    Prisma: actual.Prisma,
    ArtifactType: actual.ArtifactType,
    withDb: Object.assign(vi.fn(), {
      tx: async (run: () => unknown) => await run(),
    }),
  };
});

vi.mock(
  "@/app/agent-sessions/service/attribution/session-allocation-service",
  () => ({ allocateSessionUsageWindows: vi.fn() })
);

vi.mock("../document-cost-population", async (importActual) => ({
  ...(await importActual<typeof import("../document-cost-population")>()),
  readScopedCostPopulation: vi.fn(),
}));

vi.mock("../document-cost-stored-shares", () => ({
  readStoredSessionShares: vi.fn(),
}));

import { withDb } from "@repo/database";

const ORG_A = "org-a";
const ORG_B = "org-b";
const NOW = new Date("2026-10-02T12:00:00Z");
const EVENT_AT = new Date("2026-10-01T06:00:00Z");
const EVENT_DAY = 12;
const BEFORE_SPARKLINE = new Date("2026-09-05T06:00:00Z");
const WINDOW = {
  startDate: "2026-10-01T00:00:00.000Z",
  endDate: "2026-10-02T00:00:00.000Z",
};
const SCOPE = { scope: { types: [DocumentType.Prd] } };

let state: DocumentCostDbState;
let failingSessions: Set<string>;
const fakeDb = createDocumentCostDb(() => state);

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(NOW);
  state = emptyDocumentCostState();
  failingSessions = new Set();
  vi.mocked(withDb).mockImplementation(async (fn) => await fn(fakeDb as never));
  vi.mocked(readScopedCostPopulation).mockImplementation(
    fakeScopedCostPopulation(() => state)
  );
  vi.mocked(allocateSessionUsageWindows).mockImplementation(
    fakeAllocateSessionUsageWindows(
      () => state,
      () => failingSessions
    )
  );
  vi.mocked(readStoredSessionShares).mockImplementation(
    fakeStoredSessionShares(
      () => state,
      () => failingSessions
    )
  );
});

afterEach(() => {
  vi.useRealTimers();
});

function uuid(n: number) {
  return `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
}

function seedDocument(
  n: number,
  sessionCosts: Record<number, number | null>,
  organizationId = ORG_A
) {
  state.docs.push({ id: uuid(n), organizationId, subtype: DocumentType.Prd });
  for (const [sessionN, cost] of Object.entries(sessionCosts)) {
    const sessionId = uuid(Number(sessionN));
    state.links.push({ sessionId, docId: uuid(n), organizationId });
    if (state.sessions.some((session) => session.id === sessionId)) {
      continue;
    }
    state.sessions.push({
      id: sessionId,
      organizationId,
      inputTokens: 10n,
      estimatedCost: 1,
    });
    state.events.push({
      id: `event-${sessionN}`,
      sessionId,
      inputTokens: 10n,
      cost,
      completeness: TokenCostCompleteness.Complete,
      date: EVENT_AT,
    });
  }
}

function readScoped(organizationId = ORG_A) {
  return readScopedDocumentCosts(organizationId, {
    artifactIds: [],
    scope: { ...SCOPE.scope, artifactIds: state.docs.map((doc) => doc.id) },
    ...WINDOW,
  });
}

function seedPartialPopulation() {
  seedDocument(1, { 101: 4 });
  seedDocument(2, { 102: 6 });
  seedDocument(3, { 103: null });
}

function legacyView(response: DocumentCostsResponse) {
  const { trendlines } = response;
  return JSON.parse(
    JSON.stringify({
      artifacts: response.artifacts,
      totalEstimatedCost: response.totalEstimatedCost,
      medianEstimatedCost: response.medianEstimatedCost,
      sessionCosts: response.sessionCosts,
      trendlines: trendlines && {
        startDate: trendlines.startDate,
        endDate: trendlines.endDate,
        totalEstimatedCost: trendlines.totalEstimatedCost,
        medianEstimatedCost: trendlines.medianEstimatedCost,
      },
    })
  );
}

function dayLine(eventDayValue: number | null) {
  const line: (number | null)[] = new Array(14).fill(0);
  line[EVENT_DAY] = eventDayValue;
  return line;
}

describe("scoped document cost coverage (ISS-12598)", () => {
  it("returns a measured zero total with full coverage for an empty population", async () => {
    const result = await readScoped();
    expect(result.totalEstimatedCost).toBe(0);
    expect(result.medianEstimatedCost).toBeUndefined();
    expect(result.measuredSubsetTotalEstimatedCost).toBeUndefined();
    expect(result.measuredSubsetMedianEstimatedCost).toBeUndefined();
    expect(result.coverage).toEqual({
      documentCount: 0,
      measuredDocumentCount: 0,
      unknownDocumentCount: 0,
    });
  });

  it("measures a writer's zero and leaves a document with no writer unknown", async () => {
    seedDocument(1, { 101: 0 });
    seedDocument(2, {});
    const result = await readScoped();
    expect(result).not.toHaveProperty("totalEstimatedCost");
    expect(result.measuredSubsetTotalEstimatedCost).toBe(0);
    expect(result.measuredSubsetMedianEstimatedCost).toBe(0);
    expect(result.coverage).toEqual({
      documentCount: 2,
      measuredDocumentCount: 1,
      unknownDocumentCount: 1,
    });
  });

  it("carries the measured remainder's total and median in subset fields when one document is incomplete", async () => {
    seedPartialPopulation();
    const result = await readScoped();
    expect(result).not.toHaveProperty("totalEstimatedCost");
    expect(result).not.toHaveProperty("medianEstimatedCost");
    expect(result.measuredSubsetTotalEstimatedCost).toBe(10);
    expect(result.measuredSubsetMedianEstimatedCost).toBe(5);
    expect(result.coverage).toEqual({
      documentCount: 3,
      measuredDocumentCount: 2,
      unknownDocumentCount: 1,
    });
  });

  it("omits every total and median for an all-unknown population instead of reporting 0", async () => {
    seedDocument(1, { 101: null });
    seedDocument(2, { 102: null });
    const result = await readScoped();
    expect(result).not.toHaveProperty("totalEstimatedCost");
    expect(result).not.toHaveProperty("medianEstimatedCost");
    expect(result).not.toHaveProperty("measuredSubsetTotalEstimatedCost");
    expect(result).not.toHaveProperty("measuredSubsetMedianEstimatedCost");
    expect(result.coverage).toEqual({
      documentCount: 2,
      measuredDocumentCount: 0,
      unknownDocumentCount: 2,
    });
    expect(result.trendlines?.totalEstimatedCost[EVENT_DAY]).toBeNull();
    expect(
      result.trendlines?.measuredSubsetTotalEstimatedCost?.[EVENT_DAY]
    ).toBeNull();
  });

  it("treats an unpriced session as unknown without erasing priced documents", async () => {
    seedDocument(1, { 101: 3 });
    seedDocument(2, { 102: null });
    const result = await readScoped();
    expect(result.measuredSubsetTotalEstimatedCost).toBe(3);
    expect(result.coverage?.unknownDocumentCount).toBe(1);
  });

  it("charges a shared session's allocated shares, not its whole cost to each document (ISS-12711)", async () => {
    seedDocument(1, { 101: 6 });
    seedDocument(2, { 101: 6 });
    seedDocument(3, { 101: 6, 103: null, 104: 7 });
    const result = await readScoped();
    expect(result.measuredSubsetTotalEstimatedCost).toBe(4);
    expect(result.measuredSubsetMedianEstimatedCost).toBe(2);
    expect(result.coverage?.measuredDocumentCount).toBe(2);
  });

  it("totals a fully measured shared session exactly once across its documents", async () => {
    seedDocument(1, { 101: 6 });
    seedDocument(2, { 101: 6 });
    const result = await readScoped();
    expect(result.totalEstimatedCost).toBe(6);
    expect(result.medianEstimatedCost).toBe(3);
  });

  it("averages the middle two documents for an even full-population median, zeros included", async () => {
    seedDocument(1, { 101: 0 });
    seedDocument(2, { 102: 2 });
    seedDocument(3, { 103: 4 });
    seedDocument(4, { 104: 10 });
    const result = await readScoped();
    expect(result.medianEstimatedCost).toBe(3);
    expect(result.totalEstimatedCost).toBe(16);
  });

  it("carries a partial day's calculable value and coverage in the subset trendlines", async () => {
    seedPartialPopulation();
    const { trendlines } = await readScoped();
    expect(trendlines?.totalEstimatedCost[EVENT_DAY]).toBeNull();
    expect(trendlines?.medianEstimatedCost[EVENT_DAY]).toBeNull();
    expect(trendlines?.measuredSubsetTotalEstimatedCost?.[EVENT_DAY]).toBe(10);
    expect(trendlines?.measuredSubsetMedianEstimatedCost?.[EVENT_DAY]).toBe(5);
    expect(trendlines?.coverage?.[EVENT_DAY]).toEqual({
      documentCount: 3,
      measuredDocumentCount: 2,
      unknownDocumentCount: 1,
    });
    expect(trendlines?.totalEstimatedCost[0]).toBe(0);
    expect(trendlines?.measuredSubsetTotalEstimatedCost?.[0]).toBeNull();
    expect(trendlines?.coverage?.[0]?.unknownDocumentCount).toBe(0);
  });

  it("scopes the population, sessions and coverage to the caller's organization", async () => {
    seedDocument(1, { 101: 4 });
    seedDocument(2, { 102: 100 }, ORG_B);
    seedDocument(3, { 103: null }, ORG_B);
    const orgA = await readScoped(ORG_A);
    expect(orgA.totalEstimatedCost).toBe(4);
    expect(orgA.medianEstimatedCost).toBe(4);
    expect(orgA.coverage).toEqual({
      documentCount: 1,
      measuredDocumentCount: 1,
      unknownDocumentCount: 0,
    });
    const orgB = await readScoped(ORG_B);
    expect(orgB.measuredSubsetTotalEstimatedCost).toBe(100);
    expect(orgB.coverage).toEqual({
      documentCount: 2,
      measuredDocumentCount: 1,
      unknownDocumentCount: 1,
    });
  });
});

describe("writing evidence (ISS-12711)", () => {
  it("leaves a document whose session links all lack evidence unmeasured, not $0", async () => {
    seedDocument(1, { 101: 4 });
    seedDocument(2, { 102: 6 });
    state.links[1].evidence = null;
    const result = await readScoped();
    expect(result.measuredSubsetTotalEstimatedCost).toBe(4);
    expect(result.coverage).toEqual({
      documentCount: 2,
      measuredDocumentCount: 1,
      unknownDocumentCount: 1,
    });
    expect(result.trendlines?.coverage?.[EVENT_DAY]?.unknownDocumentCount).toBe(
      1
    );
  });

  it("leaves a document unmeasured when no session wrote it", async () => {
    seedDocument(1, { 101: 4 });
    state.links[0].evidence = null;
    state.sessions.push({
      id: uuid(102),
      organizationId: ORG_A,
      inputTokens: 0n,
      estimatedCost: null,
    });
    state.links.push({
      sessionId: uuid(102),
      docId: uuid(1),
      organizationId: ORG_A,
      evidence: AttributionRelationshipKind.Usage,
    });
    const result = await readScoped();
    expect(result.coverage?.unknownDocumentCount).toBe(1);
  });

  it("leaves a document holding only read evidence unknown, never a measured zero", async () => {
    seedDocument(1, { 101: 4 });
    seedDocument(2, { 102: 6 });
    state.links[1].evidence = AttributionRelationshipKind.Usage;
    const result = await readScoped();
    expect(result).not.toHaveProperty("totalEstimatedCost");
    expect(result.measuredSubsetTotalEstimatedCost).toBe(4);
    expect(result.coverage?.unknownDocumentCount).toBe(1);
  });

  it("medians over the writers only, so a positive total never medians to zero", async () => {
    seedDocument(1, { 101: 6 });
    seedDocument(2, { 102: 2 });
    seedDocument(3, { 103: 9 });
    seedDocument(4, { 104: 9 });
    seedDocument(5, {});
    state.links[2].evidence = AttributionRelationshipKind.Usage;
    state.links[3].evidence = null;
    const result = await readScoped();
    expect(result.measuredSubsetTotalEstimatedCost).toBe(8);
    expect(result.measuredSubsetMedianEstimatedCost).toBe(4);
    expect(result.coverage).toEqual({
      documentCount: 5,
      measuredDocumentCount: 2,
      unknownDocumentCount: 3,
    });
  });

  it("charges a revising session as well as a creating one", async () => {
    seedDocument(1, { 101: 4 });
    state.links[0].evidence = AttributionRelationshipKind.Revision;
    expect((await readScoped()).totalEstimatedCost).toBe(4);
  });

  it("renders no number for a document whose session fails reconciliation", async () => {
    seedDocument(1, { 101: 4 });
    seedDocument(2, { 102: 6 });
    failingSessions.add(uuid(102));
    const result = await readScoped();
    expect(result).not.toHaveProperty("totalEstimatedCost");
    expect(result.measuredSubsetTotalEstimatedCost).toBe(4);
    expect(result.coverage?.unknownDocumentCount).toBe(1);
  });
});

describe("impossible cost evidence", () => {
  it("leaves a negative cost unknown instead of coercing it", async () => {
    seedDocument(1, { 101: 3 });
    seedDocument(2, { 102: 6 });
    state.events.push({ ...state.events[1], id: "event-negative", cost: -10 });
    const result = await readScoped();
    expect(result.measuredSubsetTotalEstimatedCost).toBe(3);
    expect(result.coverage?.unknownDocumentCount).toBe(1);
  });

  it("leaves a NaN cost a gap in the day and the window, not a failed read", async () => {
    seedDocument(1, { 101: 3 });
    seedDocument(2, { 102: Number.NaN });
    const result = await readScoped();
    expect(
      result.trendlines?.measuredSubsetTotalEstimatedCost?.[EVENT_DAY]
    ).toBe(3);
    expect(result.trendlines?.coverage?.[EVENT_DAY]?.unknownDocumentCount).toBe(
      1
    );
    expect(result.coverage?.unknownDocumentCount).toBe(1);
  });

  it("leaves a negative cost unknown when another event in the window is unpriced", async () => {
    seedDocument(1, { 101: 3 });
    seedDocument(2, { 102: -1 });
    state.events[1].date = BEFORE_SPARKLINE;
    state.events.push({
      ...state.events[1],
      id: "event-unpriced",
      cost: null,
    });
    const result = await readScopedDocumentCosts(ORG_A, {
      artifactIds: [],
      scope: { ...SCOPE.scope, artifactIds: state.docs.map((doc) => doc.id) },
      startDate: "2026-09-01T00:00:00.000Z",
      endDate: WINDOW.endDate,
    });
    expect(result.measuredSubsetTotalEstimatedCost).toBe(3);
    expect(result.coverage?.unknownDocumentCount).toBe(1);
  });

  it("allocates a session shared across a named selection once, never as $0", async () => {
    seedDocument(1, { 9001: 5 });
    seedDocument(2, { 9002: 3 });
    for (let n = 3; n <= 499; n++) {
      seedDocument(n, {});
    }
    seedDocument(500, { 9001: 5 });
    const result = await readScoped();
    expect(result.coverage).toEqual({
      documentCount: 500,
      measuredDocumentCount: 3,
      unknownDocumentCount: 497,
    });
    expect(result.measuredSubsetTotalEstimatedCost).toBe(8);
    expect(result).not.toHaveProperty("totalEstimatedCost");
  });
});

describe("document cost response compatibility", () => {
  it("keeps the legacy fields of a partial named selection identical to the pre-coverage contract", async () => {
    seedPartialPopulation();
    expect(legacyView(await readScoped())).toEqual({
      artifacts: [
        { artifactId: uuid(1), totalEstimatedCost: 4, trendline: dayLine(4) },
        { artifactId: uuid(2), totalEstimatedCost: 6, trendline: dayLine(6) },
        { artifactId: uuid(3), trendline: dayLine(null) },
      ],
      sessionCosts: [
        { sessionId: uuid(1), totalEstimatedCost: 4, trendline: dayLine(4) },
        { sessionId: uuid(2), totalEstimatedCost: 6, trendline: dayLine(6) },
        { sessionId: uuid(3), trendline: dayLine(null) },
      ],
      trendlines: {
        startDate: "2026-09-19T00:00:00.000Z",
        endDate: NOW.toISOString(),
        totalEstimatedCost: dayLine(null),
        medianEstimatedCost: dayLine(null),
      },
    });
  });

  it("keeps the legacy fields of a partial unscoped read identical to the pre-coverage contract", async () => {
    seedPartialPopulation();
    const result = await documentCostService.read(ORG_A, {
      artifactIds: [uuid(1), uuid(2), uuid(3)],
      ...WINDOW,
    });
    expect(legacyView(result)).toEqual({
      artifacts: [
        { artifactId: uuid(1), totalEstimatedCost: 4, trendline: dayLine(4) },
        { artifactId: uuid(2), totalEstimatedCost: 6, trendline: dayLine(6) },
        { artifactId: uuid(3), trendline: dayLine(null) },
      ],
      sessionCosts: [
        { sessionId: uuid(1), totalEstimatedCost: 4, trendline: dayLine(4) },
        { sessionId: uuid(2), totalEstimatedCost: 6, trendline: dayLine(6) },
        { sessionId: uuid(3), trendline: dayLine(null) },
      ],
      trendlines: {
        startDate: "2026-09-19T00:00:00.000Z",
        endDate: NOW.toISOString(),
        totalEstimatedCost: dayLine(null),
        medianEstimatedCost: dayLine(null),
      },
    });
  });

  it("parses an older server response without coverage fields", () => {
    const legacy = {
      artifacts: [],
      totalEstimatedCost: 5,
      medianEstimatedCost: 5,
      trendlines: {
        startDate: "2026-09-19T00:00:00.000Z",
        endDate: NOW.toISOString(),
        totalEstimatedCost: new Array(14).fill(null),
        medianEstimatedCost: new Array(14).fill(null),
      },
    };
    expect(documentCostsResponseSchema.parse(legacy)).toEqual(legacy);
  });

  it("rejects coverage whose counts do not partition the population", () => {
    expect(
      documentCostsResponseSchema.safeParse({
        artifacts: [],
        coverage: {
          documentCount: 2,
          measuredDocumentCount: 2,
          unknownDocumentCount: 1,
        },
      }).success
    ).toBe(false);
  });
});

describe("summarizeCostCoverage", () => {
  it("takes the odd middle over complete documents and keeps proven zeros", () => {
    const costs = new Map([
      ["a", 0],
      ["b", 0],
      ["c", 9],
    ]);
    const summary = summarizeCostCoverage(
      {
        artifactIds: ["a", "b", "c"],
        sessionsByArtifact: new Map([
          ["a", new Set(["s0"])],
          ["b", new Set(["s1"])],
          ["c", new Set(["s2"])],
        ]),
      },
      (id) => costs.get(id)
    );
    expect(summary).toEqual({
      coverage: {
        documentCount: 3,
        measuredDocumentCount: 3,
        unknownDocumentCount: 0,
      },
      total: 9,
      median: 0,
      measuredSubsetTotal: null,
      measuredSubsetMedian: null,
    });
  });
});

describe("foldLogicalSessionShare (ISS-14367)", () => {
  it("sums the stored copies and skips a copy with no allocation", () => {
    expect(foldLogicalSessionShare([undefined, 2, 3])).toBe(5);
  });

  it("is unknown when no copy is stored", () => {
    expect(foldLogicalSessionShare([undefined, undefined])).toBeUndefined();
  });

  it("is unknown when any copy carries tokens no price covers", () => {
    expect(foldLogicalSessionShare([4, null, undefined])).toBeUndefined();
  });

  it("is a measured zero when a stored copy gave the document nothing", () => {
    expect(foldLogicalSessionShare([undefined, 0])).toBe(0);
  });
});
