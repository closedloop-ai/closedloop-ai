import {
  BranchDurationOutcome,
  branchActiveState,
  branchDurationOutcomeLabel,
  resolveBranchDurationOutcome,
} from "@repo/app/branches/components/prototype-preview/branch-lifecycle-state";
import {
  BranchStatus,
  PrState,
} from "@repo/app/branches/components/prototype-preview/mock";
import { describe, expect, it } from "vitest";

describe("branchActiveState", () => {
  it.each([BranchStatus.Merged, BranchStatus.Closed, BranchStatus.Canceled])(
    "returns false for terminal status %s",
    (status) => {
      expect(branchActiveState(status)).toBe(false);
    }
  );

  it.each([
    BranchStatus.Open,
    BranchStatus.Draft,
    BranchStatus.Review,
    BranchStatus.Blocked,
  ])("returns true for live status %s", (status) => {
    expect(branchActiveState(status)).toBe(true);
  });

  it.each(["bogus", "", null, undefined])(
    "returns null for unknown status %s",
    (status) => {
      expect(branchActiveState(status)).toBeNull();
    }
  );
});

describe("resolveBranchDurationOutcome", () => {
  it("defaults to in-flight with no signals", () => {
    expect(resolveBranchDurationOutcome({ status: null, prState: null })).toBe(
      BranchDurationOutcome.InFlight
    );
  });

  it("merged selected PR wins over canceled status", () => {
    expect(
      resolveBranchDurationOutcome({
        status: BranchStatus.Canceled,
        prState: PrState.Closed,
        selectedPullRequest: { state: PrState.Merged },
      })
    ).toBe(BranchDurationOutcome.Merged);
  });

  it("merged via status", () => {
    expect(
      resolveBranchDurationOutcome({
        status: BranchStatus.Merged,
        prState: null,
      })
    ).toBe(BranchDurationOutcome.Merged);
  });

  it("merged via prState", () => {
    expect(
      resolveBranchDurationOutcome({
        status: BranchStatus.Open,
        prState: PrState.Merged,
      })
    ).toBe(BranchDurationOutcome.Merged);
  });

  it("merged via merged flag", () => {
    expect(
      resolveBranchDurationOutcome({
        status: BranchStatus.Open,
        prState: PrState.Open,
        merged: true,
      })
    ).toBe(BranchDurationOutcome.Merged);
  });

  it("merged: false does not mark merged", () => {
    expect(
      resolveBranchDurationOutcome({
        status: BranchStatus.Open,
        prState: null,
        merged: false,
      })
    ).toBe(BranchDurationOutcome.InFlight);
  });

  it("canceled status is abandoned before an open selected PR is considered", () => {
    expect(
      resolveBranchDurationOutcome({
        status: BranchStatus.Canceled,
        prState: null,
        selectedPullRequest: { state: PrState.Open },
      })
    ).toBe(BranchDurationOutcome.Abandoned);
  });

  it("closed selected PR is abandoned", () => {
    expect(
      resolveBranchDurationOutcome({
        status: BranchStatus.Open,
        prState: PrState.Open,
        selectedPullRequest: { state: PrState.Closed },
      })
    ).toBe(BranchDurationOutcome.Abandoned);
  });

  it("open selected PR is in-flight over closed status and prState", () => {
    expect(
      resolveBranchDurationOutcome({
        status: BranchStatus.Closed,
        prState: PrState.Closed,
        selectedPullRequest: { state: PrState.Open },
      })
    ).toBe(BranchDurationOutcome.InFlight);
  });

  it("closed status is abandoned", () => {
    expect(
      resolveBranchDurationOutcome({
        status: BranchStatus.Closed,
        prState: null,
      })
    ).toBe(BranchDurationOutcome.Abandoned);
  });

  it("closed prState is abandoned", () => {
    expect(
      resolveBranchDurationOutcome({
        status: BranchStatus.Open,
        prState: PrState.Closed,
        selectedPullRequest: null,
      })
    ).toBe(BranchDurationOutcome.Abandoned);
  });
});

describe("branchDurationOutcomeLabel", () => {
  it("labels merged", () => {
    expect(
      branchDurationOutcomeLabel({ status: BranchStatus.Merged, prState: null })
    ).toBe("Merged");
  });

  it("labels canceled", () => {
    expect(
      branchDurationOutcomeLabel({
        status: BranchStatus.Canceled,
        prState: null,
      })
    ).toBe("Canceled");
  });

  it("labels closed-status as Closed", () => {
    expect(
      branchDurationOutcomeLabel({ status: BranchStatus.Closed, prState: null })
    ).toBe("Closed");
  });

  it("labels abandoned via closed prState as Closed", () => {
    expect(
      branchDurationOutcomeLabel({
        status: BranchStatus.Open,
        prState: PrState.Closed,
      })
    ).toBe("Closed");
  });

  it("labels in-flight as Open", () => {
    expect(
      branchDurationOutcomeLabel({ status: BranchStatus.Open, prState: null })
    ).toBe("Open");
  });
});
