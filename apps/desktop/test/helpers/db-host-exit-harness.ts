import { DbHostClient } from "../../src/main/database/db-host/db-host-client.js";
import {
  DbHostRequestKind,
  DbHostResponseKind,
} from "../../src/main/database/db-host/db-host-protocol.js";
import type { DbHostExitDiagnostics } from "../../src/main/telemetry/telemetry-protocol.js";
import type {
  DbHostChildExitListener,
  DbHostChildListenerArgs,
  DbHostChildMessageListener,
} from "../db-host-fake-child-support.js";

const MICROTASK_DRAIN_TURNS = 50;

export type FakeDbHostChild = {
  readonly posted: { kind: string; id?: number; op?: string }[];
  exit: (code: number | null) => void;
  ready: () => void;
  resolveLastInvoke: (value: unknown) => void;
  invokedOps: () => string[];
};

export type DbHostExitHarness = {
  readonly client: DbHostClient;
  readonly children: FakeDbHostChild[];
  currentChild: () => FakeDbHostChild;
  readonly logs: string[];
  runRestartBackoff: () => void;
  armedRestartCount: () => number;
  forkCount: () => number;
  settle: () => Promise<void>;
};

export type DbHostExitHarnessOptions = {
  forkError?: (forkCount: number) => Error | null;
  onRestartExhausted?: (event: DbHostExitDiagnostics) => void;
};

function makeFakeChild(): { child: unknown; api: FakeDbHostChild } {
  const posted: { kind: string; id?: number; op?: string }[] = [];
  let exitListener: DbHostChildExitListener | undefined;
  let messageListener: DbHostChildMessageListener | undefined;
  const child = {
    stderr: null,
    on(...args: DbHostChildListenerArgs): unknown {
      if (args[0] === "exit") {
        exitListener = args[1];
      } else {
        messageListener = args[1];
      }
      return child;
    },
    postMessage(message: { kind: string; id?: number; op?: string }) {
      posted.push(message);
    },
    kill() {},
  };
  return {
    child,
    api: {
      posted,
      exit(code) {
        exitListener?.(code);
      },
      ready() {
        const initId = posted.find(
          (m) => m.kind === DbHostRequestKind.Init
        )?.id;
        messageListener?.({ kind: DbHostResponseKind.Ready, id: initId });
      },
      resolveLastInvoke(value) {
        const invokeId = posted
          .filter((m) => m.kind === DbHostRequestKind.Invoke)
          .at(-1)?.id;
        messageListener?.({
          kind: DbHostResponseKind.Result,
          id: invokeId,
          ok: true,
          value,
        });
      },
      invokedOps() {
        return posted
          .filter((m) => m.kind === DbHostRequestKind.Invoke)
          .map((m) => m.op ?? "");
      },
    },
  };
}

export async function drainMicrotasks(): Promise<void> {
  for (let turn = 0; turn < MICROTASK_DRAIN_TURNS; turn++) {
    await Promise.resolve();
  }
}

export async function startDbHostExitHarness(
  options: DbHostExitHarnessOptions = {}
): Promise<DbHostExitHarness> {
  const children: FakeDbHostChild[] = [];
  const logs: string[] = [];
  const armedTimers: (() => void)[] = [];
  let pendingTimer: (() => void) | null = null;
  let forkCount = 0;

  const setTimeoutFn = ((callback: () => void) => {
    pendingTimer = callback;
    armedTimers.push(callback);
    return armedTimers.length;
  }) as unknown as typeof setTimeout;
  const clearTimeoutFn = (() => {
    pendingTimer = null;
  }) as unknown as typeof clearTimeout;

  const client = new DbHostClient({
    onEmit: () => {},
    onLog: (message) => logs.push(message),
    onRestartExhausted: options.onRestartExhausted,
    setTimeoutFn,
    clearTimeoutFn,
    fork: () => {
      forkCount += 1;
      const forkError = options.forkError?.(forkCount) ?? null;
      if (forkError) {
        throw forkError;
      }
      const { child, api } = makeFakeChild();
      children.push(api);
      return child as ReturnType<
        NonNullable<ConstructorParameters<typeof DbHostClient>[0]["fork"]>
      >;
    },
  });

  const started = client.start({ dataDir: "iss-5808-harness" });
  await drainMicrotasks();
  children[0].ready();
  await started;

  return {
    client,
    children,
    currentChild: () => children.at(-1) as FakeDbHostChild,
    logs,
    runRestartBackoff() {
      const timer = pendingTimer;
      pendingTimer = null;
      timer?.();
    },
    armedRestartCount: () => armedTimers.length,
    forkCount: () => forkCount,
    settle: drainMicrotasks,
  };
}
