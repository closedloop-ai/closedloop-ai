import { useMobileBottomNavPresent } from "@repo/app/shared/components/mobile-bottom-nav-presence";
import { render, screen } from "@testing-library/react";
import type { ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const {
  authMock,
  redirectToSignUpMock,
  redirectToSignInMock,
  workspaceAuthGuardTestId,
  pageTestId,
  devToolsOverlayTestId,
} = vi.hoisted(() => ({
  authMock: vi.fn(),
  redirectToSignUpMock: vi.fn(() => "SIGN_UP_REDIRECT"),
  redirectToSignInMock: vi.fn(() => "SIGN_IN_REDIRECT"),
  workspaceAuthGuardTestId: "workspace-auth-guard",
  pageTestId: "page",
  devToolsOverlayTestId: "dev-tools-overlay",
}));

vi.mock("@repo/auth/server", () => ({
  auth: authMock,
}));

vi.mock("next/headers", () => ({
  cookies: vi.fn(async () => ({ get: () => undefined })),
  headers: vi.fn(async () => new Map()),
}));

vi.mock("@repo/analytics/components/user-identifier", () => ({
  UserIdentifier: () => null,
}));
vi.mock("@repo/design-system/components/ui/sidebar", () => ({
  SIDEBAR_COOKIE_NAME: "sidebar",
  SidebarProvider: ({ children }: { children: unknown }) => children,
}));
vi.mock("@/lib/frontend-capture/frontend-capture-controller", () => ({
  FrontendCaptureController: () => null,
}));
vi.mock(
  "@repo/app/documents/components/collaboration-provider-wrapper",
  () => ({
    CollaborationProviderWrapper: ({ children }: { children: unknown }) =>
      children,
  })
);
vi.mock("../components/command-palette", () => ({
  CommandPalette: () => null,
}));
vi.mock("../components/artifact-route-prewarm", () => ({
  ArtifactRoutePrewarm: () => null,
}));
vi.mock("../components/workspace-auth-guard", () => ({
  WorkspaceAuthGuard: ({ children }: { children: ReactNode }) => (
    <div data-testid={workspaceAuthGuardTestId}>{children}</div>
  ),
}));
vi.mock("../components/sidebar", () => ({
  GlobalSidebar: ({ children }: { children: unknown }) => children,
}));
vi.mock("@repo/app/shared/components/mobile-bottom-nav", () => ({
  MobileBottomNav: () => null,
}));
vi.mock("@repo/app/shared/dev-tools/components/dev-tools-overlay", () => ({
  DevToolsOverlay: () => <div data-testid={devToolsOverlayTestId} />,
}));

async function importLayout() {
  const mod = await import("../layout");
  return mod.default;
}

function stubSession(userId: string | null) {
  authMock.mockResolvedValue({
    redirectToSignUp: redirectToSignUpMock,
    redirectToSignIn: redirectToSignInMock,
    userId,
  });
}

beforeEach(() => {
  vi.clearAllMocks();
});

describe("(authenticated) layout unauthenticated redirect", () => {
  it("redirects unauthenticated visitors to sign-up, not sign-in", async () => {
    stubSession(null);

    const AppLayout = await importLayout();
    const result = await AppLayout({ children: null });

    expect(redirectToSignUpMock).toHaveBeenCalledTimes(1);
    expect(redirectToSignInMock).not.toHaveBeenCalled();
    expect(result).toBe("SIGN_UP_REDIRECT");
  });

  it("does not redirect when a user is present", async () => {
    stubSession("user_1");

    const AppLayout = await importLayout();
    await AppLayout({ children: null });

    expect(redirectToSignUpMock).not.toHaveBeenCalled();
    expect(redirectToSignInMock).not.toHaveBeenCalled();
  });
});

describe("(authenticated) layout guard nesting", () => {
  it("renders the page inside WorkspaceAuthGuard", async () => {
    stubSession("user_1");

    const AppLayout = await importLayout();
    render(await AppLayout({ children: <div data-testid={pageTestId} /> }));

    const workspaceAuthGuard = screen.getByTestId(workspaceAuthGuardTestId);
    expect(workspaceAuthGuard.contains(screen.getByTestId(pageTestId))).toBe(
      true
    );
  });
});

describe("(authenticated) layout Dev Tools overlay mount", () => {
  it("mounts the Dev Tools overlay once", async () => {
    stubSession("user_1");

    const AppLayout = await importLayout();
    render(await AppLayout({ children: <div data-testid={pageTestId} /> }));

    const overlays = screen.getAllByTestId(devToolsOverlayTestId);
    expect(overlays).toHaveLength(1);
  });
});

describe("(authenticated) layout mobile bottom-nav presence", () => {
  it("declares the bottom nav present to the page", async () => {
    stubSession("user_1");

    const AppLayout = await importLayout();
    render(await AppLayout({ children: <BottomNavPresenceProbe /> }));

    expect(screen.getByTestId(pageTestId).dataset.bottomNavPresent).toBe(
      "true"
    );
  });
});

function BottomNavPresenceProbe() {
  return (
    <div
      data-bottom-nav-present={String(useMobileBottomNavPresent())}
      data-testid={pageTestId}
    />
  );
}
