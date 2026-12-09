import { DesktopSignInProvider } from "@repo/api/src/types/desktop-authorize-url";
import { DEFAULT_API_TIMEOUT_MS } from "@repo/app/shared/api/api-timeout";
import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { StrictMode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  AuthTransitionLeg,
  HANDOFF_NEVER_STARTED_DESCRIPTION,
  HANDOFF_REFUSED_DESCRIPTION,
  handoffFailureTitle,
  handoffWaitingTitle,
  REQUEST_UNANSWERED_DESCRIPTION,
  STILL_WAITING_DESCRIPTION,
} from "@/lib/auth-transition-copy";
import { GitHubConnectRedirectClient } from "../github-connect-redirect-client";

const sso = vi.fn();
const useSignInMock = vi.fn();
const useClerkMock = vi.fn();
const post = vi.fn();

vi.mock("@repo/auth/client", () => ({
  useSignIn: () => useSignInMock(),
  useClerk: () => useClerkMock(),
}));

vi.mock("@repo/app/shared/api/use-api-client", () => ({
  useApiClient: () => ({ post }),
}));

vi.mock("@repo/navigation/link", () => ({
  Link: ({
    children,
    href,
    onClick,
  }: {
    children: React.ReactNode;
    href: string;
    onClick?: React.MouseEventHandler<HTMLAnchorElement>;
  }) => (
    <a href={href} onClick={onClick}>
      {children}
    </a>
  ),
}));

const TARGET = "/settings/integrations/desktop/authorize?state=xyz";
const FALLBACK = "/sign-in?redirect_url=%2Fsettings";

const CONTINUE_TO_SIGN_IN = /continue to sign in/i;
const REDIRECTING_HEADING = handoffWaitingTitle("GitHub");
const FAILURE_HEADING = handoffFailureTitle("GitHub");
const GOOGLE_REDIRECTING_HEADING = handoffWaitingTitle("Google");
const GOOGLE_FAILURE_HEADING = handoffFailureTitle("Google");
const GOOGLE_FAILURE_BODY = /pick Google to finish connecting/i;

const PAST_REVEAL_MS = 500;
const PAST_SSO_TIMEOUT_MS = 10_500;

const GITHUB_STALL_BODY =
  STILL_WAITING_DESCRIPTION[AuthTransitionLeg.ProviderHandoff]("GitHub");
const GOOGLE_STALL_BODY =
  STILL_WAITING_DESCRIPTION[AuthTransitionLeg.ProviderHandoff]("Google");
const GITHUB_UNANSWERED_BODY =
  REQUEST_UNANSWERED_DESCRIPTION[AuthTransitionLeg.ProviderHandoff]("GitHub");
const GITHUB_NEVER_STARTED_BODY = HANDOFF_NEVER_STARTED_DESCRIPTION("GitHub");
const REFUSAL_BODY = HANDOFF_REFUSED_DESCRIPTION("GitHub");

const CLIENT_FAILURE_PATH = "/integrations/github/clerk-link/client-failure";
const REFUSAL_CLERK_CODE = "session_exists";

function arrangeOutstandingSso() {
  arrangeReady();
  sso.mockReturnValue(new Promise(() => undefined));
}

function renderClient(
  provider: DesktopSignInProvider = DesktopSignInProvider.GitHub
) {
  return render(
    <GitHubConnectRedirectClient
      fallbackSignInHref={FALLBACK}
      provider={provider}
      redirectUrlComplete={TARGET}
    />
  );
}

function arrangeReady() {
  useClerkMock.mockImplementation(() => ({ loaded: true }));
  useSignInMock.mockImplementation(() => ({ signIn: { sso } }));
}

function makeLocationMock() {
  return { assign: vi.fn(), href: PAGE_URL, origin: new URL(PAGE_URL).origin };
}

const PAGE_URL = "https://app.closedloop.ai/connect/github";
let locationMock = makeLocationMock();

beforeEach(() => {
  vi.useFakeTimers({ shouldAdvanceTime: true });
  locationMock = makeLocationMock();
  vi.stubGlobal("location", locationMock);
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.clearAllMocks();
  post.mockReset();
});

