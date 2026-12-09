import type { RequiredContext, RollupContextNode } from "./merge-queue.ts";
import {
  TERMINAL_CHECK_CONCLUSIONS,
  TERMINAL_STATUS_STATES,
} from "./merge-queue-failure-classification.ts";

const BOT_ACTOR_TYPENAME = "Bot";

const CHECK_RUN_PRIORITY = 0;
const STATUS_CONTEXT_PRIORITY = 1;

export const SATISFYING_CHECK_CONCLUSIONS = [
  "SUCCESS",
  "SKIPPED",
  "NEUTRAL",
] as const;

export const SATISFYING_STATUS_STATES = ["SUCCESS"] as const;

const PENDING_STATUS_STATES = ["PENDING", "EXPECTED"] as const;

export const RequiredAttemptState = {
  Satisfied: "satisfied",
  Pending: "pending",
  NotSatisfied: "not_satisfied",
} as const;
export type RequiredAttemptState =
  (typeof RequiredAttemptState)[keyof typeof RequiredAttemptState];

export type ContextAttempt = {
  name: string;
  failed: boolean;
  state: RequiredAttemptState;
  requiredKey: string | null;
  observedAtMs: number;
  sourcePriority: number;
  position: number;
};

export function requiredKey(entry: RequiredContext): string {
  return `${entry.context}\u0000${entry.integrationId ?? "*"}`;
}

export function contextNameOf(node: RollupContextNode): string {
  return node.__typename === "CheckRun" ? node.name : node.context;
}

export function isSkippedNode(node: RollupContextNode): boolean {
  return node.__typename === "CheckRun" && node.conclusion === "SKIPPED";
}

function observedAtMs(value: string | null): number {
  if (value === null) {
    return Number.NEGATIVE_INFINITY;
  }
  const parsed = Date.parse(value);
  return Number.isNaN(parsed) ? Number.NEGATIVE_INFINITY : parsed;
}

function matchedCheckRunRule(
  node: Extract<RollupContextNode, { __typename: "CheckRun" }>,
  required: readonly RequiredContext[]
): RequiredContext | null {
  const integrationId = node.checkSuite?.app?.databaseId;
  return (
    required.find((entry) => {
      if (entry.context !== node.name) {
        return false;
      }
      if (entry.integrationId === null) {
        return true;
      }
      return entry.integrationId === integrationId;
    }) ?? null
  );
}

function matchedStatusContextRule(
  node: Extract<RollupContextNode, { __typename: "StatusContext" }>,
  required: readonly RequiredContext[],
  postedByBot: boolean
): RequiredContext | null {
  return (
    required.find((entry) => {
      if (entry.context !== node.context) {
        return false;
      }
      return entry.integrationId === null || postedByBot;
    }) ?? null
  );
}

function postedByBotActor(
  node: Extract<RollupContextNode, { __typename: "StatusContext" }>
): boolean {
  return node.creator?.__typename === BOT_ACTOR_TYPENAME;
}

function keyOfMatch(entry: RequiredContext | null): string | null {
  return entry === null ? null : requiredKey(entry);
}

function ambiguousStatusPosterKey(
  node: RollupContextNode,
  required: readonly RequiredContext[]
): string | null {
  if (node.__typename !== "StatusContext") {
    return null;
  }
  if (node.creator) {
    return null;
  }
  if (matchedStatusContextRule(node, required, false) !== null) {
    return null;
  }
  return keyOfMatch(matchedStatusContextRule(node, required, true));
}

function checkRunState(conclusion: string | null): RequiredAttemptState {
  if (conclusion === null) {
    return RequiredAttemptState.Pending;
  }
  if (SATISFYING_CHECK_CONCLUSIONS.some((value) => value === conclusion)) {
    return RequiredAttemptState.Satisfied;
  }
  return RequiredAttemptState.NotSatisfied;
}

function statusContextState(state: string): RequiredAttemptState {
  if (SATISFYING_STATUS_STATES.some((value) => value === state)) {
    return RequiredAttemptState.Satisfied;
  }
  if (PENDING_STATUS_STATES.some((value) => value === state)) {
    return RequiredAttemptState.Pending;
  }
  return RequiredAttemptState.NotSatisfied;
}

