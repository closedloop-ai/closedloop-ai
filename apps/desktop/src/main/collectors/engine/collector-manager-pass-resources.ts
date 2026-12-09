import type { ImportIngestFailure } from "@closedloop-ai/telemetry-contract/app";
import type { NormalizedParseQuality } from "@repo/lib/harness/parse-quality";
import {
  CollectorParseScope,
  type HarnessCollector,
  narrowHarness,
} from "../types.js";
import type { BoundedParseInvoker } from "./bounded-parse.js";
import type { CatchupCache } from "./catchup-cache.js";
import { createUnreadableParseReporter } from "./collector-ingest-failure.js";
import type { HistoricalParseRunner } from "./historical-parse-runner.js";
import type { HistoricalParseResult } from "./historical-parse-source.js";

export type ExistingSessionIdsInput = {
  collector: HarnessCollector;
  cache: CatchupCache | undefined;
  lowDutyImport: boolean;
  listExistingSessionIds: (() => Promise<ReadonlySet<string>>) | undefined;
  log: (message: string) => void;
};

export function parseHistoricalSource(
  collector: HarnessCollector,
  runner: HistoricalParseRunner | undefined,
  onIngestFailure?: (reason: ImportIngestFailure) => void,
  isImportActive: () => boolean = () => true
): BoundedParseInvoker {
  const onUnreadableParse = createUnreadableParseReporter(
    onIngestFailure,
    isImportActive
  );
  if (!runner) {
    return async (source, onDispatch) => {
      onDispatch();
      const sessions = await collector.parse(source);
      reportUnreadableParse(
        collector.takeUnreadableParseQuality?.(),
        onUnreadableParse
      );
      return sessions;
    };
  }
  return async (source, onDispatch, parsePolicy) => {
    const resumeAfter =
      narrowHarness(collector).batchCollector?.resumeAfterForSource?.(source);
    const result = await runner.parseSource(
      collector.key,
      source,
      onDispatch,
      resumeAfter,
      parsePolicy
    );
    await applyParseSideReport(
      collector,
      result,
      CollectorParseScope.Import,
      source
    );
    reportUnreadableParse(result.unreadableParseQuality, onUnreadableParse);
    if (result.collectorLog) {
      narrowHarness(collector).fileCollector?.replayWorkerLog?.(
        result.collectorLog
      );
    }
    return result.sessions;
  };
}

function reportUnreadableParse(
  quality: NormalizedParseQuality | undefined,
  onUnreadableParse: ((quality: NormalizedParseQuality) => void) | undefined
): void {
  if (quality) {
    onUnreadableParse?.(quality);
  }
}

export async function applyParseSideReport(
  collector: HarnessCollector,
  result: HistoricalParseResult,
  scope: CollectorParseScope = CollectorParseScope.Import,
  sourcePath?: string
): Promise<void> {
  const { batchCollector } = narrowHarness(collector);
  await batchCollector?.applyParseSideReport?.({
    ...(result.withheldOpencodeSubagents
      ? { withheldOpencodeSubagents: result.withheldOpencodeSubagents }
      : {}),
    ...(result.droppedSessions
      ? { droppedSessions: result.droppedSessions }
      : {}),
    ...(result.resumeAfter ? { resumeAfter: result.resumeAfter } : {}),
    ...(sourcePath ? { sourcePath } : {}),
    scope,
  });
}

export async function loadExistingSessionIds(
  input: ExistingSessionIdsInput
): Promise<ReadonlySet<string> | undefined> {
  const { collector, cache, lowDutyImport, listExistingSessionIds, log } =
    input;
  const forOrphanSelfHeal =
    !collector.batch && cache !== undefined && !!collector.sessionIdForSource;
  const forBatchResumeVerification = collector.batch && lowDutyImport;
  if (
    !(
      (forOrphanSelfHeal || forBatchResumeVerification) &&
      listExistingSessionIds
    )
  ) {
    return undefined;
  }
  try {
    return await listExistingSessionIds();
  } catch (error) {
    log(
      `collector ${collector.key} existing-session lookup failed: ${error instanceof Error ? error.message : String(error)}`
    );
    return undefined;
  }
}
