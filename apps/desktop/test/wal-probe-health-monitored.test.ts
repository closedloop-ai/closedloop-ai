import assert from "node:assert/strict";
import { test } from "vitest";
import { WAL_TRUNCATE_INTERVAL_MS } from "../src/main/database/connection-pragmas.js";
import {
  createStoreIntegrityProbe,
  type StoreIntegrityReader,
} from "../src/main/database/database-integrity/store-integrity-probe.js";
import type {
  CreateDesktopPrismaOptions,
  WalProbeHealth,
} from "../src/main/database/prisma-client.js";
import {
  type StoreIntegrityDiagnostics,
  WalProbeAnomalyReason,
} from "../src/main/telemetry/telemetry-protocol.js";
import { openTestPrisma } from "./prisma-test-utils.js";

const noopWrite = () => Promise.resolve();

async function probeOnce(
  probeWalFrames: CreateDesktopPrismaOptions["probeWalFrames"]
): Promise<{ health: WalProbeHealth; truncates: number }> {
  let settle: (() => void) | null = null;
  let truncates = 0;
  const opened = await openTestPrisma(undefined, {
    now: () => WAL_TRUNCATE_INTERVAL_MS,
    probeWalFrames,
    onWalTruncate: () => {
      truncates += 1;
    },
    onWalMaintenanceSettled: () => {
      const resolve = settle;
      settle = null;
      resolve?.();
    },
  });
  try {
    const settled = new Promise<void>((resolve) => {
      settle = resolve;
    });
    await opened.prisma.write(noopWrite);
    await settled;
    return { health: opened.prisma.readWalProbeHealth(), truncates };
  } finally {
    await opened.close();
  }
}

function walHealthReader(
  readWalProbeHealth?: () => Promise<WalProbeHealth>
): StoreIntegrityReader {
  return {
    runStoreIntegrityCheck: () =>
      Promise.resolve({ quickRows: [{ quick_check: "ok" }], indexRows: [] }),
    ...(readWalProbeHealth ? { readWalProbeHealth } : {}),
  };
}

function runWithHealth(
  health: WalProbeHealth,
  log?: (message: string) => void
): Promise<StoreIntegrityDiagnostics> {
  return createStoreIntegrityProbe(
    walHealthReader(() => Promise.resolve(health)),
    { emit: () => undefined, ...(log ? { log } : {}) }
  ).runOnce();
}

test("a malformed depth row is TALLIED at the boundary, and the graceful fallback is unchanged", async () => {
  const { health, truncates } = await probeOnce(() => Number.NaN);

  assert.equal(health.measurable, true);
  assert.equal(health.probes, 1);
  assert.equal(health.anomalies, 1);
  assert.equal(health.lastAnomalyReason, WalProbeAnomalyReason.MalformedRow);
  assert.equal(truncates, 1);
});

test("a THROWING depth probe is tallied with its own distinct reason", async () => {
  const { health, truncates } = await probeOnce(() => {
    throw new Error("stat exploded");
  });

  assert.equal(health.anomalies, 1);
  assert.equal(health.lastAnomalyReason, WalProbeAnomalyReason.ProbeThrew);
  assert.equal(truncates, 1);
});

test("a HEALTHY depth read tallies an attempt and NO anomaly", async () => {
  const { health } = await probeOnce(() => 0);

  assert.equal(health.probes, 1);
  assert.equal(health.anomalies, 0);
  assert.equal(health.lastAnomalyReason, null);
});

test("a tallied anomaly is PUBLISHED to the monitored sink as a bounded issue", async () => {
  const emitted: StoreIntegrityDiagnostics[] = [];
  let published: (() => void) | null = null;
  const firstEmit = new Promise<void>((resolve) => {
    published = resolve;
  });
  const probe = createStoreIntegrityProbe(
    walHealthReader(() =>
      Promise.resolve({
        measurable: true,
        probes: 12,
        anomalies: 4,
        lastAnomalyReason: WalProbeAnomalyReason.MalformedRow,
      })
    ),
    {
      emit: (diagnostics) => {
        emitted.push(diagnostics);
        const resolve = published;
        published = null;
        resolve?.();
      },
      initialDelayMs: 0,
      intervalMs: 60_000,
    }
  );

  probe.start();
  try {
    await firstEmit;
  } finally {
    probe.stop();
  }

  assert.equal(emitted.length, 1);
  const diagnostics = emitted[0];
  assert.ok(diagnostics.checksRun.includes("wal_frame_probe"));
  assert.equal(diagnostics.healthy, false);
  const walIssues = diagnostics.issues.filter(
    (issue) => issue.check === "wal_frame_probe"
  );
  assert.equal(walIssues.length, 1);
  assert.equal(walIssues[0]?.category, "wal_probe_failure");
  assert.equal(walIssues[0]?.object, WalProbeAnomalyReason.MalformedRow);
});

