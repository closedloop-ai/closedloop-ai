import { shellCommand } from "../parsing/parser-utils.js";
import {
  Harness,
  type NormalizedSession,
  type NormalizedToolUse,
} from "../types.js";
import { claudeAdapter } from "./adapters/claude-adapter.js";
import { codexAdapter } from "./adapters/codex-adapter.js";
import { copilotAdapter } from "./adapters/copilot-adapter.js";
import { cursorAdapter } from "./adapters/cursor-adapter.js";
import { fallbackAdapter } from "./adapters/fallback-adapter.js";
import { grokAdapter } from "./adapters/grok-adapter.js";
import { opencodeAdapter } from "./adapters/opencode-adapter.js";
import { CommandEffect, classifyCommandEffect } from "./command-semantics.js";
import { blankQuotedSpans, stripHeredocBodies } from "./command-tokens.js";
import {
  type DeclaredEvidence,
  DeclaredKind,
  declaredCategoryFor,
  EvidenceLayer,
  type EvidenceUnit,
  emptyCategoryMix,
  type HarnessAdapter,
  type StructuralCategory,
  TOOL_CATEGORY_VALUES,
  ToolCategory,
} from "./evidence-model.js";
import { mutationCategoryForTargets } from "./mutation-kind.js";
import { isTestInvocation } from "./test-invocation.js";

export function categoryMixForToolUses(
  toolUses: readonly NormalizedToolUse[],
  harness: Harness
): Record<ToolCategory, number> {
  const adapter = resolveAdapter(harness);
  const mix = emptyCategoryMix();
  for (const tool of toolUses) {
    const category = categorizeToolUse(adapter, tool);
    if (category) {
      mix[category] += 1;
    }
    const toolDeclared = adapter.declaredFromTool(tool);
    if (toolDeclared) {
      mix[declaredCategoryFor(toolDeclared.name)] += 1;
    }
  }
  return mix;
}

export function buildEvidenceTimeline(
  session: NormalizedSession,
  harness: Harness
): EvidenceUnit[] {
  const adapter = resolveAdapter(harness);
  const declaredSignals = collectDeclared(session, adapter);
  const units = [
    ...structuralToolUnits(session, adapter),
    ...humanTurnUnits(session),
    ...declaredUnits(declaredSignals),
  ];
  units.sort(compareEvidenceUnits);
  return units;
}

const GIT_LIFECYCLE_RE =
  /\bgit\s+(?:commit|push|checkout|switch|worktree|branch|merge|rebase|tag|cherry-pick)\b|\bgh\s+pr\s+create\b/;

const MUTATION_PATH_KEYS = ["file_path", "path", "filePath", "file"] as const;

export function mutationTargetsFor(
  adapter: HarnessAdapter,
  tool: NormalizedToolUse
): string[] {
  const adapterTargets = adapter.mutationTargets?.(tool);
  if (adapterTargets) {
    return adapterTargets;
  }
  const input = tool.input;
  if (typeof input === "string") {
    const trimmed = input.trim();
    return trimmed && !trimmed.includes("\n") ? [trimmed] : [];
  }
  if (input && typeof input === "object") {
    const obj = input as Record<string, unknown>;
    for (const key of MUTATION_PATH_KEYS) {
      const value = obj[key];
      if (typeof value === "string" && value.length > 0) {
        return [value];
      }
    }
  }
  return [];
}

export function categorizeToolUse(
  adapter: HarnessAdapter,
  tool: NormalizedToolUse
): StructuralCategory | null {
  const category = adapter.categorize(tool);
  if (category === ToolCategory.MutateCode) {
    return mutationCategoryForTargets(
      mutationTargetsFor(adapter, tool),
      (path) => adapter.isAgentStatePath?.(path) ?? false
    );
  }
  if (category !== ToolCategory.RunCommand) {
    return category;
  }
  const command = stripHeredocBodies(shellCommand(tool));
  const spoken = blankQuotedSpans(command);
  if (GIT_LIFECYCLE_RE.test(spoken)) {
    return ToolCategory.GitLifecycle;
  }
  if (isTestInvocation(command)) {
    return ToolCategory.TestRun;
  }
  if (classifyCommandEffect(command) === CommandEffect.ReadOnly) {
    return ToolCategory.ReadSearch;
  }
  return ToolCategory.RunCommand;
}

