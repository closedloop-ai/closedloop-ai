import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import {
  PrototypeFileCompleteness,
  type PrototypeFileCoverage,
  type PrototypeGrossTotal,
  PrototypeGrossTotalAvailability,
} from "../../file-coverage-fixtures";
import {
  BranchCostAvailability,
  type BranchDetail,
  BranchStatus,
  type FileChange,
  Provenance,
  PrState,
} from "../../mock";
import { BranchFilesChangedPanel } from "../branch-files-changed-panel";

const NO_FILES_REGEX = /This pull request has no changed files\./;
const INCOMPLETE_NOTE_REGEX = /include only the verified rows shown here/;
const UNAVAILABLE_NOTE_REGEX = /File completeness and totals are unavailable/;
const ADDITIONS_REGEX = /^\+/;
const DELETIONS_REGEX = /^−/;

const FILE_A: FileChange = { path: "src/a.ts", additions: 3, deletions: 1 };
const FILE_B: FileChange = { path: "src/b.ts", additions: 5, deletions: 2 };

function available(
  value: number,
  completeness: PrototypeFileCompleteness = PrototypeFileCompleteness.Complete
): PrototypeGrossTotal {
  return {
    availability: PrototypeGrossTotalAvailability.Available,
    value,
    completeness:
      completeness === PrototypeFileCompleteness.Incomplete
        ? PrototypeFileCompleteness.Incomplete
        : PrototypeFileCompleteness.Complete,
  };
}

const UNAVAILABLE_TOTAL: PrototypeGrossTotal = {
  availability: PrototypeGrossTotalAvailability.Unavailable,
};

function makeCoverage(
  overrides: Partial<PrototypeFileCoverage> = {}
): PrototypeFileCoverage {
  return {
    completeness: PrototypeFileCompleteness.Complete,
    counts: { loaded: 2, expected: 2 },
    grossTotals: { additions: available(8), deletions: available(3) },
    ...overrides,
  };
}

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
    waterfall: [],
    costTotal: "$3.00",
    costSegments: [],
    deliveredArtifacts: [],
    reviewLabel: "Approved",
    checks: { passed: 3, total: 4 },
    files: [FILE_A, FILE_B],
    fileCoverage: makeCoverage(),
    filesSource: "github",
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

