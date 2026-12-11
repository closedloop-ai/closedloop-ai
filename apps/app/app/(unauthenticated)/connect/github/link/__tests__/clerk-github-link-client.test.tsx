import { act, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  useReverification: ((fetcher: unknown) => fetcher) as unknown as <
    Args extends unknown[],
    Result,
  >(
    fetcher: (...args: Args) => Result
  ) => (...args: Args) => Result,
  useUser: vi.fn(),
  useClerk: vi.fn(() => ({
    session: { lastActiveOrganizationId: "org_acme" as string | null },
    setActive: vi.fn(),
  })),
  post: vi.fn(),
  invalidateQueries: vi.fn(),
}));

vi.mock("@repo/auth/client", () => ({
  useReverification: <Args extends unknown[], Result>(
    fetcher: (...args: Args) => Result
  ) => mocks.useReverification(fetcher),
  useUser: mocks.useUser,
  useClerk: mocks.useClerk,
}));

vi.mock("@repo/app/github/hooks/use-github-integration", () => ({
  githubKeys: { all: ["github"] },
}));

vi.mock("@repo/app/shared/api/use-api-client", () => ({
  useApiClient: () => ({ post: mocks.post }),
}));

vi.mock("@tanstack/react-query", () => ({
  useQueryClient: () => ({ invalidateQueries: mocks.invalidateQueries }),
}));

vi.mock("@repo/navigation/link", () => ({
  Link: ({ children, href }: { children: React.ReactNode; href: string }) => (
    <a href={href}>{children}</a>
  ),
}));

import {
  GitHubAccessDenialReason,
  GitHubClerkLinkClientFailureStage,
} from "@repo/api/src/types/github";
import {
  GITHUB_CLERK_OAUTH_SCOPES,
  GITHUB_CLERK_RELINK_ATTEMPTED_PARAM,
} from "@repo/api/src/types/github-clerk-link";
import { DEFAULT_API_TIMEOUT_MS } from "@repo/app/shared/api/api-timeout";
import { ClerkGitHubLinkClient } from "../clerk-github-link-client";
import {
  GENERIC_FAILURE_DESCRIPTION,
  LINK_FAILURE_DESCRIPTION,
  LINK_THREW_DESCRIPTION,
  PendingLeg,
  PREFLIGHT_TIMEOUT_DESCRIPTION,
  REQUEST_UNANSWERED_DESCRIPTION,
  SIGN_IN_INTACT_SENTENCE,
  STILL_CONNECTING_DESCRIPTION,
} from "../link-failure-copy";
import {
  CLIENT_FAILURE_PATH,
  type FakeExternalAccount,
  LINK_REQUEST_PATH,
  makeLocationMock,
  PAGE_URL,
  PAST_REVEAL_MS,
  RESUME_PATH,
  RETURN_TO,
} from "./clerk-github-link-harness";

const GITHUB_REPO_SCOPE_LITERAL = "repo";
const RETIRED_ORG_READ_SCOPE = "read:org";

const CONTINUE_TO_SIGN_IN = /continue to sign in/i;
const SCOPE_DENIAL_BODY = /doesn't include repository access/i;
const TRY_AGAIN = /try again/i;
const RESUME_CLAIM_FAILURE = /connecting the installed app didn't finish/i;

let locationMock = makeLocationMock(PAGE_URL);

function stubLocation(url: string) {
  locationMock = makeLocationMock(url);
  vi.stubGlobal("location", locationMock);
}

function signedIn(options: {
  externalAccounts?: FakeExternalAccount[];
  createExternalAccount?: ReturnType<typeof vi.fn>;
}) {
  mocks.useUser.mockReturnValue({
    isLoaded: true,
    user: {
      externalAccounts: options.externalAccounts ?? [],
      createExternalAccount:
        options.createExternalAccount ??
        vi.fn().mockResolvedValue({ verification: null }),
    },
  });
}