function toAttempt(
  node: RollupContextNode,
  position: number,
  required: readonly RequiredContext[]
): ContextAttempt {
  if (node.__typename === "CheckRun") {
    return {
      name: node.name,
      failed: TERMINAL_CHECK_CONCLUSIONS.some(
        (conclusion) => conclusion === node.conclusion
      ),
      state: checkRunState(node.conclusion),
      requiredKey: keyOfMatch(matchedCheckRunRule(node, required)),
      observedAtMs: observedAtMs(
        node.completedAt ?? node.startedAt ?? node.checkSuite?.createdAt ?? null
      ),
      sourcePriority: CHECK_RUN_PRIORITY,
      position,
    };
  }
  return {
    name: node.context,
    failed: TERMINAL_STATUS_STATES.some((state) => state === node.state),
    state: statusContextState(node.state),
    requiredKey: keyOfMatch(
      matchedStatusContextRule(node, required, postedByBotActor(node))
    ),
    observedAtMs: observedAtMs(node.createdAt),
    sourcePriority: STATUS_CONTEXT_PRIORITY,
    position,
  };
}

function beats(candidate: ContextAttempt, incumbent: ContextAttempt): boolean {
  if (candidate.observedAtMs !== incumbent.observedAtMs) {
    return candidate.observedAtMs > incumbent.observedAtMs;
  }
  if (candidate.sourcePriority !== incumbent.sourcePriority) {
    return candidate.sourcePriority < incumbent.sourcePriority;
  }
  return candidate.position > incumbent.position;
}

export function liveAttempts(
  nodes: readonly (RollupContextNode | null)[],
  required: readonly RequiredContext[]
): ContextAttempt[] {
  return [...collapseByRule(nodes, required).values()];
}

function collapseByRule(
  nodes: readonly (RollupContextNode | null)[],
  required: readonly RequiredContext[]
): Map<string, ContextAttempt> {
  const byRule = new Map<string, ContextAttempt>();
  for (const [position, node] of nodes.entries()) {
    if (node === null) {
      continue;
    }
    const attempt = toAttempt(node, position, required);
    if (attempt.requiredKey === null) {
      continue;
    }
    const incumbent = byRule.get(attempt.requiredKey);
    if (!incumbent || beats(attempt, incumbent)) {
      byRule.set(attempt.requiredKey, attempt);
    }
  }
  return byRule;
}

export function ambiguousPosterKeys(
  nodes: readonly (RollupContextNode | null)[],
  required: readonly RequiredContext[]
): ReadonlySet<string> {
  const byRule = collapseByRule(nodes, required);
  return new Set(
    ambiguousStatusCandidates(nodes, required)
      .filter((candidate) =>
        changesTheVerdict(candidate, byRule.get(candidate.requiredKey))
      )
      .map((candidate) => candidate.requiredKey)
  );
}

function changesTheVerdict(
  candidate: AmbiguousStatusCandidate,
  incumbent: ContextAttempt | undefined
): boolean {
  if (incumbent === undefined) {
    return candidate.failed;
  }
  return beats(candidate, incumbent) && candidate.failed !== incumbent.failed;
}

export type AmbiguousStatusCandidate = ContextAttempt & { requiredKey: string };

export function ambiguousStatusCandidates(
  nodes: readonly (RollupContextNode | null)[],
  required: readonly RequiredContext[]
): AmbiguousStatusCandidate[] {
  const candidates: AmbiguousStatusCandidate[] = [];
  for (const [position, node] of nodes.entries()) {
    if (node === null || node.__typename !== "StatusContext") {
      continue;
    }
    const requiredKey = ambiguousStatusPosterKey(node, required);
    if (requiredKey !== null) {
      candidates.push({ ...toAttempt(node, position, required), requiredKey });
    }
  }
  return candidates;
}

export function isConfirmedFailure(
  attempt: ContextAttempt,
  ambiguousKeys: ReadonlySet<string>
): boolean {
  if (!attempt.failed) {
    return false;
  }
  return (
    attempt.requiredKey === null || !ambiguousKeys.has(attempt.requiredKey)
  );
}

export function unreportedRequiredContexts(
  nodes: readonly (RollupContextNode | null)[],
  required: readonly RequiredContext[]
): string[] {
  const reported = new Set(
    liveAttempts(nodes, required).map((attempt) => attempt.requiredKey)
  );
  return [
    ...new Set(
      required
        .filter((entry) => !reported.has(requiredKey(entry)))
        .map((entry) => entry.context)
    ),
  ];
}