describe("BranchFilesChangedPanel", () => {
  it("renders complete coverage with totals, rows, GitHub chip and no note", () => {
    render(<BranchFilesChangedPanel detail={makeDetail()} />);

    expect(screen.getByText("2 files")).toBeTruthy();
    expect(screen.getByText("+8")).toBeTruthy();
    expect(screen.getByText("−3")).toBeTruthy();
    expect(screen.getByText("GitHub")).toBeTruthy();
    expect(screen.queryByText("Local")).toBeNull();
    expect(screen.getByText("src/a.ts")).toBeTruthy();
    expect(screen.getByText("src/b.ts")).toBeTruthy();
    expect(screen.queryByText(INCOMPLETE_NOTE_REGEX)).toBeNull();
    expect(screen.queryByText(UNAVAILABLE_NOTE_REGEX)).toBeNull();
    expect(screen.getByText("2 files").getAttribute("aria-describedby")).toBe(
      null
    );
  });

  it("shows the Local chip for local file sources", () => {
    render(
      <BranchFilesChangedPanel detail={makeDetail({ filesSource: "local" })} />
    );

    expect(screen.getByText("Local")).toBeTruthy();
    expect(screen.queryByText("GitHub")).toBeNull();
  });

  it("marks totals with * and shows the incomplete note, linked by aria-describedby", () => {
    render(
      <BranchFilesChangedPanel
        detail={makeDetail({
          fileCoverage: makeCoverage({
            completeness: PrototypeFileCompleteness.Incomplete,
            counts: { loaded: 2, expected: 3 },
            grossTotals: {
              additions: available(8, PrototypeFileCompleteness.Incomplete),
              deletions: available(3, PrototypeFileCompleteness.Incomplete),
            },
          }),
        })}
      />
    );

    const note = screen.getByText(INCOMPLETE_NOTE_REGEX);
    expect(screen.getByText("+8*")).toBeTruthy();
    expect(screen.getByText("−3*")).toBeTruthy();
    const count = screen.getByText("2 of 3 files shown*");
    expect(count.getAttribute("aria-describedby")).toBe(note.id);
    expect(note.id).not.toBe("");
  });

  it("shows the unavailable note without * markers when completeness is unavailable", () => {
    render(
      <BranchFilesChangedPanel
        detail={makeDetail({
          fileCoverage: makeCoverage({
            completeness: PrototypeFileCompleteness.Unavailable,
            counts: { loaded: 2, expected: null },
          }),
        })}
      />
    );

    const note = screen.getByText(UNAVAILABLE_NOTE_REGEX);
    expect(screen.getByText("2 verified files")).toBeTruthy();
    expect(screen.getByText("+8")).toBeTruthy();
    expect(screen.getByText("−3")).toBeTruthy();
    expect(
      screen.getByText("2 verified files").getAttribute("aria-describedby")
    ).toBe(note.id);
  });

  it("omits the totals span when both gross totals are unavailable", () => {
    render(
      <BranchFilesChangedPanel
        detail={makeDetail({
          files: [],
          fileCoverage: makeCoverage({
            counts: { loaded: 0, expected: 2 },
            grossTotals: {
              additions: UNAVAILABLE_TOTAL,
              deletions: UNAVAILABLE_TOTAL,
            },
          }),
        })}
      />
    );

    expect(screen.getByText("0 files")).toBeTruthy();
    expect(screen.queryByText(ADDITIONS_REGEX, { selector: "b" })).toBeNull();
    expect(screen.queryByText(DELETIONS_REGEX, { selector: "b" })).toBeNull();
  });

  it("renders only the deletions total when additions are unavailable", () => {
    render(
      <BranchFilesChangedPanel
        detail={makeDetail({
          files: [],
          fileCoverage: makeCoverage({
            counts: { loaded: 0, expected: 3 },
            grossTotals: {
              additions: UNAVAILABLE_TOTAL,
              deletions: available(3),
            },
          }),
        })}
      />
    );

    expect(screen.getByText("−3")).toBeTruthy();
    expect(screen.queryByText("+8")).toBeNull();
  });

  it("renders only the additions total when deletions are unavailable", () => {
    render(
      <BranchFilesChangedPanel
        detail={makeDetail({
          files: [],
          fileCoverage: makeCoverage({
            counts: { loaded: 0, expected: 3 },
            grossTotals: {
              additions: available(8),
              deletions: UNAVAILABLE_TOTAL,
            },
          }),
        })}
      />
    );

    expect(screen.getByText("+8")).toBeTruthy();
    expect(screen.queryByText(DELETIONS_REGEX, { selector: "b" })).toBeNull();
  });

  it("shows the empty message only for complete coverage with zero expected and zero rows", () => {
    const zero = makeDetail({
      files: [],
      fileCoverage: makeCoverage({ counts: { loaded: 0, expected: 0 } }),
    });
    const { unmount } = render(<BranchFilesChangedPanel detail={zero} />);
    expect(screen.getByText(NO_FILES_REGEX)).toBeTruthy();
    unmount();

    const { unmount: unmountExpected } = render(
      <BranchFilesChangedPanel
        detail={makeDetail({
          files: [],
          fileCoverage: makeCoverage({ counts: { loaded: 0, expected: 2 } }),
        })}
      />
    );
    expect(screen.queryByText(NO_FILES_REGEX)).toBeNull();
    unmountExpected();

    const { unmount: unmountIncomplete } = render(
      <BranchFilesChangedPanel
        detail={makeDetail({
          files: [],
          fileCoverage: makeCoverage({
            completeness: PrototypeFileCompleteness.Incomplete,
            counts: { loaded: 0, expected: 0 },
          }),
        })}
      />
    );
    expect(screen.queryByText(NO_FILES_REGEX)).toBeNull();
    unmountIncomplete();

    render(
      <BranchFilesChangedPanel
        detail={makeDetail({
          fileCoverage: makeCoverage({ counts: { loaded: 2, expected: 0 } }),
        })}
      />
    );
    expect(screen.queryByText(NO_FILES_REGEX)).toBeNull();
  });

  it("toggles a file diff open and closed with aria-expanded and aria-controls", () => {
    render(<BranchFilesChangedPanel detail={makeDetail()} />);

    const [first, second] = screen.getAllByRole("button");
    expect(first.getAttribute("aria-expanded")).toBe("false");
    expect(screen.queryByText('+const state = "after";')).toBeNull();

    fireEvent.click(first);
    expect(first.getAttribute("aria-expanded")).toBe("true");
    expect(second.getAttribute("aria-expanded")).toBe("false");
    const diffId = first.getAttribute("aria-controls");
    expect(diffId).not.toBeNull();
    expect(document.getElementById(diffId ?? "")?.textContent).toContain(
      "src/a.ts"
    );

    fireEvent.click(first);
    expect(first.getAttribute("aria-expanded")).toBe("false");
    expect(document.getElementById(diffId ?? "")).toBeNull();
  });

  it("renders per-file additions and deletions in each row", () => {
    render(<BranchFilesChangedPanel detail={makeDetail()} />);

    expect(screen.getByText("+5")).toBeTruthy();
    expect(screen.getByText("−2")).toBeTruthy();
    expect(screen.getByText("+3")).toBeTruthy();
    expect(screen.getByText("−1")).toBeTruthy();
  });
});
