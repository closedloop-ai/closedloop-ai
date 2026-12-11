import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { GitHubSyncCommentDestination } from "../github-sync-comment-destination";
import {
  GitHubSyncConflict,
  GitHubSyncConflictSide,
} from "../github-sync-conflict";
import {
  GitHubPullRequestRelationship,
  GitHubSyncPullRequests,
} from "../github-sync-pull-requests";
import { GitHubSyncSettings } from "../github-sync-settings";
import { GitHubSyncSource } from "../github-sync-source";

afterEach(cleanup);

describe("GitHub sync controls", () => {
  it("does not allow a non-admin to change sync or retry", async () => {
    const onEnabledChange = vi.fn();
    const onRetry = vi.fn();
    render(
      <GitHubSyncSettings
        canManage={false}
        enabled
        onEnabledChange={onEnabledChange}
        onRetry={onRetry}
        repositories={[]}
        statusTitle="Up to date"
      />
    );
    expect(screen.getByRole("switch")).toBeDisabled();
    await userEvent.click(screen.getByRole("button", { name: "Retry sync" }));
    expect(onRetry).not.toHaveBeenCalled();
    expect(onEnabledChange).not.toHaveBeenCalled();
  });
  it("keeps permission review available without granting write capability", async () => {
    const onReviewPermissions = vi.fn();
    render(
      <GitHubSyncSettings
        canManage
        enabled
        onEnabledChange={vi.fn()}
        onReviewPermissions={onReviewPermissions}
        permissionMessage="Connect GitHub write access."
        repositories={[]}
        statusTitle="GitHub write access required"
      />
    );
    await userEvent.click(
      screen.getByRole("button", { name: "Review permissions" })
    );
    expect(onReviewPermissions).toHaveBeenCalledOnce();
  });
  it("renders every Project membership and treats no membership as projectless", () => {
    const relationship = { provider: "github", label: "console#184" } as const;
    const { rerender } = render(
      <GitHubSyncSource
        projects={[
          { id: "a", name: "Delivery" },
          { id: "b", name: "Launch" },
        ]}
        relationship={relationship}
      />
    );
    expect(screen.getByText("Delivery")).toBeVisible();
    expect(screen.getByText("Launch")).toBeVisible();
    rerender(
      <GitHubSyncSource
        projects={[]}
        projectsComplete
        relationship={relationship}
      />
    );
    expect(screen.getByText("No project")).toBeVisible();
  });
  it("does not call incomplete membership projectless or show membership on a Project source", () => {
    const relationship = { provider: "github", label: "Delivery" } as const;
    const { rerender } = render(
      <GitHubSyncSource
        projects={[]}
        projectsComplete={false}
        projectsStatus="Unavailable"
        relationship={relationship}
      />
    );
    expect(screen.queryByText("No project")).not.toBeInTheDocument();
    expect(screen.getByText("Unavailable")).toBeVisible();
    rerender(<GitHubSyncSource relationship={relationship} />);
    expect(screen.queryByText("GitHub Projects")).not.toBeInTheDocument();
  });
  it("does not imply success for an unavailable source", () => {
    render(
      <GitHubSyncSource
        projects={[]}
        relationship={{ provider: "github", label: "console#184" }}
        status="Unavailable"
      />
    );
    expect(screen.getByText("Unavailable")).toBeVisible();
    expect(screen.queryByText(syncedLabel)).not.toBeInTheDocument();
  });
  it("keeps attachment blocked without a selected PR and exposes detach separately", async () => {
    const onAttach = vi.fn();
    const onDetach = vi.fn();
    const onRelationshipChange = vi.fn();
    render(
      <GitHubSyncPullRequests
        onAttach={onAttach}
        onChange={vi.fn()}
        onDetach={onDetach}
        onRelationshipChange={onRelationshipChange}
        relationship={GitHubPullRequestRelationship.Related}
        selectedId={null}
      />
    );
    expect(
      screen.getByRole("button", { name: "Attach pull request" })
    ).toBeDisabled();
    await userEvent.click(screen.getByRole("radio", { name: "Closes issue" }));
    expect(onRelationshipChange).toHaveBeenCalledWith(
      GitHubPullRequestRelationship.Closing
    );
    await userEvent.click(
      screen.getByRole("button", { name: "Detach pull request" })
    );
    expect(onDetach).toHaveBeenCalledOnce();
    expect(onAttach).not.toHaveBeenCalled();
  });
  it("does not show a GitHub publication relationship on a private note", async () => {
    const onSharedChange = vi.fn();
    render(
      <GitHubSyncCommentDestination
        onSharedChange={onSharedChange}
        relationship={{
          provider: "github",
          label: "console#184",
          href: "https://github.com/closedloop/console/issues/184",
        }}
        shared={false}
      />
    );
    expect(screen.queryByRole("link")).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole("radio", { name: "GitHub" }));
    expect(onSharedChange).toHaveBeenCalledWith(true);
  });
  it("requires an explicit conflict choice and passes only that choice to the host", async () => {
    const onResolve = vi.fn();
    const props = {
      open: true,
      onOpenChange: vi.fn(),
      fieldLabel: "Status",
      localValue: "In progress",
      githubValue: "Done",
      onSideChange: vi.fn(),
      onResolve,
    };
    const { rerender } = render(
      <GitHubSyncConflict {...props} selectedSide={null} />
    );
    expect(
      screen.getByRole("button", { name: "Resolve conflict" })
    ).toBeDisabled();
    rerender(
      <GitHubSyncConflict
        {...props}
        selectedSide={GitHubSyncConflictSide.GitHub}
      />
    );
    await userEvent.click(
      screen.getByRole("button", { name: "Resolve conflict" })
    );
    expect(onResolve).toHaveBeenCalledWith(GitHubSyncConflictSide.GitHub);
  });
  it("locks conflict actions while a resolution is publishing and retains the failure", () => {
    render(
      <GitHubSyncConflict
        error="Publication failed."
        fieldLabel="Status"
        githubValue="Done"
        isResolving
        localValue="In progress"
        onOpenChange={vi.fn()}
        onResolve={vi.fn()}
        onSideChange={vi.fn()}
        open
        selectedSide={GitHubSyncConflictSide.GitHub}
      />
    );
    expect(
      screen.getByRole("button", { name: "Resolve conflict" })
    ).toBeDisabled();
    expect(screen.getByRole("button", { name: "Cancel" })).toBeDisabled();
    expect(screen.getByRole("alert")).toHaveTextContent("Publication failed.");
  });
  it("ignores dialog dismissal while a resolution is publishing", async () => {
    const onOpenChange = vi.fn();
    const props = {
      fieldLabel: "Status",
      githubValue: "Done",
      localValue: "In progress",
      onOpenChange,
      onResolve: vi.fn(),
      onSideChange: vi.fn(),
      open: true,
      selectedSide: GitHubSyncConflictSide.GitHub,
    };
    const { rerender } = render(<GitHubSyncConflict {...props} isResolving />);
    await userEvent.keyboard("{Escape}");
    expect(onOpenChange).not.toHaveBeenCalled();
    rerender(<GitHubSyncConflict {...props} isResolving={false} />);
    await userEvent.keyboard("{Escape}");
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });
});

const syncedLabel = /Synced with/;
