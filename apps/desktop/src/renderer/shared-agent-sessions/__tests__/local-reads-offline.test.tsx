import { AgentSessionViewerScope } from "@repo/api/src/types/agent-session";
import { ReadSource } from "@repo/api/src/types/read-source";
import { useAgentSessionsDataSource } from "@repo/app/agents/data-source/provider";
import { useAgentSessions } from "@repo/app/agents/hooks/use-agent-sessions";
import { onlineManager } from "@tanstack/react-query";
import { renderHook, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { DesktopAuthStatus } from "../../../shared/contracts";
import type { SyncConsentRecord } from "../../../shared/sync-consent";
import type { DesktopAuthState } from "../../types/desktop-api";
import { DesktopAppCoreMode } from "../desktop-app-core-mode";
import {
  DesktopAppCoreProvider,
  useDesktopAppCoreMode,
} from "../desktop-app-core-provider";

const AUTHENTICATED: DesktopAuthState = {
  status: DesktopAuthStatus.Authenticated,
  userId: "user-1",
  organizationId: "org-1",
};

const CONSENTED: SyncConsentRecord = {
  tier: "full",
  organizationId: "org-1",
  bound: true,
};

const LOCAL_SCOPE = "local";

const originalDesktopApi = Object.getOwnPropertyDescriptor(
  window,
  "desktopApi"
);

function setupDesktopApi() {
  const list = vi.fn(async () => ({
    items: [{ id: "session-1" }],
    total: 1,
    viewerScope: AgentSessionViewerScope.Self,
  }));
  Object.defineProperty(window, "desktopApi", {
    configurable: true,
    value: {
      getDesktopAuthState: vi.fn(() => Promise.resolve(AUTHENTICATED)),
      onDesktopAuthStateChanged: vi.fn(() => () => {}),
      getSyncConsentRecord: vi.fn(() => Promise.resolve(CONSENTED)),
      agentSessionsApi: {
        analytics: vi.fn(async () => ({
          byAgentType: [],
          byProject: [],
          byRepository: [],
          byTool: [],
          viewerScope: AgentSessionViewerScope.Self,
        })),
        detail: vi.fn(async () => null),
        list,
        pageData: vi.fn(async () => ({
          list: { items: [], total: 0 },
          usage: null,
        })),
        usage: vi.fn(async () => null),
      },
      db: {
        listAgentComponents: vi.fn(async () => ({ items: [], total: 0 })),
        getAgentComponentDetail: vi.fn(async () => null),
      },
    },
  });
  return { list };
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

describe("Local-mode reads on a cold offline start", () => {
  it("resolves the local IPC read instead of pausing it", async () => {
    restoreOnline = forceOnline(false);
    onlineManager.setOnline(false);
    const { list } = setupDesktopApi();

    const { result } = renderHook(
      () => ({
        mode: useDesktopAppCoreMode(),
        sessions: useAgentSessions({ limit: 10, offset: 0 }),
        source: useAgentSessionsDataSource(),
      }),
      { wrapper: DesktopAppCoreProvider }
    );

    await waitFor(() => {
      expect(result.current.mode).toBe(DesktopAppCoreMode.Local);
    });
    expect(result.current.source.scope).toBe(LOCAL_SCOPE);

    await waitFor(() => {
      expect(result.current.sessions.data?.total).toBe(1);
    });
    expect(result.current.sessions.data?.readSource).toBe(ReadSource.Local);
    expect(result.current.sessions.fetchStatus).not.toBe("paused");
    expect(list).toHaveBeenCalled();
  });
});
