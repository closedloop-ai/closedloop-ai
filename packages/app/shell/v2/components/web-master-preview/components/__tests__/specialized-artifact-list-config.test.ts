import {
  ArtifactKind,
  ArtifactStatus,
  type GenericArtifact,
} from "@repo/app/shared/components/generic-artifact-surface/preview/fixtures";
import { MetricPolarity } from "@repo/design-system/components/ui/primitives/metric-polarity";
import { describe, expect, it } from "vitest";
import { sessionRows } from "../../../../../../agents/components/sessions/web-master-legacy-preview/mock";
import type { SpecializedArtifactKind } from "../specialized-artifact-kinds";
import {
  creationConfigForKind,
  listSpecializationForKind,
  middle,
  routeKeyForArtifact,
  statusBoardForKind,
  summaryDefinition,
} from "../specialized-artifact-list-config";

function makeArtifact(overrides: Partial<GenericArtifact>): GenericArtifact {
  return {
    activityCount: 0,
    aiSpend: 0,
    collaborators: [],
    createdAgoDays: 1,
    currentVersion: "1",
    id: "artifact-id",
    kind: ArtifactKind.Issue,
    outcomeScore: 0,
    owner: "Owner",
    ownerInitials: "O",
    project: null,
    relationshipCount: 0,
    repository: null,
    slug: "ART-1",
    status: ArtifactStatus.Active,
    summary: "",
    tags: [],
    timeToReadyMinutes: 0,
    title: "Title",
    updated: "now",
    updatedAgoMinutes: 1,
    ...overrides,
  };
}

describe("creationConfigForKind", () => {
  it("returns the document config", () => {
    const config = creationConfigForKind("documents");
    expect(config.kind).toBe(ArtifactKind.Document);
    expect(config.slugPrefix).toBe("DOC");
    expect(config.fields?.map((field) => field.id)).toEqual([
      "document-type",
      "approval",
    ]);
  });

  it.each(["issues", "issues-v2"] as const)(
    "shares the issue config for %s",
    (kind) => {
      const config = creationConfigForKind(kind);
      expect(config.kind).toBe(ArtifactKind.Issue);
      expect(config.slugPrefix).toBe("FEA");
      expect(config.includeRepository).toBe(true);
      expect(config.fields?.map((field) => field.id)).toEqual([
        "priority",
        "dependencies",
      ]);
    }
  );

  it("returns the agent config", () => {
    const config = creationConfigForKind("agents");
    expect(config.kind).toBe(ArtifactKind.Agent);
    expect(config.slugPrefix).toBe("AGT");
    expect(config.noun).toBe("agentic component");
    expect(config.fields?.map((field) => field.id)).toEqual([
      "component-type",
      "harness",
      "source",
      "definition",
    ]);
  });

  it("returns the prototype config", () => {
    const config = creationConfigForKind("prototypes");
    expect(config.kind).toBe(ArtifactKind.Prototype);
    expect(config.slugPrefix).toBe("PRT");
    expect(config.fields?.map((field) => field.id)).toEqual([
      "prototype-version",
      "preview",
      "branch",
    ]);
  });

  it("falls through to the session config without fields", () => {
    const config = creationConfigForKind("sessions");
    expect(config.kind).toBe(ArtifactKind.Session);
    expect(config.slugPrefix).toBe("SES");
    expect(config.fields).toBeUndefined();
    expect(config.includeRepository).toBeUndefined();
  });
});

describe("statusBoardForKind", () => {
  it("locks sessions and labels the source", () => {
    const board = statusBoardForKind("sessions");
    expect(board.editable).toBe(false);
    expect(board.sourceLabel).toBeTruthy();
  });

  it("keeps every other kind editable with no source label", () => {
    for (const kind of [
      "documents",
      "issues",
      "issues-v2",
      "agents",
      "prototypes",
    ] as const) {
      expect(statusBoardForKind(kind)).toEqual({
        editable: true,
        sourceLabel: undefined,
      });
    }
  });
});

describe("routeKeyForArtifact", () => {
  const artifact = makeArtifact({ id: "the-id", slug: "THE-SLUG" });

  it.each(["documents", "issues", "issues-v2"] as const)(
    "uses the slug for %s",
    (kind) => {
      expect(routeKeyForArtifact(kind, artifact)).toBe("THE-SLUG");
    }
  );

  it.each(["agents", "prototypes", "sessions"] as const)(
    "uses the id for %s",
    (kind) => {
      expect(routeKeyForArtifact(kind, artifact)).toBe("the-id");
    }
  );
});

describe("summaryDefinition", () => {
  it("defaults polarity to Neutral", () => {
    expect(summaryDefinition("k", "L", "w", "h", 3)).toEqual({
      delta: 3,
      deltaPolarity: MetricPolarity.Neutral,
      info: { how: "h", what: "w" },
      key: "k",
      label: "L",
    });
  });

  it("keeps an explicit polarity", () => {
    expect(
      summaryDefinition("k", "L", "w", "h", 3, MetricPolarity.LowerIsBetter)
        .deltaPolarity
    ).toBe(MetricPolarity.LowerIsBetter);
  });
});

describe("middle", () => {
  it("returns 0 for an empty series", () => {
    expect(middle([])).toBe(0);
  });

  it("returns the center of an odd series after sorting", () => {
    expect(middle([9, 1, 5])).toBe(5);
  });

  it("averages the two center values of an even series", () => {
    expect(middle([4, 1, 3, 2])).toBe(2.5);
  });
});

