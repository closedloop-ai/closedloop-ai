// @vitest-environment jsdom

import {
  ARTIFACT_STATUS_DETAIL,
  ARTIFACT_STATUS_ROOT,
} from "@repo/api/src/types/artifact-status";
import {
  DocumentStatus,
  DocumentType,
  IssueStatus,
} from "@repo/api/src/types/document";
import { ArtifactCostCardKey } from "@repo/app/artifacts/components/artifact-cost-cards";
import { issuesPrototypeColumns } from "@repo/app/artifacts/components/artifact-list-model";
import { ArtifactSummary } from "@repo/app/artifacts/components/artifact-summary";
import { artifactSummaryScope } from "@repo/app/artifacts/components/artifact-summary-scope";
import { ARTIFACT_GROUP_NO_VALUE } from "@repo/app/shared/components/generic-artifact-surface/preview/components/artifact-list-grouping";
import { initialArtifactFilters } from "@repo/app/shared/components/generic-artifact-surface/preview/components/artifact-list-model";
import type { ArtifactListShellController } from "@repo/app/shared/components/generic-artifact-surface/preview/components/artifact-list-shell-content";
import { ArtifactKind } from "@repo/app/shared/components/generic-artifact-surface/preview/fixtures";
import { UNASSIGNED_ASSIGNEE_LABEL } from "@repo/app/shared/lib/user-utils";
import { createWrapper } from "@repo/app/shared/test-utils";
import { TableDatePreset } from "@repo/design-system/components/ui/table-filters";
import { render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ summary: vi.fn(), costs: vi.fn() }));
vi.mock("../../hooks/use-documents-summary", () => ({
  useDocumentsSummary: mocks.summary,
}));
vi.mock("../../hooks/use-documents-costs", () => ({
  useDocumentsCosts: mocks.costs,
}));
function controller(
  overrides: Partial<ArtifactListShellController> = {}
): ArtifactListShellController {
  return {
    filters: initialArtifactFilters,
    dateDimension: { present: true, range: "30d", setRange: vi.fn() },
    customFieldFilters: {},
    extensionFilters: {},
    extensionColumns: issuesPrototypeColumns(),
    visibleMetricKeys: new Set([
      "documents",
      ArtifactCostCardKey.Total,
      "metric-four",
      "metric-five",
    ]),
    ...overrides,
  } as ArtifactListShellController;
}
function mount(extra: Partial<Parameters<typeof ArtifactSummary>[0]> = {}) {
  return render(
    <ArtifactSummary
      controller={controller()}
      currentUserId="user-1"
      isUnsettled={false}
      readError={false}
      readLoading={false}
      searchParams={{
        types: [
          DocumentType.Prd,
          DocumentType.ImplementationPlan,
          DocumentType.Doc,
        ],
      }}
      {...extra}
    />,
    { wrapper: createWrapper() }
  );
}
beforeEach(() => {
  vi.clearAllMocks();
  mocks.summary.mockReturnValue({
    data: { total: 2, producedByAgentSessions: 1, updatedInWindow: 2 },
    isLoading: false,
    isError: false,
  });
  mocks.costs.mockReturnValue({
    data: { totalEstimatedCost: 1.25, medianEstimatedCost: 0.625 },
    isLoading: false,
    isError: false,
  });
});
const TAG_ID = "00000000-0000-4000-8000-0000000000a1";
const OWNER_ONE = "00000000-0000-4000-8000-0000000000b1";
const OWNER_TWO = "00000000-0000-4000-8000-0000000000b2";

