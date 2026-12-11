import { act, render } from "@testing-library/react";
import { StrictMode, useState } from "react";
import { describe, expect, it, vi } from "vitest";
import {
  DeadEndFlowPhase,
  DeadEndFlowReason,
  DeadEndFlowRetryOutcome,
  DeadEndFlowState,
  DeadEndFlowTreatment,
  type DeadEndTelemetryPayload,
} from "../../../shared/dead-end-telemetry-contract";
import {
  DesktopAppCoreMode,
  DesktopAppCoreModeContext,
} from "../../shared-agent-sessions/desktop-app-core-mode";
import {
  type DeadEndCause,
  type DeadEndTelemetry,
  useDeadEndTelemetry,
} from "../use-dead-end-telemetry";

const UNAVAILABLE_LIST: DeadEndCause = {
  treatment: DeadEndFlowTreatment.SessionsListUnavailable,
  state: DeadEndFlowState.Unavailable,
  reason: DeadEndFlowReason.FetchFailed,
  retryOffered: true,
};

const NOT_FOUND_DETAIL: DeadEndCause = {
  treatment: DeadEndFlowTreatment.SessionDetailNotFound,
  state: DeadEndFlowState.TrueZero,
  reason: DeadEndFlowReason.Absent,
  retryOffered: false,
  httpStatus: 404,
};

function Harness({
  active = true,
  cause,
  report,
  onReady,
}: {
  active?: boolean;
  cause: DeadEndCause | null;
  report: (payload: DeadEndTelemetryPayload) => void;
  onReady?: (telemetry: DeadEndTelemetry) => void;
}) {
  const telemetry = useDeadEndTelemetry({ active, cause, report });
  onReady?.(telemetry);
  const [, setTick] = useState(0);
  return (
    <button onClick={() => setTick((tick) => tick + 1)} type="button">
      rerender
    </button>
  );
}

function renderHarness(cause: DeadEndCause | null, initialActive = true) {
  const report = vi.fn<(payload: DeadEndTelemetryPayload) => void>();
  let telemetry: DeadEndTelemetry | null = null;
  const utils = render(
    <Harness
      active={initialActive}
      cause={cause}
      onReady={(value) => {
        telemetry = value;
      }}
      report={report}
    />
  );
  const rerenderWith = (next: DeadEndCause | null, active = true) =>
    utils.rerender(
      <Harness
        active={active}
        cause={next}
        onReady={(value) => {
          telemetry = value;
        }}
        report={report}
      />
    );
  return {
    report,
    rerenderWith,
    getTelemetry: () => {
      if (telemetry === null) {
        throw new Error("harness never rendered");
      }
      return telemetry;
    },
    unmount: utils.unmount,
    clickRerender: () => utils.getByRole("button").click(),
  };
}

describe("useDeadEndTelemetry render-with-cause deduplication", () => {
  it("emits once when a dead-end treatment first renders", () => {
    const { report } = renderHarness(UNAVAILABLE_LIST);

    expect(report).toHaveBeenCalledTimes(1);
    expect(report.mock.calls[0]?.[0]).toEqual({
      treatment: DeadEndFlowTreatment.SessionsListUnavailable,
      phase: DeadEndFlowPhase.Rendered,
      state: DeadEndFlowState.Unavailable,
      reason: DeadEndFlowReason.FetchFailed,
      retryOffered: true,
      retryAttempt: 0,
    });
  });

  it("does not re-emit when the same dead end re-renders", () => {
    const { report, rerenderWith, clickRerender } =
      renderHarness(UNAVAILABLE_LIST);
    expect(report).toHaveBeenCalledTimes(1);

    rerenderWith({ ...UNAVAILABLE_LIST });
    act(() => clickRerender());
    rerenderWith({ ...UNAVAILABLE_LIST });
    act(() => clickRerender());

    expect(report).toHaveBeenCalledTimes(1);
  });

  it("does not double-emit under StrictMode's replayed mount effect", () => {
    const report = vi.fn<(payload: DeadEndTelemetryPayload) => void>();
    render(
      <StrictMode>
        <Harness cause={UNAVAILABLE_LIST} report={report} />
      </StrictMode>
    );

    expect(report).toHaveBeenCalledTimes(1);
  });

  it("emits again when the cause genuinely changes", () => {
    const { report, rerenderWith } = renderHarness(UNAVAILABLE_LIST);
    report.mockClear();

    rerenderWith(NOT_FOUND_DETAIL);

    expect(report).toHaveBeenCalledTimes(1);
    expect(report.mock.calls[0]?.[0]).toMatchObject({
      treatment: DeadEndFlowTreatment.SessionDetailNotFound,
      state: DeadEndFlowState.TrueZero,
      httpStatus: 404,
    });
  });

  it("treats a changed status on the same treatment as a new dead end", () => {
    const { report, rerenderWith } = renderHarness({
      ...NOT_FOUND_DETAIL,
      httpStatus: 404,
    });
    report.mockClear();

    rerenderWith({ ...NOT_FOUND_DETAIL, httpStatus: 503 });

    expect(report).toHaveBeenCalledTimes(1);
    expect(report.mock.calls[0]?.[0]).toMatchObject({ httpStatus: 503 });
  });

  it("emits nothing at all while the surface is serving normally", () => {
    const { report, rerenderWith, clickRerender } = renderHarness(null);

    rerenderWith(null);
    act(() => clickRerender());

    expect(report).not.toHaveBeenCalled();
  });

  it("re-emits a recurrence of the same dead end after the surface recovered", () => {
    const { report, rerenderWith } = renderHarness(UNAVAILABLE_LIST);
    rerenderWith(null);
    report.mockClear();

    rerenderWith(UNAVAILABLE_LIST);

    expect(report).toHaveBeenCalledTimes(1);
  });
});

