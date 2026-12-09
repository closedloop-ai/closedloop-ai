import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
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
    session: { lastActiveOrganizationId: "org_acme" },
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
import { ApiError } from "@repo/app/shared/api/api-error";
import {
  API_TIMEOUT_ERROR_CODE,
  DEFAULT_API_TIMEOUT_MS,
} from "@repo/app/shared/api/api-timeout";
import { ClerkGitHubLinkClient } from "../clerk-github-link-client";
import {
  CLERK_LINK_ERROR_DESCRIPTION,
  ClerkLinkErrorCode,
  GENERIC_FAILURE_DESCRIPTION,
  LINK_FAILURE_DESCRIPTION,
  LINK_THREW_DESCRIPTION,
  PendingLeg,
  REQUEST_UNANSWERED_DESCRIPTION,
  REVERIFICATION_CANCELLED_DESCRIPTION,
} from "../link-failure-copy";
import {
  CLIENT_FAILURE_PATH,
  DESTROY_FAILED_CLERK_CODE,
  FakeClerkApiResponseError,
  type FakeExternalAccount,
  FakeReverificationCancelledError,
  makeLocationMock,
  makeReverificationMock,
  PAGE_URL,
  PAST_REVEAL_MS,
  RESUME_PATH,
  RETURN_TO,
  UNRECOGNISED_CLERK_CODE,
} from "./clerk-github-link-harness";

const REFUSED_WORD = /refused/;
const RETRY_BUTTON = /try again/i;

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

function renderClient() {
  return render(
    <ClerkGitHubLinkClient
      resumeInstallationId={null}
      resumePath={RESUME_PATH}
      returnToPath={RETURN_TO}
    />
  );
}

let reverifiedCalls: unknown[][] = [];

