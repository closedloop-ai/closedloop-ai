import { ArtifactType } from "@repo/api/src/types/artifact";
import { DocumentStatus } from "@repo/api/src/types/document";
import { DOCUMENT_SUMMARY_WINDOW_DAYS } from "@repo/api/src/types/document-list-summary";
import {
  ProjectStatus,
  type ProjectWithDetails,
} from "@repo/api/src/types/project";
import { projectArtifactBoardFilterSearch } from "@repo/api/src/types/project-artifact-board-page";
import {
  HierarchyAvailability,
  PROJECT_TREE_CONTRACT_VERSION,
  TreeTruncationReason,
} from "@repo/api/src/types/project-tree";
import { render } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { ArtifactCostCardKey } from "../../../artifacts/components/artifact-cost-cards";
import { ARTIFACT_COST_PER_ARTIFACT_KEY } from "../../../artifacts/components/artifact-list-model";
import { makeTreeArtifact } from "../../../documents/lib/__tests__/tree-fixtures";
import {
  DOCUMENTS_SUMMARY_UNAVAILABLE_DETAILS,
  DocumentsSummaryUnavailableReason,
} from "../../../documents/lib/documents-summary-cards";
import {
  initialArtifactFilters,
  RELATED_SESSIONS_COLUMN_ID,
} from "../../../shared/components/generic-artifact-surface/preview/components/artifact-list-model";
import { FeatureFlagAdapterProvider } from "../../../shared/feature-flags/provider";
import { createStaticFeatureFlagAdapter } from "../../../shared/feature-flags/static-feature-flag-adapter";
import { ARTIFACT_LIST_SUMMARY_FEATURE_FLAG_KEY } from "../../../shared/lib/feature-flags";
import { sessionCostCoverageCaption } from "../../../shared/lib/session-cost";
import type { ProjectBoardListToolbar } from "../../lib/project-artifact-board-list-filters";
import { projectArtifactListRow } from "../../lib/project-artifact-list-adapter";
import { projectArtifactReadModel } from "../../lib/project-artifact-read-model";
import { ProjectArtifactSummary } from "../project-artifact-summary";
import { projectTabLabel } from "../project-tabs-toggle";

const mocks = vi.hoisted(() => ({
  bar: vi.fn(),
  costs: vi.fn(),
  summary: vi.fn(),
}));
vi.mock("../../../artifacts/components/artifact-bar", () => ({
  ArtifactBar: (props: unknown) => {
    mocks.bar(props);
    return null;
  },
}));
vi.mock("../../../documents/hooks/use-documents-costs", () => ({
  useDocumentsCosts: (...args: unknown[]) => mocks.costs(...args),
}));
vi.mock("../../../documents/hooks/use-documents-summary", () => ({
  useDocumentsSummary: (...args: unknown[]) => mocks.summary(...args),
}));

const project: ProjectWithDetails = {
  id: "project",
  organizationId: "org",
  name: "Project",
  description: null,
  priority: null,
  status: ProjectStatus.InProgress,
  assigneeId: null,
  createdById: "user",
  slug: "PRO-1",
  targetDate: null,
  codebaseSummary: null,
  lastIndexedAt: null,
  settings: {},
  sortOrder: null,
  createdAt: new Date(0),
  updatedAt: new Date(0),
  completionPercentage: 67,
  teams: [],
};
const document = makeTreeArtifact("document", ArtifactType.Document);
const branch = makeTreeArtifact("branch", ArtifactType.Branch);
const model = projectArtifactReadModel({
  nodes: [
    { root: document, children: [] },
    { root: branch, children: [] },
  ],
  externalParents: [],
});
const rows = [document, branch].map((artifact) =>
  projectArtifactListRow(artifact, null, project.name, Date.now())
);
const PROJECT_COST_SCOPE = {
  allArtifactTypes: true,
  projectId: project.id,
};
const EMPTY_LIST_TOOLBAR: ProjectBoardListToolbar = {
  customFieldRangeColumnIds: new Set(),
  dateDimension: { present: false },
  extensionFilters: {},
  filters: initialArtifactFilters,
};
const visibleMetricKeys = new Set([
  "project-completion",
  "artifact-count",
  ArtifactCostCardKey.Total,
  "metric-five",
]);