describe("production prototype metrics", () => {
  it("renders exact four shared cards with real canonical counts and currency, without fake deltas", () => {
    const { container } = mount();
    expect(screen.getByText("Documents")).toBeTruthy();
    expect(screen.getByText("Produced by sessions")).toBeTruthy();
    expect(screen.getByText("Updated this week")).toBeTruthy();
    expect(screen.getByText("$1.25")).toBeTruthy();
    expect(screen.queryByText("$0.63")).toBeNull();
    expect(container.textContent).not.toContain("+0%");
    expect(mocks.costs.mock.calls[0]?.[2]).toMatchObject({
      types: expect.any(Array),
    });
  });
  it("keeps cost bounds stable across ordinary rerenders and changes bounds only with selected range", () => {
    const host = mount();
    const before = mocks.costs.mock.calls[0]?.[0];
    host.rerender(
      <ArtifactSummary
        controller={controller()}
        currentUserId="user-1"
        isUnsettled={false}
        readError={false}
        readLoading={false}
        searchParams={{}}
      />
    );
    expect(serverRead(mocks.costs)?.[0]).toEqual(before);
    host.rerender(
      <ArtifactSummary
        controller={controller({
          dateDimension: { present: true, range: "all", setRange: vi.fn() },
        })}
        currentUserId="user-1"
        isUnsettled={false}
        readError={false}
        readLoading={false}
        searchParams={{}}
      />
    );
    expect(serverRead(mocks.costs)?.[0]).toEqual({});
  });
  it("withholds unsettled metrics and requests neither the summary nor costs while the list is unsettled", () => {
    mount({ isUnsettled: true });
    expect(screen.queryByText("$1.25")).toBeNull();
    expect(mocks.costs.mock.calls[0]?.[1]).toEqual({ enabled: false });
    expect(mocks.summary.mock.calls[0]?.[1]).toEqual({ enabled: false });
  });
  it("does not turn omitted cost into zero", () => {
    mocks.costs.mockReturnValue({
      data: { artifacts: [] },
      isLoading: false,
      isError: false,
    });
    mount();
    expect(screen.queryByText("$0.00")).toBeNull();
  });
  it("scopes every metric of a tag filter on the server, not to loaded rows", () => {
    const c = controller({
      filters: { ...initialArtifactFilters, tags: [TAG_ID] },
    });
    mocks.summary.mockReturnValue({
      data: { total: 1, producedByAgentSessions: 1, updatedInWindow: 1 },
      isLoading: false,
      isError: false,
    });
    mount({ controller: c });
    expect(mocks.summary.mock.calls[0]?.[0].artifactIds).toBeUndefined();
    expect(mocks.summary.mock.calls[0]?.[0].tagIds).toEqual([TAG_ID]);
    expect(mocks.summary.mock.calls[0]?.[1]).toEqual({ enabled: true });
    expect(mocks.costs.mock.calls[0]?.[2]).toMatchObject({ tagIds: [TAG_ID] });
    expect(screen.getAllByText("1").length).toBe(3);
  });
});
it("keeps token-incurrence window independent from the artifact Updated filter", () => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date("2026-10-07T12:00:00.000Z"));
  mount({
    controller: controller({
      filters: {
        ...initialArtifactFilters,
        updatedPreset: TableDatePreset.Last24h,
      },
    }),
  });
  const start = mocks.costs.mock.calls[0]?.[0].startDate;
  expect(start).toBe("2026-09-07T12:00:00.000Z");
  expect(mocks.summary.mock.calls[0]?.[0].recencyDays).toBe(1);
});
it("scopes an Unassigned display facet as no owner, never as a UUID", () => {
  const scope = artifactSummaryScope(
    controller({
      filters: {
        ...initialArtifactFilters,
        owners: [UNASSIGNED_ASSIGNEE_LABEL],
      },
    }),
    "u",
    {}
  );
  expect(scope.canSummarize).toBe(true);
  expect(scope.params.assigneeId).toBeUndefined();
  expect(scope.params.assigneeIds).toBeUndefined();
  expect(scope.params.includeUnassigned).toBe(true);
});
it("scopes the paged Unassigned sentinel as no owner", () => {
  const scope = artifactSummaryScope(
    controller({
      filters: {
        ...initialArtifactFilters,
        owners: [ARTIFACT_GROUP_NO_VALUE],
      },
    }),
    "u",
    {}
  );
  expect(scope.params.includeUnassigned).toBe(true);
  expect(scope.params.assigneeId).toBeUndefined();
  expect(scope.params.assigneeIds).toBeUndefined();
});
describe("canonical summary scopes", () => {
  it("maps mine identity to the creator and statuses to API raw enum values across document subtypes", () => {
    const result = artifactSummaryScope(
      controller({
        filters: {
          ...initialArtifactFilters,
          mineOnly: true,
          statuses: [ARTIFACT_STATUS_DETAIL.DocumentApproved],
        },
      }),
      "actual-user",
      {}
    );
    expect(result.params.createdById).toBe("actual-user");
    expect(result.params.assigneeId).toBeUndefined();
    expect(result.params.status).toContain(DocumentStatus.Approved);
    expect(result.params.recencyDays).toBe(30);
  });
  it("scopes the status facet over both lifecycles when the population includes Issues", () => {
    const result = artifactSummaryScope(
      controller({
        filters: {
          ...initialArtifactFilters,
          statuses: [
            ARTIFACT_STATUS_DETAIL.DocumentApproved,
            ARTIFACT_STATUS_ROOT.Done,
          ],
        },
      }),
      "u",
      { types: [DocumentType.Doc, DocumentType.Feature] }
    );
    expect(result.params.status).toEqual(
      expect.arrayContaining([DocumentStatus.Approved, IssueStatus.Done])
    );
    expect(result.params.status).not.toContain(IssueStatus.Todo);
  });
  it("keeps the Issues mine scope on the owner", () => {
    const result = artifactSummaryScope(
      controller({
        filters: { ...initialArtifactFilters, mineOnly: true },
      }),
      "actual-user",
      { types: [DocumentType.Feature] },
      ArtifactKind.Issue
    );
    expect(result.params.assigneeId).toBe("actual-user");
    expect(result.params.createdById).toBeUndefined();
  });
  it("scopes owner unions and favorites on the server", () => {
    expect(
      artifactSummaryScope(
        controller({
          filters: {
            ...initialArtifactFilters,
            owners: [OWNER_TWO, OWNER_ONE],
          },
        }),
        "u",
        {}
      )
    ).toEqual({
      canSummarize: true,
      params: { assigneeIds: [OWNER_ONE, OWNER_TWO], recencyDays: 30 },
    });
    expect(
      artifactSummaryScope(
        controller({
          filters: { ...initialArtifactFilters, favoritesOnly: true },
        }),
        "u",
        {}
      )
    ).toEqual({
      canSummarize: true,
      params: { favoritesOnly: true, recencyDays: 30 },
    });
  });
  it("keeps a filter with no server predicate off the server scope", () => {
    expect(
      artifactSummaryScope(
        controller({
          extensionFilters: { project: { selectedValues: ["a"] } },
        }),
        "u",
        {}
      ).canSummarize
    ).toBe(false);
  });
});