const EVIDENCE_ADAPTERS: Record<Harness, HarnessAdapter> = {
  [Harness.Claude]: claudeAdapter,
  [Harness.Codex]: codexAdapter,
  [Harness.Cursor]: cursorAdapter,
  [Harness.Copilot]: copilotAdapter,
  [Harness.OpenCode]: opencodeAdapter,
  [Harness.Grok]: grokAdapter,
};

export function collectDeclared(
  session: NormalizedSession,
  adapter: HarnessAdapter
): DeclaredEvidence[] {
  const declaredSignals: DeclaredEvidence[] = [];
  for (const slashCommand of session.slashCommands) {
    declaredSignals.push({
      kind: DeclaredKind.SlashCommand,
      name: slashCommand.name,
      timestamp: slashCommand.timestamp,
      category: declaredCategoryFor(slashCommand.name),
    });
  }
  for (const tool of session.toolUses) {
    const toolDeclared = adapter.declaredFromTool(tool);
    if (toolDeclared) {
      declaredSignals.push({
        ...toolDeclared,
        category: declaredCategoryFor(toolDeclared.name),
      });
    }
  }
  return declaredSignals;
}

export function resolveAdapter(harness: Harness): HarnessAdapter {
  return EVIDENCE_ADAPTERS[harness] ?? fallbackAdapter;
}

const EVIDENCE_LAYER_RANK: Record<EvidenceLayer, number> = {
  [EvidenceLayer.Declared]: 0,
  [EvidenceLayer.Structural]: 1,
  [EvidenceLayer.Linguistic]: 2,
};

function compareEvidenceUnits(a: EvidenceUnit, b: EvidenceUnit): number {
  if (a.ms !== b.ms) {
    return a.ms - b.ms;
  }
  const categoryDelta =
    TOOL_CATEGORY_VALUES.indexOf(a.category) -
    TOOL_CATEGORY_VALUES.indexOf(b.category);
  if (categoryDelta !== 0) {
    return categoryDelta;
  }
  return EVIDENCE_LAYER_RANK[a.layer] - EVIDENCE_LAYER_RANK[b.layer];
}

function parseTimestampMs(timestamp: string | null): number {
  return timestamp ? Date.parse(timestamp) : Number.NaN;
}

function structuralToolUnits(
  session: NormalizedSession,
  adapter: HarnessAdapter
): EvidenceUnit[] {
  const units: EvidenceUnit[] = [];
  for (const tool of session.toolUses) {
    const category = categorizeToolUse(adapter, tool);
    const ms = parseTimestampMs(tool.timestamp);
    if (category && Number.isFinite(ms)) {
      units.push({ ms, category, layer: EvidenceLayer.Structural });
    }
  }
  return units;
}

function humanTurnUnits(session: NormalizedSession): EvidenceUnit[] {
  const units: EvidenceUnit[] = [];
  for (const message of session.messages) {
    if (message.role !== "human") {
      continue;
    }
    if (message.isForkReplayed === true) {
      continue;
    }
    const ms = parseTimestampMs(message.timestamp);
    if (Number.isFinite(ms)) {
      units.push({
        ms,
        category: ToolCategory.HumanTurn,
        layer: EvidenceLayer.Structural,
      });
    }
  }
  return units;
}

function declaredUnits(
  declaredSignals: readonly DeclaredEvidence[]
): EvidenceUnit[] {
  const units: EvidenceUnit[] = [];
  for (const signal of declaredSignals) {
    const ms = parseTimestampMs(signal.timestamp);
    if (Number.isFinite(ms)) {
      units.push({
        ms,
        category: signal.category,
        layer: EvidenceLayer.Declared,
      });
    }
  }
  return units;
}
