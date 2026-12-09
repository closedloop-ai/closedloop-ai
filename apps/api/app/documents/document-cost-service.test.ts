import { AttributionRelationshipKind } from "@repo/api/src/types/attribution-evidence";
import {
  DocumentType,
  DocumentTypeInput,
  IssueStatus,
} from "@repo/api/src/types/document";
import { documentCostsRequestSchema } from "@repo/api/src/types/document-costs";
import {
  TokenCostBasis,
  TokenCostCompleteness,
} from "@repo/api/src/types/token-cost-provenance";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  createDocumentCostDb,
  type DocumentCostDbState,
  fakeAllocateSessionUsageWindows,
  fakeScopedCostPopulation,
  fakeStoredSessionShares,
  readScopedDocumentCosts,
} from "@/__tests__/support/documents/document-cost.test-db";
import { allocateSessionUsageWindows } from "@/app/agent-sessions/service/attribution/session-allocation-service";
import { toTokenEventCostEvidence } from "@/app/agent-sessions/service/token-event-cost-evidence";
import { readScopedCostPopulation } from "./document-cost-population";
import { documentCostService } from "./document-cost-service";
import { readStoredSessionShares } from "./document-cost-stored-shares";

vi.mock("@repo/database", async (importActual) => {
  const actual = await importActual<typeof import("@repo/database")>();
  return {
    ...actual,
    Prisma: actual.Prisma,
    withDb: Object.assign(vi.fn(), {
      tx: async (run: () => unknown) => await run(),
    }),
    ArtifactType: { DOCUMENT: "DOCUMENT" },
  };
});

vi.mock(
  "@/app/agent-sessions/service/attribution/session-allocation-service",
  () => ({ allocateSessionUsageWindows: vi.fn() })
);

vi.mock("./document-cost-stored-shares", () => ({
  readStoredSessionShares: vi.fn(),
}));

vi.mock("./document-cost-population", async (importActual) => ({
  ...(await importActual<typeof import("./document-cost-population")>()),
  readScopedCostPopulation: vi.fn(),
}));

vi.mock("@/lib/attribution-evidence-policy-feature", async (importActual) => ({
  ...(await importActual<
    typeof import("@/lib/attribution-evidence-policy-feature")
  >()),
  isAttributionEvidenceEnabledForOrganization: vi.fn(async () => true),
}));

import { withDb } from "@repo/database";
import { isAttributionEvidenceEnabledForOrganization } from "@/lib/attribution-evidence-policy-feature";

const docA = "00000000-0000-4000-8000-000000000001";
const docB = "00000000-0000-4000-8000-000000000002";
const sessionA = "00000000-0000-4000-8000-000000000003";
const startDate = "2026-10-01T00:00:00.000Z";
const endDate = "2026-10-02T00:00:00.000Z";
const organizationId = "org-a";
let state: DocumentCostDbState;
const fakeDb = createDocumentCostDb(() => state);

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date("2026-10-02T12:00:00Z"));
  state = {
    docs: [
      { id: docA, organizationId, subtype: DocumentType.Prd },
      { id: docB, organizationId: "org-b", subtype: DocumentType.Doc },
    ],
    links: [
      {
        sessionId: sessionA,
        docId: docA,
        organizationId,
        sourceOrg: organizationId,
        targetOrg: organizationId,
      },
    ],
    sessions: [
      { id: sessionA, organizationId, inputTokens: 40n, estimatedCost: 17 },
    ],
    events: [
      sessionEvent(0, 5, new Date("2026-09-30T23:59:59Z")),
      sessionEvent(1, 2, new Date(startDate)),
      sessionEvent(2, 3, new Date("2026-10-01T12:00:00Z")),
      sessionEvent(3, 7, new Date(endDate)),
    ],
  };
  vi.mocked(withDb).mockImplementation(async (fn) => await fn(fakeDb as never));
  vi.mocked(readScopedCostPopulation).mockImplementation(
    fakeScopedCostPopulation(() => state)
  );
  vi.mocked(readStoredSessionShares).mockImplementation(
    fakeStoredSessionShares(() => state)
  );
  vi.mocked(allocateSessionUsageWindows).mockImplementation(
    fakeAllocateSessionUsageWindows(() => state)
  );
});

