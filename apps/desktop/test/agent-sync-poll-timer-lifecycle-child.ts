import { AgentComponentInvocationSyncService } from "../src/main/agent-sync/agent-component-invocation-sync-service.js";
import { AgentSessionSyncService } from "../src/main/agent-sync/agent-session-sync-service.js";

type Counters = { armed: number; unrefed: number };

const counters: Counters = { armed: 0, unrefed: 0 };

function countHandle(handle: NodeJS.Timeout): NodeJS.Timeout {
  counters.armed += 1;
  const realUnref = handle.unref.bind(handle);
  handle.unref = () => {
    counters.unrefed += 1;
    return realUnref();
  };
  return handle;
}

function installTimerProbe(): void {
  const realSetInterval = globalThis.setInterval;
  const realSetTimeout = globalThis.setTimeout;
  const probedSetInterval = <TArgs extends unknown[]>(
    fn: (...args: TArgs) => void,
    ms?: number,
    ...args: TArgs
  ) => countHandle(realSetInterval(fn, ms, ...args));
  const probedSetTimeout = <TArgs extends unknown[]>(
    fn: (...args: TArgs) => void,
    ms?: number,
    ...args: TArgs
  ) => countHandle(realSetTimeout(fn, ms, ...args));
  globalThis.setInterval = Object.assign(probedSetInterval, realSetInterval);
  globalThis.setTimeout = Object.assign(probedSetTimeout, realSetTimeout);
}

function startSessionLane(): void {
  new AgentSessionSyncService({
    isHttpReady: () => true,
    getSource: () => null,
    sendBatch: () => Promise.resolve({ accepted: true as const }),
  }).start();
}

function startInvocationLane(): void {
  new AgentComponentInvocationSyncService({
    isReady: () => true,
    getSource: () => null,
    getComputeTargetId: () => null,
    sendPart: () =>
      Promise.resolve({ kind: "retry" as const, error: "unused" }),
  }).start();
}

const lane = process.argv.at(-1);
installTimerProbe();
if (lane === "session") {
  startSessionLane();
} else if (lane === "invocation") {
  startInvocationLane();
} else {
  process.stderr.write(`unknown lane: ${String(lane)}\n`);
  process.exit(2);
}

await new Promise<void>((resolve) => {
  setImmediate(resolve);
});

process.stdout.write(
  `${JSON.stringify({ armed: counters.armed, unrefed: counters.unrefed })}\n`
);
