import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";

export type ModelTokenUsage = {
  input: number;
  output: number;
  cacheCreation: number;
  cacheRead: number;
};

const CLAUDE_OUTPUT_FILE = "claude-output.jsonl";
const CLAUDE_OUTPUT_SIDECAR_FILE = "claude-output.name.txt";
const CLAUDE_OUTPUT_RENAMED_PREFIX = "claude-output-";
const CLAUDE_OUTPUT_RENAMED_SUFFIX = ".jsonl";

export function resolveClaudeOutputPath(claudeWorkDir: string): string | null {
  const legacyPath = path.join(claudeWorkDir, CLAUDE_OUTPUT_FILE);
  const sidecarPath = path.join(claudeWorkDir, CLAUDE_OUTPUT_SIDECAR_FILE);

  if (existsSync(sidecarPath)) {
    try {
      const sidecarValue = readFileSync(sidecarPath, "utf-8").trim();
      if (sidecarValue.length === 0) {
        return existsSync(legacyPath) ? legacyPath : null;
      }
      const resolvedSidecarPath = resolveSidecarOutputPath(
        claudeWorkDir,
        sidecarValue
      );
      if (resolvedSidecarPath !== null) {
        return resolvedSidecarPath;
      }
    } catch {}
  }

  const newestRenamedPath = resolveNewestRenamedOutputPath(claudeWorkDir);
  if (newestRenamedPath !== null) {
    return newestRenamedPath;
  }

  return existsSync(legacyPath) ? legacyPath : null;
}

function resolveSidecarOutputPath(
  claudeWorkDir: string,
  sidecarValue: string
): string | null {
  if (path.basename(sidecarValue) !== sidecarValue) {
    return null;
  }
  if (
    !(
      sidecarValue.startsWith(CLAUDE_OUTPUT_RENAMED_PREFIX) &&
      sidecarValue.endsWith(CLAUDE_OUTPUT_RENAMED_SUFFIX)
    )
  ) {
    return null;
  }
  const candidate = path.join(claudeWorkDir, sidecarValue);
  if (!existsSync(candidate)) {
    return null;
  }
  try {
    return statSync(candidate).isFile() ? candidate : null;
  } catch {
    return null;
  }
}

function resolveNewestRenamedOutputPath(claudeWorkDir: string): string | null {
  let newest: { path: string; mtimeMs: number; name: string } | null = null;
  let entries: string[];
  try {
    entries = readdirSync(claudeWorkDir);
  } catch {
    return null;
  }

  for (const name of entries) {
    if (
      !(
        name.startsWith(CLAUDE_OUTPUT_RENAMED_PREFIX) &&
        name.endsWith(CLAUDE_OUTPUT_RENAMED_SUFFIX)
      )
    ) {
      continue;
    }
    const candidate = path.join(claudeWorkDir, name);
    try {
      const stats = statSync(candidate);
      if (!stats.isFile()) {
        continue;
      }
      if (
        newest === null ||
        stats.mtimeMs > newest.mtimeMs ||
        (stats.mtimeMs === newest.mtimeMs && name > newest.name)
      ) {
        newest = { path: candidate, mtimeMs: stats.mtimeMs, name };
      }
    } catch {}
  }
  return newest?.path ?? null;
}

type ScanJsonlResult =
  | { outcome: "missing" }
  | { outcome: "unreadable"; error: string }
  | { outcome: "completed" };

function scanJsonlLines(
  claudeWorkDir: string,
  onEntry: (entry: Record<string, unknown>) => boolean | void
): ScanJsonlResult {
  const outputFile = resolveClaudeOutputPath(claudeWorkDir);
  if (outputFile === null) {
    return { outcome: "missing" };
  }
  let content: string;
  try {
    content = readFileSync(outputFile, "utf-8");
  } catch (err) {
    return {
      outcome: "unreadable",
      error: err instanceof Error ? err.message : String(err),
    };
  }
  for (const line of content.split("\n")) {
    if (!line.trim()) {
      continue;
    }
    try {
      const entry = JSON.parse(line) as Record<string, unknown>;
      if (onEntry(entry) === true) {
        break;
      }
    } catch {}
  }
  return { outcome: "completed" };
}

export type HarnessPermissionDenial = {
  toolName: string;
  toolUseId: string | null;
};

