import { TooltipProvider } from "@closedloop-ai/design-system/components/ui/tooltip";
import { AgentSessionViewerScope } from "@repo/api/src/types/agent-session";
import { ReadSource } from "@repo/api/src/types/read-source";
import { useAgentSessions } from "@repo/app/agents/hooks/use-agent-sessions";
import { useBranchesPageData } from "@repo/app/branches/hooks/use-branches";
import { makeBranchServerPage } from "@repo/app/branches/test-fixtures/branch-server-page-fixture";
import { canonicalBranchListResponseFixture } from "@repo/app/branches/test-fixtures/canonical-branch-projection";
import { ReadSourceBadge } from "@repo/app/shared/components/read-source-badge";
import { onlineManager } from "@tanstack/react-query";
import { act, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { DesktopAuthStatus } from "../../../shared/contracts";
import type { SyncConsentRecord } from "../../../shared/sync-consent";
import { DesktopAppCoreProvider } from "../../shared-agent-sessions/desktop-app-core-provider";
import type { DesktopAuthState } from "../../types/desktop-api";
import { DesktopBranchesSource } from "../desktop-branches-source";

const AUTHENTICATED: DesktopAuthState = {
  status: DesktopAuthStatus.Authenticated,
  userId: "user-1",
  organizationId: "org-1",
};

const originalDesktopApi = Object.getOwnPropertyDescriptor(
  window,
  "desktopApi"
);

function ReadSourceParityScreen() {
  const sessions = useAgentSessions({ limit: 1, offset: 0 });
  const branches = useBranchesPageData();
  return (
    <TooltipProvider>
      <div data-testid="sessions-surface">
        <ReadSourceBadge
          readSource={sessions.data?.readSource}
          surfaceLabel="sessions"
        />
      </div>
      <div data-testid="branches-surface">
        <ReadSourceBadge
          readSource={branches.data?.list.readSource}
          surfaceLabel="branches"
        />
      </div>
    </TooltipProvider>
  );
}

const CONSENTED: SyncConsentRecord = {
  tier: "full",
  organizationId: "org-1",
  bound: true,
};

function setupDesktopApi(consent: SyncConsentRecord = CONSENTED) {
  const emptySessionsList = {
    items: [],
    total: 0,
    viewerScope: AgentSessionViewerScope.Self,
  };
  Object.defineProperty(window, "desktopApi", {
    configurable: true,
    value: {
      getDesktopAuthState: vi.fn(() => Promise.resolve(AUTHENTICATED)),
      onDesktopAuthStateChanged: vi.fn(() => () => {}),
      getSyncConsentRecord: vi.fn(() => Promise.resolve(consent)),
      cloudApiFetch: vi.fn((...args: unknown[]) =>
        Promise.resolve({
          kind: "response" as const,
          status: 200,
          statusText: "OK",
          headers: [["content-type", "application/json"]] as [string, string][],
          bodyText: JSON.stringify({
            success: true,
            data: JSON.stringify(args).includes("branches")
              ? canonicalBranchListResponseFixture
              : emptySessionsList,
          }),
        })
      ),
      agentSessionsApi: {
        analytics: vi.fn(() =>
          Promise.resolve({
            byAgentType: [],
            byProject: [],
            byRepository: [],
            byTool: [],
            viewerScope: AgentSessionViewerScope.Self,
          })
        ),
        detail: vi.fn(() => Promise.resolve(null)),
        list: vi.fn(() => Promise.resolve(emptySessionsList)),
        pageData: vi.fn(() =>
          Promise.resolve({ list: emptySessionsList, usage: null })
        ),
        usage: vi.fn(() => Promise.resolve(null)),
      },
      branchesApi: {
        list: vi.fn(() => Promise.resolve(makeBranchServerPage())),
        detail: vi.fn(() => Promise.resolve(null)),
        analytics: vi.fn(() => Promise.resolve({})),
        usage: vi.fn(() => Promise.resolve({})),
      },
      db: {
        listAgentComponents: vi.fn(() =>
          Promise.resolve({ items: [], total: 0 })
        ),
        getAgentComponentDetail: vi.fn(() => Promise.resolve(null)),
      },
    },
  });
}

function forceOnline(value: boolean): () => void {
  const original = Object.getOwnPropertyDescriptor(window.navigator, "onLine");
  Object.defineProperty(window.navigator, "onLine", {
    configurable: true,
    value,
  });
  return () => {
    if (original) {
      Object.defineProperty(window.navigator, "onLine", original);
    } else {
      Reflect.deleteProperty(window.navigator, "onLine");
    }
  };
}

let restoreOnline: (() => void) | null = null;

afterEach(() => {
  onlineManager.setOnline(true);
  restoreOnline?.();
  restoreOnline = null;
  if (originalDesktopApi) {
    Object.defineProperty(window, "desktopApi", originalDesktopApi);
  } else {
    Reflect.deleteProperty(window, "desktopApi");
  }
});

function renderParityScreen() {
  return render(
    <DesktopAppCoreProvider>
      <DesktopBranchesSource>
        <ReadSourceParityScreen />
      </DesktopBranchesSource>
    </DesktopAppCoreProvider>
  );
}

async function settledReadSources(): Promise<{
  sessions: string | null;
  branches: string | null;
}> {
  await waitFor(() => {
    expect(
      screen.getByTestId("sessions-surface").querySelector("[data-read-source]")
    ).not.toBeNull();
    expect(
      screen.getByTestId("branches-surface").querySelector("[data-read-source]")
    ).not.toBeNull();
  });
  return {
    sessions: readSourceOf("sessions-surface"),
    branches: readSourceOf("branches-surface"),
  };
}

function readSourceOf(surfaceTestId: string): string | null {
  return (
    screen
      .getByTestId(surfaceTestId)
      .querySelector("[data-read-source]")
      ?.getAttribute("data-read-source") ?? null
  );
}

describe("Sessions and Branches read-source parity (ISS-5714)", () => {
  it("reports one store on one screen when authenticated and online", async () => {
    restoreOnline = forceOnline(true);
    setupDesktopApi();

    renderParityScreen();

    const badges = await settledReadSources();
    expect(badges.branches).toBe(badges.sessions);
    expect(badges.sessions).toBe(ReadSource.Cloud);
  });

  it.each([
    ["a tier that sends nothing", "local"],
    ["no elected tier at all", null],
  ] as const)(
    "reads the workspace on both surfaces for %s",
    async (_label, tier) => {
      restoreOnline = forceOnline(true);
      setupDesktopApi({ ...CONSENTED, tier });

      renderParityScreen();

      const badges = await settledReadSources();
      expect(badges.branches).toBe(badges.sessions);
      expect(badges.sessions).toBe(ReadSource.Cloud);
    }
  );

  it("drops BOTH surfaces to local data when the machine goes offline", async () => {
    restoreOnline = forceOnline(true);
    setupDesktopApi();
    renderParityScreen();
    await settledReadSources();

    act(() => {
      onlineManager.setOnline(false);
      restoreOnline?.();
      restoreOnline = forceOnline(false);
      window.dispatchEvent(new Event("offline"));
    });

    await waitFor(() => {
      expect(readSourceOf("sessions-surface")).toBe(ReadSource.Local);
      expect(readSourceOf("branches-surface")).toBe(ReadSource.Local);
    });
  });
});