function clientElement(resumeInstallationId: string | null = null) {
  return (
    <ClerkGitHubLinkClient
      resumeInstallationId={resumeInstallationId}
      resumePath={RESUME_PATH}
      returnToPath={RETURN_TO}
    />
  );
}

function renderClient(resumeInstallationId: string | null = null) {
  return render(clientElement(resumeInstallationId));
}

beforeEach(() => {
  mocks.useClerk.mockReturnValue({
    session: { lastActiveOrganizationId: "org_acme" },
    setActive: vi.fn(),
  });
  vi.useFakeTimers({ shouldAdvanceTime: true });
  stubLocation(PAGE_URL);
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

describe("ClerkGitHubLinkClient", () => {
  it("activates the sole Desktop-created organization before saving the GitHub link", async () => {
    stubLocation(
      "http://localhost:3000/connect/github/link?returnTo=%2Fdashboard"
    );
    const setActive = vi.fn().mockResolvedValue(undefined);
    mocks.useClerk.mockReturnValue({
      session: { lastActiveOrganizationId: null },
      setActive,
    });
    const getOrganizationMemberships = vi.fn().mockResolvedValue({
      total_count: 1,
      data: [{ organization: { id: "org_new", slug: "new-org" } }],
    });
    mocks.useUser.mockReturnValue({
      isLoaded: true,
      user: {
        externalAccounts: [
          { provider: "github", verification: { status: "verified" } },
        ],
        getOrganizationMemberships,
      },
    });
    mocks.post.mockResolvedValue({ linked: true });
    renderClient();
    await waitFor(() =>
      expect(locationMock.assign).toHaveBeenCalledWith(
        "/new-org/dashboard?github=connected"
      )
    );
    expect(mocks.post).toHaveBeenCalledTimes(1);
    expect(setActive).toHaveBeenCalledWith({ organization: "org_new" });
    expect(setActive.mock.invocationCallOrder[0]).toBeLessThan(
      mocks.post.mock.invocationCallOrder[0]
    );
  });

  it("does not choose an arbitrary organization for an older Desktop client", async () => {
    const setActive = vi.fn();
    mocks.useClerk.mockReturnValue({
      session: { lastActiveOrganizationId: null },
      setActive,
    });
    mocks.useUser.mockReturnValue({
      isLoaded: true,
      user: {
        externalAccounts: [
          { provider: "github", verification: { status: "verified" } },
        ],
        getOrganizationMemberships: vi.fn().mockResolvedValue({
          total_count: 2,
          data: [
            { organization: { id: "org_a", slug: "a" } },
            { organization: { id: "org_b", slug: "b" } },
          ],
        }),
      },
    });
    mocks.post.mockResolvedValue({ linked: false });
    renderClient();
    await waitFor(() => expect(mocks.post).toHaveBeenCalled());
    expect(setActive).not.toHaveBeenCalled();
  });

  it("offers sign-in that resumes THIS page, not the destination", async () => {
    mocks.useUser.mockReturnValue({ isLoaded: true, user: null });

    renderClient();
    await vi.advanceTimersByTimeAsync(PAST_REVEAL_MS);

    const signInLink = await screen.findByRole("link", {
      name: CONTINUE_TO_SIGN_IN,
    });
    expect(signInLink).toHaveAttribute(
      "href",
      `/sign-in?redirect_url=${encodeURIComponent(RESUME_PATH)}`
    );
    expect(locationMock.replace).not.toHaveBeenCalled();
  });

  it("times out a flow that never starts onto the failure panel", async () => {
    mocks.useUser.mockReturnValue({ isLoaded: false, user: null });

    renderClient();
    await vi.advanceTimersByTimeAsync(11_000);

    expect(
      await screen.findByRole("button", { name: TRY_AGAIN })
    ).toBeInTheDocument();
    expect(locationMock.assign).not.toHaveBeenCalled();
    expect(locationMock.replace).not.toHaveBeenCalled();
  });

  it("never fails a slow link that ultimately succeeds", async () => {
    signedIn({
      externalAccounts: [
        { provider: "github", verification: { status: "verified" } },
      ],
    });
    let settleLink: (response: { linked: boolean }) => void = () => {};
    mocks.post.mockImplementation(
      () =>
        new Promise<{ linked: boolean }>((resolve) => {
          settleLink = resolve;
        })
    );
    mocks.invalidateQueries.mockResolvedValue(undefined);

    renderClient();
    await vi.advanceTimersByTimeAsync(11_000);

    expect(
      await screen.findByText(
        STILL_CONNECTING_DESCRIPTION[PendingLeg.ServerSync]
      )
    ).toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: TRY_AGAIN })
    ).not.toBeInTheDocument();
    expect(
      screen.queryByText(GENERIC_FAILURE_DESCRIPTION)
    ).not.toBeInTheDocument();

    settleLink({ linked: true });

    await waitFor(() => {
      expect(locationMock.assign).toHaveBeenCalledWith(
        "/acme/branches?github=connected"
      );
    });
    expect(
      screen.queryByRole("button", { name: TRY_AGAIN })
    ).not.toBeInTheDocument();
  });

  it("ends an in-flight phase no request deadline covers, with a way out", async () => {
    const createExternalAccount = vi
      .fn()
      .mockReturnValue(new Promise(() => {}));
    signedIn({ createExternalAccount });

    renderClient();
    await vi.advanceTimersByTimeAsync(11_000);

    expect(
      await screen.findByText(STILL_CONNECTING_DESCRIPTION[PendingLeg.GitHub])
    ).toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: TRY_AGAIN })
    ).not.toBeInTheDocument();

    await vi.advanceTimersByTimeAsync(DEFAULT_API_TIMEOUT_MS - 11_000 - 1000);

    expect(
      screen.getByText(STILL_CONNECTING_DESCRIPTION[PendingLeg.GitHub])
    ).toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: TRY_AGAIN })
    ).not.toBeInTheDocument();

    await vi.advanceTimersByTimeAsync(2000);

    expect(
      await screen.findByText(REQUEST_UNANSWERED_DESCRIPTION[PendingLeg.GitHub])
    ).toBeInTheDocument();
    (await screen.findByRole("button", { name: TRY_AGAIN })).click();
    expect(locationMock.assign).toHaveBeenCalledWith(
      "/connect/github/link?returnTo=%2Facme%2Fbranches"
    );
    expect(mocks.post).not.toHaveBeenCalled();
  });

  it("does not navigate on a link that succeeds after the in-flight ceiling", async () => {
    signedIn({
      externalAccounts: [
        { provider: "github", verification: { status: "verified" } },
      ],
    });
    let settleLink: (response: { linked: boolean }) => void = () => {};
    mocks.post.mockImplementation(
      () =>
        new Promise<{ linked: boolean }>((resolve) => {
          settleLink = resolve;
        })
    );
    mocks.invalidateQueries.mockResolvedValue(undefined);

    renderClient();
    await vi.advanceTimersByTimeAsync(DEFAULT_API_TIMEOUT_MS + 11_000);
    expect(
      await screen.findByText(
        REQUEST_UNANSWERED_DESCRIPTION[PendingLeg.ServerSync]
      )
    ).toBeInTheDocument();

    await act(async () => {
      settleLink({ linked: true });
      await vi.advanceTimersByTimeAsync(0);
    });

    expect(
      screen.getByText(REQUEST_UNANSWERED_DESCRIPTION[PendingLeg.ServerSync])
    ).toBeInTheDocument();
    expect(locationMock.assign).not.toHaveBeenCalled();
  });

  it("keeps the terminal copy when a retired link request then fails", async () => {
    signedIn({
      externalAccounts: [
        { provider: "github", verification: { status: "verified" } },
      ],
    });
    let rejectLink: (error: Error) => void = () => {};
    mocks.post.mockImplementation(
      () =>
        new Promise<{ linked: boolean }>((_resolve, reject) => {
          rejectLink = reject;
        })
    );

    renderClient();
    await vi.advanceTimersByTimeAsync(DEFAULT_API_TIMEOUT_MS + 11_000);
    expect(
      await screen.findByText(
        REQUEST_UNANSWERED_DESCRIPTION[PendingLeg.ServerSync]
      )
    ).toBeInTheDocument();

    await act(async () => {
      rejectLink(new Error("refused"));
      await vi.advanceTimersByTimeAsync(0);
    });

    expect(
      screen.getByText(REQUEST_UNANSWERED_DESCRIPTION[PendingLeg.ServerSync])
    ).toBeInTheDocument();
    expect(
      screen.queryByText(GENERIC_FAILURE_DESCRIPTION)
    ).not.toBeInTheDocument();
    expect(
      mocks.post.mock.calls.filter(([path]) => path === CLIENT_FAILURE_PATH)
    ).toHaveLength(0);
    expect(mocks.post).toHaveBeenCalledWith(LINK_REQUEST_PATH, {});
  });

  it("does not navigate on a link that succeeds after the user leaves", async () => {
    signedIn({
      externalAccounts: [
        { provider: "github", verification: { status: "verified" } },
      ],
    });
    let settleLink: (response: { linked: boolean }) => void = () => {};
    mocks.post.mockImplementation(
      () =>
        new Promise<{ linked: boolean }>((resolve) => {
          settleLink = resolve;
        })
    );
    mocks.invalidateQueries.mockResolvedValue(undefined);

    const { unmount } = renderClient();
    await vi.advanceTimersByTimeAsync(PAST_REVEAL_MS);
    expect(mocks.post).toHaveBeenCalledTimes(1);

    unmount();

    await act(async () => {
      settleLink({ linked: true });
      await vi.advanceTimersByTimeAsync(0);
    });

    expect(locationMock.assign).not.toHaveBeenCalled();
  });

  it("names the pre-flight stall instead of blaming GitHub", async () => {
    mocks.useUser.mockReturnValue({ isLoaded: false, user: null });

    renderClient();
    await vi.advanceTimersByTimeAsync(11_000);

    expect(
      await screen.findByText(PREFLIGHT_TIMEOUT_DESCRIPTION)
    ).toBeInTheDocument();
    expect(
      screen.queryByText(GENERIC_FAILURE_DESCRIPTION)
    ).not.toBeInTheDocument();
    expect(
      screen.queryByText(SIGN_IN_INTACT_SENTENCE, { exact: false })
    ).not.toBeInTheDocument();
  });

  it("keeps the pre-flight failure when Clerk loads after the ceiling", async () => {
    mocks.useUser.mockReturnValue({ isLoaded: false, user: null });
    const createExternalAccount = vi.fn();

    const { rerender } = renderClient();
    await vi.advanceTimersByTimeAsync(11_000);
    expect(
      await screen.findByRole("button", { name: TRY_AGAIN })
    ).toBeInTheDocument();

    signedIn({ createExternalAccount });
    rerender(clientElement());
    await vi.advanceTimersByTimeAsync(PAST_REVEAL_MS);

    expect(screen.getByRole("button", { name: TRY_AGAIN })).toBeInTheDocument();
    expect(createExternalAccount).not.toHaveBeenCalled();
    expect(mocks.post).not.toHaveBeenCalled();
  });

  it("attributes a thrown link request to the sync leg, not to residue", async () => {
    signedIn({
      externalAccounts: [
        { provider: "github", verification: { status: "verified" } },
      ],
    });
    mocks.post.mockRejectedValue(new Error("refused"));

    renderClient();
    await vi.advanceTimersByTimeAsync(PAST_REVEAL_MS);

    expect(
      await screen.findByText(LINK_THREW_DESCRIPTION[PendingLeg.ServerSync])
    ).toBeInTheDocument();
    expect(
      screen.queryByText(GENERIC_FAILURE_DESCRIPTION)
    ).not.toBeInTheDocument();
    expect(
      screen.queryByText(REQUEST_UNANSWERED_DESCRIPTION[PendingLeg.ServerSync])
    ).not.toBeInTheDocument();
    expect(mocks.post).toHaveBeenCalledWith(CLIENT_FAILURE_PATH, {
      stage: GitHubClerkLinkClientFailureStage.Threw,
    });

    (await screen.findByRole("button", { name: TRY_AGAIN })).click();

    expect(locationMock.assign).toHaveBeenCalledWith(
      "/connect/github/link?returnTo=%2Facme%2Fbranches"
    );
  });

  it("does not re-issue the link request behind the failure panel", async () => {
    stubLocation(`${PAGE_URL}&relink=1`);
    signedIn({
      externalAccounts: [
        {
          provider: "github",
          verification: { status: "verified" },
          reauthorize: vi.fn(),
        },
      ],
    });
    mocks.post.mockResolvedValue({
      linked: false,
      reason: GitHubAccessDenialReason.InsufficientScope,
    });

    renderClient();
    await vi.advanceTimersByTimeAsync(PAST_REVEAL_MS);
    expect(
      await screen.findByRole("button", { name: TRY_AGAIN })
    ).toBeInTheDocument();

    expect(mocks.post).toHaveBeenCalledTimes(1);
  });

  it("states the Closedloop sign-in survived when GitHub refuses", async () => {
    stubLocation(`${PAGE_URL}&relink=1`);
    signedIn({
      externalAccounts: [
        {
          provider: "github",
          verification: { status: "verified" },
          reauthorize: vi.fn(),
        },
      ],
    });
    mocks.post.mockResolvedValue({
      linked: false,
      reason: GitHubAccessDenialReason.InsufficientScope,
    });

    renderClient();
    await vi.advanceTimersByTimeAsync(PAST_REVEAL_MS);

    expect(
      await screen.findByText(
        LINK_FAILURE_DESCRIPTION[GitHubAccessDenialReason.InsufficientScope]
      )
    ).toHaveTextContent(SIGN_IN_INTACT_SENTENCE);
  });

  it("starts Clerk linking for an enrolled org with no GitHub account", async () => {
    const verificationUrl = new URL("https://clerk.example.test/v1/verify");
    const createExternalAccount = vi.fn().mockResolvedValue({
      verification: { externalVerificationRedirectURL: verificationUrl },
    });
    signedIn({ createExternalAccount });

    renderClient();

    await waitFor(() => {
      expect(locationMock.assign).toHaveBeenCalledWith(verificationUrl.href);
    });
    expect(createExternalAccount).toHaveBeenCalledWith({
      additionalScopes: [...GITHUB_CLERK_OAUTH_SCOPES],
      strategy: "oauth_github",
      redirectUrl: PAGE_URL,
    });
  });

  it("syncs the registry then returns with the connected marker once verified", async () => {
    signedIn({
      externalAccounts: [
        { provider: "github", verification: { status: "verified" } },
      ],
    });
    mocks.post.mockResolvedValue({ linked: true });
    mocks.invalidateQueries.mockResolvedValue(undefined);

    renderClient();

    await waitFor(() => {
      expect(locationMock.assign).toHaveBeenCalledWith(
        "/acme/branches?github=connected"
      );
    });
    expect(mocks.post).toHaveBeenCalledWith(
      "/integrations/github/clerk-link",
      {}
    );
  });

  it("marks the post-consent link request as a re-link attempt", async () => {
    stubLocation(`${PAGE_URL}&${GITHUB_CLERK_RELINK_ATTEMPTED_PARAM}=1`);
    signedIn({
      externalAccounts: [
        { provider: "github", verification: { status: "verified" } },
      ],
    });
    mocks.post.mockResolvedValue({ linked: true });
    mocks.invalidateQueries.mockResolvedValue(undefined);

    renderClient();

    await waitFor(() => {
      expect(mocks.post).toHaveBeenCalledWith(
        `/integrations/github/clerk-link?${GITHUB_CLERK_RELINK_ATTEMPTED_PARAM}=1`,
        {}
      );
    });
  });

  it("destroys a stale unverified account before re-linking", async () => {
    const destroy = vi.fn().mockResolvedValue(undefined);
    const verificationUrl = new URL("https://clerk.example.test/v1/verify");
    const createExternalAccount = vi.fn().mockResolvedValue({
      verification: { externalVerificationRedirectURL: verificationUrl },
    });
    signedIn({
      createExternalAccount,
      externalAccounts: [
        { provider: "github", verification: { status: "unverified" }, destroy },
      ],
    });

    renderClient();

    await waitFor(() => {
      expect(locationMock.assign).toHaveBeenCalledWith(verificationUrl.href);
    });
    expect(destroy).toHaveBeenCalled();
  });

  it("re-links a verified narrow-scope account through GitHub consent", async () => {
    const verificationUrl = new URL(
      "https://clerk.example.test/v1/reauthorize"
    );
    const reauthorize = vi.fn().mockResolvedValue({
      verification: { externalVerificationRedirectURL: verificationUrl },
    });
    signedIn({
      externalAccounts: [
        {
          provider: "github",
          verification: { status: "verified" },
          reauthorize,
        },
      ],
    });
    mocks.post.mockResolvedValue({
      linked: false,
      reason: GitHubAccessDenialReason.InsufficientScope,
    });

    renderClient();

    await waitFor(() => {
      expect(locationMock.assign).toHaveBeenCalledWith(verificationUrl.href);
    });
    expect(reauthorize).toHaveBeenCalledWith({
      additionalScopes: [...GITHUB_CLERK_OAUTH_SCOPES],
      redirectUrl: `${PAGE_URL}&relink=1`,
    });
  });

  it("asks GitHub for repository access without read:org when re-linking", async () => {
    const reauthorize = vi.fn().mockResolvedValue({
      verification: {
        externalVerificationRedirectURL: new URL(
          "https://clerk.example.test/v1/reauthorize"
        ),
      },
    });
    signedIn({
      externalAccounts: [
        {
          provider: "github",
          verification: { status: "verified" },
          reauthorize,
        },
      ],
    });
    mocks.post.mockResolvedValue({
      linked: false,
      reason: GitHubAccessDenialReason.InsufficientScope,
    });

    renderClient();

    await waitFor(() => {
      expect(reauthorize).toHaveBeenCalled();
    });
    const requestedScopes: string[] =
      reauthorize.mock.calls[0][0].additionalScopes;
    expect(requestedScopes).toContain(GITHUB_REPO_SCOPE_LITERAL);
    expect(requestedScopes).not.toContain(RETIRED_ORG_READ_SCOPE);
  });

  it("asks GitHub for repository access without read:org on a first-time link", async () => {
    const createExternalAccount = vi.fn().mockResolvedValue({
      verification: {
        externalVerificationRedirectURL: new URL(
          "https://clerk.example.test/v1/verify"
        ),
      },
    });
    signedIn({ createExternalAccount });

    renderClient();

    await waitFor(() => {
      expect(createExternalAccount).toHaveBeenCalled();
    });
    const requestedScopes: string[] | undefined =
      createExternalAccount.mock.calls[0][0].additionalScopes;
    expect(Array.isArray(requestedScopes)).toBe(true);
    expect(requestedScopes).toContain(GITHUB_REPO_SCOPE_LITERAL);
    expect(requestedScopes).not.toContain(RETIRED_ORG_READ_SCOPE);
  });

  it("surfaces the scope denial after a re-link attempt still lacks repo", async () => {
    stubLocation(`${PAGE_URL}&relink=1`);
    const reauthorize = vi.fn();
    signedIn({
      externalAccounts: [
        {
          provider: "github",
          verification: { status: "verified" },
          reauthorize,
        },
      ],
    });
    mocks.post.mockResolvedValue({
      linked: false,
      reason: GitHubAccessDenialReason.InsufficientScope,
    });

    renderClient();
    await vi.advanceTimersByTimeAsync(PAST_REVEAL_MS);

    expect(await screen.findByText(SCOPE_DENIAL_BODY)).toBeInTheDocument();
    expect(reauthorize).not.toHaveBeenCalled();
    expect(locationMock.assign).not.toHaveBeenCalled();
  });

  it("finishes the install callback's pending claim once linking succeeds", async () => {
    signedIn({
      externalAccounts: [
        { provider: "github", verification: { status: "verified" } },
      ],
    });
    mocks.post.mockResolvedValue({ linked: true });
    mocks.invalidateQueries.mockResolvedValue(undefined);

    renderClient("42");

    await waitFor(() => {
      expect(locationMock.assign).toHaveBeenCalledWith(
        "/acme/branches?github=connected"
      );
    });
    expect(mocks.post).toHaveBeenCalledWith("/integrations/github/connect", {
      installationId: "42",
    });
  });

  it("does not claim anything when no installation was handed over", async () => {
    signedIn({
      externalAccounts: [
        { provider: "github", verification: { status: "verified" } },
      ],
    });
    mocks.post.mockResolvedValue({ linked: true });
    mocks.invalidateQueries.mockResolvedValue(undefined);

    renderClient();

    await waitFor(() => {
      expect(locationMock.assign).toHaveBeenCalled();
    });
    expect(mocks.post).not.toHaveBeenCalledWith(
      "/integrations/github/connect",
      expect.anything()
    );
  });

  it("says so when the link succeeded but the pending claim did not", async () => {
    signedIn({
      externalAccounts: [
        { provider: "github", verification: { status: "verified" } },
      ],
    });
    mocks.post.mockImplementation((path: string) =>
      path === "/integrations/github/connect"
        ? Promise.reject(new Error("claim refused"))
        : Promise.resolve({ linked: true })
    );

    renderClient("42");
    await vi.advanceTimersByTimeAsync(PAST_REVEAL_MS);

    expect(await screen.findByText(RESUME_CLAIM_FAILURE)).toBeInTheDocument();
    expect(locationMock.assign).not.toHaveBeenCalled();
  });

  it("offers a retry that can actually reach GitHub consent again", async () => {
    stubLocation(`${PAGE_URL}&relink=1`);
    signedIn({
      externalAccounts: [
        {
          provider: "github",
          verification: { status: "verified" },
          reauthorize: vi.fn(),
        },
      ],
    });
    mocks.post.mockResolvedValue({
      linked: false,
      reason: GitHubAccessDenialReason.InsufficientScope,
    });

    renderClient();
    await vi.advanceTimersByTimeAsync(PAST_REVEAL_MS);
    (await screen.findByRole("button", { name: TRY_AGAIN })).click();

    expect(locationMock.assign).toHaveBeenCalledWith(
      "/connect/github/link?returnTo=%2Facme%2Fbranches"
    );
  });

  it("fails onto the panel when reauthorize yields no consent URL", async () => {
    const reauthorize = vi.fn().mockResolvedValue({ verification: null });
    signedIn({
      externalAccounts: [
        {
          provider: "github",
          verification: { status: "verified" },
          reauthorize,
        },
      ],
    });
    mocks.post.mockResolvedValue({
      linked: false,
      reason: GitHubAccessDenialReason.InsufficientScope,
    });

    renderClient();
    await vi.advanceTimersByTimeAsync(PAST_REVEAL_MS);

    expect(await screen.findByText(SCOPE_DENIAL_BODY)).toBeInTheDocument();
    expect(locationMock.assign).not.toHaveBeenCalled();
  });
});
