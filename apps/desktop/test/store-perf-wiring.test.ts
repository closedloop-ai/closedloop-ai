import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, test } from "vitest";
import {
  readStoreSizeSample,
  type StorePerfSampler,
} from "../src/main/database/db-host/store-perf-sampler.js";
import type { MigrationStep } from "../src/main/database/migration/migration-runner.js";
import { openSqliteAgentDatabase } from "../src/main/database/sqlite.js";
import {
  MigrationStepOutcome,
  SqlStatementFamily,
  type StorePerfDiagnostics,
} from "../src/main/telemetry/telemetry-protocol.js";
import { nodeTestTimers } from "./support/node-test-fake-timers.js";
import { waitForCondition } from "./wait-for-condition.js";

const tempDirs: string[] = [];

afterEach(async () => {
  nodeTestTimers.reset();
  await Promise.all(
    tempDirs.splice(0).map((dir) => rm(dir, { force: true, recursive: true }))
  );
});

test("opening the store instruments real reads and reports them with the size gauges", async () => {
  const samples: StorePerfDiagnostics[] = [];
  const db = await openInstrumentedDatabase({
    onStorePerfSample: (sample) => samples.push(sample),
    intervalMs: 5,
  });
  try {
    await db.sessions.count();

    await waitForSample(samples);
    const [sample] = samples;
    assert.ok(sample, "a sample must be produced after real statements ran");
    const select = sample.families.find(
      (row) => row.family === SqlStatementFamily.Select
    );
    assert.ok(
      select && select.count > 0,
      `the read was not observed; families=${JSON.stringify(sample.families)}`
    );
    assert.ok(
      typeof sample.dbSizeBytes === "number" && sample.dbSizeBytes > 0,
      "dbSizeBytes must be read from the store file"
    );
    assert.equal(typeof sample.walSizeBytes, "number");
    assert.deepEqual(sample.bucketBoundsMs.length > 0, true);
  } finally {
    await db.close();
  }
});

test("the sampler the store starts is stopped by close, and its emit is the production sink", async () => {
  const samples: StorePerfDiagnostics[] = [];
  const startedSamplers: StorePerfSampler[] = [];
  nodeTestTimers.enable(["setInterval"]);
  const db = await openInstrumentedDatabase({
    onStorePerfSample: (sample) => samples.push(sample),
    intervalMs: SAMPLER_INTERVAL_MS,
    onStorePerfSamplerStarted: (sampler) => startedSamplers.push(sampler),
  });
  const sampler = startedSamplers[0];
  assert.ok(
    sampler,
    "opening the store must start a sampler; there is nothing to stop otherwise"
  );
  try {
    await db.sessions.count();
    nodeTestTimers.tick(SAMPLER_INTERVAL_MS);
    await sampler.whenSamplesSettled();
    assert.ok(
      samples.length > 0,
      "the sampler's own interval must produce the sample; a store that wired the sink but never started the timer emits nothing"
    );
    assert.ok(
      samples[0].families.some(
        (row) => row.family === SqlStatementFamily.Select
      )
    );
  } finally {
    await db.close();
  }
  const afterClose = samples.length;
  await db.sessions.count().catch(() => undefined);
  nodeTestTimers.tick(SAMPLER_INTERVAL_MS * STOPPED_SAMPLER_PERIODS);
  await sampler.whenSamplesSettled();
  assert.equal(
    samples.length,
    afterClose,
    `close() must stop the sampler; ${STOPPED_SAMPLER_PERIODS} further periods of its own clock emitted a sample, so a tick ran against a torn-down connection`
  );
});

test("every migration executed at boot reports its duration and outcome", async () => {
  const steps: MigrationStep[] = [];
  const db = await openInstrumentedDatabase({
    onMigrationStep: (step) => steps.push(step),
  });
  try {
    assert.ok(
      steps.length > 0,
      "a fresh store applies its whole manifest; zero steps means the sink is unwired"
    );
    for (const step of steps) {
      assert.equal(step.outcome, MigrationStepOutcome.Applied);
      assert.ok(step.name.length > 0);
      assert.ok(Number.isInteger(step.durationMs) && step.durationMs >= 0);
    }
    assert.equal(new Set(steps.map((step) => step.name)).size, steps.length);
  } finally {
    await db.close();
  }
});

