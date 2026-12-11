import type { NormalizedParseQuality } from "@repo/lib/harness/parse-quality";
import {
  effectiveParsePolicy,
  setEffectiveParsePolicy,
} from "../../parse-policy/effective-parse-policy.js";
import {
  type ParsePolicy,
  readParsePolicy,
  sameParsePolicy,
} from "../../parse-policy/parse-policy.js";
import { createClaudeCollector } from "../claude/claude-collector.js";
import { createCodexCollector } from "../codex/codex-collector.js";
import { createCopilotCollector } from "../copilot/copilot-collector.js";
import { createCursorCollector } from "../cursor/cursor-collector.js";
import { createGrokCollector } from "../grok/grok-collector.js";
import { createOpencodeCollector } from "../opencode/opencode-collector.js";
import type { OpencodeWithheldSubagentReport } from "../opencode/opencode-withheld-subagents.js";
import {
  Harness,
  type HarnessCollector,
  type NormalizedSession,
} from "../types.js";
import { isE2ePoisonSource } from "./e2e-parse-quarantine-seam.js";
import { HistoricalParseWorkerLimits } from "./historical-parse-worker-limits-and-clamping.js";
import {
  createHistoricalParseWorkerFailedResponse,
  createHistoricalParseWorkerParsedResponse,
  type HistoricalParseWorkerRequest,
  type HistoricalParseWorkerResponse,
  type HistoricalParseWorkerResumePoint,
  resolveHistoricalParseResumeOffset,
} from "./historical-parse-worker-protocol.js";
import { isImportableCollectorSource } from "./source-admission.js";

export type HistoricalParseResult = {
  sessions: NormalizedSession[];
  withheldOpencodeSubagents?: OpencodeWithheldSubagentReport;
  droppedSessions?: number;
  collectorLog?: string[];
  unreadableParseQuality?: NormalizedParseQuality;
  resumeAfter?: HistoricalParseWorkerResumePoint;
};

export async function parseHistoricalSource(
  collectorKey: Harness,
  source: string
): Promise<HistoricalParseResult> {
  if (isE2ePoisonSource(source)) {
    return NEVER_SETTLING_PARSE;
  }
  const collector = getWorkerCollector(collectorKey);
  if (!isImportableCollectorSource(collector, source)) {
    throw new Error(`Historical source is outside collector roots: ${source}`);
  }
  capturedWithheldReport = undefined;
  capturedCollectorLog = [];
  const sessions = await collector.parse(source);
  const withheldOpencodeSubagents = capturedWithheldReport;
  capturedWithheldReport = undefined;
  const collectorLog = capturedCollectorLog
    .slice(0, HistoricalParseWorkerLimits.maxWorkerCollectorLogLines)
    .map((line) =>
      line.slice(0, HistoricalParseWorkerLimits.maxShortTextLength)
    );
  capturedCollectorLog = [];
  const unreadableParseQuality = collector.takeUnreadableParseQuality?.();
  return {
    sessions,
    ...(withheldOpencodeSubagents ? { withheldOpencodeSubagents } : {}),
    ...(unreadableParseQuality ? { unreadableParseQuality } : {}),
    ...(collectorLog.length > 0 ? { collectorLog } : {}),
  };
}

const NEVER_SETTLING_PARSE: Promise<HistoricalParseResult> = new Promise(
  () => {}
);

let capturedWithheldReport: OpencodeWithheldSubagentReport | undefined;

let capturedCollectorLog: string[] = [];

type WorkerCollectorFactory = (collectorKey: Harness) => HarnessCollector;

const workerCollectorByHarness = new Map<Harness, HarnessCollector>();
let workerCollectorFactory: WorkerCollectorFactory = createWorkerCollector;

export function getWorkerCollector(collectorKey: Harness): HarnessCollector {
  const cached = workerCollectorByHarness.get(collectorKey);
  if (cached) {
    return cached;
  }
  const collector = workerCollectorFactory(collectorKey);
  workerCollectorByHarness.set(collectorKey, collector);
  return collector;
}

export function resetWorkerCollectorsForTesting(
  factory?: WorkerCollectorFactory
): void {
  workerCollectorByHarness.clear();
  workerCollectorFactory = factory ?? createWorkerCollector;
}

function createWorkerCollector(collectorKey: Harness): HarnessCollector {
  switch (collectorKey) {
    case Harness.Claude:
      return createClaudeCollector();
    case Harness.Codex:
      return createCodexCollector();
    case Harness.Cursor:
      return createCursorCollector();
    case Harness.Copilot:
      return createCopilotCollector();
    case Harness.OpenCode:
      return createOpencodeCollector({
        recordWithheld: (report) => {
          capturedWithheldReport = report;
        },
      });
    case Harness.Grok:
      return createGrokCollector({
        log: (message) => {
          capturedCollectorLog.push(message);
        },
      });
    default:
      return assertNeverHarness(collectorKey);
  }
}

function applyRequestParsePolicy(policy: ParsePolicy): void {
  if (sameParsePolicy(effectiveParsePolicy(), policy)) {
    return;
  }
  setEffectiveParsePolicy(policy);
  workerCollectorByHarness.clear();
}

function assertNeverHarness(value: never): never {
  throw new Error(`Unsupported historical collector: ${value}`);
}

export async function handleHistoricalParseRequest(
  request: HistoricalParseWorkerRequest
): Promise<HistoricalParseWorkerResponse> {
  try {
    applyRequestParsePolicy(readParsePolicy(request.parsePolicy));
    const parsed = await parseHistoricalSource(
      request.collectorKey,
      request.source
    );
    return createHistoricalParseWorkerParsedResponse(
      request.requestId,
      parsed.sessions,
      parsed.withheldOpencodeSubagents,
      resolveHistoricalParseResumeOffset(parsed.sessions, request.resumeAfter),
      parsed.unreadableParseQuality,
      parsed.collectorLog
    );
  } catch (error) {
    return createHistoricalParseWorkerFailedResponse(
      request.requestId,
      error instanceof Error ? error.message : String(error)
    );
  }
}
