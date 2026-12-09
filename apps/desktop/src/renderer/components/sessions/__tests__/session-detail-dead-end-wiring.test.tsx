import { ApiError } from "@repo/app/shared/api/api-error";
import { createMemoryNavigation } from "@repo/navigation/memory-adapter";
import { NavigationProvider } from "@repo/navigation/provider";
import { render, screen, waitFor } from "@testing-library/react";
import type { ReactElement } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  DeadEndFlowPhase,
  DeadEndFlowReason,
  DeadEndFlowState,
  DeadEndFlowTreatment,
  type DeadEndTelemetryPayload,
} from "../../../../shared/dead-end-telemetry-contract";
import { DesktopAppCoreProvider } from "../../../shared-agent-sessions/desktop-app-core-provider";
import { SessionDetailView } from "../SessionDetailView";

const { searchParamsMock } = vi.hoisted(() => ({ searchParamsMock: vi.fn() }));

vi.mock("@repo/navigation/use-search-params-value", () => ({
  useSearchParamsValue: searchParamsMock,
}));

const NOT_FOUND_HEADING = /session not found/i;
const UNAVAILABLE_HEADING = /session unavailable/i;
const MISSING_SESSION_ID = "does-not-exist";
const PATH_SEPARATOR = /\//;

type DetailReader = (id: string) => Promise<unknown>;

function installDesktopApi(detail: DetailReader) {
  const recordDeadEndTelemetry =
    vi.fn<(payload: DeadEndTelemetryPayload) => Promise<{ ok: boolean }>>();
  recordDeadEndTelemetry.mockResolvedValue({ ok: true });
  Object.defineProperty(window, "desktopApi", {
    configurable: true,
    value: {
      agentSessionsApi: { detail: vi.fn(detail) },
      db: {
        getSubAgents: vi.fn(),
        getTools: vi.fn(),
        getWorkflowData: vi.fn(),
      },
      getRuntimeStatus: vi.fn(() => new Promise(() => undefined)),
      recordDeadEndTelemetry,
    },
  });
  return recordDeadEndTelemetry;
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

function renderDetail(sessionId: string) {
  return render(
    withProviders(
      <SessionDetailView backHref="/sessions" sessionId={sessionId} />
    )
  );
}

function deadEndPayloads(
  report: ReturnType<typeof installDesktopApi>
): DeadEndTelemetryPayload[] {
  return report.mock.calls.map((call) => call[0]);
}

describe("SessionDetailView dead-end telemetry wiring", () => {
  beforeEach(() => {
    searchParamsMock.mockReset();
    searchParamsMock.mockReturnValue(new URLSearchParams());
  });

  it("reports an established absence once, however many times it re-renders", async () => {
    const report = installDesktopApi(async () => null);
    const { rerender } = renderDetail(MISSING_SESSION_ID);

    await screen.findByText(NOT_FOUND_HEADING);
    await waitFor(() => expect(report).toHaveBeenCalled());

    expect(deadEndPayloads(report)).toEqual([
      {
        treatment: DeadEndFlowTreatment.SessionDetailNotFound,
        phase: DeadEndFlowPhase.Rendered,
        state: DeadEndFlowState.TrueZero,
        reason: DeadEndFlowReason.Absent,
        httpStatus: 404,
        retryOffered: false,
        retryAttempt: 0,
      },
    ]);

    rerender(
      withProviders(
        <SessionDetailView
          backHref="/sessions"
          sessionId={MISSING_SESSION_ID}
        />
      )
    );
    rerender(
      withProviders(
        <SessionDetailView
          backHref="/sessions"
          sessionId={MISSING_SESSION_ID}
        />
      )
    );

    expect(report).toHaveBeenCalledTimes(1);
  });

  it("reports a provider outage as unavailable, never as a missing session", async () => {
    const report = installDesktopApi(() =>
      Promise.reject(new ApiError("gateway down", 503))
    );
    renderDetail(MISSING_SESSION_ID);

    await screen.findByText(UNAVAILABLE_HEADING);
    await waitFor(() => expect(report).toHaveBeenCalled());

    expect(deadEndPayloads(report).at(-1)).toMatchObject({
      treatment: DeadEndFlowTreatment.SessionDetailUnavailable,
      state: DeadEndFlowState.Unavailable,
      reason: DeadEndFlowReason.FetchFailed,
      httpStatus: 500,
    });
  });

  it("puts no session id, name, or path on the wire", async () => {
    const report = installDesktopApi(async () => null);
    renderDetail(MISSING_SESSION_ID);

    await screen.findByText(NOT_FOUND_HEADING);
    await waitFor(() => expect(report).toHaveBeenCalled());

    for (const payload of deadEndPayloads(report)) {
      const serialized = JSON.stringify(payload);
      expect(serialized).not.toContain(MISSING_SESSION_ID);
      expect(serialized).not.toMatch(PATH_SEPARATOR);
      expect(Object.keys(payload).toSorted()).toEqual(
        [
          "httpStatus",
          "phase",
          "reason",
          "retryAttempt",
          "retryOffered",
          "state",
          "treatment",
        ].toSorted()
      );
    }
  });
});
