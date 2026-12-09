import {
  BranchSelectedPullRequestAcquisitionUnavailableReason,
  type BranchSelectedPullRequestFilesResponse,
  BranchSelectedPullRequestReadAvailability,
  BranchSelectedPullRequestUnavailableSource,
  branchSelectedPullRequestAccessUnavailable,
  branchSelectedPullRequestAcquisitionUnavailable,
} from "@repo/api/src/types/branch-selected-pull-request-files";
import { GitHubAccessDenialReason } from "@repo/api/src/types/github";
import { SelectedPullRequestEvidenceUnavailableReason as EvidenceReason } from "@repo/api/src/types/selected-pull-request-evidence";
import { GitHubConnectAction } from "@repo/app/github/lib/github-connect-action";
import { AppCoreStoryProviders } from "@repo/app/shared/storybook/decorators";
import { act, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  makeDetail,
  makeSelectedPullRequest,
} from "../../__tests__/branch-detail-page.fixtures";
import { BranchFilesChangedPanel } from "../branch-files-changed-panel";

vi.mock("../../../hooks/use-branch-selected-pull-request-files", () => ({
  useBranchSelectedPullRequestDiff: vi.fn(),
}));

const detail = makeDetail({ selectedPullRequest: makeSelectedPullRequest() });
const fallback = "File evidence is unavailable for pull request #42.";
const revision =
  "The selected revision is unavailable. Refresh the branch details and try again.";
const provider = "GitHub is temporarily unavailable. Try again.";
const rateLimit = "GitHub is rate limiting requests. Try again later.";
const scope = "Reconnect GitHub to grant repository access.";
const reconnect = "Reconnect GitHub to restore access to changed files.";

const accessCases = [
  [
    GitHubAccessDenialReason.NotConnected,
    "Connect GitHub to load changed files.",
    "Connect GitHub",
  ],
  [GitHubAccessDenialReason.Revoked, reconnect, "Reconnect GitHub"],
  [GitHubAccessDenialReason.InsufficientScope, scope, "Reconnect GitHub"],
  [
    GitHubAccessDenialReason.OrgRestricted,
    "Ask an owner to approve Closedloop for this organization.",
    null,
  ],
  [
    GitHubAccessDenialReason.NoInstallation,
    "Ask a repository administrator to grant access.",
    null,
  ],
  [GitHubAccessDenialReason.RateLimited, rateLimit, "Retry"],
  [
    GitHubAccessDenialReason.BudgetDeferred,
    "The read budget is temporarily exhausted. Try again later.",
    "Retry",
  ],
  [
    GitHubAccessDenialReason.Contention,
    "Another GitHub request is in progress. Try again shortly.",
    "Retry",
  ],
  [GitHubAccessDenialReason.Unavailable, provider, "Retry"],
] as const;
const evidenceCases = [
  [EvidenceReason.CredentialUnauthorized, reconnect, "Reconnect GitHub"],
  [EvidenceReason.CredentialInsufficientScope, scope, "Reconnect GitHub"],
  [
    EvidenceReason.MalformedRequest,
    "The changed-files request could not be processed. Refresh the branch details and try again.",
    "Refresh branch details",
  ],
  [
    EvidenceReason.MalformedResponse,
    "GitHub returned an unreadable response. Try again.",
    "Retry",
  ],
  [EvidenceReason.MissingImmutableRevision, revision, "Refresh branch details"],
  [
    EvidenceReason.SelectedRevisionMissingOrInaccessible,
    revision,
    "Refresh branch details",
  ],
  [EvidenceReason.StaleRevision, revision, "Refresh branch details"],
  [
    EvidenceReason.PullRequestMissingOrInaccessible,
    "This pull request is missing or inaccessible. Check your access on GitHub.",
    "Open pull request",
  ],
  [EvidenceReason.ProviderRateLimited, rateLimit, "Retry"],
  [
    EvidenceReason.ProviderTimedOut,
    "GitHub took too long to respond. Try again.",
    "Retry",
  ],
  [EvidenceReason.ProviderFailure, provider, "Retry"],
  [EvidenceReason.ProviderUnavailable, provider, "Retry"],
] as const;

