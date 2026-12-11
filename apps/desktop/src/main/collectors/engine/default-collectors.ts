import { createClaudeCollector } from "../claude/claude-collector.js";
import { createCodexCollector } from "../codex/codex-collector.js";
import { createCopilotCollector } from "../copilot/copilot-collector.js";
import { createCursorCollector } from "../cursor/cursor-collector.js";
import { createGrokCollector } from "../grok/grok-collector.js";
import { createOpencodeCollector } from "../opencode/opencode-collector.js";
import type { OpencodeWithheldSubagentReport } from "../opencode/opencode-withheld-subagents.js";
import type { HarnessCollector } from "../types.js";
import { ingestOpencodeFingerprintPath } from "./ingest-paths.js";
import type { IngestStoreProvider } from "./ingest-store-port.js";

export function defaultCollectors(
  options: DefaultCollectorsOptions,
  log: (message: string) => void
): HarnessCollector[] {
  const {
    stateDir,
    ingestStores,
    onOpencodeSubagentsWithheld: recordWithheld,
    hasRecordedOpencodeWithheldScan: hasRecordedWithheldScan,
  } = options;
  return [
    createClaudeCollector({ log }),
    createCodexCollector(
      ingestStores ? { linkageStore: ingestStores.codexLinkage() } : {}
    ),
    createCursorCollector(),
    createCopilotCollector(),
    createOpencodeCollector({
      fingerprintPath: ingestOpencodeFingerprintPath(stateDir),
      log,
      ...(recordWithheld ? { recordWithheld } : {}),
      ...(hasRecordedWithheldScan ? { hasRecordedWithheldScan } : {}),
    }),
    createGrokCollector({ log }),
  ];
}

export type DefaultCollectorsOptions = {
  stateDir: string;
  ingestStores?: IngestStoreProvider;
  onOpencodeSubagentsWithheld?: (
    report: OpencodeWithheldSubagentReport
  ) => void | Promise<void>;
  hasRecordedOpencodeWithheldScan?: (dbPath: string) => boolean;
};
