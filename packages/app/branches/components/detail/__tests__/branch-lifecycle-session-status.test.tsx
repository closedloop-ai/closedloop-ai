import { BranchStatus } from "@repo/api/src/types/branch";
import { SESSION_STATUS } from "@repo/api/src/types/session-status";
import { AppCoreStoryProviders } from "@repo/app/shared/storybook/decorators";
import { render, screen, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { populatedDetail } from "../../branch-story-metric-fixtures";
import { BranchLifecycleArtifactLayout } from "../branch-lifecycle-artifact-layout";
import {
  BranchLifecycleFamily,
  branchLifecycleFamily,
  isBranchSessionRunning,
} from "../branch-lifecycle-outcome";

const sessionRunningPattern = /Session running/;
const runningPattern = /Running/;
const now = Date.parse("2026-06-18T12:00:00.000Z");

describe("Branch lifecycle session status", () => {
  it.each([SESSION_STATUS.INACTIVE, SESSION_STATUS.ERROR])(
    "a %s session with no end timestamp does not keep a merged branch in progress",
    (status) => {
      const base = populatedDetail();
      const detail = {
        ...base,
        status: BranchStatus.Merged,
        sessions: base.sessions.map((session) => ({
          ...session,
          status,
          endedAt: null,
        })),
      };
      expect(branchLifecycleFamily(detail, now)).toBe(
        BranchLifecycleFamily.Merged
      );
      render(
        <AppCoreStoryProviders>
          <BranchLifecycleArtifactLayout
            branch={detail}
            detail={detail}
            filesPanel={null}
            now={now}
            onSelectionChange={() => {}}
            selectedId={detail.selectedPullRequest?.id ?? null}
          />
        </AppCoreStoryProviders>
      );
      const state = screen.getByRole("region", { name: "Branch state" });
      expect(state).toHaveAttribute(
        "data-family",
        BranchLifecycleFamily.Merged
      );
      expect(within(state).getByText("Merged")).toBeInTheDocument();
      expect(
        within(state).queryByText(sessionRunningPattern)
      ).not.toBeInTheDocument();
      expect(screen.getByText("25% idle")).toBeVisible();
    }
  );

  it("does not name an inactive session as running in the state header", () => {
    const base = populatedDetail();
    const detail = {
      ...base,
      status: BranchStatus.Open,
      associatedPullRequests: undefined,
      sessions: base.sessions.map((session) => ({
        ...session,
        status: SESSION_STATUS.INACTIVE,
        endedAt: null,
      })),
    };
    render(
      <AppCoreStoryProviders>
        <BranchLifecycleArtifactLayout
          branch={detail}
          detail={detail}
          filesPanel={null}
          now={now}
          onSelectionChange={() => {}}
          selectedId={detail.selectedPullRequest?.id ?? null}
        />
      </AppCoreStoryProviders>
    );
    const state = screen.getByRole("region", { name: "Branch state" });
    expect(state).toHaveAttribute(
      "data-family",
      BranchLifecycleFamily.InProgress
    );
    expect(
      within(state).queryByText(sessionRunningPattern)
    ).not.toBeInTheDocument();
    expect(within(state).queryByText(runningPattern)).not.toBeInTheDocument();
  });

  it("an active session uses lifecycle status even when it has an old end timestamp", () => {
    expect(
      isBranchSessionRunning({
        status: SESSION_STATUS.ACTIVE,
        endedAt: "2026-01-01T00:00:00.000Z",
      })
    ).toBe(true);
  });

  it("keeps the legacy timestamp fallback for an older producer", () => {
    expect(isBranchSessionRunning({ endedAt: null })).toBe(true);
    expect(
      isBranchSessionRunning({ endedAt: "2026-01-01T00:00:00.000Z" })
    ).toBe(false);
  });
});
