import { GROK_SPAWN_SUBAGENT_TOOL } from "@repo/lib/harness/delegation-tool-names";
import { mergeTokensByModel } from "../engine/merge-tokens-by-model.js";
import { foldChildParseQuality } from "../engine/parse-quality-scan.js";
import { collectArtifacts } from "../parsing/parser-utils.js";
import type {
  NormalizedSession,
  NormalizedSubagent,
  NormalizedToolUse,
} from "../types.js";
import type { GrokSubagentMeta } from "./grok-schemas.js";
import {
  type GrokSubagentIndex,
  readGrokSubagentMetas,
} from "./grok-subagent-index.js";

const COLLECTOR_IMPORT_FAILED_PREFIX = "collector grok import failed";

export type GrokChildParser = (
  sessionDir: string
) => Promise<NormalizedSession | null>;

export async function foldGrokSubagents(
  root: NormalizedSession,
  rootDir: string,
  index: GrokSubagentIndex,
  parseChild: GrokChildParser,
  log: (message: string) => void
): Promise<void> {
  const state: FoldState = {
    root,
    subagents: [...(root.subagents ?? [])],
    foldedToolUses: [...root.toolUses],
    ownToolUsesByDir: new Map([[rootDir, root.toolUses]]),
    subagentIdByDir: new Map([[rootDir, null]]),
    queue: [rootDir],
  };
  const before = state.subagents.length;
  for (let dir = state.queue.shift(); dir; dir = state.queue.shift()) {
    const childDirs = index.childDirsOf(dir);
    for (const { metaPath, meta } of readGrokSubagentMetas(dir)) {
      if (!meta) {
        log(
          `${COLLECTOR_IMPORT_FAILED_PREFIX}: skipped subagent meta ${metaPath}; it is unreadable or lacks subagent_id and child_session_id, so that subagent is not folded into this session`
        );
        continue;
      }
      const childDir = childDirs.get(meta.child_session_id);
      if (childDir && !state.subagentIdByDir.has(childDir)) {
        const child = await parseChild(childDir);
        if (child) {
          foldChild(state, dir, childDir, meta, child);
        }
      }
    }
  }
  if (state.subagents.length === before) {
    return;
  }
  root.subagents = state.subagents;
  root.toolUses = state.foldedToolUses;
  root.artifacts = collectArtifacts(state.foldedToolUses, root.cwd);
}

type FoldState = {
  root: NormalizedSession;
  subagents: NormalizedSubagent[];
  foldedToolUses: NormalizedToolUse[];
  ownToolUsesByDir: Map<string, readonly NormalizedToolUse[]>;
  subagentIdByDir: Map<string, string | null>;
  queue: string[];
};

function foldChild(
  state: FoldState,
  parentDir: string,
  childDir: string,
  meta: GrokSubagentMeta,
  child: NormalizedSession
): void {
  const { root } = state;
  const subagentId = meta.child_session_id;
  state.subagentIdByDir.set(childDir, subagentId);
  state.ownToolUsesByDir.set(childDir, child.toolUses);
  state.queue.push(childDir);
  const ownedToolUses = child.toolUses.map((toolUse) => ({
    ...toolUse,
    subagentId: toolUse.subagentId ?? subagentId,
  }));
  for (const record of child.tokenSeries) {
    record.subagentId = subagentId;
  }
  const spawnedBy = spawnToolUseId(
    state.ownToolUsesByDir.get(parentDir) ?? [],
    meta
  );
  state.subagents.push({
    id: subagentId,
    parentId: state.subagentIdByDir.get(parentDir) ?? null,
    childSessionId: meta.child_session_id,
    name: meta.subagent_type || child.name,
    type: meta.subagent_type || null,
    task: meta.description || null,
    startedAt: child.startedAt,
    endedAt: child.endedAt,
    status: "completed",
    nativeSubagentId: meta.subagent_id,
    toolUses: ownedToolUses,
    tokensByModel: child.tokensByModel,
    tokenSeries: child.tokenSeries,
    ...(spawnedBy ? { metadata: { spawnedByToolUseId: spawnedBy } } : {}),
  });
  state.foldedToolUses.push(...ownedToolUses);
  mergeTokensByModel(root.tokensByModel, child.tokensByModel);
  root.tokenSeries.push(...child.tokenSeries);
  if (root.parseQuality && child.parseQuality) {
    foldChildParseQuality(root.parseQuality, child.parseQuality);
  }
}

function spawnToolUseId(
  parentToolUses: readonly NormalizedToolUse[],
  meta: GrokSubagentMeta
): string | null {
  const ids = new Set([meta.child_session_id, meta.subagent_id]);
  const matches = parentToolUses.filter(
    (toolUse) =>
      toolUse.name === GROK_SPAWN_SUBAGENT_TOOL &&
      toolUse.providerToolUseId &&
      outputNamesAny(toolUse.output, ids)
  );
  return matches.length === 1 ? (matches[0]?.providerToolUseId ?? null) : null;
}

function outputNamesAny(output: unknown, ids: ReadonlySet<string>): boolean {
  if (output === undefined || output === null) {
    return false;
  }
  const text = typeof output === "string" ? output : JSON.stringify(output);
  for (const id of ids) {
    if (text.includes(id)) {
      return true;
    }
  }
  return false;
}
