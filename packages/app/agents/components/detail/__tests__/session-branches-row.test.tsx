import { DISPLAYED_SESSION_STATUS } from "@repo/api/src/types/session-status";
import { AppCoreStoryProviders } from "@repo/app/shared/storybook/decorators";
import { render, screen, waitFor } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { createAgentSessionDetailFixture } from "../agent-session-detail-fixtures";
import {
  createSessionResolvedBranchLinks,
  reportedSessionBranchNames,
} from "../session-linked-branches-fixture";
import { SessionShellDetails } from "../session-shell-details";

describe("ISS-8427 branches under PLN-2175's canonical associated-artifacts contract", () => {
  it("retains all six resolved branches and each host-built destination", async () => {
    mount(reportedSessionBranchNames);
    for (const [index, name] of reportedSessionBranchNames.entries()) {
      expect(
        await screen.findByRole("link", {
          name: `BRN-${index} ${name}`,
        })
      ).toHaveAttribute("href", `/acme/branches/artifact-${index}`);
    }
  });

  it("retains all twenty long resolved branch names without an overflow cap", async () => {
    const names = Array.from(
      { length: 20 },
      (_, index) => `worktree-iss-${8400 + index}-long-synthetic-branch-name`
    );
    mount(names);
    for (const [index, name] of names.entries()) {
      expect(
        await screen.findByRole("link", {
          name: `BRN-${index} ${name}`,
        })
      ).toHaveAttribute("href", `/acme/branches/artifact-${index}`);
    }
    expect(document.querySelector(".sd3-linked-overflow")).toBeNull();
  });

  it("keeps the Branches group plural for one resolved branch", async () => {
    mount(["solo-branch"]);
    expect(
      await screen.findByRole("link", { name: "BRN-0 solo-branch" })
    ).toBeVisible();
    expect(screen.getByText("Branches & pull requests")).toBeVisible();
  });

  it("retains a resolved branch's identity without a destination from the host", async () => {
    mount(["solo-branch"], false);
    expect(await screen.findByText("solo-branch")).toBeVisible();
    expect(
      screen.queryByRole("link", { name: "BRN-0 solo-branch" })
    ).toBeNull();
  });

  it("does not rebuild retired branch pills from the legacy scalar or computed set", async () => {
    const fixture = mount([]);
    await waitFor(() => expect(fixture.reads()).toBe(1));
    expect(screen.queryByRole("link", { name: "legacy-branch" })).toBeNull();
    expect(
      screen.queryByRole("link", { name: "legacy-set-branch" })
    ).toBeNull();
    expect(screen.getByText("Session details")).toBeVisible();
  });
});

function mount(names: readonly string[], withHref = true) {
  const session = createAgentSessionDetailFixture({
    branch: "legacy-branch",
    branchArtifactId: "legacy-artifact",
    branches: [
      { name: "legacy-set-branch", branchArtifactId: "legacy-set-artifact" },
    ],
    prs: [],
  });
  let readCount = 0;
  render(
    <AppCoreStoryProviders
      apiRoutes={[
        {
          method: "GET",
          path: "/artifact-links/resolved",
          respond: () => {
            readCount += 1;
            return createSessionResolvedBranchLinks(session.id, names);
          },
        },
      ]}
    >
      <SessionShellDetails
        displayedStatus={DISPLAYED_SESSION_STATUS.INACTIVE}
        getBranchHref={withHref ? (id) => `/acme/branches/${id}` : undefined}
        session={session}
      />
    </AppCoreStoryProviders>
  );
  return { reads: () => readCount };
}
