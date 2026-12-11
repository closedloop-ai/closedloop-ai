import type { ImportIngestFailure } from "@closedloop-ai/telemetry-contract/app";
import type { Importer } from "../../dashboard/agent-dashboard-db-types.js";
import type { captureInvocationDefinitionEvidence } from "../../packs/definition-content-collector.js";
import type { AccountSourceHold } from "../../session/account-source-hold.js";
import type { OpencodeWithheldSubagentReport } from "../opencode/opencode-withheld-subagents.js";
import type { Harness, HarnessCollector } from "../types.js";
import type { CollectionMode } from "./collection-mode.js";
import type { BatchResumeCursorStore } from "./collector-manager-batch-resume.js";
import type { E2eAbandonHistoricalPass } from "./e2e-boot-import-abandon-seam.js";
import type { HistoricalParseRunner } from "./historical-parse-runner.js";
import type { IngestStoreProvider } from "./ingest-store-port.js";
import type { HarnessWatcherOptions } from "./watcher.js";

export type CollectorManagerOptions = {
  importer: Importer;
  accountHold?: AccountSourceHold;
  stateDir: string;
  ingestStores?: IngestStoreProvider;
  batchResumeCursorStore?: BatchResumeCursorStore;
  emit: (sessionId?: string) => void;
  getCollectionMode: (harness: Harness) => CollectionMode;
  isCollectorEnabled?: (harness: Harness) => boolean;
  onWatcherEmission?: (harness: Harness, externalSessionId: string) => void;
  onSessionSealed?: (sessionId: string) => void;
  onIngestFailure?: (reason: ImportIngestFailure) => void;
  onWatchLost?: (harness: Harness) => void;
  onLiveTranscriptActivity?: (
    harness: Harness,
    externalSessionId: string,
    sourcePath: string,
    changedPaths?: readonly string[]
  ) => void;
  log?: (message: string) => void;
  now?: () => string;
  collectors?: HarnessCollector[];
  cooperativeDelay?: (ms: number) => Promise<void>;
  watchDirectory?: HarnessWatcherOptions["watchDirectory"];
  waitForRendererBackgroundSlot?: () => Promise<void>;
  historicalImportDelayMs?: number | null;
  historicalImportStaggerMs?: number;
  catchupPollMs?: number | null;
  historicalParseRunner?: HistoricalParseRunner;
  onBootImportComplete?: () => void;
  /**
   * FEA-4156: fires when the bounded boot-import watchdog gives up because the
   * import did not settle within `bootImportWatchdogMs` (a genuinely wedged
   * harness whose first-import promise never resolves). This is DISTINCT from
   * `onBootImportComplete`: the import did not complete, so the cloud-read
   * cutover must NOT run over sources that were never imported. The manager
   * instead flips a degraded `timedOut` signal (see `getIngestProgress`) so the
   * splash resolves into its graceful partial-import outcome while the
   * still-running collectors keep filling the DB.
   *
   * ISS-8601: post-boot maintenance is no longer dropped for the launch, only
   * DEFERRED. Running it as this fires would re-queue onto the wedged boundary
   * and strand the splash in Compute, so the consumer of this hook re-arms it for
   * the first main-process poll, a minute later (ISS-14772). The re-armed run
   * does not claim the import finished.
   */
  onBootImportTimeout?: () => void;
  onBootImportRetriesExhausted?: () => void;
  bootImportWatchdogMs?: number;
  listExistingSessionIds?: () => Promise<ReadonlySet<string>>;
  deleteSessionRow?: (sessionId: string) => Promise<boolean>;
  captureInvocationDefinitionEvidence?: typeof captureInvocationDefinitionEvidence;
  historicalImportSessionTimeoutMs?: number | null;
  historicalParseTimeoutMs?: number | null;
  parseQuarantineMaxAttempts?: number;
  e2eAbandonHistoricalPass?: E2eAbandonHistoricalPass;
  onOpencodeSubagentsWithheld?: (
    report: OpencodeWithheldSubagentReport
  ) => void | Promise<void>;
  hasRecordedOpencodeWithheldScan?: (dbPath: string) => boolean;
};
