import type { AgentSessionShellViewProps } from "@repo/app/agents/components/detail/agent-session-shell-view-props";
import { createMemoryNavigation } from "@repo/navigation/memory-adapter";
import { NavigationProvider } from "@repo/navigation/provider";
import { cleanup, render } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { DesktopAppCoreProvider } from "../../../shared-agent-sessions/desktop-app-core-provider";
import { SessionDetailView } from "../SessionDetailView";

const SESSION_ID = "addressed-comment-session";

const { searchParamsMock, detailViewMock } = vi.hoisted(() => ({
  searchParamsMock: vi.fn(),
  detailViewMock: vi.fn(),
}));

vi.mock("@repo/navigation/use-search-params-value", () => ({
  useSearchParamsValue: searchParamsMock,
}));

vi.mock("@repo/app/agents/components/detail/agent-session-shell-view", () => ({
  AgentSessionShellView: (props: AgentSessionShellViewProps) => {
    detailViewMock(props);
    return <div data-testid="session-detail-body" />;
  },
}));

const originalDesktopApi = Object.getOwnPropertyDescriptor(
  window,
  "desktopApi"
);

beforeEach(() => {
  searchParamsMock.mockReset();
  searchParamsMock.mockReturnValue(new URLSearchParams());
  detailViewMock.mockClear();
  installDesktopApi();
});

afterEach(() => {
  cleanup();
  if (originalDesktopApi) {
    Object.defineProperty(window, "desktopApi", originalDesktopApi);
  } else {
    Reflect.deleteProperty(window, "desktopApi");
  }
  vi.restoreAllMocks();
});

describe("Desktop session detail addressed comment", () => {
  it("forwards the comment the URL addresses", () => {
    searchParamsMock.mockReturnValue(
      new URLSearchParams({ comment: "comment-42" })
    );

    renderDesktopShell();

    expect(detailViewMock).toHaveBeenCalledWith(
      expect.objectContaining({ selectedThreadId: "comment-42" })
    );
  });

  it("forwards no addressed comment when the URL names none", () => {
    renderDesktopShell();

    expect(detailViewMock).toHaveBeenCalledWith(
      expect.objectContaining({ selectedThreadId: null })
    );
  });
});

function installDesktopApi(): void {
  Object.defineProperty(window, "desktopApi", {
    configurable: true,
    value: {
      agentSessionsApi: {
        analytics: vi.fn(() => Promise.resolve(null)),
        detail: vi.fn(() => new Promise(() => undefined)),
        list: vi.fn(() => Promise.resolve({ items: [], total: 0 })),
        usage: vi.fn(() => Promise.resolve(null)),
      },
      db: {
        getSubAgents: vi.fn(),
        getTools: vi.fn(),
        getWorkflowData: vi.fn(),
      },
      getRuntimeStatus: vi.fn(() => new Promise(() => undefined)),
    },
  });
}

function renderDesktopShell() {
  return render(
    <DesktopAppCoreProvider>
      <NavigationProvider
        adapter={createMemoryNavigation({ initialPath: "/sessions" }).adapter}
      >
        <SessionDetailView backHref="/sessions" sessionId={SESSION_ID} />
      </NavigationProvider>
    </DesktopAppCoreProvider>
  );
}
