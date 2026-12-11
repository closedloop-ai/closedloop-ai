import { readFile, stat } from "node:fs/promises";
import path from "node:path";
import {
  AgentComponentFindingsDisposition,
  agentComponentFindingsDispositionLabel,
  agentComponentFindingsWithheldDisposition,
} from "@repo/api/src/types/agent-component-findings-disposition";
import { AgentComponentInvocationKind } from "@repo/api/src/types/agent-component-invocation";
import { CODE_REVIEW_FUNNEL_COMPONENT_KEYS } from "@repo/lib/code-review/findings-funnel-attribution";
import {
  CODE_REVIEW_FINDINGS_FOLD_BUDGET,
  type CodeReviewBudgetSpend,
  type CodeReviewRunSource,
  collectCodeReviewFindings,
} from "@repo/lib/code-review/findings-funnel-ingest";
import type { NormalizedSession } from "@repo/lib/harness/types";
import { isTccProtectedPath } from "../../shared/sandbox-policy.js";
import { writePersistentLog } from "../logging/durable-log-sink.js";
import type { AgentComponentInvocationCandidate } from "./component-invocation-row-writer.js";

const CODE_REVIEW_RUN_ROOT = [".closedloop-ai", "code-review"] as const;
const REVIEW_RESULT_FILENAME = "review_result.json";

const RUN_ENVELOPE_READ_TIMEOUT_MS = 2000;
const RUN_ENVELOPE_READ_CONCURRENCY = 8;
const RUN_ENVELOPE_PASS_BUDGET_MS = 5000;
const RUN_ENVELOPE_MAX_BYTES = 8 * 1024 * 1024;

const RUN_REFERENCE_TOKEN_SEPARATOR = /[\s"'`,\]}]+/;
const CODE_REVIEW_RUN_MARKER = ".closedloop-ai";
const CODE_REVIEW_RUN_REFERENCE_TAIL =
  /\.closedloop-ai[/\\]code-review[/\\](cr-[A-Za-z0-9_-]+)/g;

export type CodeReviewEnvelopePath = string;

export function codeReviewEnvelopePathsInSession(
  session: NormalizedSession,
  cwd: string
): readonly CodeReviewEnvelopePath[] {
  const files = new Set<CodeReviewEnvelopePath>();
  for (const toolUse of session.toolUses ?? []) {
    collectRunReferencesFromValue(toolUse.input, cwd, files);
  }
  return [...files].sort((left, right) => (left < right ? -1 : 1));
}

function collectRunReferencesFromValue(
  value: unknown,
  cwd: string,
  into: Set<CodeReviewEnvelopePath>
): void {
  if (value === undefined || value === null) {
    return;
  }
  const text = typeof value === "string" ? value : safeJson(value);
  if (text === null || !text.includes(CODE_REVIEW_RUN_MARKER)) {
    return;
  }
  for (const token of text.split(RUN_REFERENCE_TOKEN_SEPARATOR)) {
    const match = lastRunReferenceIn(token);
    const runId = match?.[1];
    if (match === null || runId === undefined) {
      continue;
    }
    into.add(
      path.join(
        path.resolve(cwd, token.slice(0, match.index)),
        ...CODE_REVIEW_RUN_ROOT,
        runId,
        REVIEW_RESULT_FILENAME
      )
    );
  }
}

function lastRunReferenceIn(token: string): RegExpExecArray | null {
  if (!token.includes(CODE_REVIEW_RUN_MARKER)) {
    return null;
  }
  let last: RegExpExecArray | null = null;
  for (const match of token.matchAll(CODE_REVIEW_RUN_REFERENCE_TAIL)) {
    last = match;
  }
  return last;
}

function safeJson(value: unknown): string | null {
  try {
    return JSON.stringify(value) ?? null;
  } catch {
    return null;
  }
}

const READ_ABANDONED = Symbol("code-review-envelope-read-abandoned");

type CodeReviewEnvelopeRead = {
  source: CodeReviewRunSource;
  oversize: boolean;
};

async function readCodeReviewRunSource(
  file: CodeReviewEnvelopePath
): Promise<CodeReviewEnvelopeRead> {
  const unreadable: CodeReviewRunSource = { runId: file, envelope: null };
  if (isTccProtectedPath(file)) {
    return { source: unreadable, oversize: false };
  }
  try {
    const { size } = await stat(file);
    if (size > RUN_ENVELOPE_MAX_BYTES) {
      return { source: unreadable, oversize: true };
    }
    return {
      source: {
        runId: file,
        envelope: JSON.parse(
          await readFile(file, {
            encoding: "utf8",
            signal: AbortSignal.timeout(RUN_ENVELOPE_READ_TIMEOUT_MS),
          })
        ),
      },
      oversize: false,
    };
  } catch {
    return { source: unreadable, oversize: false };
  }
}

function withReadDeadline(
  work: Promise<CodeReviewEnvelopeRead>,
  ms: number
): Promise<CodeReviewEnvelopeRead | typeof READ_ABANDONED> {
  return new Promise((resolve) => {
    const timer = setTimeout(() => resolve(READ_ABANDONED), Math.max(0, ms));
    timer.unref();
    work.then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      () => {
        clearTimeout(timer);
        resolve(READ_ABANDONED);
      }
    );
  });
}