describe("listSpecializationForKind", () => {
  const standardColumns = [
    "owner",
    "collaborators",
    "status",
    "relatedSessions",
    "comments",
    "updated",
    "currentVersion",
    "tags",
  ];

  it("builds the agents specialization", () => {
    const spec = listSpecializationForKind("agents");
    expect(spec.defaultVisibleColumnIds).toEqual([
      ...standardColumns,
      "component-type",
      "harness",
      "invocations",
    ]);
    expect(spec.excludedColumnIds).toEqual([]);
  });

  it("builds the prototypes specialization", () => {
    const spec = listSpecializationForKind("prototypes");
    expect(spec.defaultVisibleColumnIds).toEqual([
      ...standardColumns,
      "prototype-version",
      "open-comments",
      "preview",
    ]);
    expect(spec.excludedColumnIds).toEqual([]);
  });

  it("builds documents with no exclusions", () => {
    const spec = listSpecializationForKind("documents");
    expect(spec.excludedColumnIds).toEqual([]);
    expect(spec.defaultVisibleColumnIds).toContain("document-type");
    expect(spec.defaultVisibleColumnIds).toContain("currentVersion");
    expect(spec.metricDefinitions.map((definition) => definition.key)).toEqual([
      "documents",
      "total-cost",
      "median-cost",
      "metric-four",
      "metric-five",
    ]);
  });

  it("builds issues with no exclusions", () => {
    const spec = listSpecializationForKind("issues");
    expect(spec.excludedColumnIds).toEqual([]);
    expect(spec.defaultVisibleColumnIds).toContain("currentVersion");
    expect(spec.defaultVisibleColumnIds).toContain("dependencies");
    expect(spec.defaultVisibleColumnIds).not.toContain("sprint");
    expect(spec.defaultVisibleColumnIds).not.toContain("estimate");
  });

  it("drops currentVersion for issues-v2 but keeps the issue metrics", () => {
    const spec = listSpecializationForKind("issues-v2");
    expect(spec.excludedColumnIds).toEqual(["currentVersion"]);
    expect(spec.defaultVisibleColumnIds).not.toContain("currentVersion");
    expect(spec.defaultVisibleColumnIds).toContain("priority");
    expect(spec.defaultVisibleColumnIds).not.toContain("sprint");
    expect(spec.defaultVisibleColumnIds).not.toContain("estimate");
    expect(spec.metricDefinitions).toBe(
      listSpecializationForKind("issues").metricDefinitions
    );
  });

  it("excludes version and related-session columns for sessions", () => {
    const spec = listSpecializationForKind("sessions");
    expect(spec.excludedColumnIds).toEqual([
      "currentVersion",
      "relatedSessions",
    ]);
    expect(spec.defaultVisibleColumnIds).toContain("api-cost");
  });

  describe("buildSummaryMetrics", () => {
    const artifacts = [
      makeArtifact({
        activityCount: 4,
        aiSpend: 1,
        id: "a",
        outcomeScore: 50,
        status: ArtifactStatus.Active,
      }),
      makeArtifact({
        activityCount: 8,
        aiSpend: 3,
        id: "b",
        outcomeScore: 71,
        status: ArtifactStatus.InReview,
      }),
      makeArtifact({
        activityCount: 1,
        aiSpend: 5,
        id: "c",
        outcomeScore: 10,
        status: ArtifactStatus.Done,
      }),
    ];

    function valuesFor(kind: SpecializedArtifactKind, rows: GenericArtifact[]) {
      return listSpecializationForKind(kind)
        .buildSummaryMetrics(rows)
        .map((metric) => metric.value);
    }

    it("computes document values", () => {
      expect(valuesFor("documents", artifacts)).toEqual([
        "3",
        "$9.00",
        "$3.00",
        "4",
        "50%",
      ]);
    });

    it("computes issue values including the active share", () => {
      expect(valuesFor("issues", artifacts)).toEqual([
        "3",
        "$9.00",
        "$3.00",
        "67%",
        "50%",
      ]);
    });

    it("reuses the issue metrics for issues-v2", () => {
      expect(valuesFor("issues-v2", artifacts)).toEqual(
        valuesFor("issues", artifacts)
      );
    });

    it("reports 0% active for an empty issue list", () => {
      expect(valuesFor("issues", [])).toEqual([
        "0",
        "$0.00",
        "$0.00",
        "0%",
        "0%",
      ]);
    });

    it("sums known session rows and ignores unmatched artifacts", () => {
      const [first, second] = sessionRows;
      if (!(first && second)) {
        throw new Error("sessionRows fixture must hold two rows");
      }
      const rows = [
        makeArtifact({ id: first.id }),
        makeArtifact({ id: second.id }),
        makeArtifact({ id: "no-such-session" }),
      ];
      const api = first.cost + second.cost;
      const subscription = first.apiEquivalentCost + second.apiEquivalentCost;
      expect(valuesFor("sessions", rows)).toEqual([
        "3",
        `$${api.toFixed(2)}`,
        `$${subscription.toFixed(2)}`,
        `$${(api + subscription).toFixed(2)}`,
      ]);
    });

    it("labels metrics with the definitions in order", () => {
      const metrics = listSpecializationForKind("sessions").buildSummaryMetrics(
        []
      );
      expect(metrics.map((metric) => metric.key)).toEqual([
        "sessions",
        "api-cost",
        "estimated-subscription-cost",
        "total-estimated-cost",
      ]);
      expect(metrics.map((metric) => metric.value)).toEqual([
        "0",
        "$0.00",
        "$0.00",
        "$0.00",
      ]);
    });
  });
});
