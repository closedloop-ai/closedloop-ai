import { render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { AuthLayoutContent } from "@/app/(unauthenticated)/auth-layout-content";
import AuthLayout from "@/app/(unauthenticated)/layout";
import { env } from "@/env";
import { resolveDesktopBootstrapBrowserRun } from "@/lib/desktop-bootstrap-run";
import { buildDesktopLoginCancelHref } from "@/lib/desktop-login-cancel";

vi.mock("@/lib/desktop-bootstrap-run", () => ({
  resolveDesktopBootstrapBrowserRun: vi.fn(),
}));

beforeEach(() => {
  vi.mocked(resolveDesktopBootstrapBrowserRun).mockResolvedValue(null);
});

const CLERK_FAILURE_NOTICE_TEST_ID = "clerk-load-failure-notice";
const CLERK_FAILURE_GATE_TEST_ID = "hide-when-clerk-failed";
const CANCEL_LINK_NAME = /^Cancel$/;

vi.mock("@/app/(unauthenticated)/clerk-load-failure-notice", () => ({
  ClerkLoadFailureNotice: () => (
    <div data-testid={CLERK_FAILURE_NOTICE_TEST_ID} />
  ),
  HideWhenClerkFailed: ({ children }: { children: React.ReactNode }) => (
    <div data-testid={CLERK_FAILURE_GATE_TEST_ID}>{children}</div>
  ),
}));

describe("AuthLayout — Closedloop branding", () => {
  it("renders the logo images with correct alt text", () => {
    render(AuthLayoutContent({ children: <div>child</div> }));

    const logos = screen.getAllByRole("img", { name: "Closedloop logo" });
    expect(logos.length).toBe(2);
  });

  it("renders the product screenshot", () => {
    render(AuthLayoutContent({ children: <div>child</div> }));

    expect(
      screen.getByRole("img", { name: "Closedloop product screenshot" })
    ).toBeInTheDocument();
  });

  it("renders children in the content area", () => {
    render(
      AuthLayoutContent({
        children: <div data-testid="page-content">sign in form</div>,
      })
    );

    expect(screen.getByTestId("page-content")).toBeInTheDocument();
  });

  it("wraps the page in a single main landmark", () => {
    render(AuthLayoutContent({ children: <div>child</div> }));

    expect(screen.getByRole("main")).toBeInTheDocument();
  });

  it("points the wordmark at the marketing site, not the app root", () => {
    render(AuthLayoutContent({ children: <div>child</div> }));

    expect(
      screen.getByRole("link", { name: "Closedloop home" })
    ).toHaveAttribute("href", env.NEXT_PUBLIC_WEB_URL);
  });
});

describe("AuthLayout — Clerk load failure (ISS-11429)", () => {
  it("mounts the Clerk load-failure notice so every auth screen is covered", () => {
    render(AuthLayoutContent({ children: <div>child</div> }));

    expect(
      screen.getByTestId(CLERK_FAILURE_NOTICE_TEST_ID)
    ).toBeInTheDocument();
  });

  it("routes the page's own content through the failure gate", () => {
    render(
      AuthLayoutContent({
        children: <div data-testid="page-content">child</div>,
      })
    );

    expect(screen.getByTestId(CLERK_FAILURE_GATE_TEST_ID)).toContainElement(
      screen.getByTestId("page-content")
    );
  });
});

describe("AuthLayout — pending Desktop cancellation", () => {
  it("offers a state-bound Cancel link beside the auth failure boundary", async () => {
    vi.mocked(resolveDesktopBootstrapBrowserRun).mockResolvedValue({
      issuedAt: 1,
      bootstrapSupported: false,
      state: "pending-state",
      codeChallenge: "challenge",
      codeChallengeMethod: "S256",
      gatewayId: "gateway",
      gatewayPublicKeyPem: "key",
      redirectUri: "http://127.0.0.1:49517/cb",
    });
    const tree = await AuthLayout({ children: <div>Sign in</div> });
    render(<AuthLayoutContent {...tree.props} />);
    const cancel = screen.getByRole("link", { name: CANCEL_LINK_NAME });
    expect(cancel).toHaveAttribute(
      "href",
      buildDesktopLoginCancelHref("pending-state")
    );
    expect(screen.getByTestId(CLERK_FAILURE_GATE_TEST_ID)).not.toContainElement(
      cancel
    );
  });

  it("does not offer Desktop cancellation for an ordinary web login", async () => {
    const tree = await AuthLayout({ children: <div>Sign in</div> });
    render(<AuthLayoutContent {...tree.props} />);
    expect(screen.queryByRole("link", { name: CANCEL_LINK_NAME })).toBeNull();
  });
});
