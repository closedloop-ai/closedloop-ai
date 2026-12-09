import "../../utility-process/install-node-parent-port.js";
import {
  isStoreOpenTimeoutError,
  STORE_OPEN_TIMEOUT_EXIT_CODE,
} from "../../../shared/transient-db-host-error.js";
import { routeDurableLogsToSink } from "../../logging/durable-log-sink.js";
import { startDbHostProfiling } from "../../profiling/db-host-profiling.js";
import { setTelemetryRelaySink } from "../../telemetry/telemetry-relay-sink.js";
import { runDbHostCloseSequence } from "./db-host-close-sequence.js";
import { createDbHostDurableLogRelay } from "./db-host-durable-log.js";
import {
  type DbHostInvokeDeps,
  dispatchDbHostInvoke,
  PRISMA_SHRINK_MEMORY_OP,
} from "./db-host-invoke-dispatch.js";
import {
  getMemoryPressure,
  type HeapWatchdog,
  installProcessCrashLogging,
  measureOp,
  startHeapWatchdog,
} from "./db-host-memory-watchdog.js";
import { createDbHostOpLanes } from "./db-host-op-lanes.js";
import {
  type DbHostInitOptions,
  type DbHostRequest,
  DbHostRequestKind,
  type DbHostResponse,
  DbHostResponseKind,
  isDbHostRequest,
  serializeDbHostError,
} from "./db-host-protocol.js";
import { createDbHostResultDelivery } from "./db-host-result-delivery.js";
import { createDbHostStoreRelay } from "./db-host-store-relay.js";
import { createDbHostTelemetryRelaySink } from "./db-host-telemetry-relay.js";
import {
  createDbStoreClient,
  type DbStoreClient,
  serializedDbStoreError,
} from "./db-store-client.js";
import { InsightsResultCache, insightsCacheKey } from "./insights-cache.js";
import { createWriteDispatchMirror } from "./write-dispatch-mirror.js";
import { awaitMemoryPressureClearForAdmission } from "./yield-db-host-loop.js";

let storeClient: DbStoreClient | null = null;
let storeOpen = false;
let closing = false;
let heapWatchdog: HeapWatchdog | null = null;

routeDurableLogsToSink(createDbHostDurableLogRelay({ post }));

installProcessCrashLogging(childLog);

setTelemetryRelaySink(createDbHostTelemetryRelaySink({ post, log: childLog }));

const dbHostProfiling = startDbHostProfiling(process.env, childLog);

const insightsCache = new InsightsResultCache();

const writeDispatchMirror = createWriteDispatchMirror();

const opLanes = createDbHostOpLanes({
  admit: () =>
    awaitMemoryPressureClearForAdmission({
      getPressure: () => getMemoryPressure(readCombinedMemoryUsage()),
      log: childLog,
    }),
  onBoundedTiming: dbHostProfiling?.onBoundedTiming,
  onExclusiveSettled: () => {
    storeClient?.execute(PRISMA_SHRINK_MEMORY_OP, []).catch(() => undefined);
  },
});

function post(message: DbHostResponse): void {
  process.parentPort.postMessage(message);
}

const resultDelivery = createDbHostResultDelivery({ post, log: childLog });

function childLog(message: string): void {
  post({ kind: DbHostResponseKind.Log, message });
}

function readCombinedMemoryUsage(): { heapUsed: number; rss: number } {
  const own = process.memoryUsage();
  const store = storeClient?.latestStoreMemory();
  return {
    heapUsed: store ? Math.max(own.heapUsed, store.heapUsed) : own.heapUsed,
    rss: own.rss,
  };
}

function handleCommittedWrite(): void {
  insightsCache.bumpDataEpoch();
}

function handleStoreDeath(reason: string): void {
  if (closing) {
    return;
  }
  childLog(`db-host store thread lost: ${reason}`);
  setImmediate(() =>
    process.exit(
      isStoreOpenTimeoutError(reason) ? STORE_OPEN_TIMEOUT_EXIT_CODE : 1
    )
  );
}

