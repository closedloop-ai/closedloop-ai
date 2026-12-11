import { DesktopSignInProvider } from "@repo/api/src/types/desktop-authorize-url";
import { DEFAULT_API_TIMEOUT_MS } from "@repo/app/shared/api/api-timeout";
import { CLERK_CAPTCHA_ELEMENT_ID } from "@repo/auth/components/clerk-captcha-mount";
import { render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  AuthTransitionLeg,
  HANDSHAKE_FAILURE_TITLE,
  HANDSHAKE_WAITING_TITLE,
  REQUEST_UNANSWERED_DESCRIPTION,
  STILL_WAITING_DESCRIPTION,
} from "@/lib/auth-transition-copy";
import { SsoCallbackClient } from "../sso-callback-client";

const CALLBACK_TEST_ID = "clerk-redirect-callback";
const callbackProps = vi.fn();

vi.mock("@repo/auth/client", () => ({
  AuthenticateWithRedirectCallback: (props: Record<string, unknown>) => {
    callbackProps(props);
    return <div data-testid={CALLBACK_TEST_ID} />;
  },
}));

vi.mock("@repo/navigation/link", () => ({
  Link: ({ children, href }: { children: React.ReactNode; href: string }) => (
    <a href={href}>{children}</a>
  ),
}));

const TARGET = "/settings/integrations/desktop/authorize?state=xyz";
const FALLBACK = "/sign-in?redirect_url=%2Fsettings";

const WAITING_HEADING = HANDSHAKE_WAITING_TITLE;
const FAILURE_HEADING = HANDSHAKE_FAILURE_TITLE;
const CONTINUE_TO_SIGN_IN = /continue to sign in/i;
const GOOGLE_RECOVERY_BODY = /pick Google to finish connecting/i;
const GITHUB_RECOVERY_BODY = /pick GitHub to finish connecting/i;

const GITHUB_STALL_BODY =
  STILL_WAITING_DESCRIPTION[AuthTransitionLeg.Handshake]("GitHub");
const GOOGLE_STALL_BODY =
  STILL_WAITING_DESCRIPTION[AuthTransitionLeg.Handshake]("Google");
const GITHUB_UNANSWERED_BODY =
  REQUEST_UNANSWERED_DESCRIPTION[AuthTransitionLeg.Handshake]("GitHub");
const GOOGLE_UNANSWERED_BODY =
  REQUEST_UNANSWERED_DESCRIPTION[AuthTransitionLeg.Handshake]("Google");

const PAST_REVEAL_MS = 500;
const PAST_TIMEOUT_MS = 10_500;
const PAST_HANDSHAKE_BOUND_MS = DEFAULT_API_TIMEOUT_MS + 1000;

function renderClient(
  provider: DesktopSignInProvider = DesktopSignInProvider.GitHub
) {
  return render(
    <SsoCallbackClient
      fallbackRedirectUrl={TARGET}
      fallbackSignInHref={FALLBACK}
      provider={provider}
    />
  );
}

beforeEach(() => {
  vi.useFakeTimers({ shouldAdvanceTime: true });
});

afterEach(() => {
  vi.useRealTimers();
  vi.clearAllMocks();
});

