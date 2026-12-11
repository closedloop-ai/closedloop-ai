import type { AgentSessionDetail } from "@repo/api/src/types/agent-session";
import { SESSION_REPOSITORY_UNKNOWN_LABEL } from "@repo/app/agents/lib/session-repository-label";
import {
  agentSessionToSessionTableRow,
  resolveSessionRepoLabel,
} from "@repo/app/agents/lib/session-table-row";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";
import { createAgentSessionDetailFixture } from "../agent-session-detail-fixtures";
import { AgentSessionShellView } from "../agent-session-shell-view";
import { buildSessionDetailContent } from "../detail-content";
import { withProviders } from "./agent-session-detail-view.test-helpers";

const UNRESOLVED_REMOTE_CWD = "/Users/dev/Code/3";
const FILESYSTEM_ROOT_CWD = "/";
const RESOLVED_REMOTE = "closedloop-ai/closedloop-ai";

function renderDetail(session: AgentSessionDetail) {
  return render(
    withProviders(
      <AgentSessionShellView
        backHref="/sessions"
        isLoading={false}
        session={session}
      />
    )
  );
}

function repositoryPropertyRow() {
  return document.querySelector<HTMLElement>(
    '[data-details-field="repository"]'
  );
}

function metadataRepositoryValue(session: AgentSessionDetail): string {
  const entry = buildSessionDetailContent(session).metadata.find(
    (item) => item.label === "Repository"
  );
  if (!entry) {
    throw new Error("Repository entry missing from detail metadata");
  }
  return entry.value;
}

describe("FEA-3780: session detail never presents a directory as the repository", () => {
  it("does not present the cwd as a repository when no Git remote resolved", async () => {
    const user = userEvent.setup();
    renderDetail(
      createAgentSessionDetailFixture({
        cwd: UNRESOLVED_REMOTE_CWD,
        repositoryFullName: null,
        repo: null,
        worktreePath: null,
      })
    );

    expect(screen.queryByText(UNRESOLVED_REMOTE_CWD)).not.toBeInTheDocument();

    await user.click(screen.getByRole("tab", { name: "Details" }));

    expect(repositoryPropertyRow()).toBeNull();
    expect(screen.queryByText(UNRESOLVED_REMOTE_CWD)).not.toBeInTheDocument();
  });

  it("does not treat the filesystem root as a repository", async () => {
    const user = userEvent.setup();
    renderDetail(
      createAgentSessionDetailFixture({
        cwd: FILESYSTEM_ROOT_CWD,
        repositoryFullName: null,
        repo: null,
        worktreePath: null,
      })
    );

    await user.click(screen.getByRole("tab", { name: "Details" }));
    expect(repositoryPropertyRow()).toBeNull();
  });

  it("omits a degenerate stored repository value rather than presenting it as a remote", async () => {
    const user = userEvent.setup();
    renderDetail(
      createAgentSessionDetailFixture({
        cwd: UNRESOLVED_REMOTE_CWD,
        repositoryFullName: FILESYSTEM_ROOT_CWD,
        repo: FILESYSTEM_ROOT_CWD,
      })
    );

    await user.click(screen.getByRole("tab", { name: "Details" }));

    expect(repositoryPropertyRow()).toBeNull();
    expect(screen.queryByText(UNRESOLVED_REMOTE_CWD)).not.toBeInTheDocument();
  });

  it("still renders a resolved remote", async () => {
    const user = userEvent.setup();
    renderDetail(
      createAgentSessionDetailFixture({
        cwd: UNRESOLVED_REMOTE_CWD,
        repositoryFullName: RESOLVED_REMOTE,
        repo: RESOLVED_REMOTE,
      })
    );

    await user.click(screen.getByRole("tab", { name: "Details" }));

    expect(repositoryPropertyRow()).toHaveTextContent(
      `Repository${RESOLVED_REMOTE}`
    );
    expect(repositoryPropertyRow()?.querySelector(".font-mono")).not.toBeNull();
    expect(screen.queryByText(UNRESOLVED_REMOTE_CWD)).not.toBeInTheDocument();
  });
});

describe("FEA-3780: list and detail describe the same session identically", () => {
  it.each([
    ["an unresolved remote", UNRESOLVED_REMOTE_CWD],
    ["the filesystem root", FILESYSTEM_ROOT_CWD],
  ])("agree on Unknown for a session with %s", (_label, cwd) => {
    const session = createAgentSessionDetailFixture({
      cwd,
      repositoryFullName: null,
      repo: null,
      worktreePath: null,
    });

    const listLabel = resolveSessionRepoLabel(session);
    expect(listLabel).toBe(null);
    expect(agentSessionToSessionTableRow(session, listLabel).repo).toBe(null);
    expect(metadataRepositoryValue(session)).toBe(
      SESSION_REPOSITORY_UNKNOWN_LABEL
    );
  });

  it("agree on the resolved remote", () => {
    const session = createAgentSessionDetailFixture({
      cwd: UNRESOLVED_REMOTE_CWD,
      repositoryFullName: RESOLVED_REMOTE,
      repo: RESOLVED_REMOTE,
    });

    const listLabel = resolveSessionRepoLabel(session);
    expect(listLabel).toBe(RESOLVED_REMOTE);
    expect(metadataRepositoryValue(session)).toBe(listLabel);
  });

  it("agree on Unknown for a degenerate stored repository value", () => {
    const session = createAgentSessionDetailFixture({
      cwd: UNRESOLVED_REMOTE_CWD,
      repositoryFullName: FILESYSTEM_ROOT_CWD,
      repo: FILESYSTEM_ROOT_CWD,
    });

    expect(resolveSessionRepoLabel(session)).toBe(null);
    expect(metadataRepositoryValue(session)).toBe(
      SESSION_REPOSITORY_UNKNOWN_LABEL
    );
  });
});