afterEach(() => vi.useRealTimers());

function sessionEvent(index: number, cost: number, date: Date) {
  return {
    id: `event-${index}`,
    sessionId: sessionA,
    inputTokens: 10n,
    cost,
    completeness: TokenCostCompleteness.Complete as string | null,
    date,
  };
}

describe("linked document event costs", () => {
  it("uses the canonical complete subtotal across API and subscription estimate lanes", async () => {
    const evidence = toTokenEventCostEvidence({
      externalEventId: "event-cost",
      model: "model",
      inputTokens: 10,
      outputTokens: 0,
      cacheReadTokens: 0,
      cacheWriteTokens: 0,
      createdAt: startDate,
      costSummary: {
        completeness: TokenCostCompleteness.Complete,
        subtotalUsd: 1.25,
        lanes: [
          { basis: TokenCostBasis.ApiEstimated, subtotalUsd: 0.5 },
          { basis: TokenCostBasis.SubscriptionEquivalent, subtotalUsd: 0.75 },
        ],
      },
    });
    state.events[1].cost = evidence.estimatedCost;
    state.events[1].completeness = evidence.costCompleteness;
    expect(
      (
        await documentCostService.read(organizationId, {
          artifactIds: [docA],
          startDate,
          endDate,
        })
      ).artifacts[0].totalEstimatedCost
    ).toBe(4.25);
  });
  it("prices only tokens incurred in the half-open window, including subscription and API event totals", async () => {
    const result = await documentCostService.read(organizationId, {
      artifactIds: [docA],
      startDate,
      endDate,
    });
    expect(scalarCosts(result.artifacts)).toEqual([
      { artifactId: docA, totalEstimatedCost: 5 },
    ]);
  });
  it("deduplicates multiple contributing links to one session", async () => {
    state.links.push({ ...state.links[0] });
    expect(
      (
        await documentCostService.read(organizationId, {
          artifactIds: [docA],
          startDate,
          endDate,
        })
      ).artifacts[0].totalEstimatedCost
    ).toBe(5);
  });
  it("splits a session that wrote two documents between them and excludes cross-org artifacts (ISS-12711)", async () => {
    state.docs.push({
      ...state.docs[0],
      id: "00000000-0000-4000-8000-000000000004",
      subtype: DocumentType.ImplementationPlan,
    });
    state.links.push({ ...state.links[0], docId: state.docs[2].id });
    const result = await documentCostService.read(organizationId, {
      artifactIds: [docA, docB, state.docs[2].id],
      startDate,
      endDate,
    });
    expect(scalarCosts(result.artifacts)).toEqual([
      { artifactId: docA, totalEstimatedCost: 2.5 },
      { artifactId: state.docs[2].id, totalEstimatedCost: 2.5 },
    ]);
  });
  it("leaves a document whose link spans two organizations unknown", async () => {
    state.links[0].sourceOrg = "org-b";
    expect(
      (
        await documentCostService.read(organizationId, {
          artifactIds: [docA],
          startDate,
          endDate,
        })
      ).artifacts.map(withoutTrendline)
    ).toEqual([{ artifactId: docA }]);
  });
  it("excludes an evidence row belonging to another organization", async () => {
    state.links[0].evidenceOrg = "org-b";
    expect(
      (
        await documentCostService.read(organizationId, {
          artifactIds: [docA],
          startDate,
          endDate,
        })
      ).artifacts.map(withoutTrendline)
    ).toEqual([{ artifactId: docA }]);
  });
  it("does not price mere references", async () => {
    state.links[0].evidence = AttributionRelationshipKind.Reference;
    expect(
      (await documentCostService.read(organizationId, { artifactIds: [docA] }))
        .artifacts[0].totalEstimatedCost
    ).toBeUndefined();
  });
  it("keeps a writer with no stored allocation unavailable, never its lifetime spend", async () => {
    state.storedSessions = [];
    expect(
      (
        await documentCostService.read(organizationId, {
          artifactIds: [docA],
          startDate,
          endDate,
        })
      ).artifacts.map(withoutTrendline)
    ).toEqual([{ artifactId: docA }]);
  });
  it("charges the priced part of a partly unpriced window", async () => {
    state.events[1].cost = null;
    expect(
      (
        await documentCostService.read(organizationId, {
          artifactIds: [docA],
          startDate,
          endDate,
        })
      ).artifacts.map(withoutTrendline)
    ).toEqual([{ artifactId: docA, totalEstimatedCost: 3 }]);
  });

  it.each([
    TokenCostCompleteness.Partial,
    TokenCostCompleteness.Unavailable,
    "future-completeness",
  ])("prices an event whose completeness is %s", async (completeness) => {
    state.events[1].completeness = completeness;
    expect(
      (
        await documentCostService.read(organizationId, {
          artifactIds: [docA],
          startDate,
          endDate,
        })
      ).artifacts.map(withoutTrendline)
    ).toEqual([{ artifactId: docA, totalEstimatedCost: 5 }]);
  });

  it("preserves a wholly unpriced window as unavailable", async () => {
    state.events[1].cost = null;
    state.events[2].cost = null;
    expect(
      (
        await documentCostService.read(organizationId, {
          artifactIds: [docA],
          startDate,
          endDate,
        })
      ).artifacts.map(withoutTrendline)
    ).toEqual([{ artifactId: docA }]);
  });
  it("returns a real zero when captured events all occur outside the window", async () => {
    expect(
      (
        await documentCostService.read(organizationId, {
          artifactIds: [docA],
          startDate: "2026-10-03T00:00:00Z",
        })
      ).artifacts.map(withoutTrendline)
    ).toEqual([{ artifactId: docA, totalEstimatedCost: 0 }]);
  });
  it("cannot price a legacy session with no stored allocation", async () => {
    state.storedSessions = [];
    state.events = [];
    expect(
      (
        await documentCostService.read(organizationId, { artifactIds: [docA] })
      ).artifacts.map(withoutTrendline)
    ).toEqual([{ artifactId: docA }]);
  });
});