describe("GitHubConnectRedirectClient", () => {
  it("fires GitHub SSO with the desktop authorize target as the destination", async () => {
    arrangeReady();
    sso.mockResolvedValue({ error: null });

    renderClient();

    await waitFor(() => {
      expect(sso).toHaveBeenCalledTimes(1);
    });
    expect(sso).toHaveBeenCalledWith({
      strategy: "oauth_github",
      redirectUrl: TARGET,
      redirectCallbackUrl: `/sso-callback?provider=github&redirect_url=${encodeURIComponent(TARGET)}`,
    });
  });

  it("reports the Clerk code when the hand-off is refused by value", async () => {
    arrangeReady();
    sso.mockResolvedValue({
      error: { errors: [{ code: REFUSAL_CLERK_CODE }] },
    });

    renderClient();

    await waitFor(() => {
      expect(post).toHaveBeenCalledTimes(1);
    });
    expect(post).toHaveBeenCalledWith(CLIENT_FAILURE_PATH, {
      clerkErrorCode: REFUSAL_CLERK_CODE,
      stage: "signup_handoff_refused",
    });
  });

  it("reports the Clerk code when the hand-off rejects", async () => {
    arrangeReady();
    sso.mockRejectedValue({ errors: [{ code: REFUSAL_CLERK_CODE }] });

    renderClient();

    await waitFor(() => {
      expect(post).toHaveBeenCalledTimes(1);
    });
    expect(post).toHaveBeenCalledWith(CLIENT_FAILURE_PATH, {
      clerkErrorCode: REFUSAL_CLERK_CODE,
      stage: "signup_handoff_refused",
    });
  });

  it("still reports the leg when the refusal carries no Clerk code", async () => {
    arrangeReady();
    sso.mockRejectedValue(new Error("no code here"));

    renderClient();

    await waitFor(() => {
      expect(post).toHaveBeenCalledTimes(1);
    });
    expect(post).toHaveBeenCalledWith(CLIENT_FAILURE_PATH, {
      stage: "signup_handoff_refused",
    });
  });

  it("still shows the refusal panel when the report itself is refused", async () => {
    arrangeReady();
    sso.mockRejectedValue({ errors: [{ code: REFUSAL_CLERK_CODE }] });
    post.mockRejectedValue(
      Object.assign(new Error("Unauthorized"), { status: 401 })
    );

    renderClient();

    await waitFor(() => {
      expect(post).toHaveBeenCalledTimes(1);
    });
    expect(await screen.findByText(REFUSAL_BODY)).toBeInTheDocument();
  });

  it("reports nothing when the hand-off starts normally", async () => {
    arrangeReady();
    sso.mockResolvedValue({ error: null });

    renderClient();

    await waitFor(() => {
      expect(sso).toHaveBeenCalledTimes(1);
    });
    expect(post).not.toHaveBeenCalled();
  });

  it("fires Google SSO, and says Google, when the desktop named Google", async () => {
    arrangeReady();
    sso.mockResolvedValue({ error: null });

    renderClient(DesktopSignInProvider.Google);

    await waitFor(() => {
      expect(sso).toHaveBeenCalledTimes(1);
    });
    expect(sso).toHaveBeenCalledWith({
      strategy: "oauth_google",
      redirectUrl: TARGET,
      redirectCallbackUrl: `/sso-callback?provider=google&redirect_url=${encodeURIComponent(TARGET)}`,
    });

    await vi.advanceTimersByTimeAsync(PAST_REVEAL_MS);
    expect(
      await screen.findByText(GOOGLE_REDIRECTING_HEADING)
    ).toBeInTheDocument();
    expect(screen.queryByText(REDIRECTING_HEADING)).not.toBeInTheDocument();
  });

  it("names the chosen provider in the failure copy", async () => {
    arrangeReady();
    sso.mockRejectedValue(new Error("network down"));

    renderClient(DesktopSignInProvider.Google);
    await vi.advanceTimersByTimeAsync(PAST_REVEAL_MS);

    expect(await screen.findByText(GOOGLE_FAILURE_HEADING)).toBeInTheDocument();
    expect(screen.getByText(GOOGLE_FAILURE_BODY)).toBeInTheDocument();
  });

  it("does not fire before the Clerk client has loaded", () => {
    useClerkMock.mockReturnValue({ loaded: false });
    useSignInMock.mockReturnValue({ signIn: { sso } });

    renderClient();

    expect(sso).not.toHaveBeenCalled();
  });

  it("starts only one flow when the effect runs twice", async () => {
    arrangeReady();
    sso.mockResolvedValue({ error: null });

    render(
      <StrictMode>
        <GitHubConnectRedirectClient
          fallbackSignInHref={FALLBACK}
          provider={DesktopSignInProvider.GitHub}
          redirectUrlComplete={TARGET}
        />
      </StrictMode>
    );

    await waitFor(() => {
      expect(sso).toHaveBeenCalledTimes(1);
    });
  });

  it("allows a new flow after a full remount", async () => {
    arrangeReady();
    sso.mockResolvedValue({ error: null });

    const { unmount } = renderClient();
    await waitFor(() => {
      expect(sso).toHaveBeenCalledTimes(1);
    });

    unmount();
    renderClient();

    await waitFor(() => {
      expect(sso).toHaveBeenCalledTimes(2);
    });
  });

  it("renders nothing during the initial reveal hold", () => {
    arrangeReady();
    sso.mockResolvedValue({ error: null });

    renderClient();

    expect(screen.queryByRole("status")).not.toBeInTheDocument();
  });

  it("surfaces a manual sign-in path when sso reports an error value", async () => {
    arrangeReady();
    sso.mockResolvedValue({ error: { message: "provider unavailable" } });

    renderClient();
    await vi.advanceTimersByTimeAsync(PAST_REVEAL_MS);

    const link = await screen.findByRole("link", { name: CONTINUE_TO_SIGN_IN });
    expect(link).toHaveAttribute("href", FALLBACK);
    expect(screen.queryByText(REDIRECTING_HEADING)).not.toBeInTheDocument();
  });

  it("surfaces the same fallback when sso rejects outright", async () => {
    arrangeReady();
    sso.mockRejectedValue(new Error("network down"));

    renderClient();
    await vi.advanceTimersByTimeAsync(PAST_REVEAL_MS);

    const link = await screen.findByRole("link", { name: CONTINUE_TO_SIGN_IN });
    expect(link).toHaveAttribute("href", FALLBACK);
  });

  it("times out to the failure state when Clerk never loads", async () => {
    useClerkMock.mockReturnValue({ loaded: false });
    useSignInMock.mockReturnValue({ signIn: { sso } });

    renderClient();
    await vi.advanceTimersByTimeAsync(PAST_SSO_TIMEOUT_MS);

    expect(await screen.findByText(FAILURE_HEADING)).toBeInTheDocument();
    expect(screen.getByText(GITHUB_NEVER_STARTED_BODY)).toBeInTheDocument();
    expect(sso).not.toHaveBeenCalled();
    expect(
      screen.getByRole("link", { name: CONTINUE_TO_SIGN_IN })
    ).toHaveAttribute("href", FALLBACK);
  });

  it("escalates the message instead of claiming failure when sso is still outstanding at the ceiling", async () => {
    arrangeOutstandingSso();

    renderClient();
    await vi.advanceTimersByTimeAsync(PAST_SSO_TIMEOUT_MS);

    expect(await screen.findByText(GITHUB_STALL_BODY)).toBeInTheDocument();
    expect(screen.getByText(REDIRECTING_HEADING)).toBeInTheDocument();
    expect(screen.queryByText(FAILURE_HEADING)).not.toBeInTheDocument();
    expect(screen.getByRole("status")).toHaveAttribute("aria-busy", "true");
    expect(
      screen.getByRole("link", { name: CONTINUE_TO_SIGN_IN })
    ).toHaveAttribute("href", FALLBACK);
  });

  it("names the chosen provider in the stalled copy", async () => {
    arrangeOutstandingSso();

    renderClient(DesktopSignInProvider.Google);
    await vi.advanceTimersByTimeAsync(PAST_SSO_TIMEOUT_MS);

    expect(await screen.findByText(GOOGLE_STALL_BODY)).toBeInTheDocument();
    expect(screen.queryByText(GITHUB_STALL_BODY)).not.toBeInTheDocument();
  });

  it("states that it stopped waiting once the in-flight bound expires", async () => {
    arrangeOutstandingSso();

    renderClient();
    await vi.advanceTimersByTimeAsync(PAST_SSO_TIMEOUT_MS);
    expect(await screen.findByText(GITHUB_STALL_BODY)).toBeInTheDocument();

    await vi.advanceTimersByTimeAsync(
      DEFAULT_API_TIMEOUT_MS - PAST_SSO_TIMEOUT_MS + 1000
    );

    expect(await screen.findByText(GITHUB_UNANSWERED_BODY)).toBeInTheDocument();
    expect(screen.getByText(FAILURE_HEADING)).toBeInTheDocument();
    expect(screen.queryByText(GITHUB_STALL_BODY)).not.toBeInTheDocument();
    expect(screen.getByRole("status")).toHaveAttribute("aria-busy", "false");
    expect(
      screen.getByRole("link", { name: CONTINUE_TO_SIGN_IN })
    ).toHaveAttribute("href", FALLBACK);
  });

  it("keeps the stopped-waiting panel when the abandoned sso call rejects later", async () => {
    arrangeReady();
    let rejectSso: (reason: Error) => void = () => undefined;
    sso.mockReturnValue(
      new Promise((_resolve, reject) => {
        rejectSso = reject;
      })
    );

    renderClient();
    await vi.advanceTimersByTimeAsync(DEFAULT_API_TIMEOUT_MS + 1000);
    expect(await screen.findByText(GITHUB_UNANSWERED_BODY)).toBeInTheDocument();

    await act(async () => {
      rejectSso(new Error("network down, far too late"));
      await Promise.resolve();
    });

    expect(screen.getByText(GITHUB_UNANSWERED_BODY)).toBeInTheDocument();
    expect(
      screen.queryByText(REFUSAL_BODY),
      "a refusal the page never observed does not replace its own timeout"
    ).not.toBeInTheDocument();
  });

  it("does not start the hand-off after the pre-flight ceiling has ended the wait", async () => {
    useClerkMock.mockImplementation(() => ({ loaded: false }));
    useSignInMock.mockImplementation(() => ({ signIn: { sso } }));
    sso.mockResolvedValue({ error: null });

    const { rerender } = renderClient();
    await vi.advanceTimersByTimeAsync(PAST_SSO_TIMEOUT_MS);
    expect(await screen.findByText(FAILURE_HEADING)).toBeInTheDocument();

    arrangeReady();
    rerender(
      <GitHubConnectRedirectClient
        fallbackSignInHref={FALLBACK}
        provider={DesktopSignInProvider.GitHub}
        redirectUrlComplete={TARGET}
      />
    );
    await vi.advanceTimersByTimeAsync(PAST_REVEAL_MS);

    expect(sso).not.toHaveBeenCalled();
    expect(screen.getByText(FAILURE_HEADING)).toBeInTheDocument();
    expect(screen.queryByText(REDIRECTING_HEADING)).not.toBeInTheDocument();
  });

  it("leaves for sign-in by a full document load, so a late hand-off cannot pull the user back", async () => {
    arrangeOutstandingSso();

    renderClient();
    await vi.advanceTimersByTimeAsync(DEFAULT_API_TIMEOUT_MS + 1000);
    expect(await screen.findByText(GITHUB_UNANSWERED_BODY)).toBeInTheDocument();

    const exit = screen.getByRole("link", { name: CONTINUE_TO_SIGN_IN });
    expect(exit).toHaveAttribute("href", FALLBACK);

    const clicked = fireEvent.click(exit, { button: 0 });

    expect(locationMock.assign).toHaveBeenCalledWith(FALLBACK);
    expect(
      clicked,
      "the soft navigation is cancelled so the document actually unloads"
    ).toBe(false);
  });

  it("leaves a new-tab click to the browser", async () => {
    arrangeOutstandingSso();

    renderClient();
    await vi.advanceTimersByTimeAsync(DEFAULT_API_TIMEOUT_MS + 1000);
    expect(await screen.findByText(GITHUB_UNANSWERED_BODY)).toBeInTheDocument();

    const clicked = fireEvent.click(
      screen.getByRole("link", { name: CONTINUE_TO_SIGN_IN }),
      { button: 0, metaKey: true }
    );

    expect(locationMock.assign).not.toHaveBeenCalled();
    expect(clicked, "the default is not prevented").toBe(true);
  });
});