describe("useDeadEndTelemetry retry attempt and outcome", () => {
  it("records the attempt and then the recovery it produced", async () => {
    const { report, rerenderWith, getTelemetry } =
      renderHarness(UNAVAILABLE_LIST);
    report.mockClear();

    await act(async () => {
      await getTelemetry().trackRetry(async () => {
        rerenderWith(null);
        await Promise.resolve();
      });
    });

    const phases = report.mock.calls.map((call) => [
      call[0].phase,
      call[0].retryOutcome,
      call[0].retryAttempt,
    ]);
    expect(phases).toEqual([
      [DeadEndFlowPhase.RetryAttempted, undefined, 1],
      [DeadEndFlowPhase.RetrySettled, DeadEndFlowRetryOutcome.Recovered, 1],
    ]);
    const settled = report.mock.calls.at(-1)?.[0];
    expect(settled).toMatchObject({
      treatment: DeadEndFlowTreatment.SessionsListUnavailable,
    });
  });

  it("records a retry that landed on the very same dead end", async () => {
    const { report, getTelemetry } = renderHarness(UNAVAILABLE_LIST);
    report.mockClear();

    await act(async () => {
      await getTelemetry().trackRetry(() => Promise.resolve());
    });

    expect(
      report.mock.calls.map((call) => [call[0].phase, call[0].retryOutcome])
    ).toEqual([
      [DeadEndFlowPhase.RetryAttempted, undefined],
      [DeadEndFlowPhase.RetrySettled, DeadEndFlowRetryOutcome.StillDeadEnd],
    ]);
  });

  it("carries the new failure when a retry turns one dead end into another", async () => {
    const { report, rerenderWith, getTelemetry } =
      renderHarness(UNAVAILABLE_LIST);
    report.mockClear();

    await act(async () => {
      await getTelemetry().trackRetry(async () => {
        rerenderWith(NOT_FOUND_DETAIL);
        await Promise.resolve();
      });
    });

    const settled = report.mock.calls.find(
      (call) => call[0].phase === DeadEndFlowPhase.RetrySettled
    )?.[0];
    expect(settled).toMatchObject({
      treatment: DeadEndFlowTreatment.SessionDetailNotFound,
      state: DeadEndFlowState.TrueZero,
      retryOutcome: DeadEndFlowRetryOutcome.StillDeadEnd,
    });
  });

  it("keeps the settled record's attempt count agreeing with its attempted sibling across a mid-retry cause gap", async () => {
    const { report, rerenderWith, getTelemetry } =
      renderHarness(UNAVAILABLE_LIST);
    report.mockClear();

    let answerRead: () => void = () => undefined;
    const read = new Promise<void>((resolve) => {
      answerRead = resolve;
    });
    let tracked: Promise<void> = Promise.resolve();
    act(() => {
      tracked = getTelemetry().trackRetry(() => read);
    });
    expect(report.mock.calls.map((call) => call[0].phase)).toEqual([
      DeadEndFlowPhase.RetryAttempted,
    ]);
    expect(report.mock.calls[0]?.[0].retryAttempt).toBe(1);

    act(() => rerenderWith(null));
    act(() => rerenderWith(UNAVAILABLE_LIST));
    expect(report).toHaveBeenCalledTimes(1);

    await act(async () => {
      answerRead();
      await tracked;
    });

    const attempted = report.mock.calls.find(
      (call) => call[0].phase === DeadEndFlowPhase.RetryAttempted
    )?.[0];
    const settled = report.mock.calls.find(
      (call) => call[0].phase === DeadEndFlowPhase.RetrySettled
    )?.[0];
    expect(settled?.retryAttempt).toBe(attempted?.retryAttempt);
    expect(settled?.retryAttempt).toBe(1);
    expect(settled?.retryOutcome).toBe(DeadEndFlowRetryOutcome.StillDeadEnd);
  });

  it("does not report a recovery just because the stall detector re-armed", async () => {
    const { report, rerenderWith, getTelemetry } =
      renderHarness(UNAVAILABLE_LIST);
    report.mockClear();

    let answerRead: () => void = () => undefined;
    const read = new Promise<void>((resolve) => {
      answerRead = resolve;
    });
    let tracked: Promise<void> = Promise.resolve();
    act(() => {
      tracked = getTelemetry().trackRetry(() => read);
    });
    act(() => rerenderWith(null));

    await act(async () => {
      answerRead();
      await tracked;
    });

    expect(report.mock.calls.at(-1)?.[0]).toMatchObject({
      phase: DeadEndFlowPhase.RetrySettled,
      retryOutcome: DeadEndFlowRetryOutcome.Recovered,
      treatment: DeadEndFlowTreatment.SessionsListUnavailable,
      retryAttempt: 1,
    });
  });

  it("keeps one outstanding retry's bookkeeping intact when the user presses Retry again", async () => {
    const { report, rerenderWith, getTelemetry } =
      renderHarness(UNAVAILABLE_LIST);
    report.mockClear();

    let answerFirst: () => void = () => undefined;
    const firstRead = new Promise<void>((resolve) => {
      answerFirst = resolve;
    });
    let answerSecond: () => void = () => undefined;
    const secondRead = new Promise<void>((resolve) => {
      answerSecond = resolve;
    });
    const secondAttempt = vi.fn(() => secondRead);

    let firstTracked: Promise<void> = Promise.resolve();
    act(() => {
      firstTracked = getTelemetry().trackRetry(() => firstRead);
    });
    let secondTracked: Promise<void> = Promise.resolve();
    act(() => {
      secondTracked = getTelemetry().trackRetry(secondAttempt);
    });

    expect(secondAttempt).toHaveBeenCalledTimes(1);
    expect(report.mock.calls.map((call) => call[0].phase)).toEqual([
      DeadEndFlowPhase.RetryAttempted,
    ]);
    expect(report.mock.calls[0]?.[0].retryAttempt).toBe(1);

    await act(async () => {
      answerFirst();
      answerSecond();
      await Promise.all([firstTracked, secondTracked]);
    });

    const phases = report.mock.calls.map((call) => call[0].phase);
    expect(phases).toEqual([
      DeadEndFlowPhase.RetryAttempted,
      DeadEndFlowPhase.RetrySettled,
    ]);
    const settled = report.mock.calls.at(-1)?.[0];
    expect(settled?.retryAttempt).toBe(1);
    expect(settled?.retryOutcome).toBe(DeadEndFlowRetryOutcome.StillDeadEnd);

    report.mockClear();
    act(() => rerenderWith(UNAVAILABLE_LIST));
    await act(async () => {
      await getTelemetry().trackRetry(() => Promise.resolve());
    });
    expect(
      report.mock.calls.find(
        (call) => call[0].phase === DeadEndFlowPhase.RetryAttempted
      )?.[0].retryAttempt
    ).toBe(2);
  });

  it("counts retries since the surface last worked, resetting on recovery", async () => {
    const { report, rerenderWith, getTelemetry } =
      renderHarness(UNAVAILABLE_LIST);

    await act(async () => {
      await getTelemetry().trackRetry(() => Promise.resolve());
    });
    await act(async () => {
      await getTelemetry().trackRetry(() => Promise.resolve());
    });
    expect(
      report.mock.calls
        .filter((call) => call[0].phase === DeadEndFlowPhase.RetryAttempted)
        .map((call) => call[0].retryAttempt)
    ).toEqual([1, 2]);

    rerenderWith(null);
    rerenderWith(UNAVAILABLE_LIST);
    report.mockClear();
    await act(async () => {
      await getTelemetry().trackRetry(() => Promise.resolve());
    });

    expect(report.mock.calls[0]?.[0].retryAttempt).toBe(1);
  });

  it("still runs the retry, but counts nothing, when no dead end is on screen", async () => {
    const { report, getTelemetry } = renderHarness(null);
    const attempt = vi.fn(() => Promise.resolve());

    await act(async () => {
      await getTelemetry().trackRetry(attempt);
    });

    expect(attempt).toHaveBeenCalledTimes(1);
    expect(report).not.toHaveBeenCalled();
  });

  it("says nothing about an outcome nobody was on screen for", async () => {
    const { report, getTelemetry, unmount } = renderHarness(UNAVAILABLE_LIST);
    report.mockClear();

    await act(async () => {
      await getTelemetry().trackRetry(async () => {
        unmount();
        await Promise.resolve();
      });
    });

    expect(report.mock.calls.map((call) => call[0].phase)).toEqual([
      DeadEndFlowPhase.RetryAttempted,
    ]);
  });

  it("does not swallow a rejected retry into an unhandled rejection", async () => {
    const { report, getTelemetry } = renderHarness(UNAVAILABLE_LIST);
    report.mockClear();

    await act(async () => {
      await getTelemetry().trackRetry(() => Promise.reject(new Error("boom")));
    });

    expect(report.mock.calls.map((call) => call[0].phase)).toEqual([
      DeadEndFlowPhase.RetryAttempted,
      DeadEndFlowPhase.RetrySettled,
    ]);
  });
});

