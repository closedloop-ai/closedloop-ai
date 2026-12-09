import { ImportIngestFailure } from "@closedloop-ai/telemetry-contract/app";
import { SourceTimeoutStage } from "../../../shared/ingest-quarantine-contract.js";
import { InvalidTokenCountError } from "../../cost/token-counts.js";
import type { HarnessCollector, NormalizedSession } from "../types.js";
import {
  type BoundedParseInvoker,
  parseSourceBounded,
} from "./bounded-parse.js";
import type { CatchupCache } from "./catchup-cache.js";
import { reportIngestFailure } from "./collector-ingest-failure.js";
import {
  type PendingSource,
  recordSourceTimeout,
} from "./collector-pending-sources.js";
import type { ParseQuarantine } from "./parse-quarantine.js";
import { reportUnrecognizedEntrypoints } from "./unrecognized-entrypoint-log.js";

export type PassParseOutcome =
  | { kind: "sessions"; sessions: NormalizedSession[] }
  | { kind: "timedOut"; quarantined: boolean }
  | { kind: "threw"; markedSeen: boolean }
  | { kind: "superseded" };

export type PassParseOptions = {
  parseSource: BoundedParseInvoker;
  collector: HarnessCollector;
  source: string;
  stat: PendingSource["stat"];
  extraMtime: number | null;
  cache: CatchupCache | undefined;
  quarantine: ParseQuarantine | undefined;
  lowDutyImport: boolean;
  parseTimeoutMs: number | null;
  isImportActive: () => boolean;
  abortInFlightParse: () => void;
  log: (message: string) => void;
  onIngestFailure?: (reason: ImportIngestFailure) => void;
};

export async function parseSourceForPass(
  options: PassParseOptions
): Promise<{ outcome: PassParseOutcome; parseMs: number }> {
  const startedAt = Date.now();
  const elapsed = () => Date.now() - startedAt;
  try {
    const outcome = await runParse(options);
    if (outcome !== null) {
      reportOutcomeEntrypoints(outcome, options.log);
      return { outcome, parseMs: elapsed() };
    }
  } catch (error) {
    if (options.isImportActive()) {
      reportIngestFailure(
        options.onIngestFailure,
        ImportIngestFailure.SourceParseThrew
      );
    }
    return {
      outcome: { kind: "threw", markedSeen: markSeenOnThrow(options, error) },
      parseMs: elapsed(),
    };
  }
  const outcome = recordTimeout(options);
  if (outcome.kind === "timedOut") {
    reportIngestFailure(
      options.onIngestFailure,
      ImportIngestFailure.SourceParseTimedOut
    );
  }
  return { outcome, parseMs: elapsed() };
}

async function runParse(
  options: PassParseOptions
): Promise<PassParseOutcome | null> {
  const { collector, lowDutyImport, parseSource, parseTimeoutMs, source } =
    options;
  if (lowDutyImport && parseTimeoutMs !== null) {
    const bounded = await parseSourceBounded(
      parseSource,
      options.log,
      collector.key,
      source,
      parseTimeoutMs,
      options.abortInFlightParse
    );
    if (bounded.timedOut) {
      return null;
    }
    return { kind: "sessions", sessions: bounded.sessions };
  }
  const sessions = await parseSource(source, () => undefined);
  return { kind: "sessions", sessions };
}

function recordTimeout(options: PassParseOptions): PassParseOutcome {
  if (!options.isImportActive()) {
    return { kind: "superseded" };
  }
  return {
    kind: "timedOut",
    quarantined: recordSourceTimeout(
      SourceTimeoutStage.Parse,
      options.quarantine,
      options.collector.key,
      options.source,
      options.stat,
      options.log
    ),
  };
}

function markSeenOnThrow(options: PassParseOptions, error: unknown): boolean {
  const { cache, collector, extraMtime, source, stat } = options;
  if (!(error instanceof InvalidTokenCountError && !collector.batch && cache)) {
    return false;
  }
  cache.markSeenWith(source, stat, extraMtime);
  return true;
}

function reportOutcomeEntrypoints(
  outcome: PassParseOutcome,
  log: (message: string) => void
): void {
  if (outcome.kind !== "sessions") {
    return;
  }
  reportUnrecognizedEntrypoints(outcome.sessions, log);
}
