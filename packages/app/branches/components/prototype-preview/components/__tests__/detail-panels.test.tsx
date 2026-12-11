import { TooltipProvider } from "@repo/design-system/components/ui/tooltip";
import { fireEvent, render, screen } from "@testing-library/react";
import type { ReactElement } from "react";
import { describe, expect, it } from "vitest";
import {
  PrototypeFileCompleteness,
  PrototypeGrossTotalAvailability,
} from "../../file-coverage-fixtures";
import {
  BRANCH_STATUS_CONFIG,
  BranchCostAvailability,
  type BranchDetail,
  BranchStatus,
  Provenance,
  PrState,
  type SessionLane,
} from "../../mock";
import {
  BranchChecksReviewPanel,
  BranchCostToMerge,
  BranchDeliveredPanel,
  BranchHeadlineCards,
  BranchLeadTimeWaterfall,
  BranchPropertiesPanel,
  SectionHead,
} from "../detail-panels";

const PR_OPENED_LABEL_REGEX = /^PR opened$/;
const LINES_CHANGED_REGEX = /15 lines changed · \$3\.00/;
const LOC_UNAVAILABLE_REGEX = /LOC unavailable/;
const SESSIONS_ONE_REGEX = /^1 session$/;

function makeDetail(overrides: Partial<BranchDetail> = {}): BranchDetail {
  return {
    id: "b1",
    branchName: "feat/thing",
    repoFullName: "acme/widgets",
    status: BranchStatus.Open,
    provenance: Provenance.Human,
    prNumber: 42,
    prTitle: "Add thing",
    prUrl: "https://example.test/pr/42",
    prState: PrState.Open,
    prBody: "Body text",
    selectedPullRequest: null,
    additions: 10,
    deletions: 5,
    costLabel: "$3.00",
    rawCostUsd: 3,
    attributedCostUsd: 3,
    costAvailability: BranchCostAvailability.Complete,
    costDisclosure: null,
    valuePerDollar: "5",
    leadTimeLabel: "2d",
    wallClockLabel: "3d",
    activeLabel: "1d",
    idleLabel: "2d",
    idlePct: 60,
    merged: false,
    waterfall: [
      { type: "build", pct: 40 },
      { type: "idle", pct: 10 },
      { type: "review", pct: 30 },
      { type: "rework", pct: 20 },
    ],
    costTotal: "$3.00",
    costSegments: [
      {
        key: "build",
        label: "Build",
        duration: "1d",
        cost: "$1",
        pct: 40,
        color: "red",
      },
      {
        key: "review",
        label: "Review",
        duration: "2h",
        cost: "$1",
        pct: 30,
        color: "green",
      },
      {
        key: "rework",
        label: "Rework",
        duration: "1h",
        cost: "$1",
        pct: 30,
        color: "blue",
      },
    ],
    deliveredArtifacts: [],
    reviewLabel: "Approved",
    checks: { passed: 3, total: 4 },
    files: [],
    fileCoverage: {
      completeness: PrototypeFileCompleteness.Complete,
      counts: { loaded: 0, expected: 0 },
      grossTotals: {
        additions: {
          availability: PrototypeGrossTotalAvailability.Unavailable,
        },
        deletions: {
          availability: PrototypeGrossTotalAvailability.Unavailable,
        },
      },
    },
    filesSource: "local",
    comments: [],
    sessionComments: [],
    sessions: [],
    timeline: { legend: [], columns: [], startLabel: "", endLabel: "" },
    eventDots: [],
    githubConnected: true,
    trace: [],
    multiPrWarning: false,
    linkedPrNumbers: [],
    ...overrides,
  };
}

function makeSession(): SessionLane {
  return {
    id: "s1",
    actorId: "a1",
    actor: "Actor",
    sub: "sub",
    color: "red",
    activeLabel: "1h",
    startPct: 0,
    endPct: 100,
    bursts: [],
  };
}

function renderWithTooltips(ui: ReactElement) {
  return render(<TooltipProvider>{ui}</TooltipProvider>);
}

describe("SectionHead", () => {
  it("renders title only, with no count or trailing", () => {
    const { container } = render(<SectionHead title="Title" />);
    expect(screen.getByText("Title")).toBeTruthy();
    expect(container.querySelectorAll("span")).toHaveLength(1);
  });

  it("renders count, trailing and className", () => {
    const { container } = render(
      <SectionHead
        className="extra-class"
        count="7"
        title="Title"
        trailing={<b>tail</b>}
      />
    );
    expect(screen.getByText("7")).toBeTruthy();
    expect(screen.getByText("tail")).toBeTruthy();
    expect(container.firstElementChild?.className).toContain("extra-class");
  });

  it("renders a zero count (only null/undefined are skipped)", () => {
    render(<SectionHead count={0} title="Title" />);
    expect(screen.getByText("0")).toBeTruthy();
  });
});