function invokeDeps(
  deliver: (value: unknown) => Promise<void>
): DbHostInvokeDeps {
  return {
    lanes: opLanes,
    isOpen: () => storeOpen && storeClient !== null,
    runOnStore: (op: string, args: unknown[], cancellationToken?: string) => {
      const client = storeClient;
      if (!client) {
        return Promise.reject(new Error("db-host not initialized"));
      }
      return client.execute(op, args, cancellationToken);
    },
    probeUndispatchedWrite: (token) => writeDispatchMirror.probe(token),
    getInsights: (args, compute) =>
      insightsCache.get(insightsCacheKey(args), compute),
    deliver,
  };
}

async function handleInvoke(
  op: string,
  args: unknown[],
  deliver: (value: unknown) => Promise<void>,
  options?: { background?: boolean; cancellationToken?: string }
): Promise<void> {
  const run = () =>
    dispatchDbHostInvoke(op, args, invokeDeps(deliver), options);
  await measureOp(op, childLog, run, {
    ...dbHostProfiling?.measureOpOptions,
    readMemoryUsage: readCombinedMemoryUsage,
  });
}

async function openStore(options: DbHostInitOptions): Promise<void> {
  await storeClient?.terminate();
  storeOpen = false;
  writeDispatchMirror.reset();
  const client = createDbStoreClient(
    createDbHostStoreRelay({
      post,
      onCommittedWrite: handleCommittedWrite,
      onWriteTask: (token, phase, taskSeq) =>
        writeDispatchMirror.observe(token, phase, taskSeq),
      onDeath: handleStoreDeath,
    })
  );
  storeClient = client;
  await client.open(options);
  storeOpen = true;
}

async function handleMessage(request: DbHostRequest): Promise<void> {
  switch (request.kind) {
    case DbHostRequestKind.Init: {
      try {
        await openStore(request.options);
        heapWatchdog?.stop();
        heapWatchdog = startHeapWatchdog({
          log: childLog,
          snapshotDir: request.options.dataDir,
          readMemoryUsage: readCombinedMemoryUsage,
          onPressureChange: (level) =>
            post({ kind: DbHostResponseKind.MemoryPressure, level }),
        });
        post({ kind: DbHostResponseKind.Ready, id: request.id });
      } catch (error) {
        if (isStoreOpenTimeoutError(error)) {
          return;
        }
        post({
          kind: DbHostResponseKind.Ready,
          id: request.id,
          error: serializedDbStoreError(error) ?? serializeDbHostError(error),
        });
      }
      return;
    }
    case DbHostRequestKind.Invoke: {
      try {
        await handleInvoke(
          request.op,
          request.args,
          (value) => resultDelivery.deliver(request.id, value),
          {
            background: request.background === true,
            ...(request.cancellationToken === undefined
              ? {}
              : { cancellationToken: request.cancellationToken }),
          }
        );
      } catch (error) {
        post({
          kind: DbHostResponseKind.Result,
          id: request.id,
          ok: false,
          error: serializedDbStoreError(error) ?? serializeDbHostError(error),
        });
      }
      return;
    }
    case DbHostRequestKind.ResultPagePull: {
      resultDelivery.pull(request.id, request.offset);
      return;
    }
    case DbHostRequestKind.CancelRead: {
      storeClient?.cancelRead(request.token);
      return;
    }
    case DbHostRequestKind.SetUserIdentity: {
      storeClient?.setIdentity(request.identity);
      return;
    }
    case DbHostRequestKind.Close: {
      closing = true;
      heapWatchdog?.stop();
      heapWatchdog = null;
      await runDbHostCloseSequence({
        stopProfiling: () => dbHostProfiling?.stop() ?? Promise.resolve(),
        closeDatabase: () => storeClient?.close() ?? Promise.resolve(),
      });
      await storeClient?.terminate();
      storeClient = null;
      storeOpen = false;
      post({ kind: DbHostResponseKind.Result, id: request.id, ok: true });
      process.exit(0);
      return;
    }
    default:
      return;
  }
}

process.parentPort.on("message", (messageEvent) => {
  const data: unknown = messageEvent.data;
  if (!isDbHostRequest(data)) {
    return;
  }
  handleMessage(data).catch((error: unknown) => {
    post({
      kind: DbHostResponseKind.Log,
      message: serializeDbHostError(error).message,
    });
  });
});
