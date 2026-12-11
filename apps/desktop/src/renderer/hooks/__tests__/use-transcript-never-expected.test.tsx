import { act, cleanup, renderHook, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { SyncConsentRecord } from "../../../shared/sync-consent";
import {
  emptyTranscriptStatusCounts,
  TranscriptEgressGate,
  type TranscriptSyncStatusSnapshot,
} from "../../../shared/transcript-sync-status-contract";
import { useTranscriptNeverExpected } from "../use-transcript-never-expected";

const THIS_DEVICE = "compute-target-this";
const OTHER_DEVICE = "compute-target-other";
const ORG = "org-1";

const authState = vi.fn<
  () => { userId: string | null; organizationId: string | null }
>(() => ({ userId: "user-1", organizationId: ORG }));
const consentRead = vi.fn<
  () => { record: SyncConsentRecord | null; isResolved: boolean }
>(() => ({
  record: { tier: "metadata", bound: true, organizationId: ORG },
  isResolved: true,
}));

vi.mock("../../shared-agent-sessions/desktop-auth-provider", () => ({
  useDesktopAuth: () => ({ state: authState() }),
}));
vi.mock("../../components/onboarding/use-sync-consent-record", () => ({
  useSyncConsentRecord: () => consentRead(),
}));

const originalDesktopApi = Object.getOwnPropertyDescriptor(
  window,
  "desktopApi"
);

function snapshot(
  computeTargetId: string | null
): TranscriptSyncStatusSnapshot {
  return {
    enabled: true,
    online: true,
    tierGate: TranscriptEgressGate.Denied,
    storeReady: true,
    computeTargetId,
    statusCounts: emptyTranscriptStatusCounts(),
  };
}

function installBridge(
  getTranscriptSyncStatus: () => Promise<TranscriptSyncStatusSnapshot>
): ReturnType<typeof vi.fn> {
  const spy = vi.fn(getTranscriptSyncStatus);
  Object.defineProperty(window, "desktopApi", {
    configurable: true,
    value: { getTranscriptSyncStatus: spy },
  });
  return spy;
}

beforeEach(() => {
  authState.mockReturnValue({ userId: "user-1", organizationId: ORG });
  consentRead.mockReturnValue({
    record: { tier: "metadata", bound: true, organizationId: ORG },
    isResolved: true,
  });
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

describe("useTranscriptNeverExpected (ISS-7516)", () => {
  it("claims the settled absence once the status read supplies this machine's identity", async () => {
    installBridge(() => Promise.resolve(snapshot(THIS_DEVICE)));

    const { result } = renderHook(() =>
      useTranscriptNeverExpected(THIS_DEVICE)
    );

    await waitFor(() => expect(result.current).toBe(true));
  });

  it("withholds the claim for a session recorded on another machine", async () => {
    installBridge(() => Promise.resolve(snapshot(THIS_DEVICE)));

    const { result } = renderHook(() =>
      useTranscriptNeverExpected(OTHER_DEVICE)
    );

    await waitFor(() => expect(result.current).toBe(false));
    await act(async () => {
      await Promise.resolve();
    });
    expect(result.current).toBe(false);
  });

  it("withholds the claim while the status read has not settled", async () => {
    installBridge(
      () => new Promise<TranscriptSyncStatusSnapshot>(() => undefined)
    );

    const { result } = renderHook(() =>
      useTranscriptNeverExpected(THIS_DEVICE)
    );
    await act(async () => {
      await Promise.resolve();
    });

    expect(result.current).toBe(false);
  });

  it("withholds the claim when the status read fails", async () => {
    installBridge(() => Promise.reject(new Error("db-host down")));

    const { result } = renderHook(() =>
      useTranscriptNeverExpected(THIS_DEVICE)
    );
    await act(async () => {
      await Promise.resolve();
    });

    expect(result.current).toBe(false);
  });

  it("withholds the claim on a machine whose level does carry transcripts", async () => {
    consentRead.mockReturnValue({
      record: { tier: "full", bound: true, organizationId: ORG },
      isResolved: true,
    });
    installBridge(() => Promise.resolve(snapshot(THIS_DEVICE)));

    const { result } = renderHook(() =>
      useTranscriptNeverExpected(THIS_DEVICE)
    );
    await act(async () => {
      await Promise.resolve();
    });

    expect(result.current).toBe(false);
  });
});
