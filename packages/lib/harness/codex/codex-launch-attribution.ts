import type { HarnessLaunchAttribution } from "../launch-attribution";
import {
  buildHarnessLaunchAttribution,
  LaunchThreadSource,
  normalizeLaunchThreadSource,
} from "../launch-attribution";
import { asRecord } from "../type-guards";

export type CodexLaunchAttributionAccumulator = {
  threadSource: LaunchThreadSource | null;
  agentRole: string | null;
  agentNickname: string | null;
  parentThreadId: string | null;
  depth: number | null;
};

export function createCodexLaunchAttributionAccumulator(): CodexLaunchAttributionAccumulator {
  return {
    threadSource: null,
    agentRole: null,
    agentNickname: null,
    parentThreadId: null,
    depth: null,
  };
}

export function applyCodexSessionMetaLaunchAttribution(
  accumulator: CodexLaunchAttributionAccumulator,
  payload: Record<string, unknown>,
  parentThreadId: string | null
): void {
  const subagent = asRecord(asRecord(payload.source)?.subagent);
  const threadSpawn = asRecord(subagent?.thread_spawn);
  if (accumulator.threadSource === null) {
    const threadSource = normalizeLaunchThreadSource(payload.thread_source);
    accumulator.threadSource =
      threadSource === LaunchThreadSource.Unstated ? null : threadSource;
  }
  accumulator.agentRole ??=
    stringOrNull(payload.agent_role) ??
    stringOrNull(subagent?.agent_role) ??
    stringOrNull(threadSpawn?.agent_role);
  accumulator.agentNickname ??=
    stringOrNull(payload.agent_nickname) ??
    stringOrNull(subagent?.agent_nickname) ??
    stringOrNull(threadSpawn?.agent_nickname);
  accumulator.parentThreadId ??= parentThreadId;
  if (accumulator.depth === null) {
    accumulator.depth = depthOrNull(threadSpawn?.depth);
  }
}

export function buildCodexLaunchAttribution(
  accumulator: CodexLaunchAttributionAccumulator
): HarnessLaunchAttribution | undefined {
  return buildHarnessLaunchAttribution({
    ...(accumulator.threadSource
      ? { threadSource: accumulator.threadSource }
      : {}),
    ...(accumulator.agentRole ? { agentRole: accumulator.agentRole } : {}),
    ...(accumulator.agentNickname
      ? { agentNickname: accumulator.agentNickname }
      : {}),
    ...(accumulator.parentThreadId
      ? { parentThreadId: accumulator.parentThreadId }
      : {}),
    ...(accumulator.depth === null ? {} : { depth: accumulator.depth }),
  });
}

function stringOrNull(value: unknown): string | null {
  return typeof value === "string" && value.length > 0 ? value : null;
}

function depthOrNull(value: unknown): number | null {
  return typeof value === "number" && Number.isInteger(value) && value >= 0
    ? value
    : null;
}