test("an UNMEASURABLE store (no -wal sidecar) is not reported as an anomaly", async () => {
  const diagnostics = await runWithHealth({
    measurable: false,
    probes: 0,
    anomalies: 0,
    lastAnomalyReason: null,
  });

  assert.ok(diagnostics.checksRun.includes("wal_frame_probe"));
  assert.equal(diagnostics.healthy, true);
  assert.equal(
    diagnostics.issues.filter((issue) => issue.check === "wal_frame_probe")
      .length,
    0
  );
});

test("a clean probe tally runs the check and raises nothing", async () => {
  const diagnostics = await runWithHealth({
    measurable: true,
    probes: 40,
    anomalies: 0,
    lastAnomalyReason: null,
  });

  assert.ok(diagnostics.checksRun.includes("wal_frame_probe"));
  assert.equal(diagnostics.healthy, true);
});

test("a reader without the health method skips the check instead of failing", async () => {
  const diagnostics = await createStoreIntegrityProbe(walHealthReader(), {
    emit: () => undefined,
  }).runOnce();

  assert.equal(diagnostics.healthy, true);
  assert.ok(!diagnostics.checksRun.includes("wal_frame_probe"));
});

test("a THROWING health read degrades to a skipped check, never a failed probe run", async () => {
  const logs: string[] = [];
  const diagnostics = await createStoreIntegrityProbe(
    walHealthReader(() => Promise.reject(new Error("proxy down"))),
    { emit: () => undefined, log: (m) => logs.push(m) }
  ).runOnce();

  assert.equal(diagnostics.healthy, true);
  assert.ok(!diagnostics.checksRun.includes("wal_frame_probe"));
  assert.ok(logs.some((m) => m.includes("wal frame probe health read failed")));
});

test("readWalProbeHealth reports the WINDOW since the last read, so health can RECOVER", async () => {
  let frames = Number.NaN;
  let settle: (() => void) | null = null;
  let clock = WAL_TRUNCATE_INTERVAL_MS;
  const opened = await openTestPrisma(undefined, {
    now: () => clock,
    probeWalFrames: () => frames,
    onWalMaintenanceSettled: () => {
      const resolve = settle;
      settle = null;
      resolve?.();
    },
  });
  try {
    const writeAndSettle = async (): Promise<void> => {
      const settled = new Promise<void>((resolve) => {
        settle = resolve;
      });
      await opened.prisma.write(noopWrite);
      await settled;
    };

    await writeAndSettle();
    const first = opened.prisma.readWalProbeHealth();
    assert.equal(first.anomalies, 1);
    assert.equal(first.lastAnomalyReason, WalProbeAnomalyReason.MalformedRow);

    frames = 0;
    clock += WAL_TRUNCATE_INTERVAL_MS;
    await writeAndSettle();
    const second = opened.prisma.readWalProbeHealth();
    assert.equal(second.probes, 1);
    assert.equal(second.anomalies, 0);
    assert.equal(second.lastAnomalyReason, null);

    const diagnostics = await runWithHealth(second);
    assert.equal(diagnostics.healthy, true);
    assert.deepEqual(
      diagnostics.issues.filter((issue) => issue.check === "wal_frame_probe"),
      []
    );
  } finally {
    await opened.close();
  }
});

test("a MALFORMED health payload from the db host omits the check from checksRun", async () => {
  const logged: string[] = [];
  for (const malformed of [
    null,
    undefined,
    { measurable: true },
    {
      measurable: true,
      probes: 1,
      anomalies: 1,
      lastAnomalyReason: "../../etc",
    },
  ]) {
    const diagnostics = await createStoreIntegrityProbe(
      walHealthReader(() =>
        Promise.resolve(malformed as unknown as WalProbeHealth)
      ),
      {
        emit: () => undefined,
        log: (message) => logged.push(message),
      }
    ).runOnce();

    assert.equal(diagnostics.checksRun.includes("wal_frame_probe"), false);
    assert.deepEqual(
      diagnostics.issues.filter((issue) => issue.check === "wal_frame_probe"),
      []
    );
  }
  assert.equal(logged.length, 4);
});
