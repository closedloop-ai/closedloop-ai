import { BranchStatus } from "@repo/api/src/types/branch";
import { GitHubPRState } from "@repo/api/src/types/github";
import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import {
  makeBranchDetail as detail,
  makeBranchSession as session,
} from "../../__tests__/branch-fixtures";
import { BranchLeadTimeWaterfall } from "../branch-lead-time-waterfall";

const OUTCOME_UNAVAILABLE_RE =
  /selected-cycle outcome evidence is unavailable or not applicable/i;
describe("BranchLeadTimeWaterfall", () => {
  it("does not fabricate an outcome track for an open Branch", () => {
    render(
      <BranchLeadTimeWaterfall detail={detail({ sessions: [session()] })} />
    );
    expect(screen.getByText(OUTCOME_UNAVAILABLE_RE)).toBeInTheDocument();
    expect(screen.getByText("Lead time for change")).toBeInTheDocument();
  });

  it("does not render a measured track when a merged Branch lacks merge time", () => {
    render(
      <BranchLeadTimeWaterfall
        detail={detail({
          mergedAt: null,
          prState: GitHubPRState.Merged,
          sessions: [session()],
          status: BranchStatus.Merged,
        })}
      />
    );
    expect(screen.getByText(OUTCOME_UNAVAILABLE_RE)).toBeInTheDocument();
    expect(screen.queryByText("First code pushed")).not.toBeInTheDocument();
  });
});