beforeEach(() => {
  vi.clearAllMocks();
  mocks.costs.mockReturnValue({
    data: { totalEstimatedCost: 12, medianEstimatedCost: 6 },
    isError: false,
    isLoading: false,
  });
  mocks.summary.mockReturnValue({
    data: undefined,
    isError: false,
    isLoading: false,
  });
});

function renderSummary(
  overrides: Partial<Parameters<typeof ProjectArtifactSummary>[0]> = {},
  enabledFlags: readonly string[] = [ARTIFACT_LIST_SUMMARY_FEATURE_FLAG_KEY]
) {
  render(
    <FeatureFlagAdapterProvider
      adapter={createStaticFeatureFlagAdapter({ enabledFlags })}
    >
      <ProjectArtifactSummary
        failed={false}
        filterScope={undefined}
        filtersActive={false}
        listToolbar={EMPTY_LIST_TOOLBAR}
        loading={false}
        matchingArtifacts={rows}
        model={model}
        project={project}
        visibleMetricKeys={visibleMetricKeys}
        {...overrides}
      />
    </FeatureFlagAdapterProvider>
  );
}

function mount(
  overrides: Partial<Parameters<typeof ProjectArtifactSummary>[0]> = {}
) {
  renderSummary(overrides);
  const props = mocks.bar.mock.lastCall?.[0] as {
    metrics: { key: string; value: string | number | null }[];
  };
  return Object.fromEntries(
    props.metrics.map((metric) => [metric.key, metric.value])
  );
}

describe("ISS-13716 Projects summary band gate", () => {
  it("renders no band while artifact-list-summary is off", () => {
    renderSummary({}, []);
    expect(mocks.bar).not.toHaveBeenCalled();
  });

  it("issues no cost read while artifact-list-summary is off", () => {
    renderSummary({ matchingArtifacts: [rows[0]] }, []);
    expect(mocks.costs).not.toHaveBeenCalled();
  });

  it("renders the band once artifact-list-summary is on", () => {
    renderSummary();
    expect(mocks.bar).toHaveBeenCalled();
  });
});

