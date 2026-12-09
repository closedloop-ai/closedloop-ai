import type { AgentSessionDetail } from "@repo/api/src/types/agent-session";
import { createMemoryNavigation } from "@repo/navigation/memory-adapter";
import { NavigationProvider } from "@repo/navigation/provider";
import { render, screen, waitFor } from "@testing-library/react";
import { type ReactElement, StrictMode } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { DesktopAppCoreProvider } from "../../../shared-agent-sessions/desktop-app-core-provider";
import { SessionDetailView } from "../SessionDetailView";
import { sessionDetail } from "./fixtures/session-detail-fixture";

const { searchParamsMock } = vi.hoisted(() => ({ searchParamsMock: vi.fn() }));

vi.mock("@repo/navigation/use-search-params-value", () => ({
  useSearchParamsValue: searchParamsMock,
}));

const VIEWED_SESSION_ID = "iss7830-opened-thread";
const OTHER_SESSION_ID = "iss7830-second-thread";
const NOT_FOUND_HEADING = /session not found/i;
const CLOUD_ARTIFACT_ID = "0199c435-9d43-747e-8d26-b7377f2c4519";
const LOCAL_EXTERNAL_SESSION_ID = "iss7830-local-external-id";

function installDesktopApi(
  recorded: boolean,
  detail: AgentSessionDetail | null = null
) {
  const markSessionViewed =
    vi.fn<(id: string) => Promise<{ recorded: boolean }>>();
  markSessionViewed.mockResolvedValue({ recorded });
  Object.defineProperty(window, "desktopApi", {
    configurable: true,
    value: {
      agentSessionsApi: { detail: vi.fn(async () => detail) },
      db: {
        getSubAgents: vi.fn(),
        getTools: vi.fn(),
        getWorkflowData: vi.fn(),
        markSessionViewed,
      },
      getRuntimeStatus: vi.fn(() => new Promise(() => undefined)),
      recordDeadEndTelemetry: vi.fn(async () => ({ ok: true })),
    },
  });
  return markSessionViewed;
}

function withProviders(ui: ReactElement) {
  return (
    <NavigationProvider
      adapter={createMemoryNavigation({ initialPath: "/sessions" }).adapter}
    >
      <DesktopAppCoreProvider>{ui}</DesktopAppCoreProvider>
    </NavigationProvider>
  );
}

function detailView(sessionId: string) {
  return withProviders(
    <SessionDetailView backHref="/sessions" sessionId={sessionId} />
  );
}

describe("SessionDetailView thread-viewership wiring", () => {
  beforeEach(() => {
    searchParamsMock.mockReset();
    searchParamsMock.mockReturnValue(new URLSearchParams());
  });

  it("records the view when the detail route mounts", async () => {
    const markSessionViewed = installDesktopApi(true);
    render(detailView(VIEWED_SESSION_ID));

    await waitFor(() => expect(markSessionViewed).toHaveBeenCalled());
    expect(markSessionViewed.mock.calls).toEqual([[VIEWED_SESSION_ID]]);
  });

  it("sends one message under StrictMode's doubled mount effect", async () => {
    const markSessionViewed = installDesktopApi(true);
    render(<StrictMode>{detailView(VIEWED_SESSION_ID)}</StrictMode>);

    await waitFor(() => expect(markSessionViewed).toHaveBeenCalled());
    expect(markSessionViewed).toHaveBeenCalledTimes(1);
  });

  it("re-attempts the same thread on a later mount, so the marker is not a latch", async () => {
    const markSessionViewed = installDesktopApi(false);
    const { unmount } = render(detailView(VIEWED_SESSION_ID));
    await waitFor(() => expect(markSessionViewed).toHaveBeenCalledTimes(1));
    unmount();

    render(detailView(VIEWED_SESSION_ID));
    await waitFor(() => expect(markSessionViewed).toHaveBeenCalledTimes(2));
    expect(markSessionViewed.mock.calls).toEqual([
      [VIEWED_SESSION_ID],
      [VIEWED_SESSION_ID],
    ]);
  });

  it("still attempts the capture when the detail read comes back not-found", async () => {
    const markSessionViewed = installDesktopApi(false);
    render(detailView(VIEWED_SESSION_ID));

    await screen.findByText(NOT_FOUND_HEADING);
    expect(markSessionViewed).toHaveBeenCalledWith(VIEWED_SESSION_ID);
  });

  it("corrects the id to the local externalSessionId the settled cloud detail carries", async () => {
    const markSessionViewed = installDesktopApi(
      true,
      sessionDetail({
        id: CLOUD_ARTIFACT_ID,
        name: "Cloud Routed Session",
        overrides: { externalSessionId: LOCAL_EXTERNAL_SESSION_ID },
        status: "active",
      })
    );
    render(detailView(CLOUD_ARTIFACT_ID));

    expect(
      await screen.findByRole("heading", { name: "Cloud Routed Session" })
    ).toBeDefined();
    await waitFor(() =>
      expect(markSessionViewed).toHaveBeenCalledWith(LOCAL_EXTERNAL_SESSION_ID)
    );
  });

  it("sends one message in local mode, where the route id already is the external id", async () => {
    const markSessionViewed = installDesktopApi(
      true,
      sessionDetail({
        id: VIEWED_SESSION_ID,
        name: "Local Routed Session",
        overrides: { externalSessionId: VIEWED_SESSION_ID },
        status: "active",
      })
    );
    render(detailView(VIEWED_SESSION_ID));

    expect(
      await screen.findByRole("heading", { name: "Local Routed Session" })
    ).toBeDefined();
    expect(markSessionViewed.mock.calls).toEqual([[VIEWED_SESSION_ID]]);
  });

  it("records the second thread when navigation moves to a different session", async () => {
    const markSessionViewed = installDesktopApi(true);
    const { rerender } = render(detailView(VIEWED_SESSION_ID));

    await waitFor(() => expect(markSessionViewed).toHaveBeenCalled());
    rerender(detailView(OTHER_SESSION_ID));

    await waitFor(() =>
      expect(markSessionViewed).toHaveBeenCalledWith(OTHER_SESSION_ID)
    );
    expect(markSessionViewed.mock.calls).toEqual([
      [VIEWED_SESSION_ID],
      [OTHER_SESSION_ID],
    ]);
  });
});
