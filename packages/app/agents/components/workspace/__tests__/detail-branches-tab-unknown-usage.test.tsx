import type { AgentComponentDetail } from "@repo/api/src/types/agent-component";
import { AppCoreStoryProviders } from "@repo/app/shared/storybook/decorators";
import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { DetailBranchesTab } from "../detail-branches-tab";

type UsageSessions = AgentComponentDetail["usageSessions"];

const ATTRIBUTED_USAGE: UsageSessions = [
  { sessionId: "s-1", branchName: "feat/story-branch", invocationCount: 2 },
];

const UNATTRIBUTED_USAGE: UsageSessions = [
  { sessionId: "s-1", invocationCount: 3 },
  { sessionId: "s-2", invocationCount: 1 },
];

const MEASURED_NO_BRANCH_USAGE: UsageSessions = [
  { sessionId: "s-1", branchName: null, invocationCount: 3 },
  { sessionId: "s-2", branchName: null, invocationCount: 1 },
];

const MIXED_ATTRIBUTION_USAGE: UsageSessions = [
  { sessionId: "s-1", branchName: null, invocationCount: 3 },
  { sessionId: "s-2", invocationCount: 1 },
];

const NO_USAGE: UsageSessions = [];

function renderTab(
  usageSessions: UsageSessions | undefined,
  { branchesTabTruncated = false }: { branchesTabTruncated?: boolean } = {}
) {
  return render(
    <DetailBranchesTab
      branches={[]}
      branchesTabTruncated={branchesTabTruncated}
      usageSessions={usageSessions}
    />,
    {
      wrapper: ({ children }) => (
        <AppCoreStoryProviders enabledFlags={[]}>
          {children}
        </AppCoreStoryProviders>
      ),
    }
  );
}

describe("DetailBranchesTab — unmeasured branch attribution (ISS-5529)", () => {
  it("does not deny branches when sessions ran but no branch attribution arrived", () => {
    renderTab(UNATTRIBUTED_USAGE);

    expect(screen.getByText("Branches unavailable")).toBeInTheDocument();
    expect(
      screen.getByText(
        "This data source couldn't report the branches for this component."
      )
    ).toBeInTheDocument();
    expect(screen.queryByText("No branches yet")).toBeNull();
    expect(screen.queryByText("Branch details unavailable")).toBeNull();
  });

  it("does not deny branches when a skewed payload omits the usage rows", () => {
    renderTab(undefined);

    expect(screen.getByText("Branches unavailable")).toBeInTheDocument();
    expect(screen.queryByText("No branches yet")).toBeNull();
    expect(screen.queryByText("Branch details unavailable")).toBeNull();
  });

  it("still states the true zero plainly when usage WAS measured as none", () => {
    renderTab(NO_USAGE);

    expect(screen.getByText("No branches yet")).toBeInTheDocument();
    expect(
      screen.getByText("No branches reference this component yet.")
    ).toBeInTheDocument();
    expect(screen.queryByText("Branches unavailable")).toBeNull();
    expect(screen.queryByText("Branch details unavailable")).toBeNull();
  });

  it("states the true zero when the producer measured branch attribution and found none", () => {
    renderTab(MEASURED_NO_BRANCH_USAGE);

    expect(screen.getByText("No branches yet")).toBeInTheDocument();
    expect(screen.queryByText("Branches unavailable")).toBeNull();
    expect(screen.queryByText("Branch details unavailable")).toBeNull();
  });

  it("does not deny branches when only SOME usage rows carry the attribution field", () => {
    renderTab(MIXED_ATTRIBUTION_USAGE);

    expect(screen.getByText("Branches unavailable")).toBeInTheDocument();
    expect(screen.queryByText("No branches yet")).toBeNull();
    expect(screen.queryByText("Branch details unavailable")).toBeNull();
  });

  it("does not deny branches when the producer declares the attribution read truncated", () => {
    renderTab(MEASURED_NO_BRANCH_USAGE, { branchesTabTruncated: true });

    expect(screen.getByText("Branches unavailable")).toBeInTheDocument();
    expect(screen.queryByText("No branches yet")).toBeNull();
    expect(screen.queryByText("Branch details unavailable")).toBeNull();
  });

  it("still reports positive attribution as Present even when the read was truncated", () => {
    renderTab(ATTRIBUTED_USAGE, { branchesTabTruncated: true });

    expect(screen.getByText("Branch details unavailable")).toBeInTheDocument();
    expect(screen.queryByText("Branches unavailable")).toBeNull();
    expect(screen.queryByText("No branches yet")).toBeNull();
  });

  it("keeps the details-unavailable copy when branch attribution exists but rows do not", () => {
    renderTab(ATTRIBUTED_USAGE);

    expect(screen.getByText("Branch details unavailable")).toBeInTheDocument();
    expect(
      screen.getByText(
        "This data source can't list the branches that reference this component."
      )
    ).toBeInTheDocument();
    expect(screen.queryByText("Branches unavailable")).toBeNull();
    expect(screen.queryByText("No branches yet")).toBeNull();
  });
});