describe("project summary cohort and unavailable states", () => {
  it("counts mixed matching artifacts while keeping completion over the project's canonical population", () => {
    const values = mount({
      filterScope: undefined,
      filtersActive: true,
      matchingArtifacts: [rows[1]],
    });
    expect(values["artifact-count"]).toBe("1");
    expect(values["project-completion"]).toBe("67%");
    expect(values["metric-five"]).toBe(0);
    expect(mocks.costs).toHaveBeenCalledWith({}, { enabled: false }, undefined);
  });

  it("ISS-13631 counts matching artifacts updated inside the window, at its boundary", () => {
    const windowMinutes = DOCUMENT_SUMMARY_WINDOW_DAYS * 24 * 60;
    const matching = [0, windowMinutes, windowMinutes + 1].map(
      (updatedAgoMinutes) => ({ ...rows[0], updatedAgoMinutes })
    );
    expect(mount({ matchingArtifacts: matching })["metric-five"]).toBe(2);
    expect(mount({ matchingArtifacts: [] })["metric-five"]).toBe(0);
  });

  it("ISS-13631 withholds the count while a parent's children are only partly loaded", () => {
    const partial = {
      ...model,
      hierarchyByArtifactId: new Map([
        [
          document.id,
          {
            availability: HierarchyAvailability.Partial,
            childCount: 101,
            nextCursor: "next",
          },
        ],
      ]),
    };
    expect(mount({ model: partial })["metric-five"]).toBeNull();
  });

  it("ISS-14609 states the server's exact total, never the loaded prefix, while children are partly loaded", () => {
    const partial = {
      ...model,
      hierarchyByArtifactId: new Map([
        [
          document.id,
          {
            availability: HierarchyAvailability.Partial,
            childCount: 101,
            nextCursor: "next",
          },
        ],
      ]),
    };
    expect(mount({ model: partial })["artifact-count"]).toBeNull();
    expect(
      mount({
        model: {
          ...partial,
          artifactTotals: {
            all: 103,
            prds: 1,
            features: 0,
            plans: 0,
            branches: 102,
          },
        },
      })["artifact-count"]
    ).toBe("103");
  });

  it("sends a narrowed view's filters as the predicate, never its ids", () => {
    mount({
      category: "documents",
      filterScope: { status: [DocumentStatus.Draft] },
      filtersActive: true,
      matchingArtifacts: [rows[0]],
    });
    expect(mocks.costs).toHaveBeenCalledWith(
      {},
      { enabled: true },
      { projectId: project.id, status: [DocumentStatus.Draft] }
    );
    expect(mocks.costs.mock.lastCall?.[2]).not.toHaveProperty("artifactIds");
  });

  it("ISS-14615 prices a filtered All Artifacts view by its list filters, branches included", () => {
    mount({
      filterScope: { status: [DocumentStatus.Draft] },
      filtersActive: true,
      listToolbar: {
        ...EMPTY_LIST_TOOLBAR,
        filters: { ...initialArtifactFilters, mineOnly: true },
      },
    });
    expect(mocks.costs).toHaveBeenCalledWith(
      {},
      { enabled: true },
      {
        projectId: project.id,
        projectListFilters: projectArtifactBoardFilterSearch({
          mineOnly: true,
        }),
      }
    );
  });

  it("ISS-14615 keeps a related sessions filter on an All Artifacts view unpriced", () => {
    mount({
      filtersActive: true,
      listToolbar: {
        ...EMPTY_LIST_TOOLBAR,
        extensionFilters: {
          [RELATED_SESSIONS_COLUMN_ID]: { selectedValues: [project.id] },
        },
      },
    });
    expect(mocks.costs).toHaveBeenCalledWith({}, { enabled: false }, undefined);
  });

  it("ISS-13559 prices the whole project by predicate, not by its id list", () => {
    mount();
    expect(mocks.costs.mock.lastCall?.[2]).toEqual(PROJECT_COST_SCOPE);
  });

  it("prices the whole project while its tree is still paging", () => {
    const partialTree = projectArtifactReadModel({
      nodes: [
        {
          root: document,
          children: [],
          hierarchy: {
            childCount: 400,
            availability: HierarchyAvailability.Partial,
            nextCursor: "next",
          },
        },
      ],
      externalParents: [],
    });

    mount({ matchingArtifacts: [rows[0]], model: partialTree });

    expect(mocks.costs.mock.lastCall?.[2]).toEqual(PROJECT_COST_SCOPE);
    expect(mocks.costs.mock.lastCall?.[1]).toEqual({ enabled: true });
  });

  it("renders server-priced costs before reading the next root page", () => {
    const rootPage = projectArtifactReadModel({
      nodes: [{ root: document, children: [] }],
      externalParents: [],
      hierarchy: {
        contractVersion: PROJECT_TREE_CONTRACT_VERSION,
        capabilities: {
          childPaging: true,
          rootPaging: true,
          exactPlacement: false,
          maxVisibleLevels: 4,
          mutationVersion: "version",
        },
        diagnostics: [],
        diagnosticsComplete: false,
        rootNextCursor: "next-root",
      },
      truncation: {
        anchorsIncluded: 1,
        anchorsMatchedAtLeast: 2,
        reasons: [TreeTruncationReason.AnchorCap],
      },
    });

    const values = mount({ matchingArtifacts: [rows[0]], model: rootPage });
    expect(mocks.costs).toHaveBeenCalledWith(
      {},
      { enabled: true },
      PROJECT_COST_SCOPE
    );
    expect(values[ArtifactCostCardKey.Total]).toBe("$12.00");
    expect(values["artifact-count"]).toBeNull();
  });

  it.each([
    HierarchyAvailability.Unavailable,
    HierarchyAvailability.Error,
    HierarchyAvailability.PermissionHidden,
  ])("prices the whole project when a child read is %s", (availability) => {
    const unreadable = projectArtifactReadModel({
      nodes: [
        {
          root: document,
          children: [],
          hierarchy: { childCount: 2, availability },
        },
      ],
      externalParents: [],
    });

    const values = mount({ matchingArtifacts: [rows[0]], model: unreadable });

    expect(mocks.costs.mock.lastCall?.[2]).toEqual(PROJECT_COST_SCOPE);
    expect(values["metric-five"]).toBeNull();
  });

  it("prices a filter-narrowed population by predicate", () => {
    const second = makeTreeArtifact("document-two", ArtifactType.Document);
    const twoDocuments = projectArtifactReadModel({
      nodes: [
        { root: document, children: [] },
        { root: second, children: [] },
      ],
      externalParents: [],
    });

    mount({
      category: "documents",
      filterScope: { search: "alpha" },
      filtersActive: true,
      matchingArtifacts: [rows[0]],
      model: twoDocuments,
    });

    expect(mocks.costs.mock.lastCall?.[2]).toEqual({
      projectId: project.id,
      search: "alpha",
    });
    expect(mocks.costs.mock.lastCall?.[1]).toEqual({ enabled: true });
  });

  it("prices a mixed-artifact project rather than withholding both cards", () => {
    const values = mount();
    expect(values["artifact-count"]).toBe("2");
    expect(values[ArtifactCostCardKey.Total]).toBe("$12.00");
    expect(mocks.costs).toHaveBeenCalledWith(
      {},
      { enabled: true },
      PROJECT_COST_SCOPE
    );
  });

  it("distinguishes a genuine zero completion from an empty completion population", () => {
    expect(
      mount({ project: { ...project, completionPercentage: 0 } })[
        "project-completion"
      ]
    ).toBe("0%");
    expect(
      mount({
        project: {
          ...project,
          completionPercentage: 0,
          completionPopulationEmpty: true,
        },
      })["project-completion"]
    ).toBeNull();
  });

  it.each([
    { loading: true },
    { failed: true },
    {
      model: {
        ...model,
        truncation: {
          reasons: [TreeTruncationReason.NodeBudget],
          anchorsIncluded: 2,
          anchorsMatchedAtLeast: 3,
        },
      },
    },
  ])(
    "withholds counts and cost reads for an incomplete cohort: %j",
    (state) => {
      const values = mount(state);
      expect(values["artifact-count"]).toBeNull();
      expect(values["metric-five"]).toBeNull();
      expect(values[ArtifactCostCardKey.Total]).toBe("—");
      expect(mocks.costs).toHaveBeenCalledWith(
        {},
        { enabled: false },
        expect.anything()
      );
    }
  );

  it.each([
    [{ loading: true }, true],
    [{ loading: true, failed: true }, false],
    [{}, false],
  ])("ISS-14567 hands the band its pending read: %j", (state, loading) => {
    renderSummary(state);
    expect(mocks.bar).toHaveBeenLastCalledWith(
      expect.objectContaining({ loading })
    );
  });

  it("keeps a failed cost read unknown without hiding a known artifact count", () => {
    mocks.costs.mockReturnValue({
      data: undefined,
      isError: true,
      isLoading: false,
    });
    const values = mount({ matchingArtifacts: [rows[0]] });
    expect(values["artifact-count"]).toBe("1");
    expect(values[ArtifactCostCardKey.Total]).toBe("—");
  });
});