afterEach(() => vi.useRealTimers());

describe("Files changed recovery", () => {
  it.each(accessCases)(
    "renders access %s with its approved recovery",
    async (reason, message, action) => {
      const handlers = mount(
        branchSelectedPullRequestAccessUnavailable(reason)
      );
      expect(screen.getByText(message)).toBeVisible();
      expect(screen.queryAllByRole("button")).toHaveLength(action ? 1 : 0);
      if (action) {
        await act(async () =>
          fireEvent.click(screen.getByRole("button", { name: action }))
        );
        const handler =
          action === "Retry" ? handlers.onRetry : handlers.onConnect;
        expect(handler).toHaveBeenCalledOnce();
      }
    }
  );

  it.each(evidenceCases)(
    "renders evidence %s with its approved recovery",
    async (reason, message, action) => {
      const handlers = mount({
        status: BranchSelectedPullRequestReadAvailability.Unavailable,
        source: BranchSelectedPullRequestUnavailableSource.Evidence,
        reason,
      });
      expect(screen.getByText(message)).toBeVisible();
      if (action === "Open pull request") {
        expect(screen.getByRole("link", { name: action })).toHaveAttribute(
          "href",
          detail.selectedPullRequest?.url
        );
      } else {
        await act(async () =>
          fireEvent.click(screen.getByRole("button", { name: action }))
        );
        let handler = handlers.onConnect;
        if (action === "Retry") {
          handler = handlers.onRetry;
        } else if (action === "Refresh branch details") {
          handler = handlers.onRefreshDetails;
        }
        expect(handler).toHaveBeenCalledOnce();
      }
    }
  );

  it("honors fractional backoff and restarts it after another denied read", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-11-16T10:00:00Z"));
    const response = branchSelectedPullRequestAcquisitionUnavailable(
      BranchSelectedPullRequestAcquisitionUnavailableReason.BudgetExhausted,
      2.5
    );
    const props = {
      detail,
      filesResponse: response,
      onRetry: vi.fn(),
      filesUpdatedAt: Date.now(),
    };
    const view = render(<BranchFilesChangedPanel {...props} />);
    expect(screen.getByText("Try again in 3 seconds.")).toBeVisible();
    await act(async () =>
      fireEvent.click(screen.getByRole("button", { name: "Retry" }))
    );
    expect(props.onRetry).not.toHaveBeenCalled();
    act(() => vi.advanceTimersByTime(3000));
    expect(screen.getByRole("button", { name: "Retry" })).toBeEnabled();
    view.rerender(
      <BranchFilesChangedPanel {...props} filesUpdatedAt={Date.now()} />
    );
    expect(screen.getByRole("button", { name: "Retry" })).toBeDisabled();
    act(() => vi.advanceTimersByTime(3000));
    await act(async () =>
      fireEvent.click(screen.getByRole("button", { name: "Retry" }))
    );
    expect(props.onRetry).toHaveBeenCalledOnce();
  });

  it("measures backoff from the response, not from a remount of it", () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-11-16T10:00:00Z"));
    const props = {
      detail,
      filesResponse: branchSelectedPullRequestAcquisitionUnavailable(
        BranchSelectedPullRequestAcquisitionUnavailableReason.BudgetExhausted,
        5
      ),
      onRetry: vi.fn(),
      filesUpdatedAt: Date.now(),
    };
    const first = render(<BranchFilesChangedPanel {...props} />);
    expect(screen.getByText("Try again in 5 seconds.")).toBeVisible();
    act(() => vi.advanceTimersByTime(2000));
    first.unmount();
    render(<BranchFilesChangedPanel {...props} />);
    expect(screen.getByText("Try again in 3 seconds.")).toBeVisible();
  });

  it("keeps transport errors generic instead of trusting a stale denial", () => {
    mount(
      branchSelectedPullRequestAccessUnavailable(
        GitHubAccessDenialReason.NotConnected
      ),
      true
    );
    expect(screen.getByText(fallback)).toBeVisible();
    expect(screen.getByRole("button", { name: "Retry" })).toBeVisible();
  });

  it("falls back for a version-skewed reason", () => {
    mount(
      JSON.parse(
        '{"status":"unavailable","source":"access","reason":"future_denial"}'
      )
    );
    expect(screen.getByText(fallback)).toBeVisible();
    expect(screen.getByRole("button", { name: "Retry" })).toBeVisible();
  });

  it.each([-1, "later", null])(
    "ignores malformed optional backoff without losing recovery: %s",
    (retryAfterSeconds) => {
      mount(
        JSON.parse(
          JSON.stringify({
            status: BranchSelectedPullRequestReadAvailability.Unavailable,
            source: BranchSelectedPullRequestUnavailableSource.Access,
            reason: GitHubAccessDenialReason.RateLimited,
            retryAfterSeconds,
          })
        )
      );
      expect(screen.getByText(rateLimit)).toBeVisible();
      expect(screen.getByRole("button", { name: "Retry" })).toBeEnabled();
    }
  );

  it("uses native web authorization navigation without calling the desktop action", () => {
    const href = "/api/github/authorize?returnTo=%2Fbranches%2Fbranch-1";
    render(
      <AppCoreStoryProviders>
        <BranchFilesChangedPanel
          detail={detail}
          filesResponse={branchSelectedPullRequestAccessUnavailable(
            GitHubAccessDenialReason.NotConnected
          )}
          githubConnect={{ action: GitHubConnectAction.Connect, href }}
        />
      </AppCoreStoryProviders>
    );
    expect(
      screen.getByRole("link", { name: "Connect GitHub" })
    ).toHaveAttribute("href", href);
  });

  it("holds recovery pending, ignores duplicate clicks, and can retry a failed action", async () => {
    let reject: ((error: Error) => void) | undefined;
    const pending = new Promise<void>((_resolve, rejectAction) => {
      reject = rejectAction;
    });
    const onRetry = vi
      .fn()
      .mockReturnValueOnce(pending)
      .mockResolvedValue(undefined);
    render(<BranchFilesChangedPanel detail={detail} onRetry={onRetry} />);
    const button = screen.getByRole("button", { name: "Retry" });
    fireEvent.click(button);
    fireEvent.click(button);
    expect(button).toBeDisabled();
    expect(onRetry).toHaveBeenCalledOnce();
    await act(async () => {
      reject?.(new Error("Request failed"));
      await pending.catch(() => undefined);
    });
    expect(button).toBeEnabled();
    await act(async () => fireEvent.click(button));
    expect(onRetry).toHaveBeenCalledTimes(2);
  });

  it("shows pending and adapter feedback only beside connection recovery", () => {
    const feedback = "Continue in the browser to connect GitHub.";
    const response = branchSelectedPullRequestAccessUnavailable(
      GitHubAccessDenialReason.Revoked
    );
    render(
      <BranchFilesChangedPanel
        detail={detail}
        filesResponse={response}
        githubConnect={{
          action: GitHubConnectAction.Connect,
          onConnect: vi.fn(),
          pending: true,
          feedback: <p role="status">{feedback}</p>,
        }}
      />
    );
    expect(
      screen.getByRole("button", { name: "Reconnect GitHub" })
    ).toBeDisabled();
    expect(screen.getByRole("status")).toHaveTextContent(feedback);
  });
});

function mount(
  response?: BranchSelectedPullRequestFilesResponse,
  filesError = false
) {
  const handlers = {
    onConnect: vi.fn(),
    onRefreshDetails: vi.fn(),
    onRetry: vi.fn(),
  };
  render(
    <BranchFilesChangedPanel
      detail={detail}
      filesError={filesError}
      filesResponse={response}
      githubConnect={{
        action: GitHubConnectAction.Connect,
        onConnect: handlers.onConnect,
      }}
      onRefreshDetails={handlers.onRefreshDetails}
      onRetry={handlers.onRetry}
    />
  );
  return handlers;
}
