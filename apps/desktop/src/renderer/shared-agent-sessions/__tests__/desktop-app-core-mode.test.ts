import { AgentSessionViewerScope } from "@repo/api/src/types/agent-session";
import { LIST_PAGE_CAPABILITY } from "@repo/api/src/types/list-page-contract";
import { useAgentSessionsDataSource } from "@repo/app/agents/data-source/provider";
import { onlineManager } from "@tanstack/react-query";
import { renderHook, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { DesktopAuthStatus } from "../../../shared/contracts";
import {
  decodeLocalSessionsCursor,
  readLocalSessionsListPage,
} from "../../../shared/local-sessions-list-page";
import type { DesktopAuthState } from "../../types/desktop-api";
import {
  DesktopAppCoreMode,
  type DesktopAppCoreModeInput,
  DesktopLocalReadReason,
  resolveDesktopAppCoreMode,
  resolveDesktopLocalReadReason,
} from "../desktop-app-core-mode";
import {
  DesktopAppCoreProvider,
  useDesktopLocalReadReason,
} from "../desktop-app-core-provider";

function cloudInput(
  overrides: Partial<DesktopAppCoreModeInput> = {}
): DesktopAppCoreModeInput {
  return {
    status: DesktopAuthStatus.Authenticated,
    isOnline: true,
    ...overrides,
  };
}

describe("resolveDesktopAppCoreMode", () => {
  it("reads cloud when authenticated and online", () => {
    expect(resolveDesktopAppCoreMode(cloudInput())).toBe(
      DesktopAppCoreMode.Cloud
    );
  });

  it("degrades an authenticated session to local while offline (D3 / AC-3.3)", () => {
    expect(resolveDesktopAppCoreMode(cloudInput({ isOnline: false }))).toBe(
      DesktopAppCoreMode.Local
    );
  });

  it("stays local for every non-authenticated status, online or not", () => {
    const nonAuthenticated = Object.values(DesktopAuthStatus).filter(
      (status) => status !== DesktopAuthStatus.Authenticated
    );
    expect(nonAuthenticated).toEqual([
      DesktopAuthStatus.Loading,
      DesktopAuthStatus.SignedOut,
      DesktopAuthStatus.OpeningBrowser,
      DesktopAuthStatus.AwaitingRedirect,
      DesktopAuthStatus.Exchanging,
      DesktopAuthStatus.RefreshFailed,
    ]);

    for (const status of nonAuthenticated) {
      for (const isOnline of [true, false]) {
        expect(
          resolveDesktopAppCoreMode(cloudInput({ status, isOnline })),
          `${status} (online=${isOnline}) must stay local`
        ).toBe(DesktopAppCoreMode.Local);
      }
    }
  });
});

describe("resolveDesktopAppCoreMode — ingress is not gated on egress", () => {
  it("takes no consent term at all", () => {
    const modeInputKeys: Record<keyof DesktopAppCoreModeInput, true> = {
      isOnline: true,
      status: true,
    };
    expect(Object.keys(modeInputKeys).sort()).toEqual(["isOnline", "status"]);
  });
});

describe("resolveDesktopLocalReadReason", () => {
  it("says nothing when the reader is on the cloud", () => {
    expect(resolveDesktopLocalReadReason(cloudInput())).toBeUndefined();
  });

  it("names the condition that is holding the reader local", () => {
    expect(
      resolveDesktopLocalReadReason(
        cloudInput({ status: DesktopAuthStatus.SignedOut })
      )
    ).toBe(DesktopLocalReadReason.SignedOut);
    expect(resolveDesktopLocalReadReason(cloudInput({ isOnline: false }))).toBe(
      DesktopLocalReadReason.Offline
    );
  });

  it("always names one, because the mode has only these two ways to be local", () => {
    expect(Object.values(DesktopLocalReadReason).sort()).toEqual([
      DesktopLocalReadReason.Offline,
      DesktopLocalReadReason.SignedOut,
    ]);
    for (const status of Object.values(DesktopAuthStatus)) {
      for (const isOnline of [true, false]) {
        const input = cloudInput({ isOnline, status });
        const reason = resolveDesktopLocalReadReason(input);
        const isLocal =
          resolveDesktopAppCoreMode(input) === DesktopAppCoreMode.Local;
        expect(
          reason !== undefined,
          `${status} (online=${isOnline}) must name a reason iff local`
        ).toBe(isLocal);
      }
    }
  });
});

describe("Authenticated + offline reads the local keyset walk (PLN-2230 T-6.10)", () => {
  const AUTHENTICATED: DesktopAuthState = {
    status: DesktopAuthStatus.Authenticated,
    userId: "user-1",
    organizationId: "org-1",
  };
  const originalDesktopApi = Object.getOwnPropertyDescriptor(
    window,
    "desktopApi"
  );
  const originalOnLine = Object.getOwnPropertyDescriptor(
    window.navigator,
    "onLine"
  );

  afterEach(() => {
    onlineManager.setOnline(true);
    if (originalOnLine) {
      Object.defineProperty(window.navigator, "onLine", originalOnLine);
    } else {
      Reflect.deleteProperty(window.navigator, "onLine");
    }
    if (originalDesktopApi) {
      Object.defineProperty(window, "desktopApi", originalDesktopApi);
    } else {
      Reflect.deleteProperty(window, "desktopApi");
    }
  });

  it("selects the local source, which serves the ListPage envelope", async () => {
    expect(resolveDesktopAppCoreMode(cloudInput({ isOnline: false }))).toBe(
      DesktopAppCoreMode.Local
    );
    Object.defineProperty(window.navigator, "onLine", {
      configurable: true,
      value: false,
    });
    onlineManager.setOnline(false);
    const rows = ["session-0", "session-1", "session-2"].map((id) => ({ id }));
    const list = vi.fn((filters: { limit?: number; offset?: number }) => {
      const offset = filters.offset ?? 0;
      return Promise.resolve({
        items: rows.slice(offset, offset + (filters.limit ?? rows.length)),
        total: rows.length,
        viewerScope: AgentSessionViewerScope.Self,
      });
    });
    Object.defineProperty(window, "desktopApi", {
      configurable: true,
      value: {
        getDesktopAuthState: vi.fn(() => Promise.resolve(AUTHENTICATED)),
        onDesktopAuthStateChanged: vi.fn(() => () => undefined),
        agentSessionsApi: {
          list,
          listPage: vi.fn(
            ({ cursor, ...filters }: { cursor?: string; limit?: number }) =>
              readLocalSessionsListPage(
                {
                  filters,
                  limit: filters.limit ?? rows.length,
                  ...(cursor === undefined ? {} : { cursor }),
                },
                list
              )
          ),
        },
      },
    });

    const { result } = renderHook(
      () => ({
        reason: useDesktopLocalReadReason(),
        source: useAgentSessionsDataSource(),
      }),
      { wrapper: DesktopAppCoreProvider }
    );

    await waitFor(() => {
      expect(result.current.reason).toBe(DesktopLocalReadReason.Offline);
    });
    const listPage = result.current.source.listPage;
    if (!listPage) {
      throw new Error("the selected Sessions source serves no keyset page");
    }
    const page = await listPage({ filters: {}, limit: 2 });

    expect(result.current.source.scope).toBe("local");
    expect(page.items.map((item) => item.id)).toEqual([
      "session-0",
      "session-1",
    ]);
    expect(page.total).toBe(3);
    expect(page.hasMore).toBe(true);
    expect(page.pageInfo).toMatchObject({
      capability: LIST_PAGE_CAPABILITY,
      limit: 2,
    });
    expect(decodeLocalSessionsCursor(page.nextCursor ?? "")).toMatchObject({
      local: true,
      offset: 2,
    });
    expect(list).toHaveBeenCalledWith(
      expect.objectContaining({ limit: 2, offset: 0 })
    );
  });
});
