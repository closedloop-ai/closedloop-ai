import path from "node:path";
import { fileURLToPath } from "node:url";
import type { ElectronApplication } from "@playwright/test";
import type { ListQueryExpression } from "@repo/api/src/types/list-query-expression.ts";

const __dirname = path.dirname(fileURLToPath(import.meta.url));

const GATE_KEY = "__clE2eSessionsPageDataGate";

type SessionsPageDataGate = {
  dispatched: number;
  settled: number;
  filters: unknown[];
  nonFiniteRowName?: string;
  arm: () => number;
  hold: () => number;
  release: () => number;
  resume: () => number;
};

export function enableSessionsPageDataNonFiniteRow(
  app: ElectronApplication,
  rowName: string
): Promise<void> {
  return app.evaluate(
    (_electron, request) => {
      const gate: SessionsPageDataGate | undefined = Reflect.get(
        globalThis,
        request.key
      );
      if (!gate) {
        throw new Error(
          "the Sessions pageData gate preload was never installed"
        );
      }
      gate.nonFiniteRowName = request.rowName;
    },
    { key: GATE_KEY, rowName }
  );
}

export const MAX_TRANSIENT_RECOVERY_ATTEMPTS = 2;

const LONGEST_RECOVERY_BACKOFF_MS = 2000;

const QUIESCENT_MS = LONGEST_RECOVERY_BACKOFF_MS + 2500;

const SAMPLE_INTERVAL_MS = 250;
const ATTEMPT_WAIT_TIMEOUT_MS = 60_000;

export function sessionsPageDataGateLaunchArgs(enabled: boolean): string[] {
  return enabled
    ? ["-r", path.join(__dirname, "sessions-page-data-gate-preload.cjs")]
    : [];
}

export function sessionsPageDataGateEnv(
  enabled: boolean
): Record<string, string> {
  return enabled ? { CL_E2E_SESSIONS_PAGE_DATA_GATE: "1" } : {};
}

type GateOperation =
  | "arm"
  | "dispatched"
  | "hold"
  | "release"
  | "resume"
  | "settled";

function callGate(
  app: ElectronApplication,
  operation: GateOperation
): Promise<number> {
  return app.evaluate(
    (_electron, request) => {
      const gate: SessionsPageDataGate | undefined = Reflect.get(
        globalThis,
        request.key
      );
      if (!gate) {
        throw new Error(
          "the Sessions pageData gate preload was never installed"
        );
      }
      if (request.operation === "arm") {
        return gate.arm();
      }
      if (request.operation === "hold") {
        return gate.hold();
      }
      if (request.operation === "release") {
        return gate.release();
      }
      if (request.operation === "resume") {
        return gate.resume();
      }
      return request.operation === "settled" ? gate.settled : gate.dispatched;
    },
    { key: GATE_KEY, operation }
  );
}

export function armSessionsUsageFailure(
  app: ElectronApplication
): Promise<number> {
  return callGate(app, "arm");
}

export function readGateSettledCount(
  app: ElectronApplication
): Promise<number> {
  return callGate(app, "settled");
}

export function readGateDispatchCount(
  app: ElectronApplication
): Promise<number> {
  return callGate(app, "dispatched");
}

export function releaseHeldPageDataReads(
  app: ElectronApplication
): Promise<number> {
  return callGate(app, "release");
}

export async function waitForHeldRecoveryAttempt(
  app: ElectronApplication,
  after: number
): Promise<number> {
  const deadline = Date.now() + ATTEMPT_WAIT_TIMEOUT_MS;
  let observed = -1;
  let unchangedSince = Date.now();
  while (Date.now() < deadline) {
    const dispatched = await readGateDispatchCount(app);
    if (dispatched === observed) {
      if (dispatched > after && Date.now() - unchangedSince >= QUIESCENT_MS) {
        return dispatched;
      }
    } else {
      observed = dispatched;
      unchangedSince = Date.now();
    }
    await new Promise((resolve) => {
      setTimeout(resolve, SAMPLE_INTERVAL_MS);
    });
  }
  throw new Error(
    `the usage recovery never dispatched an attempt past #${after} (gate saw ${observed})`
  );
}

export function holdPageDataReads(app: ElectronApplication): Promise<number> {
  return callGate(app, "hold");
}

export function readPageDataFilters(
  app: ElectronApplication
): Promise<SessionsPageDataRequest[]> {
  return readRecordedRequests(app, "pageData");
}

export function readListPageFilters(
  app: ElectronApplication
): Promise<SessionsPageDataRequest[]> {
  return readRecordedRequests(app, "listPage");
}

function readRecordedRequests(
  app: ElectronApplication,
  channel: "listPage" | "pageData"
): Promise<SessionsPageDataRequest[]> {
  return app
    .evaluate(
      (_electron, request) => {
        const gate:
          | { filters?: unknown[]; listPage?: { filters?: unknown[] } }
          | undefined = Reflect.get(globalThis, request.key);
        if (!gate) {
          throw new Error(
            "the Sessions pageData gate preload was never installed"
          );
        }
        const recorded =
          request.channel === "listPage"
            ? gate.listPage?.filters
            : gate.filters;
        return (recorded ?? []).map((entry) =>
          entry && typeof entry === "object"
            ? (entry as SessionsPageDataRequest)
            : {}
        );
      },
      { channel, key: GATE_KEY }
    )
    .then((filters) => filters.map(withLegacySort));
}

export type SessionsPageDataRequest = {
  limit?: number;
  offset?: number;
  sortBy?: string;
  sortDir?: string;
  listQuery?: ListQueryExpression;
};

function withLegacySort(
  request: SessionsPageDataRequest
): SessionsPageDataRequest {
  const rule = request.listQuery?.sorts?.[0];
  if (request.sortBy !== undefined || rule === undefined) {
    return request;
  }
  return { ...request, sortBy: rule.field, sortDir: rule.direction };
}

export function resumePageDataReads(app: ElectronApplication): Promise<number> {
  return callGate(app, "resume");
}