type CodeReviewRunSourceRead = {
  sources: CodeReviewRunSource[];
  skippedReferences: number;
  oversizeRunFiles: string[];
};

async function readCodeReviewRunSources(
  references: readonly CodeReviewEnvelopePath[]
): Promise<CodeReviewRunSourceRead> {
  const sources: CodeReviewRunSource[] = [];
  const oversizeRunFiles: string[] = [];
  const deadline = Date.now() + RUN_ENVELOPE_PASS_BUDGET_MS;
  for (
    let start = 0;
    start < references.length;
    start += RUN_ENVELOPE_READ_CONCURRENCY
  ) {
    const remainingBudgetMs = deadline - Date.now();
    if (remainingBudgetMs <= 0) {
      return {
        sources,
        skippedReferences: references.length - start,
        oversizeRunFiles,
      };
    }
    const batch = references.slice(
      start,
      start + RUN_ENVELOPE_READ_CONCURRENCY
    );
    const settled = await Promise.all(
      batch.map((file) =>
        withReadDeadline(readCodeReviewRunSource(file), remainingBudgetMs)
      )
    );
    let abandoned = 0;
    for (const read of settled) {
      if (read === READ_ABANDONED) {
        abandoned += 1;
        continue;
      }
      sources.push(read.source);
      if (read.oversize) {
        oversizeRunFiles.push(read.source.runId);
      }
    }
    if (abandoned > 0) {
      return {
        sources,
        skippedReferences:
          abandoned + (references.length - start - batch.length),
        oversizeRunFiles,
      };
    }
  }
  return { sources, skippedReferences: 0, oversizeRunFiles };
}

function subagentCandidatesByComponentKey(
  candidates: readonly AgentComponentInvocationCandidate[]
): ReadonlyMap<string, AgentComponentInvocationCandidate[]> {
  const byKey = new Map<string, AgentComponentInvocationCandidate[]>();
  for (const candidate of candidates) {
    if (candidate.componentKind !== AgentComponentInvocationKind.Subagent) {
      continue;
    }
    const bucket = byKey.get(candidate.componentKey);
    if (bucket === undefined) {
      byKey.set(candidate.componentKey, [candidate]);
      continue;
    }
    bucket.push(candidate);
  }
  for (const bucket of byKey.values()) {
    bucket.sort((left, right) => left.sequence - right.sequence);
  }
  return byKey;
}

export type CodeReviewFindingsStamp = {
  stampedCandidates: number;
  unplaceableFunnels: number;
  unreadableRuns: number;
  unreadableRunFiles: readonly string[];
  oversizeRunFiles: readonly string[];
  skippedReferences: number;
  countCappedRunFiles: readonly string[];
  findingsPresentInCappedRuns: number;
  oversizedByCountRunFiles: readonly string[];
  budgetSpend: readonly CodeReviewBudgetSpend[];
  restampedPreservedCandidates: number;
  unmatchedReviewers: number;
  unattributedFindings: number;
  withheldDisposition: AgentComponentFindingsDisposition | null;
  withheldDispositionCandidates: number;
  unadjudicatedFindings: number;
};

const NO_FINDINGS_STAMP: CodeReviewFindingsStamp = {
  stampedCandidates: 0,
  unplaceableFunnels: 0,
  unreadableRuns: 0,
  unreadableRunFiles: [],
  oversizeRunFiles: [],
  skippedReferences: 0,
  countCappedRunFiles: [],
  findingsPresentInCappedRuns: 0,
  oversizedByCountRunFiles: [],
  budgetSpend: [],
  restampedPreservedCandidates: 0,
  unmatchedReviewers: 0,
  unattributedFindings: 0,
  unadjudicatedFindings: 0,
  withheldDisposition: null,
  withheldDispositionCandidates: 0,
};

