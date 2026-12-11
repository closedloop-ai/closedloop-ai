import { FeatureFlagAdapterProvider } from "@repo/app/shared/feature-flags/provider";
import { createStaticFeatureFlagAdapter } from "@repo/app/shared/feature-flags/static-feature-flag-adapter";
import { render, screen, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { GitHubConnectAction } from "../../../github/lib/github-connect-action";
import { BranchesListStateKind } from "../../lib/branch-list-state";
import { BranchesListStateView } from "../branches-list-state-view";
import type { BranchesStallCta } from "../branches-stall-cta";

const CREATE_ACCOUNT_LABEL = "Create account";
const CONNECT_GITHUB_LABEL = "Connect GitHub";
const CONNECT_OUTCOME_TEXT = "GitHub connect could not be opened.";

function renderStall(stallCta: BranchesStallCta | undefined) {
  return render(
    <FeatureFlagAdapterProvider
      adapter={createStaticFeatureFlagAdapter({
        enabledFlags: [],
      })}
    >
      <BranchesListStateView
        onRetry={() => undefined}
        onShowAllTime={() => undefined}
        stallCta={stallCta}
        stallPhase="hard"
        state={{ kind: BranchesListStateKind.Loading }}
      />
    </FeatureFlagAdapterProvider>
  );
}

const GUEST: BranchesStallCta = {
  createAccountAction: <button type="button">{CREATE_ACCOUNT_LABEL}</button>,
  githubConnect: {
    action: GitHubConnectAction.Connect,
    onConnect: () => undefined,
  },
  signals: { hasAccount: false, isGitHubConnected: false },
};

const SIGNED_IN_NO_GITHUB: BranchesStallCta = {
  createAccountAction: <button type="button">{CREATE_ACCOUNT_LABEL}</button>,
  githubConnect: {
    action: GitHubConnectAction.Connect,
    onConnect: () => undefined,
  },
  signals: { hasAccount: true, isGitHubConnected: false },
};

const SIGNED_IN_NO_GITHUB_WITH_OUTCOME: BranchesStallCta = {
  ...SIGNED_IN_NO_GITHUB,
  connectOutcome: <p>{CONNECT_OUTCOME_TEXT}</p>,
};

const SIGNED_IN_CONNECTED: BranchesStallCta = {
  createAccountAction: <button type="button">{CREATE_ACCOUNT_LABEL}</button>,
  githubConnect: {
    action: GitHubConnectAction.Connect,
    onConnect: () => undefined,
  },
  signals: { hasAccount: true, isGitHubConnected: true },
};

describe("Branches stalled-load CTA", () => {
  it("offers a guest the account CTA and not the connect one", () => {
    renderStall(GUEST);
    expect(screen.getByText(CREATE_ACCOUNT_LABEL)).toBeInTheDocument();
    expect(screen.queryByText(CONNECT_GITHUB_LABEL)).toBeNull();
  });

  it("offers a signed-in reader without GitHub the connect CTA, never the account one", () => {
    renderStall(SIGNED_IN_NO_GITHUB);
    expect(screen.getByText(CONNECT_GITHUB_LABEL)).toBeInTheDocument();
    expect(screen.queryByText(CREATE_ACCOUNT_LABEL)).toBeNull();
  });

  it("reports the host's connect outcome under the connect CTA", () => {
    renderStall(SIGNED_IN_NO_GITHUB_WITH_OUTCOME);
    expect(screen.getByText(CONNECT_GITHUB_LABEL)).toBeInTheDocument();
    expect(screen.getByText(CONNECT_OUTCOME_TEXT)).toBeInTheDocument();
  });

  it("announces the connect outcome from the loading status", () => {
    renderStall(SIGNED_IN_NO_GITHUB_WITH_OUTCOME);
    const status = screen.getByRole("status");
    expect(status).toHaveAttribute("aria-live", "polite");
    expect(within(status).getByText(CONNECT_OUTCOME_TEXT)).toBeInTheDocument();
    expect(status.closest("[aria-busy='true']")).toBeNull();
  });

  it("withholds the connect outcome on the account arm", () => {
    renderStall({ ...GUEST, connectOutcome: <p>{CONNECT_OUTCOME_TEXT}</p> });
    expect(screen.getByText(CREATE_ACCOUNT_LABEL)).toBeInTheDocument();
    expect(screen.queryByText(CONNECT_OUTCOME_TEXT)).toBeNull();
  });

  it("offers a connected reader neither CTA, leaving the shared Retry", () => {
    renderStall(SIGNED_IN_CONNECTED);
    expect(screen.queryByText(CREATE_ACCOUNT_LABEL)).toBeNull();
    expect(screen.queryByText(CONNECT_GITHUB_LABEL)).toBeNull();
    expect(screen.queryByRole("button", { name: "Retry" })).toBeNull();
  });

  it("asks for nothing when the host reports no signals at all", () => {
    renderStall(undefined);
    expect(screen.queryByText(CREATE_ACCOUNT_LABEL)).toBeNull();
    expect(screen.queryByText(CONNECT_GITHUB_LABEL)).toBeNull();
    expect(screen.queryByRole("button", { name: "Retry" })).toBeNull();
  });
});