describe("project summary partial-coverage cost cards", () => {
  const coverage = {
    documentCount: 3,
    measuredDocumentCount: 2,
    unknownDocumentCount: 1,
  };

  function mountCards() {
    renderSummary({ matchingArtifacts: [rows[0]] });
    const props = mocks.bar.mock.lastCall?.[0] as {
      metrics: {
        key: string;
        value: string | number | null;
        detail?: string;
        unitLabel?: unknown;
      }[];
    };
    return Object.fromEntries(
      props.metrics.map((metric) => [metric.key, metric])
    );
  }

  it("captions the measured-subset total with the listing's coverage caption", () => {
    mocks.costs.mockReturnValue({
      data: {
        coverage,
        measuredSubsetTotalEstimatedCost: 8,
        measuredSubsetMedianEstimatedCost: 5,
      },
      isError: false,
      isLoading: false,
    });
    const cards = mountCards();
    expect(cards[ArtifactCostCardKey.Total].value).toBe("$8.00");
    expect(cards[ArtifactCostCardKey.Total].detail).toBe(
      sessionCostCoverageCaption({
        measuredCount: coverage.measuredDocumentCount,
        populationCount: coverage.documentCount,
      })
    );
    expect(cards[ARTIFACT_COST_PER_ARTIFACT_KEY].value).toBe("$4.00");
  });

  it("carries no caption for a fully measured population", () => {
    const cards = mountCards();
    expect(cards[ArtifactCostCardKey.Total].detail).toBeUndefined();
  });
});