export async function stampCodeReviewFindingsOnCandidates(
  session: NormalizedSession,
  candidates: AgentComponentInvocationCandidate[]
): Promise<CodeReviewFindingsStamp> {
  const cwd = session.cwd;
  if (!cwd) {
    return NO_FINDINGS_STAMP;
  }
  const references = codeReviewEnvelopePathsInSession(session, cwd);
  if (references.length === 0) {
    return NO_FINDINGS_STAMP;
  }
  const { sources, skippedReferences, oversizeRunFiles } =
    await readCodeReviewRunSources(references);
  const ingest = collectCodeReviewFindings(sources);
  const byKey = subagentCandidatesByComponentKey(candidates);
  const claimed = new Set<AgentComponentInvocationCandidate>();
  let stampedCandidates = 0;
  let unplaceableFunnels = 0;
  let unadjudicatedFindings = 0;
  let restampedPreservedCandidates = 0;
  for (const run of ingest.runs) {
    for (const matched of run.matched) {
      const funnel = matched.funnel;
      if (funnel === null) {
        continue;
      }
      const target = placementCandidate(
        byKey,
        matched.componentKeys,
        claimed,
        funnel
      );
      if (target === undefined) {
        unplaceableFunnels += 1;
        continue;
      }
      claimed.add(target);
      if (holdsAFunnel(target) && !holdsExactly(target, funnel)) {
        restampedPreservedCandidates += 1;
      }
      target.findingsEmitted = funnel.findingsEmitted;
      target.findingsInvalidated = funnel.findingsInvalidated;
      target.findingsDisposition =
        AgentComponentFindingsDisposition.MeasuredThisRun;
      stampedCandidates += 1;
      unadjudicatedFindings += matched.unadjudicatedFindings;
    }
  }
  const withheldDisposition = agentComponentFindingsWithheldDisposition({
    countCapped: ingest.countCappedRuns.length > 0,
    byteGated: oversizeRunFiles.length > 0,
    unreadable:
      genuinelyUnreadableRunCount(ingest.unreadableRuns, oversizeRunFiles) >
        0 || skippedReferences > 0,
  });
  const withheldDispositionCandidates = markWithheldFindingsRows(
    candidates,
    withheldDisposition
  );
  return {
    stampedCandidates,
    unplaceableFunnels,
    unreadableRuns: ingest.unreadableRuns.length,
    unreadableRunFiles: ingest.unreadableRuns.map((run) => run.runId),
    oversizeRunFiles,
    skippedReferences,
    countCappedRunFiles: ingest.countCappedRuns.map((run) => run.runId),
    findingsPresentInCappedRuns: ingest.countCappedRuns.reduce(
      (total, run) => total + run.findingsPresent,
      0
    ),
    oversizedByCountRunFiles: ingest.countCappedRuns
      .filter((run) => run.exceedsWholeBudget)
      .map((run) => run.runId),
    budgetSpend: ingest.budgetSpend,
    unmatchedReviewers: ingest.unmatchedReviewerCount,
    unattributedFindings: ingest.unattributedFindingCount,
    unadjudicatedFindings,
    restampedPreservedCandidates,
    withheldDisposition: withheldDisposition ?? null,
    withheldDispositionCandidates,
  };
}

function genuinelyUnreadableRunCount(
  unreadableRuns: readonly { runId: string }[],
  oversizeRunFiles: readonly string[]
): number {
  const oversize = new Set(oversizeRunFiles);
  return unreadableRuns.filter((run) => !oversize.has(run.runId)).length;
}

function markWithheldFindingsRows(
  candidates: readonly AgentComponentInvocationCandidate[],
  disposition: AgentComponentFindingsDisposition | undefined
): number {
  if (disposition === undefined) {
    return 0;
  }
  let marked = 0;
  for (const candidate of candidates) {
    if (
      candidate.componentKind !== AgentComponentInvocationKind.Subagent ||
      !CODE_REVIEW_FUNNEL_COMPONENT_KEYS.has(candidate.componentKey) ||
      holdsAFunnel(candidate)
    ) {
      continue;
    }
    candidate.findingsDisposition = disposition;
    marked += 1;
  }
  return marked;
}

function placementCandidate(
  byKey: ReadonlyMap<string, AgentComponentInvocationCandidate[]>,
  componentKeys: readonly string[],
  claimed: ReadonlySet<AgentComponentInvocationCandidate>,
  funnel: { findingsEmitted: number; findingsInvalidated: number }
): AgentComponentInvocationCandidate | undefined {
  const tiers: ((candidate: AgentComponentInvocationCandidate) => boolean)[] = [
    (candidate) => holdsExactly(candidate, funnel),
    (candidate) => !holdsAFunnel(candidate),
    () => true,
  ];
  for (const admits of tiers) {
    for (const componentKey of componentKeys) {
      for (const candidate of byKey.get(componentKey) ?? []) {
        if (!claimed.has(candidate) && admits(candidate)) {
          return candidate;
        }
      }
    }
  }
  return;
}

function holdsAFunnel(candidate: AgentComponentInvocationCandidate): boolean {
  return (
    candidate.findingsEmitted !== null || candidate.findingsInvalidated !== null
  );
}

