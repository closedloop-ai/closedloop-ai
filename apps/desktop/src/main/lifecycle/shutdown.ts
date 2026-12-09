export type ShutdownDeps = {
  updateCheckTimer: NodeJS.Timeout | null;
  clearUpdateCheckTimer: () => void;
  observability: { shutdown: () => Promise<void> };
  cloudRegistration: { stop: () => void };
  agentMonitor: { stop: () => Promise<void> | void };
  server: { stop: () => Promise<void> };
  desktopWindow: { dispose: () => void };
  tray: { dispose: () => void };
  log?: (message: string) => void;
  reportFailure?: (failure: ShutdownFailure) => void;
  priorIncompletePhases?: readonly string[];
};

export type ShutdownResult = "clean" | "timed_out" | "failed";

export type ShutdownFailure = {
  result: Extract<ShutdownResult, "timed_out" | "failed">;
  phase: string;
  elapsedMs: number;
  error?: string;
};

const DEFAULT_PHASE_TIMEOUT_MS = 3000;

const PhaseCriticality = {
  Optional: "optional",
  Required: "required",
} as const;
type PhaseCriticality =
  (typeof PhaseCriticality)[keyof typeof PhaseCriticality];

export async function runShutdownSequence(
  deps: ShutdownDeps,
  options?: {
    timeoutMs?: number;
    phaseTimeoutMs?: number;
    setTimeoutFn?: typeof setTimeout;
  }
): Promise<ShutdownResult> {
  const timeoutMs = options?.timeoutMs ?? 5000;
  const phaseTimeoutMs = options?.phaseTimeoutMs ?? DEFAULT_PHASE_TIMEOUT_MS;
  const setTimeoutFn = options?.setTimeoutFn ?? setTimeout;

  let timer: ReturnType<typeof setTimeout> | null = null;
  let currentPhase = "not_started";
  let requiredTimeoutPhase: string | null =
    deps.priorIncompletePhases?.[0] ?? null;
  const startedAt = Date.now();
  const log = deps.log ?? (() => {});

  const runWithPhaseTimeout = async (
    name: string,
    work: () => Promise<void> | void
  ): Promise<boolean> => {
    let phaseTimer: ReturnType<typeof setTimeout> | null = null;
    const timedOut = new Promise<"phase_timed_out">((resolve) => {
      phaseTimer = setTimeoutFn(
        () => resolve("phase_timed_out"),
        phaseTimeoutMs
      );
      unrefTimer(phaseTimer);
    });
    const settled = Promise.resolve()
      .then(() => work())
      .then(() => "phase_done" as const);
    try {
      const outcome = await Promise.race([settled, timedOut]);
      if (outcome === "phase_timed_out") {
        log(
          `shutdown phase timed out after ${phaseTimeoutMs}ms: ${name} — proceeding to exit`
        );
        return true;
      }
      return false;
    } finally {
      if (phaseTimer != null) {
        clearTimeout(phaseTimer);
      }
    }
  };

  const runPhase = async (
    name: string,
    criticality: PhaseCriticality,
    work: () => Promise<void> | void
  ) => {
    currentPhase = name;
    log(`shutdown phase start: ${name}`);
    const didTimeOut = await runWithPhaseTimeout(name, work);
    if (
      didTimeOut &&
      criticality === PhaseCriticality.Required &&
      requiredTimeoutPhase == null
    ) {
      requiredTimeoutPhase = name;
    }
    log(`shutdown phase end: ${name}`);
  };
  const reportFailure = (failure: ShutdownFailure) => {
    try {
      deps.reportFailure?.(failure);
    } catch {}
  };

  const cleanup = async (): Promise<"clean" | "timed_out"> => {
    log("shutdown sequence start");
    const priorIncomplete = deps.priorIncompletePhases ?? [];
    if (priorIncomplete.length > 0) {
      log(
        `shutdown pre-sequence steps did not drain: ${priorIncomplete.join(", ")}`
      );
    }
    await runPhase("clear-update-check-timer", PhaseCriticality.Required, () =>
      deps.clearUpdateCheckTimer()
    );
    await runPhase("observability.shutdown", PhaseCriticality.Optional, () =>
      deps.observability.shutdown().catch(() => {})
    );
    await runPhase("cloudRegistration.stop", PhaseCriticality.Required, () =>
      deps.cloudRegistration.stop()
    );
    await runPhase("agentMonitor.stop", PhaseCriticality.Required, () =>
      deps.agentMonitor.stop()
    );
    await runPhase("server.stop", PhaseCriticality.Required, () =>
      deps.server.stop()
    );
    await runPhase("desktopWindow.dispose", PhaseCriticality.Required, () =>
      deps.desktopWindow.dispose()
    );
    await runPhase("tray.dispose", PhaseCriticality.Required, () =>
      deps.tray.dispose()
    );
    if (requiredTimeoutPhase != null) {
      return "timed_out";
    }
    log("shutdown sequence end: clean");
    return "clean";
  };

  const timeout = new Promise<"timed_out">((resolve) => {
    timer = setTimeoutFn(() => resolve("timed_out"), timeoutMs);
    unrefTimer(timer);
  });

  try {
    const result = await Promise.race([cleanup(), timeout]);
    if (result === "timed_out") {
      const failure: ShutdownFailure = {
        result,
        phase: requiredTimeoutPhase ?? currentPhase,
        elapsedMs: Date.now() - startedAt,
      };
      log(
        `shutdown sequence end: timed_out phase=${failure.phase} elapsedMs=${failure.elapsedMs}`
      );
      reportFailure(failure);
    }
    return result;
  } catch (error) {
    const failure: ShutdownFailure = {
      result: "failed",
      phase: currentPhase,
      elapsedMs: Date.now() - startedAt,
      error: error instanceof Error ? error.message : String(error),
    };
    log(
      `shutdown sequence end: failed phase=${failure.phase} elapsedMs=${failure.elapsedMs} error=${failure.error}`
    );
    reportFailure(failure);
    return "failed";
  } finally {
    if (timer != null) {
      clearTimeout(timer);
    }
  }
}

function unrefTimer(timer: ReturnType<typeof setTimeout>): void {
  const maybeUnref = (timer as { unref?: () => void }).unref;
  if (typeof maybeUnref === "function") {
    maybeUnref.call(timer);
  }
}