afterEach(() => vi.useRealTimers());

it("does not show full-document server counts for an Issue-only view", () => {
  const c = controller({
    filters: { ...initialArtifactFilters, kinds: [ArtifactKind.Issue] },
  });
  mount({ controller: c });
  expect(mocks.summary.mock.calls[0]?.[1]).toEqual({ enabled: false });
  expect(mocks.costs.mock.calls[0]?.[2]).toBeUndefined();
  expect(screen.queryByText("2")).not.toBeInTheDocument();
});

describe("Issue summary authority", () => {
  it("renders Produced by sessions fourth with Issue count and full cost scope", () => {
    mount({
      artifactKind: ArtifactKind.Issue,
      controller: controller({
        dateDimension: { present: true, range: "all", setRange: vi.fn() },
        visibleMetricKeys: new Set([
          "issues",
          ArtifactCostCardKey.Total,
          "metric-four",
          "metric-five",
        ]),
      }),
      searchParams: { types: [DocumentType.Feature] },
    });
    expect(screen.getByText("Issues")).toBeInTheDocument();
    expect(screen.getByText("Produced by sessions")).toBeInTheDocument();
    expect(serverRead(mocks.costs)?.[2]).toMatchObject({
      types: [DocumentType.Feature],
    });
    expect(serverRead(mocks.summary)?.[0]).toEqual({
      types: [DocumentType.Feature],
    });
    expect(screen.queryByText("Median outcome score")).not.toBeInTheDocument();
  });
  it("maps Issue status facets through IssueStatus, retaining issue subtype scope", () => {
    const scope = artifactSummaryScope(
      controller({
        dateDimension: { present: true, range: "all", setRange: vi.fn() },
        filters: {
          ...initialArtifactFilters,
          statuses: [ARTIFACT_STATUS_ROOT.Todo],
        },
      }),
      "user-1",
      { types: [DocumentType.Feature] },
      ArtifactKind.Issue
    );
    expect(scope.params.status).toContain(IssueStatus.Todo);
    expect(scope.params.status).not.toContain(DocumentStatus.Draft);
    expect(scope.params.types).toEqual([DocumentType.Feature]);
  });
});

describe("a filter with no server predicate", () => {
  it("reports it cannot summarize, and supplies no id scope", () => {
    const scope = artifactSummaryScope(
      controller({
        extensionFilters: { project: { selectedValues: ["project-a"] } },
      }),
      "user-1",
      {},
      ArtifactKind.Issue
    );
    expect(scope.canSummarize).toBe(false);
    expect(scope.params.artifactIds).toBeUndefined();
  });
});

function serverRead(mock: { mock: { calls: unknown[][] } }) {
  return mock.mock.calls.at(-1);
}

describe("ISS-14768 Documents parents in the summary scope", () => {
  it("scopes Done to Approved and Executed, the rows the list shows under it", () => {
    const scope = artifactSummaryScope(
      controller({
        filters: {
          ...initialArtifactFilters,
          statuses: [ARTIFACT_STATUS_ROOT.Done],
        },
      }),
      "u",
      {}
    );
    expect(scope.params.status).toEqual([
      DocumentStatus.Approved,
      DocumentStatus.Executed,
    ]);
  });

  it("keeps an Issues root exact: In progress is not Blocked", () => {
    const scope = artifactSummaryScope(
      controller({
        filters: {
          ...initialArtifactFilters,
          statuses: [ARTIFACT_STATUS_ROOT.InProgress],
        },
      }),
      "u",
      {},
      ArtifactKind.Issue
    );
    expect(scope.params.status).toEqual([IssueStatus.InProgress]);
  });
});