describe("ISS-13833 AC-2 no spend against not computed", () => {
  const READ_FAILED_DETAIL =
    DOCUMENTS_SUMMARY_UNAVAILABLE_DETAILS[
      DocumentsSummaryUnavailableReason.ReadFailed
    ];

  function mountCostCards(
    overrides: Partial<Parameters<typeof ProjectArtifactSummary>[0]> = {}
  ) {
    renderSummary({ matchingArtifacts: [rows[0]], ...overrides });
    const props = mocks.bar.mock.lastCall?.[0] as {
      metrics: {
        key: string;
        value: string | number | null;
        detail?: string;
        loading?: boolean;
        muted?: boolean;
      }[];
    };
    return Object.fromEntries(
      props.metrics.map((metric) => [metric.key, metric])
    );
  }

  it.each([ArtifactCostCardKey.Total])(
    "renders %s as a loading card while the project read is in flight",
    (key) => {
      expect(mountCostCards({ loading: true })[key].loading).toBe(true);
    }
  );

  it.each([ArtifactCostCardKey.Total])(
    "renders %s as a loading card while the cost read is in flight",
    (key) => {
      mocks.costs.mockReturnValue({
        data: undefined,
        isError: false,
        isLoading: true,
      });
      expect(mountCostCards()[key].loading).toBe(true);
    }
  );

  it.each([ArtifactCostCardKey.Total])(
    "captions %s with the approved unavailable detail when the project read failed",
    (key) => {
      const card = mountCostCards({ failed: true });
      expect(card[key].detail).toBe(READ_FAILED_DETAIL);
      expect(card[key].muted).toBe(true);
    }
  );

  it("captions a failed cost read that cached nothing", () => {
    mocks.costs.mockReturnValue({
      data: undefined,
      isError: true,
      isLoading: false,
    });
    const cards = mountCostCards();
    expect(cards[ArtifactCostCardKey.Total].detail).toBe(READ_FAILED_DETAIL);
  });

  it("keeps the figures a failed refetch still holds", () => {
    mocks.costs.mockReturnValue({
      data: { medianEstimatedCost: 6, totalEstimatedCost: 12 },
      isError: true,
      isLoading: false,
    });
    const cards = mountCostCards();
    expect(cards[ArtifactCostCardKey.Total].value).toBe("$12.00");
    expect(cards[ArtifactCostCardKey.Total].detail).toBeUndefined();
  });

  it("separates a priced zero from an unreadable figure and from an unpriceable cohort", () => {
    mocks.costs.mockReturnValue({
      data: { medianEstimatedCost: 0, totalEstimatedCost: 0 },
      isError: false,
      isLoading: false,
    });
    const priced = mountCostCards();
    expect(priced[ArtifactCostCardKey.Total].value).toBe("$0.00");
    expect(priced[ArtifactCostCardKey.Total].detail).toBeUndefined();
    expect(priced[ArtifactCostCardKey.Total].loading).toBeFalsy();

    expect(
      mountCostCards({ failed: true })[ArtifactCostCardKey.Total].detail
    ).toBe(READ_FAILED_DETAIL);

    const truncated = mountCostCards({
      model: {
        ...model,
        truncation: {
          anchorsIncluded: 1,
          anchorsMatchedAtLeast: 2,
          reasons: [TreeTruncationReason.NodeBudget],
        },
      },
    });
    expect(truncated[ArtifactCostCardKey.Total].value).toBe("—");
    expect(truncated[ArtifactCostCardKey.Total].detail).toBeUndefined();
    expect(truncated[ArtifactCostCardKey.Total].loading).toBeFalsy();
  });
});