it("totals a shared session once in the server summary, with each document's median over its share", async () => {
  state.docs[1].organizationId = organizationId;
  state.links.push({ ...state.links[0], docId: docB });
  const result = await readScopedDocumentCosts(organizationId, {
    artifactIds: [],
    scope: {
      types: [DocumentType.Prd, DocumentType.Doc],
      artifactIds: [docA, docB],
    },
    startDate,
    endDate,
  });
  expect(result.totalEstimatedCost).toBe(5);
  expect(result.medianEstimatedCost).toBe(2.5);
  expect(scalarCosts(result.artifacts)).toEqual([
    { artifactId: docA, totalEstimatedCost: 2.5 },
    { artifactId: docB, totalEstimatedCost: 2.5 },
  ]);
});

describe("document cost scope validation", () => {
  it.each([DocumentType.Feature, DocumentTypeInput.Issue])(
    "accepts the production issue subtype %s and lifecycle vocabulary",
    (type) => {
      const request = documentCostsRequestSchema.parse({
        artifactIds: [],
        scope: { types: [type], status: [IssueStatus.InProgress] },
      });
      expect(request.scope).toEqual({
        types: [DocumentType.Feature],
        status: [IssueStatus.InProgress],
      });
    }
  );
  it.each([{ types: [] }, { types: [DocumentType.Template] }])(
    "rejects non-index type selections %j",
    ({ types }) => {
      expect(
        documentCostsRequestSchema.safeParse({
          artifactIds: [],
          scope: { types },
        }).success
      ).toBe(false);
    }
  );
  it("accepts a project-scoped cost read at the parse boundary", () => {
    const parsed = documentCostsRequestSchema.safeParse({
      artifactIds: [],
      scope: {
        projectId: "00000000-0000-4000-8000-00000000000a",
        types: [DocumentType.Prd, DocumentType.Feature],
      },
    });

    expect(parsed.success).toBe(true);
    expect(parsed.success && parsed.data.scope?.projectId).toBe(
      "00000000-0000-4000-8000-00000000000a"
    );
  });

  it("rejects a project id that is not a uuid", () => {
    expect(
      documentCostsRequestSchema.safeParse({
        artifactIds: [],
        scope: { projectId: "not-a-uuid" },
      }).success
    ).toBe(false);
  });

  it("rejects malformed or unknown scope fields", () => {
    expect(
      documentCostsRequestSchema.safeParse({
        artifactIds: [],
        scope: { recencyDays: "30" },
      }).success
    ).toBe(false);
    expect(
      documentCostsRequestSchema.safeParse({
        artifactIds: [],
        scope: { ignoredFilter: true },
      }).success
    ).toBe(false);
  });
});

