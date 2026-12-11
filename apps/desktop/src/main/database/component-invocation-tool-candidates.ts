import { createHash } from "node:crypto";
import { stableStringify } from "@closedloop-ai/loops-api/stable-stringify";
import type {
  NormalizedSession,
  NormalizedToolUse,
} from "@repo/lib/harness/types";
import { effectiveParsePolicy } from "../parse-policy/effective-parse-policy.js";
import type { ParsePolicy } from "../parse-policy/parse-policy.js";

export function collectToolCandidates<T>(
  session: NormalizedSession,
  build: (toolUse: NormalizedToolUse, sourceOrder: number) => T,
  parsePolicy: ParsePolicy = effectiveParsePolicy()
): T[] {
  const candidates: T[] = [];
  const seenToolIds = new Set<string>();
  const foldedRootToolUses = parsePolicy.attributionEvidence
    ? new Map<string, number>()
    : null;
  for (const [index, toolUse] of (session.toolUses ?? []).entries()) {
    if (isSkillToolUse(toolUse)) {
      continue;
    }
    recordRootToolUse(toolUse, seenToolIds, foldedRootToolUses);
    candidates.push(build(toolUse, index));
  }
  let sourceOrder = session.toolUses?.length ?? 0;
  for (const subagent of session.subagents ?? []) {
    for (const toolUse of subagent.toolUses ?? []) {
      if (skipsSubagentToolUse(toolUse, seenToolIds, foldedRootToolUses)) {
        continue;
      }
      candidates.push(build(toolUse, sourceOrder));
      sourceOrder++;
    }
  }
  return candidates;
}

function recordRootToolUse(
  toolUse: NormalizedToolUse,
  seenToolIds: Set<string>,
  foldedRootToolUses: Map<string, number> | null
): void {
  if (toolUse.id) {
    seenToolIds.add(toolUse.id);
  } else if (foldedRootToolUses && toolUse.subagentId) {
    const key = foldedToolUseKey(toolUse, toolUse.subagentId);
    foldedRootToolUses.set(key, (foldedRootToolUses.get(key) ?? 0) + 1);
  }
}

function skipsSubagentToolUse(
  toolUse: NormalizedToolUse,
  seenToolIds: Set<string>,
  foldedRootToolUses: Map<string, number> | null
): boolean {
  if (isSkillToolUse(toolUse)) {
    return true;
  }
  if (toolUse.id) {
    return seenToolIds.has(toolUse.id);
  }
  return foldedRootToolUses === null
    ? false
    : consumeFoldedCopy(foldedRootToolUses, toolUse);
}

function isSkillToolUse(toolUse: NormalizedToolUse): boolean {
  return toolUse.name === "Skill" && Boolean(toolUse.skillName);
}

function consumeFoldedCopy(
  foldedRootToolUses: Map<string, number>,
  toolUse: NormalizedToolUse
): boolean {
  if (!toolUse.subagentId) {
    return false;
  }
  const key = foldedToolUseKey(toolUse, toolUse.subagentId);
  const remaining = foldedRootToolUses.get(key) ?? 0;
  if (remaining === 0) {
    return false;
  }
  foldedRootToolUses.set(key, remaining - 1);
  return true;
}

function foldedToolUseKey(
  toolUse: NormalizedToolUse,
  subagentId: string
): string {
  const input = JSON.stringify(toolUse.input ?? null) ?? "null";
  const inputHash = createHash("sha256")
    .update(stableStringify(JSON.parse(input)))
    .digest("hex");
  return stableStringify([
    subagentId,
    toolUse.name,
    toolUse.timestamp,
    toolUse.providerToolUseId ?? null,
    inputHash,
  ]);
}