test("re-opening the same store reports no migration steps", async () => {
  const dir = await mkdtemp(path.join(tmpdir(), "iss-6339-store-perf-"));
  tempDirs.push(dir);
  const dataDir = path.join(dir, "agent-dashboard.sqlite");
  const first = await openSqliteAgentDatabase({
    dataDir,
    detectBillingMode: () => "metered",
    resolveGitPath: () => "/usr/bin/git",
    onMigrationStep: () => undefined,
    onStorePerfSample: () => undefined,
  });
  await first.close();

  const steps: MigrationStep[] = [];
  const second = await openSqliteAgentDatabase({
    dataDir,
    detectBillingMode: () => "metered",
    resolveGitPath: () => "/usr/bin/git",
    onMigrationStep: (step) => steps.push(step),
    onStorePerfSample: () => undefined,
  });
  try {
    assert.deepEqual(steps, []);
  } finally {
    await second.close();
  }
});

test("transactional and executeRaw statements land in the histogram too", async () => {
  const samples: StorePerfDiagnostics[] = [];
  const db = await openInstrumentedDatabase({
    onStorePerfSample: (sample) => samples.push(sample),
    intervalMs: 5,
  });
  try {
    await db.prisma.write(async (client) => {
      await client.$transaction(async (tx) => {
        await tx.$executeRawUnsafe(
          'INSERT INTO "sessions" ("id", "status") VALUES (?1, ?2)',
          "iss-6339-tx",
          "active"
        );
      });
    });
    await waitForSample(samples);
    const families = new Set(
      samples.flatMap((sample) => sample.families.map((row) => row.family))
    );
    assert.ok(
      families.has(SqlStatementFamily.Insert),
      `the transactional INSERT was not observed; saw ${[...families].join(", ")}`
    );
  } finally {
    await db.close();
  }
});

test("the sampler keeps sampling — one tick is not a cadence", async () => {
  const samples: StorePerfDiagnostics[] = [];
  const db = await openInstrumentedDatabase({
    onStorePerfSample: (sample) => samples.push(sample),
    intervalMs: 5,
  });
  try {
    await waitForCondition(
      async () => {
        if (samples.length >= 3) {
          return true;
        }
        await db.sessions.count();
        return false;
      },
      5000,
      10,
      () => `expected a recurring cadence, saw ${samples.length} sample(s)`
    );
    assert.ok(
      samples.length >= 3,
      `expected a recurring cadence, saw ${samples.length} sample(s)`
    );
  } finally {
    await db.close();
  }
});

test("a size that could not be read is omitted, never reported as zero", async () => {
  const dir = await mkdtemp(path.join(tmpdir(), "iss-6339-store-perf-"));
  tempDirs.push(dir);
  const missing = path.join(dir, "no-such-store.sqlite");

  const sizes = await readStoreSizeSample(missing);

  assert.equal("dbSizeBytes" in sizes, false);
  assert.equal(sizes.walSizeBytes, 0);
});

type InstrumentedOptions = {
  onStorePerfSample?: (sample: StorePerfDiagnostics) => void;
  onMigrationStep?: (step: MigrationStep) => void;
  intervalMs?: number;
  onStorePerfSamplerStarted?: (sampler: StorePerfSampler) => void;
};

function openInstrumentedDatabase(options: InstrumentedOptions) {
  return mkdtemp(path.join(tmpdir(), "iss-6339-store-perf-")).then((dir) => {
    tempDirs.push(dir);
    return openSqliteAgentDatabase({
      dataDir: path.join(dir, "agent-dashboard.sqlite"),
      detectBillingMode: () => "metered",
      resolveGitPath: () => "/usr/bin/git",
      onStorePerfSample: options.onStorePerfSample ?? (() => undefined),
      onMigrationStep: options.onMigrationStep ?? (() => undefined),
      ...(options.intervalMs === undefined
        ? {}
        : { storePerfSampleIntervalMs: options.intervalMs }),
      ...(options.onStorePerfSamplerStarted === undefined
        ? {}
        : { onStorePerfSamplerStarted: options.onStorePerfSamplerStarted }),
    });
  });
}

function waitForSample(samples: readonly unknown[]): Promise<void> {
  return waitForCondition(
    () => samples.length > 0,
    5000,
    5,
    "no store-perf sample arrived within 5000ms"
  );
}

const SAMPLER_INTERVAL_MS = 5;

const STOPPED_SAMPLER_PERIODS = 40;
