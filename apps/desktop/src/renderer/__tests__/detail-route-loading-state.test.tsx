import { act, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  detailTitleKey,
  usePublishDetailTitle,
} from "../navigation/detail-title-context";
import { renderDesktopApp, setupAppShellSuite } from "./app-shell-harness";

const BREADCRUMB_SEPARATOR = " / ";

const detailGate = vi.hoisted(() => {
  const gate = {
    settled: false,
    title: null as string | null,
    titleSettled: false,
    promise: Promise.resolve<void>(undefined),
    release: () => {},
    reset() {
      gate.settled = false;
      gate.title = null;
      gate.titleSettled = false;
      gate.promise = new Promise<void>((resolve) => {
        gate.release = resolve;
      });
    },
  };
  gate.reset();
  return gate;
});

vi.mock("@repo/app/shared/feature-flags/use-feature-flag-enabled", () => ({
  useFeatureFlagEnabled: () => false,
  useFeatureFlagEnabledOptional: () => false,
}));

vi.mock("../components/sessions/SessionsView", () => ({
  SessionsView: () => <div data-testid="sessions-list-marker">list</div>,
}));

vi.mock("../components/UpdateBanner", () => ({ UpdateBanner: () => null }));
vi.mock("../components/desktop-session-expired-banner", () => ({
  DesktopSessionExpiredBanner: () => null,
}));
vi.mock("../components/desktop-sync-prompt", () => ({
  DesktopSyncPrompt: () => null,
}));
vi.mock("../components/command-palette/command-palette", () => ({
  CommandPalette: () => null,
}));
vi.mock("../components/layout/Sidebar", () => ({
  Sidebar: () => <div data-testid="sidebar-marker" />,
}));
vi.mock("../components/layout/mac-window-controls-underlay", () => ({
  MacWindowControlsUnderlay: () => null,
}));

vi.mock("../components/layout/Topbar", () => ({
  Topbar: ({
    breadcrumbs,
  }: {
    breadcrumbs: { label: string; href?: string; pending?: boolean }[];
  }) => (
    <>
      <div data-testid="breadcrumb-marker">
        {breadcrumbs.map((crumb) => crumb.label).join(BREADCRUMB_SEPARATOR)}
      </div>
      <div data-testid="breadcrumb-pending-marker">
        {breadcrumbs.filter((crumb) => crumb.pending).length}
      </div>
      <div data-testid="breadcrumb-parent-href">{breadcrumbs[0]?.href}</div>
    </>
  ),
}));

vi.mock("../components/sessions/SessionDetailView", () => ({
  SessionDetailView: ({ sessionId }: { sessionId: string }) =>
    MockSessionDetail({ sessionId }),
}));

describe("Desktop detail-route loading state (ISS-4838 / ISS-4839)", () => {
  setupAppShellSuite();

  beforeEach(() => {
    detailGate.reset();
  });

  it("shows a detail-shaped skeleton naming what is loading, not a bare Loading…, while the detail chunk resolves", async () => {
    await renderShell("#/sessions/s-1");

    expect(
      screen.getByRole("status", { name: "Loading session" })
    ).toBeTruthy();
    expect(screen.getByTestId("detail-route-fallback")).toBeTruthy();
    expect(screen.queryByText("Loading...")).toBeNull();
    expect(screen.queryByTestId("session-detail-marker")).toBeNull();
  });

  it("marks the trailing crumb pending, not a placeholder noun, while the detail name is unresolved", async () => {
    await renderShell("#/sessions/s-1");

    expect(screen.getByTestId("breadcrumb-marker").textContent).toBe(
      `Sessions${BREADCRUMB_SEPARATOR}Loading session`
    );
    expect(screen.getByTestId("breadcrumb-pending-marker").textContent).toBe(
      "1"
    );
  });

  it("keeps the parent crumb a LINK while the name resolves, so the detail never presents as its own list", async () => {
    await renderShell("#/sessions/s-1");

    expect(screen.getByTestId("breadcrumb-parent-href").textContent).toBe(
      "/sessions"
    );
  });

  it("releases the hold and shows the real name once the detail publishes its title", async () => {
    await renderShell("#/sessions/s-1");
    expect(screen.getByTestId("breadcrumb-marker").textContent).toBe(
      `Sessions${BREADCRUMB_SEPARATOR}Loading session`
    );

    detailGate.settled = true;
    detailGate.title = "Nightly regression sweep";
    await act(async () => {
      detailGate.release();
      await Promise.resolve();
    });

    expect(await screen.findByTestId("session-detail-marker")).toBeTruthy();
    expect(screen.getByTestId("breadcrumb-marker").textContent).toBe(
      `Sessions${BREADCRUMB_SEPARATOR}Nightly regression sweep`
    );
    expect(screen.queryByTestId("detail-route-fallback")).toBeNull();
  });

  it("drops the pending crumb back to the static noun once a nameless detail SETTLES", async () => {
    await renderShell("#/sessions/s-1");
    expect(screen.getByTestId("breadcrumb-marker").textContent).toBe(
      `Sessions${BREADCRUMB_SEPARATOR}Loading session`
    );

    detailGate.settled = true;
    detailGate.title = null;
    detailGate.titleSettled = true;
    await act(async () => {
      detailGate.release();
      await Promise.resolve();
    });
    expect(await screen.findByTestId("session-detail-marker")).toBeTruthy();

    expect(screen.getByTestId("breadcrumb-marker").textContent).toBe(
      `Sessions${BREADCRUMB_SEPARATOR}Session`
    );
    expect(screen.getByTestId("breadcrumb-pending-marker").textContent).toBe(
      "0"
    );
  });
});

function MockSessionDetail({ sessionId }: { sessionId: string }) {
  if (!detailGate.settled) {
    throw detailGate.promise;
  }
  usePublishDetailTitle(
    detailTitleKey("session", sessionId),
    detailGate.title,
    detailGate.titleSettled
  );
  return <div data-testid="session-detail-marker">detail:{sessionId}</div>;
}

async function renderShell(initialHash: string): Promise<void> {
  renderDesktopApp(initialHash);
  await act(async () => {
    await Promise.resolve();
  });
}
