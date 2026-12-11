import { collectArtifacts } from "@repo/lib/harness/parser-utils";
import { mergeTokensByModel } from "../engine/merge-tokens-by-model.js";
import type {
  NormalizedSession,
  NormalizedSubagent,
  NormalizedTokenRecord,
  NormalizedToolUse,
} from "../types.js";
import type { OpencodeSessionLink } from "./opencode-parser.js";
import {
  isChildSession,
  rawSessionId,
  resolveRootRawId,
} from "./opencode-session-graph.js";
import {
  buildWithheldSubagentRoot,
  type OpencodeWithheldSubagentRoot,
} from "./opencode-withheld-subagents.js";

const EMPTY_DROPPED_ROOTS: ReadonlyMap<string, string> = new Map<
  string,
  string
>();

function buildSubagentFromChild(
  child: NormalizedSession,
  parentById: ReadonlyMap<string, string | null>,
  isFoldedRoot: (rawId: string) => boolean
): {
  subagent: NormalizedSubagent;
  ownedToolUses: NormalizedToolUse[];
  ownedTokenSeries: NormalizedTokenRecord[];
} {
  const childRawId = rawSessionId(child.sessionId);
  const directParent = parentById.get(childRawId);
  const parentId =
    directParent && isFoldedRoot(directParent) === false ? directParent : null;
  const ownedToolUses: NormalizedToolUse[] = child.toolUses.map((toolUse) => ({
    ...toolUse,
    subagentId: toolUse.subagentId ?? childRawId,
  }));
  const ownedTokenSeries: NormalizedTokenRecord[] = child.tokenSeries.map(
    (record) => ({
      ...record,
      subagentId: record.subagentId ?? childRawId,
    })
  );
  const subagent: NormalizedSubagent = {
    id: childRawId,
    parentId,
    childSessionId: child.sessionId,
    name: child.name,
    task: child.name,
    startedAt: child.startedAt,
    endedAt: child.endedAt,
    status: "completed",
    nativeSubagentId: childRawId,
    toolUses: ownedToolUses,
    tokensByModel: child.tokensByModel,
    tokenSeries: ownedTokenSeries,
  };
  return { subagent, ownedToolUses, ownedTokenSeries };
}

export type OpencodeSubagentFoldOptions = {
  droppedRoots?: ReadonlyMap<string, string>;
  log?: (message: string) => void;
  onWithheld?: (withheld: OpencodeWithheldSubagentRoot) => void;
};

export function foldOpencodeSubagents(
  sessions: readonly NormalizedSession[],
  links: readonly OpencodeSessionLink[],
  options: OpencodeSubagentFoldOptions = {}
): NormalizedSession[] {
  const parentById = new Map<string, string | null>(
    links.map((link) => [link.sessionId, link.parentId])
  );
  const foldedRootIds = new Set<string>();
  const rootCache = new Map<string, string>();
  for (const session of sessions) {
    const rawId = rawSessionId(session.sessionId);
    if (isChildSession(rawId, parentById)) {
      foldedRootIds.add(resolveRootRawId(rawId, parentById, rootCache));
    }
  }
  const isFoldedRoot = (rawId: string): boolean => foldedRootIds.has(rawId);

  const roots: NormalizedSession[] = [];
  const childrenByRootId = new Map<string, NormalizedSession[]>();
  for (const session of sessions) {
    const rawId = rawSessionId(session.sessionId);
    if (isChildSession(rawId, parentById)) {
      const rootRawId = resolveRootRawId(rawId, parentById, rootCache);
      const bucket = childrenByRootId.get(rootRawId);
      if (bucket) {
        bucket.push(session);
      } else {
        childrenByRootId.set(rootRawId, [session]);
      }
    } else {
      roots.push(session);
    }
  }

  for (const root of roots) {
    const rootRawId = rawSessionId(root.sessionId);
    const children = childrenByRootId.get(rootRawId);
    if (!children) {
      continue;
    }
    foldChildrenIntoRoot(root, children, parentById, isFoldedRoot);
  }
  reemitOrphanedChildren(roots, childrenByRootId, options);
  return roots;
}

function foldChildrenIntoRoot(
  root: NormalizedSession,
  children: readonly NormalizedSession[],
  parentById: ReadonlyMap<string, string | null>,
  isFoldedRoot: (rawId: string) => boolean
): void {
  const subagents: NormalizedSubagent[] = [...(root.subagents ?? [])];
  const foldedToolUses: NormalizedToolUse[] = [...root.toolUses];
  const foldedTokenSeries: NormalizedTokenRecord[] = [...root.tokenSeries];
  for (const child of children) {
    const { subagent, ownedToolUses, ownedTokenSeries } =
      buildSubagentFromChild(child, parentById, isFoldedRoot);
    subagents.push(subagent);
    foldedToolUses.push(...ownedToolUses);
    foldedTokenSeries.push(...ownedTokenSeries);
    mergeTokensByModel(root.tokensByModel, child.tokensByModel);
  }
  root.subagents = subagents;
  root.toolUses = foldedToolUses;
  root.tokenSeries = foldedTokenSeries;
  root.artifacts = collectArtifacts(foldedToolUses, root.cwd);
}

function reemitOrphanedChildren(
  roots: NormalizedSession[],
  childrenByRootId: ReadonlyMap<string, NormalizedSession[]>,
  options: OpencodeSubagentFoldOptions
): void {
  const emittedRootIds = new Set(
    roots.map((root) => rawSessionId(root.sessionId))
  );
  const droppedRoots = options.droppedRoots ?? EMPTY_DROPPED_ROOTS;
  const log = options.log ?? (() => undefined);
  for (const [rootRawId, children] of childrenByRootId) {
    if (emittedRootIds.has(rootRawId)) {
      continue;
    }
    const reason = droppedRoots.get(rootRawId);
    if (reason !== undefined) {
      log(
        `collector opencode import failed: withheld ${children.length} subagent session(s) under root ${rootRawId} because that root row could not be parsed; re-emitting them at top level would misreport them as their own sessions`
      );
      options.onWithheld?.(
        buildWithheldSubagentRoot(rootRawId, reason, children)
      );
      continue;
    }
    roots.push(...children);
  }
}