describe("ISS-13833 AC-4 the scope names the population", () => {
  it("names the population by scope, with no id list beside it", () => {
    const second = makeTreeArtifact("document-two", ArtifactType.Document);
    const bothDocuments = projectArtifactReadModel({
      nodes: [
        { root: document, children: [] },
        { root: second, children: [] },
        { root: branch, children: [] },
      ],
      externalParents: [],
    });
    const everyRow = [document, second, branch].map((artifact) =>
      projectArtifactListRow(artifact, null, project.name, Date.now())
    );

    mount({ matchingArtifacts: everyRow, model: bothDocuments });

    expect(mocks.costs.mock.lastCall?.[0]).toEqual({});
    expect(mocks.costs.mock.lastCall?.[2]).toEqual(PROJECT_COST_SCOPE);
  });
});

describe("ISS-13833 AC-1 any-artifact-type project predicate", () => {
  it("asks for every artifact kind in the project, naming no document subtype", () => {
    mount();

    const scope = mocks.costs.mock.lastCall?.[2] as Record<string, unknown>;
    expect(scope.allArtifactTypes).toBe(true);
    expect(scope.projectId).toBe(project.id);
    expect("types" in scope).toBe(false);
  });
});

/**
 * ISS-14615: "Extend it for branches and mixed project filters, including
 * Branches type selection."
 */
describe("ISS-14615 Branches tab cost scope", () => {
  it("prices the project's branches on an unfiltered Branches tab", () => {
    renderSummary({ category: "branches" });

    expect(mocks.costs.mock.lastCall?.[2]).toEqual({
      branchesOnly: true,
      projectId: project.id,
    });
  });

  it("reads no cost scope for a filtered Branches tab it cannot express", () => {
    mocks.costs.mockClear();
    renderSummary({
      category: "branches",
      filterScope: { status: [DocumentStatus.Draft] },
      filtersActive: true,
    });

    expect(mocks.costs.mock.lastCall?.[2]).toBeUndefined();
  });
});

describe("ISS-14609 project matching total", () => {
  const truncated = {
    ...model,
    artifactTotals: {
      all: 640,
      prds: 40,
      features: 400,
      plans: 50,
      branches: 150,
    },
    truncation: {
      anchorsIncluded: 2,
      anchorsMatchedAtLeast: 3,
      reasons: [TreeTruncationReason.NodeBudget],
    },
  };

  function countCard() {
    const props = mocks.bar.mock.lastCall?.[0] as {
      metrics: { key: string; label: string; value: string | null }[];
    };
    return props.metrics.find((metric) => metric.key === "artifact-count");
  }

  it("names a typed view by its tab and counts that category on the server", () => {
    renderSummary({ category: "issues", model: truncated });
    expect(countCard()).toMatchObject({
      label: projectTabLabel("issues"),
      value: "400",
    });
  });

  it("reads the documents summary for a filtered, bounded documents view", () => {
    mocks.summary.mockReturnValue({
      data: {
        neverEdited: 0,
        producedByAgentSessions: 0,
        total: 212,
        updatedInWindow: 0,
        windowDays: DOCUMENT_SUMMARY_WINDOW_DAYS,
      },
      isError: false,
      isLoading: false,
    });
    renderSummary({
      category: "issues",
      filterScope: { status: [DocumentStatus.Draft] },
      filtersActive: true,
      model: truncated,
    });
    expect(countCard()?.value).toBe("212");
    expect(mocks.summary.mock.lastCall?.[1]).toEqual({ enabled: true });
  });

  it("does not read the summary when the loaded tree already holds the population", () => {
    renderSummary({
      category: "issues",
      filterScope: { status: [DocumentStatus.Draft] },
      filtersActive: true,
      matchingArtifacts: [rows[0]],
    });
    expect(countCard()?.value).toBe("1");
    expect(mocks.summary.mock.lastCall?.[1]).toEqual({ enabled: false });
  });
});