describe("SsoCallbackClient", () => {
  it("keeps recovery available while the initial session delays the callback", async () => {
    render(
      <SsoCallbackClient
        fallbackRedirectUrl={TARGET}
        fallbackSignInHref={FALLBACK}
        provider={DesktopSignInProvider.GitHub}
        startCallback={false}
      />
    );
    await vi.advanceTimersByTimeAsync(PAST_TIMEOUT_MS);

    expect(screen.queryByTestId(CALLBACK_TEST_ID)).not.toBeInTheDocument();
    expect(callbackProps).not.toHaveBeenCalled();
    expect(screen.getByText(GITHUB_STALL_BODY)).toBeInTheDocument();
    expect(
      screen.getByRole("link", { name: CONTINUE_TO_SIGN_IN })
    ).toHaveAttribute("href", FALLBACK);
  });

  it("hands both fallback redirect URLs to Clerk's callback", () => {
    renderClient();

    expect(callbackProps).toHaveBeenCalledWith(
      expect.objectContaining({
        signInFallbackRedirectUrl: TARGET,
        signUpFallbackRedirectUrl: TARGET,
      })
    );
  });

  it("forces only the sign-up arm to the marked destination", () => {
    render(
      <SsoCallbackClient
        fallbackRedirectUrl={TARGET}
        fallbackSignInHref={FALLBACK}
        provider={DesktopSignInProvider.GitHub}
        signUpRedirectUrl={`${TARGET}&account_created=1`}
      />
    );

    expect(callbackProps).toHaveBeenCalledWith(
      expect.objectContaining({
        signUpForceRedirectUrl: `${TARGET}&account_created=1`,
      })
    );
    expect(callbackProps.mock.calls[0]?.[0]).not.toHaveProperty(
      "signInForceRedirectUrl"
    );
  });

  it("forces nothing when no trusted destination rode in", () => {
    renderClient();

    expect(callbackProps.mock.calls[0]?.[0]).toMatchObject({
      signUpForceRedirectUrl: undefined,
    });
  });

  it("shows the waiting state once the reveal hold elapses", async () => {
    renderClient();
    await vi.advanceTimersByTimeAsync(PAST_REVEAL_MS);

    expect(await screen.findByText(WAITING_HEADING)).toBeInTheDocument();
    expect(
      screen.queryByRole("link", { name: CONTINUE_TO_SIGN_IN })
    ).not.toBeInTheDocument();
  });

  it("offers a manual sign-in path once the ceiling elapses", async () => {
    renderClient();
    await vi.advanceTimersByTimeAsync(PAST_TIMEOUT_MS);

    expect(
      await screen.findByRole("link", { name: CONTINUE_TO_SIGN_IN })
    ).toHaveAttribute("href", FALLBACK);
  });

  it("stays a wait at the ceiling instead of reporting a refusal", async () => {
    renderClient();
    await vi.advanceTimersByTimeAsync(PAST_TIMEOUT_MS);

    expect(await screen.findByText(GITHUB_STALL_BODY)).toBeInTheDocument();
    expect(
      screen.getByRole("heading", { name: WAITING_HEADING })
    ).toBeInTheDocument();
    expect(
      screen.queryByRole("heading", { name: FAILURE_HEADING })
    ).not.toBeInTheDocument();
    expect(screen.getByRole("status")).toHaveAttribute("aria-busy", "true");
    expect(
      screen.getByRole("link", { name: CONTINUE_TO_SIGN_IN })
    ).toHaveAttribute("href", FALLBACK);
  });

  it("states that it stopped waiting once the handshake bound expires", async () => {
    renderClient();
    await vi.advanceTimersByTimeAsync(PAST_HANDSHAKE_BOUND_MS);

    expect(await screen.findByText(FAILURE_HEADING)).toBeInTheDocument();
    expect(screen.getByText(GITHUB_UNANSWERED_BODY)).toBeInTheDocument();
    expect(screen.queryByText(GITHUB_STALL_BODY)).not.toBeInTheDocument();
    expect(screen.getByRole("status")).toHaveAttribute("aria-busy", "false");
    expect(
      screen.getByRole("link", { name: CONTINUE_TO_SIGN_IN })
    ).toHaveAttribute("href", FALLBACK);
  });

  it("keeps Clerk's callback mounted past the ceiling", async () => {
    renderClient();
    await vi.advanceTimersByTimeAsync(PAST_TIMEOUT_MS);

    expect(await screen.findByText(GITHUB_STALL_BODY)).toBeInTheDocument();
    expect(screen.getByTestId(CALLBACK_TEST_ID)).toBeInTheDocument();
  });

  it("keeps Clerk's callback mounted past the handshake bound", async () => {
    renderClient();
    await vi.advanceTimersByTimeAsync(PAST_HANDSHAKE_BOUND_MS);

    expect(await screen.findByText(FAILURE_HEADING)).toBeInTheDocument();
    expect(screen.getByTestId(CALLBACK_TEST_ID)).toBeInTheDocument();
  });

  it("names the provider the user picked in the stalled copy", async () => {
    renderClient(DesktopSignInProvider.Google);
    await vi.advanceTimersByTimeAsync(PAST_TIMEOUT_MS);

    expect(await screen.findByText(GOOGLE_STALL_BODY)).toBeInTheDocument();
    expect(screen.queryByText(GITHUB_STALL_BODY)).not.toBeInTheDocument();
  });

  it("names the provider the user picked in the stopped-waiting copy", async () => {
    renderClient(DesktopSignInProvider.Google);
    await vi.advanceTimersByTimeAsync(PAST_HANDSHAKE_BOUND_MS);

    expect(await screen.findByText(GOOGLE_UNANSWERED_BODY)).toBeInTheDocument();
    expect(screen.getByText(GOOGLE_RECOVERY_BODY)).toBeInTheDocument();
    expect(screen.queryByText(GITHUB_RECOVERY_BODY)).not.toBeInTheDocument();
    expect(screen.queryByText(GITHUB_UNANSWERED_BODY)).not.toBeInTheDocument();
  });
});

describe("Clerk Smart CAPTCHA mount (ISS-11429)", () => {
  it("puts the `clerk-captcha` element in the document beside the callback", () => {
    const { container } = renderClient();

    expect(
      container.querySelector(`#${CLERK_CAPTCHA_ELEMENT_ID}`)
    ).not.toBeNull();
    expect(screen.getByTestId(CALLBACK_TEST_ID)).toBeInTheDocument();
  });
});
