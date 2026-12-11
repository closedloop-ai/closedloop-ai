import assert from "node:assert/strict";
import { test } from "vitest";
import type { AdminKeyStoreLike } from "../src/main/cost/cost-reconciliation-service.js";
import { CostReconciliationService } from "../src/main/cost/cost-reconciliation-service.js";
import type { MeteredUsageRow } from "../src/main/cost/reconciliation-worker.js";
import { DbHostExitError } from "../src/shared/db-host-exit-error.js";

const DROPPED_RE = /dropped by a db-host lifecycle event/;
const REAL_BUG_MESSAGE = "column agent_packs.nope does not exist";

function dbHostBounce(): DbHostExitError {
  return new DbHostExitError(1, true, "db-host exited (code: 1)");
}

async function settle(): Promise<void> {
  for (let turn = 0; turn < 50; turn++) {
    await Promise.resolve();
  }
}

async function withEscapedRejections(
  run: () => Promise<void>
): Promise<unknown[]> {
  const escaped: unknown[] = [];
  const capture = (reason: unknown): void => {
    escaped.push(reason);
  };
  const priorHandlers = process.listeners("unhandledRejection");
  process.removeAllListeners("unhandledRejection");
  process.on("unhandledRejection", capture);
  try {
    await run();
    await settle();
    await new Promise((resolve) => setTimeout(resolve, 0));
  } finally {
    process.removeListener("unhandledRejection", capture);
    for (const handler of priorHandlers) {
      process.on(
        "unhandledRejection",
        handler as (reason: unknown, promise: Promise<unknown>) => void
      );
    }
  }
  return escaped;
}

function keyStoreWithKey(vendor: string): AdminKeyStoreLike {
  return {
    getKey: () => "sk-ant-admin-test",
    getStatus: () => ({ vendor, hasKey: true }) as never,
    setKey: () => undefined,
    clearKey: () => undefined,
  };
}

function keyStoreWithoutKey(vendor: string): AdminKeyStoreLike {
  return {
    getKey: () => null,
    getStatus: () => ({ vendor, hasKey: false }) as never,
    setKey: () => undefined,
    clearKey: () => undefined,
  };
}

function makeScheduledService(
  loadUsageRows: () => Promise<MeteredUsageRow[]>,
  logs: string[]
): { service: CostReconciliationService; fire: () => boolean } {
  let intervalHandler: (() => void) | null = null;
  const service = new CostReconciliationService({
    anthropicKeyStore: keyStoreWithKey("anthropic"),
    openaiKeyStore: keyStoreWithoutKey("openai"),
    store: { upsert: () => 0, list: () => [] },
    loadUsageRows,
    log: (message) => logs.push(message),
    setTimeout: () => 1 as never,
    clearTimeout: () => undefined,
    setInterval: (handler) => {
      intervalHandler = handler;
      return 2 as never;
    },
    clearInterval: () => undefined,
  });
  return {
    service,
    fire: (): boolean => {
      if (!intervalHandler) {
        return false;
      }
      (intervalHandler as unknown as () => void)();
      return true;
    },
  };
}

test("a db-host bounce under the scheduled cost pass never escapes to the process handler", async () => {
  const logs: string[] = [];
  const scheduled = makeScheduledService(
    () => Promise.reject(dbHostBounce()),
    logs
  );

  let fired = false;
  const escaped = await withEscapedRejections(async () => {
    scheduled.service.start();
    fired = scheduled.fire();
    await settle();
  });

  assert.equal(fired, true, "the scheduled cadence armed an interval");
  assert.deepEqual(
    escaped,
    [],
    "the nightly pass must not take the app down when the store bounces under it"
  );
  assert.ok(
    logs.some((line) => DROPPED_RE.test(line)),
    `the guard reported the dropped pass; saw: ${logs.join(" | ")}`
  );
});

test("a NON-lifecycle failure in the scheduled cost pass is still raised, not swallowed", async () => {
  const logs: string[] = [];
  const scheduled = makeScheduledService(
    () => Promise.reject(new Error(REAL_BUG_MESSAGE)),
    logs
  );

  let fired = false;
  const escaped = await withEscapedRejections(async () => {
    scheduled.service.start();
    fired = scheduled.fire();
    await settle();
  });

  assert.equal(fired, true, "the scheduled cadence armed an interval");
  assert.equal(escaped.length, 1, "the real failure still reached the handler");
  assert.match(String(escaped[0]), new RegExp(REAL_BUG_MESSAGE));
  assert.ok(
    !logs.some((line) => DROPPED_RE.test(line)),
    "a real bug must not be reported as a dropped best-effort write"
  );
});