beforeEach(() => {
  vi.useFakeTimers({ shouldAdvanceTime: true });
  stubLocation(PAGE_URL);
  const reverification = makeReverificationMock();
  reverifiedCalls = reverification.reverifiedCalls;
  mocks.useReverification = reverification.useReverification;
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

describe("ClerkGitHubLinkClient failure attribution", () => {
  it("creates the external account through Clerk re-verification", async () => {
    const createExternalAccount = vi.fn().mockResolvedValue({
      verification: {
        externalVerificationRedirectURL: new URL("https://github.test/consent"),
      },
    });
    signedIn({ createExternalAccount });

    renderClient();

    await waitFor(() => {
      expect(createExternalAccount).toHaveBeenCalledTimes(1);
    });
    expect(reverifiedCalls).toEqual([
      [
        expect.objectContaining({ createExternalAccount }),
        {
          additionalScopes: expect.any(Array),
          redirectUrl: PAGE_URL,
          strategy: "oauth_github",
        },
      ],
    ]);
  });

  it("destroys a stale account through Clerk re-verification", async () => {
    const destroy = vi.fn().mockResolvedValue(undefined);
    const stale: FakeExternalAccount = {
      destroy,
      provider: "github",
      verification: { status: "unverified" },
    };
    signedIn({ externalAccounts: [stale] });

    renderClient();

    await waitFor(() => {
      expect(destroy).toHaveBeenCalledTimes(1);
    });
    expect(reverifiedCalls[0]).toEqual([stale]);
  });

  it("names the dismissal, and records it apart from a refusal", async () => {
    const createExternalAccount = vi
      .fn()
      .mockRejectedValue(new FakeReverificationCancelledError());
    signedIn({ createExternalAccount });

    renderClient();

    await vi.advanceTimersByTimeAsync(PAST_REVEAL_MS);

    expect(
      screen.getByText(REVERIFICATION_CANCELLED_DESCRIPTION)
    ).toBeInTheDocument();
    expect(
      screen.queryByText(LINK_THREW_DESCRIPTION[PendingLeg.GitHub])
    ).not.toBeInTheDocument();
    expect(mocks.post).toHaveBeenCalledWith(CLIENT_FAILURE_PATH, {
      stage: "reverification_cancelled",
    });
  });

  it("names the hand-off leg and reports the Clerk code when the hand-off throws", async () => {
    const createExternalAccount = vi
      .fn()
      .mockRejectedValue(
        new FakeClerkApiResponseError(UNRECOGNISED_CLERK_CODE)
      );
    signedIn({ createExternalAccount });

    renderClient();
    await vi.advanceTimersByTimeAsync(PAST_REVEAL_MS);

    expect(
      await screen.findByText(LINK_THREW_DESCRIPTION[PendingLeg.GitHub])
    ).toBeInTheDocument();
    expect(
      screen.queryByText(GENERIC_FAILURE_DESCRIPTION)
    ).not.toBeInTheDocument();
    expect(mocks.post).toHaveBeenCalledWith(CLIENT_FAILURE_PATH, {
      clerkErrorCode: UNRECOGNISED_CLERK_CODE,
      stage: GitHubClerkLinkClientFailureStage.Threw,
    });
    expect(mocks.post).toHaveBeenCalledTimes(1);
  });

  it("says the previous link could not be cleared when destroy refuses", async () => {
    const destroy = vi
      .fn()
      .mockRejectedValue(
        new FakeClerkApiResponseError(DESTROY_FAILED_CLERK_CODE)
      );
    const createExternalAccount = vi.fn();
    signedIn({
      createExternalAccount,
      externalAccounts: [
        { destroy, provider: "github", verification: { status: "unverified" } },
      ],
    });

    renderClient();
    await vi.advanceTimersByTimeAsync(PAST_REVEAL_MS);

    expect(
      await screen.findByText(
        CLERK_LINK_ERROR_DESCRIPTION[
          ClerkLinkErrorCode.IdentificationDeletionFailed
        ]
      )
    ).toBeInTheDocument();
    expect(
      screen.queryByText(LINK_THREW_DESCRIPTION[PendingLeg.GitHub])
    ).not.toBeInTheDocument();
    expect(
      screen.queryByText(GENERIC_FAILURE_DESCRIPTION)
    ).not.toBeInTheDocument();
    expect(createExternalAccount).not.toHaveBeenCalled();
    expect(mocks.post).toHaveBeenCalledWith(CLIENT_FAILURE_PATH, {
      clerkErrorCode: DESTROY_FAILED_CLERK_CODE,
      stage: GitHubClerkLinkClientFailureStage.Threw,
    });
    expect(ClerkLinkErrorCode.IdentificationDeletionFailed).toBe(
      DESTROY_FAILED_CLERK_CODE
    );
  });

  it("reports the residue arm it still renders", async () => {
    const createExternalAccount = vi
      .fn()
      .mockResolvedValue({ verification: null });
    signedIn({ createExternalAccount });

    renderClient();
    await vi.advanceTimersByTimeAsync(PAST_REVEAL_MS);

    expect(
      await screen.findByText(GENERIC_FAILURE_DESCRIPTION)
    ).toBeInTheDocument();
    expect(mocks.post).toHaveBeenCalledWith(CLIENT_FAILURE_PATH, {
      stage: GitHubClerkLinkClientFailureStage.HandoffNoRedirect,
    });
  });

  it("still tells the user when the failure report itself throws", async () => {
    const createExternalAccount = vi
      .fn()
      .mockRejectedValue(
        new FakeClerkApiResponseError(UNRECOGNISED_CLERK_CODE)
      );
    signedIn({ createExternalAccount });
    mocks.post.mockImplementation(() => {
      throw new Error("client refused before returning a promise");
    });

    renderClient();
    await vi.advanceTimersByTimeAsync(PAST_REVEAL_MS);

    expect(
      await screen.findByText(LINK_THREW_DESCRIPTION[PendingLeg.GitHub])
    ).toBeInTheDocument();
    expect(mocks.post).toHaveBeenCalledWith(CLIENT_FAILURE_PATH, {
      clerkErrorCode: UNRECOGNISED_CLERK_CODE,
      stage: GitHubClerkLinkClientFailureStage.Threw,
    });
  });

  it("attributes a reauthorize throw to the sync leg without claiming a refused save", async () => {
    const reauthorize = vi.fn().mockRejectedValue(new Error("clerk refused"));
    signedIn({
      externalAccounts: [
        {
          provider: "github",
          reauthorize,
          verification: { status: "verified" },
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
      await screen.findByText(LINK_THREW_DESCRIPTION[PendingLeg.ServerSync])
    ).toBeInTheDocument();
    expect(reauthorize).toHaveBeenCalled();
    expect(
      screen.queryByText(GENERIC_FAILURE_DESCRIPTION)
    ).not.toBeInTheDocument();
    expect(LINK_THREW_DESCRIPTION[PendingLeg.ServerSync]).not.toMatch(
      REFUSED_WORD
    );
  });

  it("keeps the stopped-waiting sentence when the client's own deadline expires", async () => {
    signedIn({
      externalAccounts: [
        { provider: "github", verification: { status: "verified" } },
      ],
    });
    mocks.post.mockRejectedValueOnce(
      new ApiError("timed out", 0, API_TIMEOUT_ERROR_CODE)
    );

    renderClient();
    await vi.advanceTimersByTimeAsync(PAST_REVEAL_MS);

    expect(
      await screen.findByText(
        REQUEST_UNANSWERED_DESCRIPTION[PendingLeg.ServerSync]
      )
    ).toBeInTheDocument();
    expect(
      screen.queryByText(LINK_THREW_DESCRIPTION[PendingLeg.ServerSync])
    ).not.toBeInTheDocument();
    expect(
      screen.queryByText(GENERIC_FAILURE_DESCRIPTION)
    ).not.toBeInTheDocument();
    expect(mocks.post).toHaveBeenCalledWith(CLIENT_FAILURE_PATH, {
      apiErrorCode: API_TIMEOUT_ERROR_CODE,
      apiErrorStatus: 0,
      stage: GitHubClerkLinkClientFailureStage.Threw,
    });
  });

  it("carries the API status and code when the sync leg is refused outright", async () => {
    signedIn({
      externalAccounts: [
        { provider: "github", verification: { status: "verified" } },
      ],
    });
    mocks.post.mockRejectedValueOnce(
      new ApiError("session expired", 401, "session_expired")
    );

    renderClient();
    await vi.advanceTimersByTimeAsync(PAST_REVEAL_MS);

    expect(
      await screen.findByText(LINK_THREW_DESCRIPTION[PendingLeg.ServerSync])
    ).toBeInTheDocument();
    expect(
      screen.queryByText(REQUEST_UNANSWERED_DESCRIPTION[PendingLeg.ServerSync])
    ).not.toBeInTheDocument();
    expect(mocks.post).toHaveBeenCalledWith(CLIENT_FAILURE_PATH, {
      apiErrorCode: "session_expired",
      apiErrorStatus: 401,
      stage: GitHubClerkLinkClientFailureStage.Threw,
    });
  });

  it("reports the re-link that never got a consent URL", async () => {
    const reauthorize = vi.fn().mockResolvedValue({ verification: null });
    signedIn({
      externalAccounts: [
        {
          provider: "github",
          reauthorize,
          verification: { status: "verified" },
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
    ).toBeInTheDocument();
    expect(reauthorize).toHaveBeenCalled();
    expect(mocks.post).toHaveBeenCalledWith(CLIENT_FAILURE_PATH, {
      stage: GitHubClerkLinkClientFailureStage.ReauthorizeNoConsentUrl,
    });
    expect(
      screen.queryByText(GENERIC_FAILURE_DESCRIPTION)
    ).not.toBeInTheDocument();
  });
});

describe("ISS-12627 GitHub callback errors", () => {
  it.each(["oauth_identification_claimed", "future_callback_error"])(
    "stops a returned %s error without deleting or restarting the link",
    async (code) => {
      const destroy = vi.fn();
      const createExternalAccount = vi.fn();
      signedIn({
        externalAccounts: [
          {
            provider: "github",
            verification: {
              status: "unverified",
              error: { code, message: "private provider detail" },
            },
            destroy,
          },
        ],
        createExternalAccount,
      });
      mocks.post.mockResolvedValue({ recorded: true });
      const view = renderClient();
      await vi.advanceTimersByTimeAsync(PAST_REVEAL_MS);

      expect(screen.getByText(GENERIC_FAILURE_DESCRIPTION)).toBeInTheDocument();
      expect(mocks.post).toHaveBeenCalledExactlyOnceWith(CLIENT_FAILURE_PATH, {
        stage: GitHubClerkLinkClientFailureStage.Threw,
        clerkErrorCode: code,
      });
      view.rerender(
        <ClerkGitHubLinkClient
          resumeInstallationId={null}
          resumePath={RESUME_PATH}
          returnToPath={RETURN_TO}
        />
      );
      await vi.advanceTimersByTimeAsync(11_000);
      expect(destroy).not.toHaveBeenCalled();
      expect(createExternalAccount).not.toHaveBeenCalled();
      expect(locationMock.assign).not.toHaveBeenCalled();
      expect(mocks.post).toHaveBeenCalledTimes(1);
    }
  );

  it("contains a malformed callback error and omits an unavailable code", async () => {
    const destroy = vi.fn();
    signedIn({
      externalAccounts: [
        {
          provider: "github",
          verification: { status: "unverified", error: { code: "" } },
          destroy,
        },
      ],
    });
    mocks.post.mockResolvedValue({ recorded: true });
    renderClient();
    await vi.advanceTimersByTimeAsync(PAST_REVEAL_MS);
    expect(screen.getByText(GENERIC_FAILURE_DESCRIPTION)).toBeInTheDocument();
    expect(mocks.post).toHaveBeenCalledExactlyOnceWith(CLIENT_FAILURE_PATH, {
      stage: GitHubClerkLinkClientFailureStage.Threw,
    });
    expect(destroy).not.toHaveBeenCalled();
    expect(locationMock.assign).not.toHaveBeenCalled();
  });

  it("clears the failed account only after explicit retry and preserves the return target", async () => {
    let completeDestroy!: () => void;
    const destroy = vi.fn(
      () =>
        new Promise<void>((resolve) => {
          completeDestroy = resolve;
        })
    );
    const failedAccount = {
      provider: "github",
      verification: {
        status: "unverified",
        error: { code: "oauth_identification_claimed" },
      },
      destroy,
    };
    const createExternalAccount = vi.fn();
    signedIn({ externalAccounts: [failedAccount], createExternalAccount });
    mocks.post.mockResolvedValue({ recorded: true });
    stubLocation(`${PAGE_URL}&relink=1&resumeInstallationId=42`);
    renderClient();
    await vi.advanceTimersByTimeAsync(PAST_REVEAL_MS);
    fireEvent.click(screen.getByRole("button", { name: RETRY_BUTTON }));
    expect(destroy).toHaveBeenCalledTimes(1);
    expect(reverifiedCalls).toEqual([[failedAccount]]);
    expect(locationMock.assign).not.toHaveBeenCalled();
    await act(async () => completeDestroy());
    expect(locationMock.assign).toHaveBeenCalledExactlyOnceWith(
      `${RESUME_PATH}&resumeInstallationId=42`
    );
    expect(createExternalAccount).not.toHaveBeenCalled();
  });

  it("reports a refused explicit cleanup and keeps the failure recoverable", async () => {
    const destroy = vi
      .fn()
      .mockRejectedValue(
        new FakeClerkApiResponseError(DESTROY_FAILED_CLERK_CODE)
      );
    signedIn({
      externalAccounts: [
        {
          provider: "github",
          verification: {
            status: "unverified",
            error: { code: "oauth_identification_claimed" },
          },
          destroy,
        },
      ],
    });
    mocks.post.mockResolvedValue({ recorded: true });
    renderClient();
    await vi.advanceTimersByTimeAsync(PAST_REVEAL_MS);
    fireEvent.click(screen.getByRole("button", { name: RETRY_BUTTON }));
    await vi.advanceTimersByTimeAsync(PAST_REVEAL_MS);
    expect(
      screen.getByText(
        CLERK_LINK_ERROR_DESCRIPTION[
          ClerkLinkErrorCode.IdentificationDeletionFailed
        ]
      )
    ).toBeInTheDocument();
    expect(mocks.post).toHaveBeenLastCalledWith(CLIENT_FAILURE_PATH, {
      stage: GitHubClerkLinkClientFailureStage.Threw,
      clerkErrorCode: DESTROY_FAILED_CLERK_CODE,
    });
    expect(locationMock.assign).not.toHaveBeenCalled();
    expect(
      screen.getByRole("button", { name: RETRY_BUTTON })
    ).toBeInTheDocument();
  });
});

it.each(["unmount", "expiry"])(
  "ISS-12627 ignores late explicit-retry completion after %s",
  async (end) => {
    let completeDestroy!: () => void;
    const destroy = vi.fn(
      () =>
        new Promise<void>((resolve) => {
          completeDestroy = resolve;
        })
    );
    signedIn({
      externalAccounts: [
        {
          provider: "github",
          verification: {
            status: "unverified",
            error: { code: "oauth_identification_claimed" },
          },
          destroy,
        },
      ],
    });
    mocks.post.mockResolvedValue({ recorded: true });
    const view = renderClient();
    await vi.advanceTimersByTimeAsync(PAST_REVEAL_MS);
    fireEvent.click(await screen.findByRole("button", { name: RETRY_BUTTON }));
    expect(destroy).toHaveBeenCalledTimes(1);
    if (end === "unmount") {
      view.unmount();
    } else {
      await vi.advanceTimersByTimeAsync(
        DEFAULT_API_TIMEOUT_MS + PAST_REVEAL_MS
      );
      expect(
        screen.getByText(REQUEST_UNANSWERED_DESCRIPTION[PendingLeg.GitHub])
      ).toBeInTheDocument();
    }
    await act(async () => completeDestroy());
    expect(locationMock.assign).not.toHaveBeenCalled();
    expect(mocks.post).toHaveBeenCalledTimes(1);
  }
);

it.each(["resolve", "reject"])(
  "ISS-12627 retries expired cleanup while its late %s cannot finish the newer attempt",
  async (firstOutcome) => {
    let completeFirstDestroy!: () => void;
    let rejectFirstDestroy!: (error: Error) => void;
    let completeSecondDestroy!: () => void;
    const destroy = vi
      .fn()
      .mockImplementationOnce(
        () =>
          new Promise<void>((resolve, reject) => {
            completeFirstDestroy = resolve;
            rejectFirstDestroy = reject;
          })
      )
      .mockImplementationOnce(
        () =>
          new Promise<void>((resolve) => {
            completeSecondDestroy = resolve;
          })
      );
    signedIn({
      externalAccounts: [
        {
          provider: "github",
          verification: {
            status: "unverified",
            error: { code: "oauth_identification_claimed" },
          },
          destroy,
        },
      ],
    });
    mocks.post.mockResolvedValue({ recorded: true });
    stubLocation(`${PAGE_URL}&relink=1&resumeInstallationId=42`);
    renderClient();
    await vi.advanceTimersByTimeAsync(PAST_REVEAL_MS);
    fireEvent.click(await screen.findByRole("button", { name: RETRY_BUTTON }));
    expect(destroy).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(DEFAULT_API_TIMEOUT_MS + PAST_REVEAL_MS);
    expect(
      screen.getByText(REQUEST_UNANSWERED_DESCRIPTION[PendingLeg.GitHub])
    ).toBeInTheDocument();

    const retry = screen.getByRole("button", { name: RETRY_BUTTON });
    act(() => {
      retry.click();
      retry.click();
    });
    expect(destroy).toHaveBeenCalledTimes(2);
    expect(locationMock.assign).not.toHaveBeenCalled();

    if (firstOutcome === "reject") {
      await act(async () =>
        rejectFirstDestroy(new Error("expired cleanup refused"))
      );
    }
    expect(locationMock.assign).not.toHaveBeenCalled();
    expect(mocks.post).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole("button", { name: RETRY_BUTTON })).toBeNull();

    await act(async () => completeSecondDestroy());
    expect(locationMock.assign).toHaveBeenCalledExactlyOnceWith(
      `${RESUME_PATH}&resumeInstallationId=42`
    );
    if (firstOutcome === "resolve") {
      await act(async () => completeFirstDestroy());
    }
    expect(locationMock.assign).toHaveBeenCalledTimes(1);
    expect(destroy).toHaveBeenCalledTimes(2);
    expect(reverifiedCalls).toHaveLength(2);
    expect(mocks.post).toHaveBeenCalledTimes(1);
  }
);
