import fs from "node:fs";
import path from "node:path";
import { isolatedHarnessHomes } from "../helpers/isolated-harness-homes";
import { startMockCloudServer } from "./mock-cloud-server";
import { bootstrapAuthBlobs, MAIN_JS } from "./soak-app";
import { runCycle } from "./soak-cycle";
import { log } from "./soak-support";
import type { Mode, SoakOptions } from "./soak-types";

const SNAPSHOT_COMPUTE_TARGET_ID = "019d271f-12d1-73ae-924b-479c5f3f2395";
const DEFAULT_SNAPSHOT = "/private/tmp/cl-goal/agent-dashboard.baseline.sqlite";
const DEFAULT_DRAIN_BUDGET_MS = 40 * 60_000;
const DEFAULT_LOAD_GATE_MAX = 25;

function parseArgs(): SoakOptions {
  const args = process.argv.slice(2);
  const get = (flag: string): string | undefined => {
    const index = args.indexOf(flag);
    return index >= 0 ? args[index + 1] : undefined;
  };
  const mode = (get("--mode") ?? "clean") as Mode;
  if (!["clean", "dbkill", "appkill"].includes(mode)) {
    throw new Error(`invalid --mode ${mode}`);
  }
  return {
    cycles: Number(get("--cycles") ?? "1"),
    mode,
    out: get("--out") ?? `/private/tmp/cl-goal/soak-${mode}.jsonl`,
    snapshot: get("--snapshot") ?? DEFAULT_SNAPSHOT,
    drainBudgetMs:
      Number(get("--drain-budget-min") ?? "0") * 60_000 ||
      DEFAULT_DRAIN_BUDGET_MS,
    workRoot: get("--work-root") ?? "/private/tmp/cl-goal/soak-work",
    loadGateMax: Number(get("--load-gate") ?? "0") || DEFAULT_LOAD_GATE_MAX,
  };
}

async function main(): Promise<void> {
  const options = parseArgs();
  if (!fs.existsSync(MAIN_JS)) {
    throw new Error(
      `built app missing at ${MAIN_JS} — run prebuild+build first`
    );
  }
  if (!fs.existsSync(options.snapshot)) {
    throw new Error(`snapshot missing at ${options.snapshot}`);
  }
  fs.mkdirSync(options.workRoot, { recursive: true });
  fs.mkdirSync(path.dirname(options.out), { recursive: true });
  const homes = isolatedHarnessHomes(path.join(options.workRoot, "homes"));
  const mock = await startMockCloudServer({
    computeTargetId: SNAPSHOT_COMPUTE_TARGET_ID,
  });
  log(
    `mock cloud up: api=${mock.apiOrigin} target=${SNAPSHOT_COMPUTE_TARGET_ID}`
  );
  let failedCycles = 0;
  try {
    const auth = await bootstrapAuthBlobs(options.workRoot, homes);
    for (let cycle = 1; cycle <= options.cycles; cycle++) {
      const record = await runCycle(cycle, options, mock, auth, homes);
      fs.appendFileSync(options.out, `${JSON.stringify(record)}\n`, "utf8");
      const verdict = record.failReasons.length === 0 ? "PASS" : "FAIL";
      if (verdict === "FAIL") {
        failedCycles += 1;
      }
      log(
        `cycle ${cycle}/${options.cycles} ${verdict} drain=${record.drainCompleted} synced=${record.syncedSessionCount}/${record.baselineSessionCount} content=${record.content.deliveredSessions} readback=${record.content.readBackSessions} dur=${Math.round(record.durationMs / 1000)}s reasons=[${record.failReasons.join("; ")}]`
      );
    }
  } finally {
    await mock.close().catch(() => undefined);
  }
  reportBatteryVerdict(options.cycles, failedCycles);
}

function reportBatteryVerdict(cycles: number, failedCycles: number): void {
  if (failedCycles === 0) {
    log(`battery PASS: ${cycles}/${cycles} cycles recorded no fail reasons`);
    return;
  }
  log(`battery FAIL: ${failedCycles}/${cycles} cycles recorded fail reasons`);
  process.exitCode = 1;
}

main().catch((error) => {
  log(
    `FATAL: ${error instanceof Error ? (error.stack ?? error.message) : String(error)}`
  );
  process.exitCode = 1;
});