describe("org-wide issue costs", () => {
  it("prices selected issues while excluding another organization's issue", async () => {
    state.docs[0].subtype = DocumentType.Feature;
    state.docs[1].subtype = DocumentType.Feature;
    const result = await documentCostService.read(organizationId, {
      artifactIds: [docA, docB],
      startDate,
      endDate,
    });
    expect(scalarCosts(result.artifacts)).toEqual([
      { artifactId: docA, totalEstimatedCost: 5 },
    ]);
  });

  it.each([
    { label: "a named Issues selection", types: [DocumentType.Feature] },
    { label: "Documents", types: [DocumentType.Prd] },
    { label: "no types", types: undefined },
    {
      label: "mixed Issues and Documents",
      types: [DocumentType.Feature, DocumentType.Prd],
    },
  ])(
    "reads the stored projection for $label, and never the on-read kernel",
    async ({ types }) => {
      state.docs[0].subtype = types?.[0] ?? DocumentType.Prd;
      await readScopedDocumentCosts(organizationId, {
        artifactIds: [],
        scope: { types, artifactIds: [docA] },
      });
      expect(vi.mocked(readStoredSessionShares)).toHaveBeenCalled();
      expect(vi.mocked(allocateSessionUsageWindows)).not.toHaveBeenCalled();
    }
  );

  it("preserves the existing document-only population when scope types are absent", async () => {
    state.docs[0].subtype = DocumentType.Feature;
    expect(
      await readScopedDocumentCosts(organizationId, {
        artifactIds: [],
        scope: { artifactIds: [docA] },
      })
    ).toMatchObject({ artifacts: [], totalEstimatedCost: 0 });
  });
});

function withoutTrendline({
  trendline: _trendline,
  ...cost
}: {
  artifactId: string;
  totalEstimatedCost?: number;
  trendline?: (number | null)[];
}) {
  return cost;
}
function scalarCosts(
  costs: {
    artifactId: string;
    totalEstimatedCost?: number;
    trendline?: (number | null)[];
  }[]
) {
  return costs.map(withoutTrendline);
}

it("measures actual daily event spend, totalling shared sessions once and taking medians over shares", async () => {
  state.docs[1].organizationId = organizationId;
  state.links.push({ ...state.links[0], docId: docB });
  const result = await readScopedDocumentCosts(organizationId, {
    artifactIds: [],
    scope: {
      types: [DocumentType.Prd, DocumentType.Doc],
      artifactIds: [docA, docB],
    },
  });
  expect(result.trendlines).toEqual({
    startDate: "2026-09-19T00:00:00.000Z",
    endDate: "2026-10-02T12:00:00.000Z",
    totalEstimatedCost: [...new Array(11).fill(0), 5, 5, 7],
    medianEstimatedCost: [...new Array(11).fill(0), 2.5, 2.5, 3.5],
    measuredSubsetTotalEstimatedCost: new Array(14).fill(null),
    measuredSubsetMedianEstimatedCost: new Array(14).fill(null),
    coverage: new Array(14).fill({
      documentCount: 2,
      measuredDocumentCount: 2,
      unknownDocumentCount: 0,
    }),
  });
});

it("keeps incomplete daily pricing as a gap while preserving known days", async () => {
  state.events[1].cost = null;
  state.events[2].cost = null;
  const result = await documentCostService.read(organizationId, {
    artifactIds: [docA],
    startDate,
    endDate,
  });
  expect(result.trendlines?.totalEstimatedCost).toEqual([
    ...new Array(11).fill(0),
    5,
    null,
    7,
  ]);
  expect(result.artifacts[0].trendline).toEqual(
    result.trendlines?.totalEstimatedCost
  );
  expect(result.artifacts[0].totalEstimatedCost).toBeUndefined();
});

