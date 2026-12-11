import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { test } from "vitest";
import {
  E2E_PARSE_QUARANTINE_ENABLED_VALUE,
  E2E_POISON_WORKER_CAPABILITY_ENV,
} from "../src/main/collectors/engine/e2e-parse-quarantine-seam.js";
import { createUtilityProcessHistoricalParseRunner } from "../src/main/collectors/engine/utility-process-historical-parse-runner.js";
import { Harness } from "../src/main/collectors/types.js";

type ForkOptions = { env?: NodeJS.ProcessEnv };

type CapturedForkEnv = {
  env: NodeJS.ProcessEnv | undefined;
  hasEnvKey: boolean;
};

class FakeUtilityProcess extends EventEmitter {
  readonly stderr = new EventEmitter();
  postMessage(): void {}
  kill(): void {
    this.emit("exit", 0);
  }
}

async function captureForkEnv(
  enablePoisonWorkerCapability: boolean,
  inheritedEnv: NodeJS.ProcessEnv
): Promise<CapturedForkEnv> {
  const originalInherited = process.env[E2E_POISON_WORKER_CAPABILITY_ENV];
  if (inheritedEnv[E2E_POISON_WORKER_CAPABILITY_ENV] === undefined) {
    Reflect.deleteProperty(process.env, E2E_POISON_WORKER_CAPABILITY_ENV);
  } else {
    process.env[E2E_POISON_WORKER_CAPABILITY_ENV] =
      inheritedEnv[E2E_POISON_WORKER_CAPABILITY_ENV];
  }
  const captured: CapturedForkEnv = { env: undefined, hasEnvKey: false };
  try {
    const runner = createUtilityProcessHistoricalParseRunner({
      enablePoisonWorkerCapability,
      forkWorker: (_module, _args, options: ForkOptions) => {
        captured.env = options.env;
        captured.hasEnvKey = "env" in options;
        return new FakeUtilityProcess();
      },
    });
    const pending = runner.parseSource(Harness.Claude, "/tmp/source.jsonl");
    pending.catch(() => undefined);
    await Promise.resolve();
    await Promise.resolve();
    runner.stop();
    await pending.catch(() => undefined);
  } finally {
    if (originalInherited === undefined) {
      Reflect.deleteProperty(process.env, E2E_POISON_WORKER_CAPABILITY_ENV);
    } else {
      process.env[E2E_POISON_WORKER_CAPABILITY_ENV] = originalInherited;
    }
  }
  return captured;
}

test("ISS-4573: armed runner forks the worker WITH the explicit poison capability", async () => {
  const { env, hasEnvKey } = await captureForkEnv(true, {});
  assert.ok(hasEnvKey, "the fork options carry an explicit env key when armed");
  assert.ok(env, "an explicit worker env was passed when armed");
  assert.equal(
    env?.[E2E_POISON_WORKER_CAPABILITY_ENV],
    E2E_PARSE_QUARANTINE_ENABLED_VALUE
  );
});

test("ISS-4573: disarmed runner OMITS the env fork option when nothing to strip", async () => {
  const { env, hasEnvKey } = await captureForkEnv(false, {});
  assert.equal(hasEnvKey, false, "the env fork option key is omitted");
  assert.equal(env, undefined);
});

test("ISS-4573: disarmed runner STRIPS an inherited worker-capability value", async () => {
  const { env, hasEnvKey } = await captureForkEnv(false, {
    [E2E_POISON_WORKER_CAPABILITY_ENV]: E2E_PARSE_QUARANTINE_ENABLED_VALUE,
  });
  assert.ok(
    hasEnvKey,
    "a stripped env key is passed when disarmed but inherited"
  );
  assert.ok(
    env,
    "an explicit stripped env was passed when disarmed but inherited"
  );
  assert.equal(env?.[E2E_POISON_WORKER_CAPABILITY_ENV], undefined);
});