describe("BranchPropertiesPanel", () => {
  it("shows collapsed summary with PR number and expands rows", () => {
    render(<BranchPropertiesPanel detail={makeDetail()} />);
    const config = BRANCH_STATUS_CONFIG[BranchStatus.Open];
    expect(screen.getByText(config.label)).toBeTruthy();
    expect(screen.getByText("#42")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Properties" }));
    expect(screen.getByText("Add thing")).toBeTruthy();
    expect(screen.getByText("+10")).toBeTruthy();
    expect(screen.getByText("−5")).toBeTruthy();
    expect(screen.getByText("Unassigned")).toBeTruthy();
    expect(screen.getByText("acme/widgets")).toBeTruthy();
    expect(screen.getByText("0 sessions")).toBeTruthy();
  });

  it("handles no PR, no title, null changes and a single session", () => {
    render(
      <BranchPropertiesPanel
        detail={makeDetail({
          prNumber: null,
          prTitle: null,
          additions: null,
          deletions: 5,
          sessions: [makeSession()],
        })}
      />
    );
    expect(screen.queryByText("#42")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Properties" }));
    expect(screen.getByText("No PR yet")).toBeTruthy();
    expect(screen.getByText("—")).toBeTruthy();
    expect(screen.getByText(SESSIONS_ONE_REGEX)).toBeTruthy();
  });

  it("renders PR number without title when title is empty", () => {
    render(<BranchPropertiesPanel detail={makeDetail({ prTitle: "" })} />);
    fireEvent.click(screen.getByRole("button", { name: "Properties" }));
    expect(screen.queryByText("Add thing")).toBeNull();
  });

  it("shows no changes dash when deletions is null", () => {
    render(<BranchPropertiesPanel detail={makeDetail({ deletions: null })} />);
    fireEvent.click(screen.getByRole("button", { name: "Properties" }));
    expect(screen.getByText("—")).toBeTruthy();
  });
});

describe("BranchHeadlineCards", () => {
  it("shows lines changed and cost label for in-flight branch", () => {
    render(<BranchHeadlineCards detail={makeDetail()} />);
    expect(screen.getByText(LINES_CHANGED_REGEX)).toBeTruthy();
    expect(screen.getByText("5")).toBeTruthy();
    expect(screen.getByText("N/A")).toBeTruthy();
    expect(
      screen.getByText(
        "Selected PR has not reached a matching terminal outcome."
      )
    ).toBeTruthy();
  });

  it("appends the cost disclosure and flags LOC unavailable", () => {
    render(
      <BranchHeadlineCards
        detail={makeDetail({
          additions: null,
          costDisclosure: "partial spend",
          valuePerDollar: "n/a",
        })}
      />
    );
    expect(
      screen.getByText("LOC unavailable · $3.00 · partial spend")
    ).toBeTruthy();
  });

  it("treats null deletions as LOC unavailable", () => {
    render(<BranchHeadlineCards detail={makeDetail({ deletions: null })} />);
    expect(screen.getByText(LOC_UNAVAILABLE_REGEX)).toBeTruthy();
  });

  it("marks LOC/$ unavailable for unavailable cost and zero cost", () => {
    const { rerender } = render(
      <BranchHeadlineCards
        detail={makeDetail({
          costAvailability: BranchCostAvailability.Unavailable,
          valuePerDollar: "UNAVAIL",
        })}
      />
    );
    expect(screen.getByText("UNAVAIL")).toBeTruthy();
    rerender(
      <BranchHeadlineCards
        detail={makeDetail({ attributedCostUsd: 0, valuePerDollar: "ZERO" })}
      />
    );
    expect(screen.getByText("ZERO")).toBeTruthy();
  });

  it("shows merged lead time with definition detail", () => {
    render(
      <BranchHeadlineCards
        detail={makeDetail({
          status: BranchStatus.Merged,
          merged: true,
          leadTimeLabel: "9d",
        })}
      />
    );
    expect(screen.getByText("9d")).toBeTruthy();
    expect(screen.queryByText("N/A")).toBeNull();
  });

  it("uses the canceled outcome copy for canceled branches", () => {
    render(
      <BranchHeadlineCards
        detail={makeDetail({
          status: BranchStatus.Canceled,
          leadTimeLabel: "4d",
        })}
      />
    );
    expect(
      screen.getByText("selected Branch lifetime; canceled Branch outcome")
    ).toBeTruthy();
  });

  it("uses definition copy for a closed (abandoned, not canceled) branch", () => {
    render(
      <BranchHeadlineCards
        detail={makeDetail({
          status: BranchStatus.Closed,
          leadTimeLabel: "4d",
        })}
      />
    );
    expect(screen.getByText("4d")).toBeTruthy();
    expect(
      screen.queryByText("selected Branch lifetime; canceled Branch outcome")
    ).toBeNull();
  });
});

describe("BranchCostToMerge", () => {
  it("renders the breakdown rows for positive attributed cost", () => {
    renderWithTooltips(<BranchCostToMerge detail={makeDetail()} />);
    expect(screen.getByText("Cost breakdown")).toBeTruthy();
    expect(screen.getAllByText("$3.00").length).toBeGreaterThan(0);
    expect(screen.getByText("1d · $1 · 40%")).toBeTruthy();
    expect(screen.getByText("Build")).toBeTruthy();
    expect(screen.queryByText("No priced spend recorded yet.")).toBeNull();
  });

  it("shows the zero-spend note and no rows when cost is zero", () => {
    renderWithTooltips(
      <BranchCostToMerge detail={makeDetail({ attributedCostUsd: 0 })} />
    );
    expect(screen.getByText("No priced spend recorded yet.")).toBeTruthy();
    expect(screen.queryByText("Build")).toBeNull();
  });

  it("shows the unavailable note and no rows when unavailable", () => {
    renderWithTooltips(
      <BranchCostToMerge
        detail={makeDetail({
          costAvailability: BranchCostAvailability.Unavailable,
        })}
      />
    );
    expect(
      screen.getByText(
        "Build, Review, and Rework cost evidence is unavailable."
      )
    ).toBeTruthy();
    expect(screen.queryByText("Build")).toBeNull();
  });

  it("hides rows when attributed cost is null, and shows disclosure", () => {
    renderWithTooltips(
      <BranchCostToMerge
        detail={makeDetail({ attributedCostUsd: null, costDisclosure: "why" })}
      />
    );
    expect(screen.queryByText("Build")).toBeNull();
    expect(screen.queryByText("No priced spend recorded yet.")).toBeNull();
    expect(screen.getByText("why")).toBeTruthy();
  });
});

describe("BranchLeadTimeWaterfall", () => {
  it("renders the unavailable variant for in-flight branches", () => {
    renderWithTooltips(<BranchLeadTimeWaterfall detail={makeDetail()} />);
    expect(screen.getByText("N/A")).toBeTruthy();
    expect(
      screen.getByText(
        "Selected PR has not reached a matching terminal outcome."
      )
    ).toBeTruthy();
    expect(screen.queryByText("First code pushed")).toBeNull();
  });

  it("renders the waterfall for merged branches", () => {
    const { container } = renderWithTooltips(
      <BranchLeadTimeWaterfall
        detail={makeDetail({ status: BranchStatus.Merged, merged: true })}
      />
    );
    expect(screen.getByText("3d · 60% idle")).toBeTruthy();
    expect(screen.getByText("First code pushed")).toBeTruthy();
    expect(screen.getByText("Merged")).toBeTruthy();
    expect(screen.getByText("Idle / waiting")).toBeTruthy();
    expect(screen.getByText("2d")).toBeTruthy();
    const marker = screen.getByText(PR_OPENED_LABEL_REGEX) as HTMLElement;
    expect(marker.style.left).toBe("50%");
    const bars = container.querySelectorAll<HTMLElement>(
      "span[style*='width']"
    );
    expect(bars).toHaveLength(4);
    expect(bars[0]?.style.background).toBe("red");
    expect(bars[1]?.style.background).toBe("");
  });

  it("sums the whole waterfall when no review/rework segment exists", () => {
    renderWithTooltips(
      <BranchLeadTimeWaterfall
        detail={makeDetail({
          status: BranchStatus.Merged,
          merged: true,
          waterfall: [
            { type: "build", pct: 70 },
            { type: "idle", pct: 20 },
          ],
        })}
      />
    );
    expect(
      (screen.getByText(PR_OPENED_LABEL_REGEX) as HTMLElement).style.left
    ).toBe("90%");
  });

  it("starts the PR marker at 0 when the first segment is rework", () => {
    renderWithTooltips(
      <BranchLeadTimeWaterfall
        detail={makeDetail({
          status: BranchStatus.Merged,
          merged: true,
          waterfall: [{ type: "rework", pct: 100 }],
        })}
      />
    );
    expect(
      (screen.getByText(PR_OPENED_LABEL_REGEX) as HTMLElement).style.left
    ).toBe("0%");
  });

  it("labels canceled endpoints", () => {
    renderWithTooltips(
      <BranchLeadTimeWaterfall
        detail={makeDetail({ status: BranchStatus.Canceled })}
      />
    );
    expect(screen.getByText("Canceled")).toBeTruthy();
    expect(screen.getByText("First code pushed")).toBeTruthy();
  });
});

describe("BranchDeliveredPanel", () => {
  it("renders artifacts, PR metadata and toggles the description", () => {
    const { container } = render(
      <BranchDeliveredPanel
        detail={makeDetail({ deliveredArtifacts: [{ slug: "ISS-1" }] })}
      />
    );
    expect(screen.getByText("ISS-1")).toBeTruthy();
    expect(screen.getByText("Closedloop artifact")).toBeTruthy();
    expect(screen.getByText("#42")).toBeTruthy();
    expect(screen.getByText("open")).toBeTruthy();
    expect(screen.getByText("Add thing")).toBeTruthy();
    const link = screen.getByRole("link", { name: "Open pull request #42" });
    expect(link.getAttribute("href")).toBe("https://example.test/pr/42");
    const toggle = screen.getByRole("button", {
      name: "Show full description",
    });
    expect(toggle.getAttribute("aria-expanded")).toBe("false");
    expect(container.querySelector("[inert]")).not.toBeNull();
    fireEvent.click(toggle);
    const less = screen.getByRole("button", { name: "Show less" });
    expect(less.getAttribute("aria-expanded")).toBe("true");
    expect(container.querySelector("[inert]")).toBeNull();
  });

  it("prefers the selected pull request over detail fields", () => {
    render(
      <BranchDeliveredPanel
        detail={makeDetail({
          selectedPullRequest: {
            number: 7,
            title: "Selected title",
            url: "https://example.test/pr/7",
            state: PrState.Merged,
            body: "Selected body",
          },
        })}
      />
    );
    expect(screen.getByText("#7")).toBeTruthy();
    expect(screen.getByText("Selected title")).toBeTruthy();
    expect(screen.getByText("merged")).toBeTruthy();
    expect(screen.queryByText("Add thing")).toBeNull();
    expect(
      screen.getByRole("link", { name: "Open pull request #7" })
    ).toBeTruthy();
  });

  it("falls back to detail.prBody when the selected PR body is null", () => {
    render(
      <BranchDeliveredPanel
        detail={makeDetail({
          prBody: "Fallback body",
          selectedPullRequest: {
            number: 7,
            title: null,
            url: null,
            state: null,
            body: null,
          },
        })}
      />
    );
    expect(screen.getByText("Fallback body")).toBeTruthy();
    expect(screen.queryByRole("link")).toBeNull();
  });

  it("omits optional bits when PR data is absent", () => {
    render(
      <BranchDeliveredPanel
        detail={makeDetail({
          prNumber: null,
          prTitle: null,
          prUrl: null,
          prState: null,
          prBody: "   ",
        })}
      />
    );
    expect(screen.getByText("No PR description yet.")).toBeTruthy();
    expect(screen.queryByRole("link")).toBeNull();
    expect(screen.queryByText("open")).toBeNull();
    expect(screen.queryByText("Closedloop artifact")).toBeNull();
  });

  it("uses a number-less link label when a URL exists without a number", () => {
    render(
      <BranchDeliveredPanel
        detail={makeDetail({ prNumber: null, prBody: null })}
      />
    );
    expect(
      screen.getByRole("link", { name: "Open pull request" })
    ).toBeTruthy();
    expect(screen.getByText("No PR description yet.")).toBeTruthy();
  });
});

describe("BranchChecksReviewPanel", () => {
  it("uses the branch status label while the PR is open", () => {
    render(
      <BranchChecksReviewPanel
        detail={makeDetail({ status: BranchStatus.Review })}
      />
    );
    expect(
      screen.getByText(BRANCH_STATUS_CONFIG[BranchStatus.Review].label)
    ).toBeTruthy();
    expect(screen.getByText("Approved")).toBeTruthy();
    expect(screen.getByText("3/4 passing")).toBeTruthy();
    expect(screen.getByText("Behind / ahead")).toBeTruthy();
  });

  it("defaults a null PR state to open", () => {
    render(
      <BranchChecksReviewPanel
        detail={makeDetail({ prState: null, checks: null })}
      />
    );
    expect(
      screen.getByText(BRANCH_STATUS_CONFIG[BranchStatus.Open].label)
    ).toBeTruthy();
    expect(screen.getAllByText("Not available yet")).toHaveLength(2);
  });

  it("capitalizes a non-open PR state", () => {
    render(
      <BranchChecksReviewPanel
        detail={makeDetail({ prState: PrState.Merged })}
      />
    );
    expect(screen.getByText("Merged")).toBeTruthy();
  });
});