describe("useDeadEndTelemetry keep-alive page gating", () => {
  it("says nothing about a dead end reached while the page is hidden", () => {
    const { report } = renderHarness(UNAVAILABLE_LIST, false);

    expect(report).not.toHaveBeenCalled();
  });

  it("emits the occurrence the user actually sees when the page comes back", () => {
    const { report, rerenderWith } = renderHarness(UNAVAILABLE_LIST, false);
    expect(report).not.toHaveBeenCalled();

    rerenderWith(UNAVAILABLE_LIST, true);

    expect(report).toHaveBeenCalledTimes(1);
    expect(report.mock.calls[0]?.[0]).toMatchObject({
      treatment: DeadEndFlowTreatment.SessionsListUnavailable,
      phase: DeadEndFlowPhase.Rendered,
      reason: DeadEndFlowReason.FetchFailed,
    });
  });

  it("still emits normally while the page is the visible content", () => {
    const { report, rerenderWith } = renderHarness(null, true);
    expect(report).not.toHaveBeenCalled();

    rerenderWith(UNAVAILABLE_LIST, true);

    expect(report).toHaveBeenCalledTimes(1);
  });

  it("does not withhold a retry outcome from a user who navigated away mid-read", async () => {
    const { report, getTelemetry, rerenderWith } =
      renderHarness(UNAVAILABLE_LIST);
    report.mockClear();

    await act(async () => {
      const settled = getTelemetry().trackRetry(() => Promise.resolve());
      rerenderWith(UNAVAILABLE_LIST, false);
      await settled;
    });

    expect(report.mock.calls.map((call) => call[0].phase)).toEqual([
      DeadEndFlowPhase.RetryAttempted,
      DeadEndFlowPhase.RetrySettled,
    ]);
  });
});

describe("useDeadEndTelemetry app-core mode (ISS-12039)", () => {
  it("marks a dead end rendered in Cloud mode", () => {
    const report = vi.fn<(payload: DeadEndTelemetryPayload) => void>();
    render(
      <DesktopAppCoreModeContext.Provider value={DesktopAppCoreMode.Cloud}>
        <Harness cause={UNAVAILABLE_LIST} report={report} />
      </DesktopAppCoreModeContext.Provider>
    );

    expect(report.mock.calls[0]?.[0]).toMatchObject({
      phase: DeadEndFlowPhase.Rendered,
      readsCloud: true,
    });
  });

  it("leaves a Local-mode dead end unmarked", () => {
    const report = vi.fn<(payload: DeadEndTelemetryPayload) => void>();
    render(
      <DesktopAppCoreModeContext.Provider value={DesktopAppCoreMode.Local}>
        <Harness cause={UNAVAILABLE_LIST} report={report} />
      </DesktopAppCoreModeContext.Provider>
    );

    expect(report.mock.calls[0]?.[0]).not.toHaveProperty("readsCloud");
  });
});
