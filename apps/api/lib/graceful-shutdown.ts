import { AsyncLocalStorage } from "node:async_hooks";
import type { IncomingMessage, Server, ServerResponse } from "node:http";
import { log } from "@repo/observability/log";
import {
  DEFAULT_LOG_FLUSH_DEADLINE_MS,
  flushLogsWithDeadline,
  waitForDeadline,
} from "@repo/observability/shutdown";

export const API_SHUTDOWN_UNFINISHED_WORK_EVENT =
  "api.shutdown_unfinished_work";
export const API_SHUTDOWN_DRAINED_EVENT = "api.shutdown_drained";

const ECS_DEFAULT_STOP_TIMEOUT_MS = 30_000;

export const SHUTDOWN_DRAIN_DEADLINE_MS =
  ECS_DEFAULT_STOP_TIMEOUT_MS - DEFAULT_LOG_FLUSH_DEADLINE_MS;

type StartedApiServer = {
  readonly server: Server;
  readonly app: { close(): Promise<void> };
};

type PendingWork = {
  readonly label: string;
  readonly startedAt: number;
  readonly promise: Promise<unknown>;
};

const pendingWork = new Set<PendingWork>();
const requestLabel = new AsyncLocalStorage<string>();
const VERCEL_REQUEST_CONTEXT = Symbol.for("@vercel/request-context");
let drainingServer: Server | undefined;

export function installWaitUntilTracking(): void {
  if (Reflect.has(globalThis, VERCEL_REQUEST_CONTEXT)) {
    return;
  }
  const context = {
    waitUntil: (promise: Promise<unknown>) =>
      trackPendingWork(
        promise,
        `waitUntil from ${requestLabel.getStore() ?? "outside a request"}`
      ),
  };
  Reflect.set(globalThis, VERCEL_REQUEST_CONTEXT, { get: () => context });
}

export function trackRequest(
  request: IncomingMessage,
  response: ServerResponse,
  handle: () => Promise<void>
): void {
  const label = `${request.method} ${request.url?.split("?")[0]}`;
  response.once("close", () => drainingServer?.closeIdleConnections());
  trackPendingWork(requestLabel.run(label, handle), label);
}

export function exitAfterDrainOnSigterm(
  started: Promise<StartedApiServer>
): void {
  process.once("SIGTERM", () => {
    started
      .then(
        (handle) => shutdownApiServer(handle),
        () => undefined
      )
      .finally(() => process.exit(0));
  });
}

export async function shutdownApiServer(
  { server, app }: StartedApiServer,
  drainDeadlineMs = SHUTDOWN_DRAIN_DEADLINE_MS
): Promise<void> {
  const startedAt = Date.now();
  drainingServer = server;
  const serverClosed = new Promise<void>((resolve) => {
    server.close(() => resolve());
  });
  trackPendingWork(serverClosed, "server.close");
  trackPendingWork(
    serverClosed.then(() => app.close()),
    "Next app.close (after() work)"
  );
  const deadlineAt = startedAt + drainDeadlineMs;
  while (pendingWork.size > 0 && Date.now() < deadlineAt) {
    await Promise.race([
      Promise.allSettled([...pendingWork].map((work) => work.promise)),
      waitForDeadline(deadlineAt - Date.now()),
    ]);
  }
  const now = Date.now();
  for (const work of pendingWork) {
    log.error("API shutdown left work unfinished", {
      event: API_SHUTDOWN_UNFINISHED_WORK_EVENT,
      label: work.label,
      runningMs: now - work.startedAt,
      drainDeadlineMs,
    });
  }
  log.info("API shutdown drained", {
    event: API_SHUTDOWN_DRAINED_EVENT,
    drainMs: now - startedAt,
    unfinishedCount: pendingWork.size,
  });
  await flushLogsWithDeadline();
}

function trackPendingWork(promise: Promise<unknown>, label: string): void {
  const work = { label, startedAt: Date.now(), promise };
  pendingWork.add(work);
  promise.finally(() => pendingWork.delete(work));
}
