import type { DefinitionRootsResolution } from "./definition-discovery.js";
import type { PackScanComputeResult } from "./pack-scanner.js";
import { createSingleFlightRunner } from "./single-flight-runner.js";
import type { PackScanRunner } from "./utility-process-pack-scan-runner.js";

type RawStoreOp = (name: string, args?: unknown[]) => Promise<unknown>;

export type PackScanCoordinator = {
  run(): Promise<void>;
  stop(): void;
};

export function createPackScanCoordinator(deps: {
  rawStoreOp: RawStoreOp;
  createRunner: () => PackScanRunner | null;
  log?: (message: string) => void;
  now?: () => string;
}): PackScanCoordinator {
  const log = deps.log ?? (() => {});
  const now = deps.now ?? (() => new Date().toISOString());

  let runner: PackScanRunner | null = null;
  let runnerInitialized = false;

  const getRunner = (): PackScanRunner | null => {
    if (!runnerInitialized) {
      runnerInitialized = true;
      try {
        runner = deps.createRunner();
      } catch (error) {
        log(`pack-scan runner init failed: ${errMsg(error)}`);
        runner = null;
      }
    }
    return runner;
  };

  const runDefinitionPass = async (
    activeRunner: PackScanRunner,
    isStopped: () => boolean
  ): Promise<void> => {
    let resolution: DefinitionRootsResolution;
    let outcome: Awaited<ReturnType<PackScanRunner["computeDefinitions"]>>;
    try {
      if (isStopped()) {
        return;
      }
      resolution = (await deps.rawStoreOp(
        "packScanner.definitionRoots"
      )) as DefinitionRootsResolution;
      if (isStopped()) {
        return;
      }
      outcome = await activeRunner.computeDefinitions(resolution.scanRoots);
    } catch (error) {
      if (isStopped()) {
        return;
      }
      log(
        `definition worker path failed; falling back to in-db-host walk: ${errMsg(error)}`
      );
      await deps.rawStoreOp("packScanner.collectDefinitions");
      return;
    }
    if (outcome.omitted) {
      if (isStopped()) {
        return;
      }
      log(
        `definition payload omitted (${outcome.reason}); falling back to in-db-host walk`
      );
      await deps.rawStoreOp("packScanner.collectDefinitions");
      return;
    }
    if (isStopped()) {
      return;
    }
    await deps.rawStoreOp("packScanner.applyDefinitions", [
      outcome.definitions,
      resolution.context,
    ]);
  };

  const executeOnce = async (): Promise<void> => {
    const scanStartedAt = now();
    const activeRunner = getRunner();
    const isStopped = () => singleFlight.isStopped();
    if (activeRunner) {
      let result: PackScanComputeResult;
      try {
        const roots = (await deps.rawStoreOp(
          "packScanner.recentRoots"
        )) as string[];
        result = await activeRunner.computeScan(roots);
      } catch (error) {
        if (isStopped()) {
          return;
        }
        log(
          `pack-scan worker path failed; falling back to in-db-host scan: ${errMsg(error)}`
        );
        await deps.rawStoreOp("packScanner.run");
        return;
      }
      if (isStopped()) {
        return;
      }
      await deps.rawStoreOp("packScanner.apply", [result, scanStartedAt]);
      await runDefinitionPass(activeRunner, isStopped);
      return;
    }
    if (isStopped()) {
      return;
    }
    await deps.rawStoreOp("packScanner.run");
  };

  const singleFlight = createSingleFlightRunner({
    execute: executeOnce,
    onError: (error) => log(`pack scan failed: ${errMsg(error)}`),
    onStop: () => runner?.stop(),
  });

  return {
    run: () => singleFlight.run(),
    stop: () => singleFlight.stop(),
  };
}

function errMsg(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