function holdsExactly(
  candidate: AgentComponentInvocationCandidate,
  funnel: { findingsEmitted: number; findingsInvalidated: number }
): boolean {
  return (
    candidate.findingsEmitted === funnel.findingsEmitted &&
    candidate.findingsInvalidated === funnel.findingsInvalidated
  );
}

export function reportFindingsAttribution(
  sessionId: string,
  stamp: CodeReviewFindingsStamp,
  log: (message: string) => void
): void {
  if (stamp.stampedCandidates > 0) {
    log(
      `component_invocations ${sessionId}: attributed a code-review findings funnel to ${stamp.stampedCandidates} invocation(s)`
    );
  }
  if (stamp.unreadableRuns > 0) {
    log(
      `component_invocations ${sessionId}: could not read ${stamp.unreadableRuns} code-review run envelope(s) (${stamp.unreadableRunFiles.join(", ")}); their findings are absent, not zero`
    );
  }
  if (stamp.oversizeRunFiles.length > 0) {
    log(
      `component_invocations ${sessionId}: ${stamp.oversizeRunFiles.length} code-review run envelope(s) exceeded ${RUN_ENVELOPE_MAX_BYTES} bytes and were not parsed (${stamp.oversizeRunFiles.join(", ")}); their findings are absent, not zero and not truncated`
    );
  }
  const logFoldBudgetError = (message: string) =>
    writePersistentLog(
      "error",
      "component_invocations",
      `${sessionId}: ${message}`
    );
  if (stamp.countCappedRunFiles.length > 0) {
    logFoldBudgetError(
      `the ${CODE_REVIEW_FINDINGS_FOLD_BUDGET}-finding fold budget withheld ${stamp.countCappedRunFiles.length} code-review run envelope(s) carrying ${stamp.findingsPresentInCappedRuns} finding(s) in total (${stamp.countCappedRunFiles.join(", ")}); their findings are absent, not zero and not truncated`
    );
  }
  if (stamp.oversizedByCountRunFiles.length > 0) {
    logFoldBudgetError(
      `${stamp.oversizedByCountRunFiles.length} of those envelope(s) exceed the ${CODE_REVIEW_FINDINGS_FOLD_BUDGET}-finding budget on their own rather than having run it out (${stamp.oversizedByCountRunFiles.join(", ")})`
    );
  }
  const starvedRuns =
    stamp.countCappedRunFiles.length - stamp.oversizedByCountRunFiles.length;
  if (starvedRuns > 0 && stamp.budgetSpend.length > 0) {
    const spenders = stamp.budgetSpend
      .map((run) => `${run.runId} (${run.findingsCharged})`)
      .join(", ");
    logFoldBudgetError(
      `${starvedRuns} of those envelope(s) fit the ${CODE_REVIEW_FINDINGS_FOLD_BUDGET}-finding budget on their own and were withheld because it was already spent by ${spenders}`
    );
  }
  if (stamp.skippedReferences > 0) {
    log(
      `component_invocations ${sessionId}: gave up on ${stamp.skippedReferences} code-review run envelope(s) within ${RUN_ENVELOPE_PASS_BUDGET_MS}ms; they were never read`
    );
  }
  if (stamp.withheldDisposition !== null) {
    log(
      `component_invocations ${sessionId}: recorded "${agentComponentFindingsDispositionLabel(stamp.withheldDisposition)}" on ${stamp.withheldDispositionCandidates} invocation(s) a withheld code-review funnel could have described; which of them it would actually have covered is not recoverable from the envelope`
    );
  }
  if (stamp.restampedPreservedCandidates > 0) {
    log(
      `component_invocations ${sessionId}: replaced a carried-forward findings funnel on ${stamp.restampedPreservedCandidates} invocation(s) with this pass's envelope evidence`
    );
  }
  if (stamp.unmatchedReviewers > 0) {
    log(
      `component_invocations ${sessionId}: ${stamp.unmatchedReviewers} code-review producer(s) matched no component this build knows; left unattributed`
    );
  }
  if (stamp.unplaceableFunnels > 0) {
    log(
      `component_invocations ${sessionId}: ${stamp.unplaceableFunnels} attributed funnel(s) had no derived invocation of their component to sit on`
    );
  }
  if (stamp.unattributedFindings > 0) {
    log(
      `component_invocations ${sessionId}: ${stamp.unattributedFindings} finding(s) named no producer at all`
    );
  }
  if (stamp.unadjudicatedFindings > 0) {
    log(
      `component_invocations ${sessionId}: ${stamp.unadjudicatedFindings} finding(s) of a stamped funnel never reached a verdict, so those counts are a floor`
    );
  }
}