export type HarnessResult = {
  subtype: string | null;
  isError: boolean;
  totalCostUsd: number | null;
  numTurns: number | null;
  durationMs: number | null;
  durationApiMs: number | null;
  stopReason: string | null;
  usage: {
    input: number;
    output: number;
    cacheRead: number;
    cacheWrite: number;
    webSearchRequests: number;
  } | null;
  modelUsage: Record<string, ModelTokenUsage & { costUsd: number | null }>;
  permissionDenials: HarnessPermissionDenial[] | null;
};

function countOrNull(value: unknown): number | null {
  return typeof value === "number" && Number.isInteger(value) && value >= 0
    ? value
    : null;
}

function nonNegativeOrNull(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) && value >= 0
    ? value
    : null;
}

function stringOrNull(value: unknown): string | null {
  return typeof value === "string" && value.length > 0 ? value : null;
}

function parsePermissionDenials(
  value: unknown
): HarnessPermissionDenial[] | null {
  if (!Array.isArray(value)) {
    return null;
  }
  const denials: HarnessPermissionDenial[] = [];
  for (const raw of value) {
    if (typeof raw !== "object" || raw === null) {
      continue;
    }
    const record = raw as Record<string, unknown>;
    const toolName = stringOrNull(record.tool_name);
    if (toolName === null) {
      continue;
    }
    denials.push({ toolName, toolUseId: stringOrNull(record.tool_use_id) });
  }
  return denials;
}

function parseHarnessUsage(value: unknown): HarnessResult["usage"] {
  if (typeof value !== "object" || value === null) {
    return null;
  }
  const raw = value as Record<string, unknown>;
  const input = countOrNull(raw.input_tokens);
  const output = countOrNull(raw.output_tokens);
  const cacheRead = countOrNull(raw.cache_read_input_tokens);
  const cacheWrite = countOrNull(raw.cache_creation_input_tokens);
  if (
    input === null ||
    output === null ||
    cacheRead === null ||
    cacheWrite === null
  ) {
    return null;
  }
  const serverToolUse = raw.server_tool_use as Record<string, unknown> | null;
  const rawWebSearch =
    typeof serverToolUse === "object" && serverToolUse !== null
      ? serverToolUse.web_search_requests
      : undefined;
  const webSearchRequests =
    rawWebSearch === undefined ? 0 : countOrNull(rawWebSearch);
  if (webSearchRequests === null) {
    return null;
  }
  return { input, output, cacheRead, cacheWrite, webSearchRequests };
}

function parseHarnessModelUsage(value: unknown): HarnessResult["modelUsage"] {
  const modelUsage: HarnessResult["modelUsage"] = Object.create(null);
  if (typeof value !== "object" || value === null) {
    return { ...modelUsage };
  }
  for (const [model, row] of Object.entries(value)) {
    if (typeof row !== "object" || row === null) {
      continue;
    }
    const m = row as Record<string, unknown>;
    const input = countOrNull(m.inputTokens);
    const output = countOrNull(m.outputTokens);
    const cacheRead = countOrNull(m.cacheReadInputTokens);
    const cacheCreation = countOrNull(m.cacheCreationInputTokens);
    if (
      input === null ||
      output === null ||
      cacheRead === null ||
      cacheCreation === null
    ) {
      continue;
    }
    modelUsage[model] = {
      input,
      output,
      cacheRead,
      cacheCreation,
      costUsd: nonNegativeOrNull(m.costUSD),
    };
  }
  return { ...modelUsage };
}

export function parseHarnessResult(
  claudeWorkDir: string
): HarnessResult | null {
  let parsed: HarnessResult | null = null;
  scanJsonlLines(claudeWorkDir, (entry) => {
    if (entry.type !== "result") {
      return;
    }
    parsed = {
      subtype: stringOrNull(entry.subtype),
      isError: entry.is_error === true,
      totalCostUsd: nonNegativeOrNull(entry.total_cost_usd),
      numTurns: countOrNull(entry.num_turns),
      durationMs: nonNegativeOrNull(entry.duration_ms),
      durationApiMs: nonNegativeOrNull(entry.duration_api_ms),
      stopReason: stringOrNull(entry.stop_reason),
      usage: parseHarnessUsage(entry.usage),
      modelUsage: parseHarnessModelUsage(entry.modelUsage),
      permissionDenials: parsePermissionDenials(entry.permission_denials),
    };
  });
  return parsed;
}
