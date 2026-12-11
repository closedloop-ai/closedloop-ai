import { TranscriptAvailability } from "@repo/api/src/types/desktop-transcripts";
import { FeatureFlagAdapterProvider } from "@repo/app/shared/feature-flags/provider";
import { createStaticFeatureFlagAdapter } from "@repo/app/shared/feature-flags/static-feature-flag-adapter";
import { createMemoryNavigation } from "@repo/navigation/memory-adapter";
import { NavigationProvider } from "@repo/navigation/provider";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { DesktopAuthStatus } from "../../../../shared/contracts";
import {
  emptyTranscriptStatusCounts,
  TranscriptEgressGate,
  type TranscriptSyncStatusSnapshot,
} from "../../../../shared/transcript-sync-status-contract";
import { DesktopAppCoreProvider } from "../../../shared-agent-sessions/desktop-app-core-provider";
import { SessionDetailView } from "../SessionDetailView";
import { sessionDetail } from "./fixtures/session-detail-fixture";

const SESSION_ID = "never-expected-wiring-session";
const THIS_DEVICE = "local-desktop";
const OTHER_DEVICE = "someone-elses-mac";
const NEVER_EXPECTED_TITLE = "Transcript stays on this machine";
const PENDING_TITLE = "Transcript still syncing";

const { searchParamsMock } = vi.hoisted(() => ({ searchParamsMock: vi.fn() }));

vi.mock("@repo/navigation/use-search-params-value", () => ({
  useSearchParamsValue: searchParamsMock,
}));

const originalDesktopApi = Object.getOwnPropertyDescriptor(
  window,
  "desktopApi"
);

function neverExpectedSession() {
  return sessionDetail({
    id: SESSION_ID,
    name: "Never Expected Session",
    overrides: {
      transcripts: [
        {
          fileKey: "main",
          availability: TranscriptAvailability.Missing,
          uploadedAt: null,
          permanentFailureReason: null,
        },
      ],
    },
    status: "active",
  });
}

function statusSnapshot(): TranscriptSyncStatusSnapshot {
  return {
    enabled: true,
    online: true,
    tierGate: TranscriptEgressGate.Denied,
    storeReady: true,
    computeTargetId: THIS_DEVICE,
    statusCounts: emptyTranscriptStatusCounts(),
  };
}

function installDesktopApi(): void {
  Object.defineProperty(window, "desktopApi", {
    configurable: true,
    value: {
      agentSessionsApi: {
        analytics: vi.fn(() => Promise.resolve(null)),
        detail: vi.fn(() => Promise.resolve(neverExpectedSession())),
        list: vi.fn(() => Promise.resolve({ items: [], total: 0 })),
        transcript: vi.fn(() =>
          Promise.resolve({ sessionId: SESSION_ID, files: [] })
        ),
        usage: vi.fn(() => Promise.resolve(null)),
      },
      db: {
        getSubAgents: vi.fn(),
        getTools: vi.fn(),
        getWorkflowData: vi.fn(),
      },
      cloudApiFetch: vi.fn(() =>
        Promise.resolve({
          kind: "response" as const,
          status: 200,
          statusText: "OK",
          headers: [["content-type", "application/json"]] as [string, string][],
          bodyText: JSON.stringify({
            success: true,
            data: neverExpectedSession(),
          }),
        })
      ),
      getDesktopAuthState: vi.fn(() =>
        Promise.resolve({
          organizationId: "org-1",
          status: DesktopAuthStatus.Authenticated,
          userId: "user-1",
        })
      ),
      getRuntimeStatus: vi.fn(() => new Promise(() => undefined)),
      getSyncConsentRecord: vi.fn(() =>
        Promise.resolve({
          tier: "metadata",
          bound: true,
          organizationId: "org-1",
        })
      ),
      getTranscriptSyncStatus: vi.fn(() => Promise.resolve(statusSnapshot())),
    },
  });
}

function renderDesktopShell() {
  return render(
    <DesktopAppCoreProvider>
      <FeatureFlagAdapterProvider
        adapter={createStaticFeatureFlagAdapter({
          enabledFlags: [],
        })}
      >
        <NavigationProvider
          adapter={createMemoryNavigation({ initialPath: "/sessions" }).adapter}
        >
          <SessionDetailView backHref="/sessions" sessionId={SESSION_ID} />
        </NavigationProvider>
      </FeatureFlagAdapterProvider>
    </DesktopAppCoreProvider>
  );
}

beforeEach(() => {
  searchParamsMock.mockReturnValue(new URLSearchParams());
  installDesktopApi();
});

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
  if (originalDesktopApi) {
    Object.defineProperty(window, "desktopApi", originalDesktopApi);
  } else {
    Reflect.deleteProperty(window, "desktopApi");
  }
});

describe("SessionDetailView — never-expected transcript wiring (ISS-7516)", () => {
  it("renders the settled absence for a session recorded on this machine", async () => {
    renderDesktopShell();

    await waitFor(
      () => {
        expect(screen.getByText(NEVER_EXPECTED_TITLE)).toBeDefined();
      },
      { timeout: 10_000 }
    );
    expect(screen.queryByText(PENDING_TITLE)).toBeNull();
  }, 20_000);

  it("renders the not-yet-arrived state for a session recorded elsewhere", async () => {
    Object.assign(window.desktopApi as object, {
      getTranscriptSyncStatus: vi.fn(() =>
        Promise.resolve({ ...statusSnapshot(), computeTargetId: OTHER_DEVICE })
      ),
    });
    renderDesktopShell();

    await waitFor(
      () => {
        expect(screen.getByText(PENDING_TITLE)).toBeDefined();
      },
      { timeout: 10_000 }
    );
    expect(screen.queryByText(NEVER_EXPECTED_TITLE)).toBeNull();
  }, 20_000);
});
