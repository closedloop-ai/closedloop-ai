import { act, cleanup, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { DESKTOP_AGENTS_NAV_FEATURE_FLAG_KEY } from "../../shared/feature-flags";
import { DESKTOP_SESSIONS_BRANCHES_TAB_TITLES_FEATURE_FLAG_KEY } from "../../shared/feature-flags-labs-surfaces";
import {
  detailTitleKey,
  usePublishDetailTitle,
} from "../navigation/detail-title-context";
import { renderDesktopApp, setupAppShellSuite } from "./app-shell-harness";

const ENTRY_HTML_TITLE = "Closedloop";
const SESSION_ID = "s-1";
const BRANCH_ID = "b-1";
const AGENT_SLUG = "code-cassandra";

const flagControls = vi.hoisted(() => ({ enabled: new Set<string>() }));

vi.mock("@repo/app/shared/feature-flags/use-feature-flag-enabled", () => ({
  useFeatureFlagEnabled: (key: string) => flagControls.enabled.has(key),
  useFeatureFlagEnabledOptional: (key: string) => flagControls.enabled.has(key),
  useFeatureFlagGateOptional: (key: string) => ({
    enabled: flagControls.enabled.has(key),
    isReady: true,
  }),
}));

const detailControls = vi.hoisted(() => ({ title: null as string | null }));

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
vi.mock("../components/layout/Topbar", () => ({
  Topbar: () => <div data-testid="topbar-marker" />,
}));
vi.mock("../components/layout/mac-window-controls-underlay", () => ({
  MacWindowControlsUnderlay: () => null,
}));

vi.mock("../components/sessions/SessionsView", () => ({
  SessionsView: () => <div data-testid="sessions-list-marker" />,
}));
vi.mock("../components/branches/branches-view", () => ({
  BranchesView: () => <div data-testid="branches-list-marker" />,
}));
vi.mock("../components/sessions/SessionDetailView", () => ({
  SessionDetailView: ({ sessionId }: { sessionId: string }) => {
    usePublishDetailTitle(
      detailTitleKey("session", sessionId),
      detailControls.title,
      true
    );
    return <div data-testid="session-detail-marker" />;
  },
}));
vi.mock("../components/branches/branch-detail-view", () => ({
  BranchDetailView: ({ branchId }: { branchId: string }) => {
    usePublishDetailTitle(
      detailTitleKey("branch", branchId),
      detailControls.title,
      true
    );
    return <div data-testid="branch-detail-marker" />;
  },
}));
vi.mock("../components/agents/agents-view", () => ({
  AgentsView: () => <div data-testid="agents-list-marker" />,
}));
vi.mock("../components/agents/agent-detail-view", () => ({
  AgentDetailView: () => <div data-testid="agent-detail-marker" />,
}));

describe("ISS-5574: the desktop shell's window title", () => {
  setupAppShellSuite();

  beforeEach(() => {
    document.title = ENTRY_HTML_TITLE;
    detailControls.title = null;
    flagControls.enabled.clear();
    flagControls.enabled.add(DESKTOP_AGENTS_NAV_FEATURE_FLAG_KEY);
  });

  afterEach(() => {
    cleanup();
    document.title = ENTRY_HTML_TITLE;
  });

  it("leaves the window title alone with the flag off", async () => {
    await renderShell("#/sessions");

    expect(document.title).toBe(ENTRY_HTML_TITLE);
  });

  it("names each list surface with the flag on", async () => {
    enableTabTitles();

    await renderShell("#/sessions");
    expect(document.title).toBe("Sessions | Closedloop.ai");

    await navigateHash("#/branches");
    await waitFor(() =>
      expect(document.title).toBe("Branches | Closedloop.ai")
    );
  });

  it("names a session detail after its record, not after its section", async () => {
    enableTabTitles();

    await renderShell(`#/sessions/${SESSION_ID}`);
    await waitFor(() => expect(document.title).toBe("Session | Closedloop.ai"));

    detailControls.title = "Nightly regression sweep";
    await renderShell(`#/sessions/${SESSION_ID}`);
    await waitFor(() =>
      expect(document.title).toBe("Nightly regression sweep | Closedloop.ai")
    );
  });

  it("names a branch detail after its record", async () => {
    enableTabTitles();
    detailControls.title = "feature/web-branches";

    await renderShell(`#/branches/${BRANCH_ID}`);

    await waitFor(() =>
      expect(document.title).toBe("feature/web-branches | Closedloop.ai")
    );
  });

  it("does not retitle an agent detail opened directly, with no Sessions in history", async () => {
    enableTabTitles();

    await renderShell(`#/agents/${AGENT_SLUG}`);

    expect(document.title).toBe(ENTRY_HTML_TITLE);
  });

  it("does not retitle an agent detail reached from Sessions", async () => {
    enableTabTitles();

    await renderShell("#/sessions");
    expect(document.title).toBe("Sessions | Closedloop.ai");

    await navigateHash(`#/agents/${AGENT_SLUG}`);

    await waitFor(() => expect(document.title).toBe(ENTRY_HTML_TITLE));
  });

  it("hands the title back when a named surface is left for one it does not own", async () => {
    enableTabTitles();

    await renderShell("#/sessions");
    expect(document.title).toBe("Sessions | Closedloop.ai");

    await navigateHash("#/dashboard");

    await waitFor(() => expect(document.title).toBe(ENTRY_HTML_TITLE));
  });
});

function enableTabTitles(): void {
  flagControls.enabled.add(
    DESKTOP_SESSIONS_BRANCHES_TAB_TITLES_FEATURE_FLAG_KEY
  );
}

async function navigateHash(hash: string): Promise<void> {
  await act(async () => {
    window.location.hash = hash;
    window.dispatchEvent(new Event("hashchange"));
    await Promise.resolve();
  });
}

async function renderShell(initialHash: string): Promise<void> {
  renderDesktopApp(initialHash);
  await act(async () => {
    await Promise.resolve();
  });
}
