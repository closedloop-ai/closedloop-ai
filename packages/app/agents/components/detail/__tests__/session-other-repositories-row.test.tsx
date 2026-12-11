import { ArtifactRefTargetKind } from "@repo/api/src/types/session-artifact-link";
import type { SessionUntrackedRepositoryTarget } from "@repo/api/src/types/session-untracked-repository";
import { screen, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { createAgentSessionDetailFixture } from "../agent-session-detail-fixtures";
import {
  renderCanonicalSessionDetails,
  sessionDetailsValue,
} from "./session-details-test-helpers";

const UPSTREAM_PR: SessionUntrackedRepositoryTarget = {
  kind: ArtifactRefTargetKind.PullRequest,
  repositoryFullName: "prisma/prisma-engines",
  prNumber: 5860,
  url: "https://github.com/prisma/prisma-engines/pull/5860",
};
const UNLINKABLE_BRANCH: SessionUntrackedRepositoryTarget = {
  kind: ArtifactRefTargetKind.Branch,
  repositoryFullName: "..",
  branchName: "fix/upstream",
};
const LABEL = "Other repositories";

describe("PLN-2061 other repositories on canonical Session Details", () => {
  it("keeps the upstream PR's real destination", () => {
    renderCanonicalSessionDetails(
      createAgentSessionDetailFixture({
        untrackedRepositoryTargets: [UPSTREAM_PR],
      })
    );
    expect(
      within(sessionDetailsValue(LABEL)).getByRole("link", {
        name: "prisma/prisma-engines #5860",
      })
    ).toHaveAttribute("href", UPSTREAM_PR.url);
  });

  it("retains all targets without turning an invalid repository into a broken link", () => {
    renderCanonicalSessionDetails(
      createAgentSessionDetailFixture({
        untrackedRepositoryTargets: [UPSTREAM_PR, UNLINKABLE_BRANCH],
      })
    );
    const value = sessionDetailsValue(LABEL);
    expect(value.querySelectorAll(".sd3-other-repo-pill")).toHaveLength(2);
    expect(within(value).getAllByRole("link")).toHaveLength(1);
    expect(value).toHaveTextContent("fix/upstream");
  });

  it.each([undefined, []])(
    "omits an empty field for %s without omitting the rest of Details",
    (untrackedRepositoryTargets) => {
      renderCanonicalSessionDetails(
        createAgentSessionDetailFixture({ untrackedRepositoryTargets })
      );
      expect(screen.queryByRole("group", { name: LABEL })).toBeNull();
      expect(screen.getByText("Session details")).toBeVisible();
    }
  );
});
