import { describe, expect, it } from "vitest";
import {
  ARTIFACT_PRD,
  PROJECT_LEDGER,
  tokenCapitalizationResponse,
} from "../../components/token-capitalization/__tests__/fixtures/report-usage-fixtures";
import {
  countUsageEvents,
  filterActivities,
  formatTotalCost,
  isCostUnknown,
  type ReportFilters,
  Treatment,
  totalActivities,
} from "../../components/token-capitalization/report-model";
import {
  toTokenCapitalizationReportData,
  windowedReportFilters,
} from "../token-capitalization-report-data";

const FILTERS: ReportFilters = {
  range: "custom",
  team: "all",
  projectId: "all",
  phase: "all",
  treatment: "all",
};

describe("toTokenCapitalizationReportData", () => {
  const data = toTokenCapitalizationReportData(tokenCapitalizationResponse);

  it("leaves every row pending Finance review and every accounting record empty", () => {
    expect(
      new Set(data.activities.map((activity) => activity.treatment))
    ).toEqual(new Set([Treatment.Review]));
    expect(data.financeReviews).toEqual([]);
    expect(data.recognitionEvidence).toEqual([]);
    expect(data.costAttributions).toEqual([]);
    expect(data.activityClassifications).toEqual([]);
    expect(data.mappings).toEqual([]);
  });

  it("carries project names and teams but no fabricated accounting field", () => {
    expect(data.projects.find((p) => p.id === PROJECT_LEDGER.id)).toEqual({
      id: PROJECT_LEDGER.id,
      name: PROJECT_LEDGER.name,
      team: PROJECT_LEDGER.teamName,
      costCenter: null,
      assetCode: null,
      authorizedAt: null,
      requirementsAt: null,
      uncertaintyResolvedAt: null,
      readyAt: null,
      authorizationArtifactId: null,
      artifactIds: [],
    });
  });

  it("keeps an unpriced group's cost unknown instead of zero", () => {
    const unpriced = data.activities.find(
      (row) => row.id === "ledger-unpriced"
    );
    expect(unpriced?.costCents).toBeNull();
    expect(unpriced?.sourceCostUsdEstimated).toBeUndefined();
    expect(totalActivities(data.activities).costCents).toBeCloseTo(250, 8);
  });

  it("renders a group with no recorded cost as unknown, not $0", () => {
    const unpriced = data.activities.filter(
      (row) => row.id === "ledger-unpriced"
    );
    expect(isCostUnknown(totalActivities(unpriced))).toBe(true);
    expect(formatTotalCost(totalActivities(unpriced))).toBe("Not recorded");
    expect(isCostUnknown(totalActivities(data.activities))).toBe(false);
    expect(isCostUnknown(totalActivities([]))).toBe(false);
  });

  it("carries each group's last recorded usage", () => {
    expect(
      data.activities.find((row) => row.id === "ledger-unpriced")
        ?.lastUsageTimestamp
    ).toBe("2026-10-21T10:05:00.000Z");
  });

  it("drills into the unassigned team: rows whose project has no single team or no project", () => {
    const filters = windowedReportFilters(
      { ...FILTERS, team: "unassigned" },
      tokenCapitalizationResponse
    );
    expect(
      filterActivities(data, filters)
        .map((row) => row.id)
        .sort()
    ).toEqual(["loose-unclassified", "search-review"]);
  });

  it("counts the recorded events each group aggregates", () => {
    expect(countUsageEvents(data.activities)).toBe(10);
    expect(data.activities).toHaveLength(4);
  });

  it("attaches the allocation kernel's recipients to the session's rows only", () => {
    const ledger = data.activities.filter(
      (row) => row.sessionId === "session-ledger"
    );
    expect(ledger.map((row) => row.relatedArtifactIds)).toEqual([
      [ARTIFACT_PRD.id],
      [ARTIFACT_PRD.id],
    ]);
    expect(
      data.activities.find((row) => row.sessionId === "session-search")
        ?.relatedArtifactIds
    ).toEqual([]);
    expect(data.artifacts).toEqual([
      expect.objectContaining({ id: ARTIFACT_PRD.id, key: ARTIFACT_PRD.slug }),
    ]);
  });

  it("renders a missing phase and actor with the surface's existing unknown states", () => {
    const loose = data.activities.find(
      (row) => row.id === "loose-unclassified"
    );
    expect(loose?.phase).toBe("Not classified");
    expect(loose?.actor).toBe("Not recorded");
    expect(loose?.projectId).toBeNull();
  });
});

describe("windowedReportFilters", () => {
  it("pins the report window to the server's half-open window", () => {
    const data = toTokenCapitalizationReportData(tokenCapitalizationResponse);
    const filters = windowedReportFilters(
      { ...FILTERS, phase: "review" },
      tokenCapitalizationResponse
    );

    expect(filters).toMatchObject({
      range: "custom",
      startAt: "2026-09-29T00:00:00",
      endAt: "2026-10-29T00:00:00",
      phase: "review",
    });
    expect(filterActivities(data, { ...filters, phase: "all" })).toHaveLength(
      4
    );
    expect(filterActivities(data, filters).map((row) => row.id)).toEqual([
      "search-review",
    ]);
  });
});