it("measures every sparkline day when the list window starts inside the 14 days", async () => {
  const result = await documentCostService.read(organizationId, {
    artifactIds: [docA],
    startDate,
    endDate,
  });
  expect(result.artifacts[0].totalEstimatedCost).toBe(5);
  expect(result.trendlines?.totalEstimatedCost).toEqual([
    ...new Array(11).fill(0),
    5,
    5,
    7,
  ]);
});

it("sums every event on a day without a page bound", async () => {
  state.events = Array.from({ length: 501 }, (_, index) =>
    sessionEvent(index, 1, new Date(startDate))
  );
  const result = await documentCostService.read(organizationId, {
    artifactIds: [docA],
    startDate,
    endDate,
  });
  expect(result.artifacts[0].totalEstimatedCost).toBe(501);
  expect(result.trendlines?.totalEstimatedCost[12]).toBe(501);
});

it("withholds a whole session whose persisted price is corrupt, never a subtotal", async () => {
  state.events[1].cost = -1;
  const result = await documentCostService.read(organizationId, {
    artifactIds: [docA],
    startDate,
    endDate,
  });
  expect(result.trendlines?.totalEstimatedCost).toEqual(
    new Array(14).fill(null)
  );
  expect(result.artifacts[0].totalEstimatedCost).toBeUndefined();
});

it("applies exact scope IDs with organization and subtype authority, preserving explicit empty cohorts", async () => {
  state.docs[0].subtype = DocumentType.Feature;
  state.docs[1].subtype = DocumentType.Feature;
  const result = await readScopedDocumentCosts(organizationId, {
    artifactIds: [],
    scope: { types: [DocumentType.Feature], artifactIds: [docA, docB] },
    startDate,
    endDate,
  });
  expect(result.artifacts.map((artifact) => artifact.artifactId)).toEqual([
    docA,
  ]);
  expect(result.totalEstimatedCost).toBe(5);
  const empty = await readScopedDocumentCosts(organizationId, {
    artifactIds: [],
    scope: { types: [DocumentType.Feature], artifactIds: [] },
  });
  expect(empty.artifacts).toEqual([]);
  expect(empty.totalEstimatedCost).toBe(0);
  expect(empty.trendlines?.totalEstimatedCost).toEqual(new Array(14).fill(0));
  expect(empty.trendlines?.medianEstimatedCost).toEqual(
    new Array(14).fill(null)
  );
});

describe("ISS-12712 AC-6 eligibility for writing cost", () => {
  function linkWithEvidence(evidence: AttributionRelationshipKind) {
    return [
      {
        sessionId: sessionA,
        docId: docA,
        organizationId,
        sourceOrg: organizationId,
        targetOrg: organizationId,
        evidence,
      },
    ];
  }

  async function prdScopeTotal(): Promise<number | undefined> {
    const result = await readScopedDocumentCosts(organizationId, {
      artifactIds: [],
      scope: { types: [DocumentType.Prd], artifactIds: [docA] },
      startDate,
      endDate,
    });
    return result.totalEstimatedCost;
  }

  it("excludes a session whose only evidence is a comment or review", async () => {
    state.links = linkWithEvidence(AttributionRelationshipKind.CommentReview);

    expect(await prdScopeTotal()).toBeUndefined();
  });

  it("includes a session that created the document", async () => {
    state.links = linkWithEvidence(AttributionRelationshipKind.Creation);

    expect(await prdScopeTotal()).toBe(5);
  });
});

describe("ISS-12712 AC-9 the Issues cards do not depend on the policy flag", () => {
  it("renders the same cards with the flag off as with it on", async () => {
    state.docs[0].subtype = DocumentType.Feature;
    const read = () =>
      readScopedDocumentCosts(organizationId, {
        artifactIds: [],
        scope: { types: [DocumentType.Feature], artifactIds: [docA] },
        startDate,
        endDate,
      });
    vi.mocked(isAttributionEvidenceEnabledForOrganization).mockResolvedValue(
      true
    );
    const on = await read();

    vi.mocked(isAttributionEvidenceEnabledForOrganization).mockResolvedValue(
      false
    );

    expect(await read()).toEqual(on);
  });
});
