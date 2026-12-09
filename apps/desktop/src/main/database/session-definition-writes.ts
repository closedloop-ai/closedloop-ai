import { usageScopeHashForContent } from "@repo/api/src/agent-component-usage-scope";
import { AgentComponentKind } from "@repo/api/src/types/agent-component";
import type { SyncedAgentSession } from "@repo/api/src/types/agent-session";
import { isDefinitionHash } from "@repo/api/src/types/session-definition-writes";
import { z } from "zod";
import { OPENCODE_WRITE_TOOL_NAME } from "../collectors/evidence/adapters/opencode-adapter.js";
import { Harness, type NormalizedToolUse } from "../collectors/types.js";
import {
  OPENCODE_AGENT_SUBDIRS,
  OPENCODE_COMMAND_SUBDIRS,
} from "../packs/definition-discovery.js";
import { toolUseSucceeded } from "./tool-result-outcome.js";

export function sessionDefinitionWritesText(session: {
  toolUses?: readonly NormalizedToolUse[];
  subagents?: readonly { toolUses?: readonly NormalizedToolUse[] }[];
}): string | null {
  const earliestByHash = new Map<string, number | null>();
  const toolUses = [
    ...(session.toolUses ?? []),
    ...(session.subagents ?? []).flatMap((subagent) => subagent.toolUses ?? []),
  ];
  for (const toolUse of toolUses) {
    const hash = definitionWriteHash(toolUse);
    if (!hash) {
      continue;
    }
    const writtenAtMs = recordedTimeMs(toolUse.timestamp);
    const known = earliestByHash.get(hash);
    if (
      !earliestByHash.has(hash) ||
      (writtenAtMs !== null && (known == null || writtenAtMs < known))
    ) {
      earliestByHash.set(hash, writtenAtMs);
    }
  }
  if (earliestByHash.size === 0) {
    return null;
  }
  const entries: StoredDefinitionWrite[] = [...earliestByHash]
    .sort(([a], [b]) => (a < b ? -1 : 1))
    .map(([hash, writtenAtMs]) =>
      writtenAtMs === null
        ? { hash }
        : { hash, writtenAt: new Date(writtenAtMs).toISOString() }
    );
  return JSON.stringify(entries);
}

export function parseSessionDefinitionWrites(
  text: string | null | undefined
): Pick<SyncedAgentSession, "definitionWriteHashes" | "definitionWriteTimes"> {
  if (!text) {
    return {};
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    return {};
  }
  if (!Array.isArray(parsed)) {
    return {};
  }
  const hashes: string[] = [];
  const times: [string, string][] = [];
  for (const value of parsed) {
    const entry = storedDefinitionWriteSchema.safeParse(value);
    if (!(entry.success && isDefinitionHash(entry.data.hash))) {
      continue;
    }
    hashes.push(entry.data.hash);
    const writtenAtMs = recordedTimeMs(entry.data.writtenAt);
    if (writtenAtMs !== null) {
      times.push([entry.data.hash, new Date(writtenAtMs).toISOString()]);
    }
  }
  return {
    ...(hashes.length > 0 ? { definitionWriteHashes: hashes } : {}),
    ...(times.length > 0
      ? { definitionWriteTimes: Object.fromEntries(times) }
      : {}),
  };
}

function definitionWriteHash(toolUse: NormalizedToolUse): string | null {
  const write = FULL_CONTENT_WRITE_TOOLS[toolUse.name];
  if (
    !write ||
    toolUseSucceeded(toolUse, write.harness) !== true ||
    (toolUse.name === OPENCODE_WRITE_TOOL_NAME && toolUse.isError !== false)
  ) {
    return null;
  }
  const input = write.input.safeParse(toolUse.input);
  if (!input.success) {
    return null;
  }
  const kind = definitionKindForPath(input.data.filePath);
  return kind ? usageScopeHashForContent(input.data.content, kind) : null;
}

function definitionKindForPath(filePath: string): AgentComponentKind | null {
  const segments = filePath.split(PATH_SEPARATOR_RE);
  const fileName = segments.at(-1) ?? "";
  if (fileName === SKILL_FILE_NAME) {
    return AgentComponentKind.Skill;
  }
  if (!MARKDOWN_FILE_RE.test(fileName)) {
    return null;
  }
  const parentDir = segments.at(-2) ?? "";
  if (SUBAGENT_DIRS.has(parentDir)) {
    return AgentComponentKind.Subagent;
  }
  if (COMMAND_DIRS.has(parentDir)) {
    return AgentComponentKind.Command;
  }
  return null;
}

function recordedTimeMs(value: string | null | undefined): number | null {
  const ms = value ? Date.parse(value) : Number.NaN;
  return Number.isFinite(ms) ? ms : null;
}

type StoredDefinitionWrite = { hash: string; writtenAt?: string };

const storedDefinitionWriteSchema = z.object({
  hash: z.string(),
  writtenAt: z.string().optional(),
});
type FullContentWriteTool = {
  harness: Harness;
  input: z.ZodType<{ filePath: string; content: string }>;
};
const FULL_CONTENT_WRITE_TOOLS: Readonly<
  Record<string, FullContentWriteTool | undefined>
> = Object.assign(Object.create(null), {
  Write: {
    harness: Harness.Claude,
    input: z
      .object({ file_path: z.string(), content: z.string() })
      .transform(({ file_path, content }) => ({
        filePath: file_path,
        content,
      })),
  },
  [OPENCODE_WRITE_TOOL_NAME]: {
    harness: Harness.OpenCode,
    input: z.object({ filePath: z.string(), content: z.string() }),
  },
} satisfies Record<string, FullContentWriteTool>);
const SKILL_FILE_NAME = "SKILL.md";
const PATH_SEPARATOR_RE = /[\\/]/;
const MARKDOWN_FILE_RE = /\.md$/i;
const SUBAGENT_DIRS: ReadonlySet<string> = new Set(OPENCODE_AGENT_SUBDIRS);
const COMMAND_DIRS: ReadonlySet<string> = new Set(OPENCODE_COMMAND_SUBDIRS);
