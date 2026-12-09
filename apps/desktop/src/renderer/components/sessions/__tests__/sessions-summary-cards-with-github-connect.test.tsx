import { render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { DesktopAuthStatus } from "../../../../shared/contracts";
import { listSurfacePageNounsNamedIn } from "../../../shared-branches/__tests__/connect-status-page-noun-fixture";
import {
  DesktopGitHubConnectSurface,
  desktopGitHubConnectMessage,
} from "../../../shared-branches/desktop-github-connect-copy";
import { DesktopGitHubConnectState } from "../../branches/use-desktop-github-connect";
import { SessionsSummaryCardsWithGitHubConnect } from "../sessions-summary-cards-with-github-connect";

const connect = vi.hoisted(() => ({
  connectState: "idle" as string,
  connectTarget: { action: "connect" as const, onConnect: vi.fn() },
}));
const githubStatus = vi.hoisted(() => ({
  current: null as { connected?: boolean } | null,
}));
const auth = vi.hoisted(() => ({ status: "authenticated" as string }));

vi.mock("../../branches/use-desktop-github-connect", async (importOriginal) => {
  const actual =
    await importOriginal<
      typeof import("../../branches/use-desktop-github-connect")
    >();
  return { ...actual, useDesktopGitHubConnect: () => connect };
});

vi.mock("../../../shared-branches/desktop-github-integration-status", () => ({
  useDesktopGitHubIntegrationStatus: () => githubStatus.current,
}));

vi.mock("../../../shared-agent-sessions/desktop-auth-provider", () => ({
  useDesktopAuth: () => ({ state: { status: auth.status } }),
}));

vi.mock("@repo/app/agents/components/sessions/sessions-summary-cards", () => ({
  SessionsSummaryCards: (props: { githubConnected?: boolean }) => (
    <div
      data-github-connected={String(props.githubConnected)}
      data-testid="summary-cards"
    />
  ),
}));

const FAILED_BANNER = desktopGitHubConnectMessage(
  DesktopGitHubConnectState.Failed,
  DesktopGitHubConnectSurface.List
)?.message;
const STALLED_LIST_FAILED_BANNER = desktopGitHubConnectMessage(
  DesktopGitHubConnectState.Failed,
  DesktopGitHubConnectSurface.StalledList
)?.message;

const STRIP_PROPS = { isLoading: false, usage: undefined } as const;

describe("SessionsSummaryCardsWithGitHubConnect", () => {
  beforeEach(() => {
    connect.connectState = DesktopGitHubConnectState.Idle;
    githubStatus.current = null;
    auth.status = DesktopAuthStatus.Authenticated;
  });

  it("withholds the ask while a sign-in handoff is still in flight", () => {
    auth.status = DesktopAuthStatus.Exchanging;
    githubStatus.current = { connected: false };

    render(
      <SessionsSummaryCardsWithGitHubConnect
        {...STRIP_PROPS}
        authenticated={true}
      />
    );

    expect(screen.getByTestId("summary-cards").dataset.githubConnected).toBe(
      "undefined"
    );
  });

  it("asks once auth settles on a definite disconnection", () => {
    auth.status = DesktopAuthStatus.Authenticated;
    githubStatus.current = { connected: false };

    render(
      <SessionsSummaryCardsWithGitHubConnect
        {...STRIP_PROPS}
        authenticated={true}
      />
    );

    expect(screen.getByTestId("summary-cards").dataset.githubConnected).toBe(
      "false"
    );
  });

  it("treats a signed-out surface as definitively disconnected", () => {
    render(
      <SessionsSummaryCardsWithGitHubConnect
        {...STRIP_PROPS}
        authenticated={false}
      />
    );

    expect(screen.getByTestId("summary-cards").dataset.githubConnected).toBe(
      "false"
    );
  });

  it("leaves an unread status UNKNOWN while signed in, so it cannot prompt", () => {
    render(
      <SessionsSummaryCardsWithGitHubConnect
        {...STRIP_PROPS}
        authenticated={true}
      />
    );

    expect(screen.getByTestId("summary-cards").dataset.githubConnected).toBe(
      "undefined"
    );
  });

  it("stays quiet until the user acts on the ask", () => {
    render(
      <SessionsSummaryCardsWithGitHubConnect
        {...STRIP_PROPS}
        authenticated={false}
      />
    );

    expect(screen.queryByText(FAILED_BANNER ?? "")).toBeNull();
  });

  it("surfaces a failed connect handoff on the surface that offered it", () => {
    connect.connectState = DesktopGitHubConnectState.Failed;

    render(
      <SessionsSummaryCardsWithGitHubConnect
        {...STRIP_PROPS}
        authenticated={false}
      />
    );

    expect(FAILED_BANNER).toBeTruthy();
    expect(screen.getByText(FAILED_BANNER ?? "")).toBeTruthy();
  });

  it("reports it with the populated-list wording, naming no page", () => {
    connect.connectState = DesktopGitHubConnectState.Failed;

    render(
      <SessionsSummaryCardsWithGitHubConnect
        {...STRIP_PROPS}
        authenticated={false}
      />
    );

    const rendered = screen.getByText(FAILED_BANNER ?? "").textContent ?? "";

    expect(rendered.trim().length).toBeGreaterThan(0);
    expect(listSurfacePageNounsNamedIn(rendered)).toEqual([]);
    expect(STALLED_LIST_FAILED_BANNER).not.toBe(FAILED_BANNER);
    expect(screen.queryByText(STALLED_LIST_FAILED_BANNER ?? "")).toBeNull();
  });
});
