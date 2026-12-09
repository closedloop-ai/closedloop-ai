import { statSync } from "node:fs";
import path from "node:path";
import type { NormalizedParseQuality } from "@repo/lib/harness/parse-quality";
import { yieldToEventLoop } from "../engine/cooperative-yield.js";
import type {
  IngestStorePort,
  IngestStoreSnapshot,
} from "../engine/ingest-store-port.js";
import { mergeTokensByModel } from "../engine/merge-tokens-by-model.js";
import { corruptLineCount } from "../engine/parse-quality-scan.js";
import { findWorkflowJournals } from "../parsing/codex-workflow-scanner.js";
import { collectArtifacts } from "../parsing/parser-utils.js";
import type {
  FileHarnessCollector,
  NormalizedSession,
  NormalizedSubagent,
} from "../types.js";
import {
  getCodexArchivedDir,
  getCodexSessionsDir,
  listAllRolloutFiles,
  sessionIdFromRolloutPath,
} from "./codex-home.js";
import {
  codexZeroSessionParseKey,
  collectRolloutUsageSnapshotIdentities,
  parseRolloutFile,
} from "./codex-parser.js";
import {
  buildCodexChildrenById,
  type CodexRolloutLinkage,
  effectiveParentId,
  findCodexDescendants,
  findCodexParentSource,
  findCodexRootSource,
  mapCodexRolloutsById,
  maxCodexDescendantMtime,
  readCodexRolloutLinkage,
} from "./codex-subagent-rollouts.js";

export type CreateCodexCollectorOptions = {
  sessionsDir?: string;
  archivedDir?: string;
  listSources?: () => string[];
  linkageStore?: IngestStorePort;
};

export function createCodexCollector(
  options: CreateCodexCollectorOptions = {}
): FileHarnessCollector {
  let unreadableParseQuality: NormalizedParseQuality | undefined;
  const sessionsDir = options.sessionsDir ?? getCodexSessionsDir();
  const archivedDir = options.archivedDir ?? getCodexArchivedDir();
  const listSources = options.listSources ?? listAllRolloutFiles;
  const rolloutGraph = createRolloutGraphCache(
    listSources,
    options.linkageStore
  );
  const workflowMtimeByDir = new Map<string, number | null>();
  const memoizedWorkflowJournalMtime = (source: string): number | null => {
    const dir = path.dirname(source);
    const cached = workflowMtimeByDir.get(dir);
    if (cached !== undefined) {
      return cached;
    }
    const mtime = maxWorkflowJournalMtime(source);
    workflowMtimeByDir.set(dir, mtime);
    return mtime;
  };
  return {
    key: "codex",
    cacheName: "codex",
    watchRoots(): string[] {
      return [sessionsDir];
    },
    sourceRoots(): string[] {
      return [sessionsDir, archivedDir];
    },
    watchMatch(filename: string): boolean {
      return filename.endsWith(".jsonl");
    },
    sourcePathsForWatchEvent(root: string, filename: string): string[] {
      const source = path.join(root, filename);
      return [findCodexRootSource(source, listSources())];
    },
    listSources(): string[] {
      return listSources();
    },
    async prepareSourceBatch(sources: readonly string[]): Promise<void> {
      workflowMtimeByDir.clear();
      await rolloutGraph.prepareAsync(sources);
    },
    extraMtime: (source: string): number | null => {
      const workflowMtime = memoizedWorkflowJournalMtime(source);
      const descendantMtime = maxCodexDescendantMtime(
        source,
        rolloutGraph.sources(),
        rolloutGraph.byId(),
        rolloutGraph.childrenById(),
        rolloutGraph.linkageForSource(source)
      );
      return maxNullableMtime(workflowMtime, descendantMtime);
    },
    async parse(filePath: string): Promise<NormalizedSession[]> {
      unreadableParseQuality = undefined;
      const allSources = rolloutGraph.prepare(listSources());
      const byId = rolloutGraph.byId();
      const parent = findCodexParentSource(filePath, allSources, byId);
      if (parent) {
        return [];
      }
      const s = await parseRolloutFile(filePath, {
        onUnreadableParse: (quality) => {
          unreadableParseQuality = quality;
        },
      });
      if (!s) {
        return [];
      }
      await foldCodexDescendants(s, filePath, allSources, byId);
      return [s];
    },
    takeUnreadableParseQuality: (): NormalizedParseQuality | undefined => {
      const quality = unreadableParseQuality;
      unreadableParseQuality = undefined;
      return quality;
    },
    sessionIdForSource(source: string): string | null {
      return sessionIdFromRolloutPath(source);
    },
    zeroSessionParseKey: codexZeroSessionParseKey,
    isBurstArtifactSource(source: string): boolean {
      return (
        findCodexParentSource(
          source,
          rolloutGraph.sources(),
          rolloutGraph.byId(),
          rolloutGraph.linkageForSource(source)
        ) !== null
      );
    },
  };
}

type CodexRolloutGraphCache = {
  prepare(sources: readonly string[]): readonly string[];
  prepareAsync(sources: readonly string[]): Promise<readonly string[]>;
  sources(): readonly string[];
  byId(): ReturnType<typeof mapCodexRolloutsById>;
  childrenById(): ReturnType<typeof buildCodexChildrenById>;
  linkageForSource(
    source: string
  ): ReturnType<typeof readCodexRolloutLinkage> | undefined;
};

const LINKAGE_CACHE_VERSION = 1;
const ROLLOUT_GRAPH_KEY_DELIM = String.fromCharCode(0);

type PersistedLinkageEntry = {
  mtimeMs: number;
  size: number;
  linkage: ReturnType<typeof readCodexRolloutLinkage>;
};

function isStringOrNull(value: unknown): boolean {
  return value === null || typeof value === "string";
}

function isNumberOrNull(value: unknown): boolean {
  return value === null || typeof value === "number";
}

function isValidPersistedLinkageEntry(
  value: unknown,
  key: string
): value is PersistedLinkageEntry {
  if (typeof value !== "object" || value === null) {
    return false;
  }
  const entry = value as Record<string, unknown>;
  if (typeof entry.mtimeMs !== "number" || typeof entry.size !== "number") {
    return false;
  }
  const linkage = entry.linkage;
  if (typeof linkage !== "object" || linkage === null) {
    return false;
  }
  const fields = linkage as Record<string, unknown>;
  if (fields.sourcePath !== key) {
    return false;
  }
  if (typeof fields.rolloutId !== "string" || fields.rolloutId.length === 0) {
    return false;
  }
  return (
    isStringOrNull(fields.parentThreadId) &&
    isNumberOrNull(fields.depth) &&
    isStringOrNull(fields.agentNickname) &&
    isStringOrNull(fields.agentRole) &&
    isStringOrNull(fields.forkedFromId)
  );
}

function loadPersistedLinkage(
  store: IngestStorePort | undefined
): Map<string, PersistedLinkageEntry> {
  const hydrated = store?.hydrated;
  if (!hydrated || hydrated.version !== LINKAGE_CACHE_VERSION) {
    return new Map();
  }
  const valid = new Map<string, PersistedLinkageEntry>();
  for (const [key, entry] of Object.entries(hydrated.entries)) {
    if (isValidPersistedLinkageEntry(entry, key)) {
      valid.set(key, entry);
    }
  }
  return valid;
}

function savePersistedLinkage(
  store: IngestStorePort | undefined,
  cache: Map<string, PersistedLinkageEntry>
): void {
  if (!store) {
    return;
  }
  const snapshot: IngestStoreSnapshot = {
    version: LINKAGE_CACHE_VERSION,
    entries: Object.fromEntries(cache),
  };
  try {
    store.save(snapshot).catch(() => {});
  } catch {}
}

type RolloutLinkage = ReturnType<typeof readCodexRolloutLinkage>;
type RolloutStat = { mtimeMs: number; size: number };

const GRAPH_PREP_YIELD_EVERY = 256;

function statOneRolloutSource(
  source: string,
  statBySource: Map<string, RolloutStat>,
  keyParts: string[]
): void {
  try {
    const stat = statSync(source);
    statBySource.set(source, { mtimeMs: stat.mtimeMs, size: stat.size });
    keyParts.push(
      `${source}${ROLLOUT_GRAPH_KEY_DELIM}${stat.mtimeMs}${ROLLOUT_GRAPH_KEY_DELIM}${stat.size}`
    );
  } catch {
    keyParts.push(`${source}${ROLLOUT_GRAPH_KEY_DELIM}missing`);
  }
}

function statRolloutSources(sources: readonly string[]): {
  statBySource: Map<string, RolloutStat>;
  key: string;
} {
  const statBySource = new Map<string, RolloutStat>();
  const keyParts: string[] = [];
  for (const source of sources) {
    statOneRolloutSource(source, statBySource, keyParts);
  }
  return { statBySource, key: keyParts.join(ROLLOUT_GRAPH_KEY_DELIM) };
}

async function statRolloutSourcesAsync(sources: readonly string[]): Promise<{
  statBySource: Map<string, RolloutStat>;
  key: string;
}> {
  const statBySource = new Map<string, RolloutStat>();
  const keyParts: string[] = [];
  let sinceYield = 0;
  for (const source of sources) {
    if (++sinceYield >= GRAPH_PREP_YIELD_EVERY) {
      sinceYield = 0;
      await yieldToEventLoop();
    }
    statOneRolloutSource(source, statBySource, keyParts);
  }
  return { statBySource, key: keyParts.join(ROLLOUT_GRAPH_KEY_DELIM) };
}

function resolveRolloutLinkage(
  source: string,
  statBySource: Map<string, RolloutStat>,
  persistedLinkage: Map<string, PersistedLinkageEntry>
): { linkage: RolloutLinkage; dirty: boolean } {
  const stat = statBySource.get(source);
  const cached = stat ? persistedLinkage.get(source) : undefined;
  if (cached && cached.mtimeMs === stat?.mtimeMs && cached.size === stat.size) {
    return { linkage: cached.linkage, dirty: false };
  }
  const linkage = readCodexRolloutLinkage(source);
  if (stat) {
    persistedLinkage.set(source, {
      mtimeMs: stat.mtimeMs,
      size: stat.size,
      linkage,
    });
    return { linkage, dirty: true };
  }
  return { linkage, dirty: false };
}

function pruneMissingPersistedLinkage(
  persistedLinkage: Map<string, PersistedLinkageEntry>,
  statBySource: Map<string, RolloutStat>
): boolean {
  if (persistedLinkage.size <= statBySource.size) {
    return false;
  }
  let removed = false;
  for (const cachedSource of persistedLinkage.keys()) {
    if (!statBySource.has(cachedSource)) {
      persistedLinkage.delete(cachedSource);
      removed = true;
    }
  }
  return removed;
}

function buildRolloutByIdWithCache(
  sources: readonly string[],
  statBySource: Map<string, RolloutStat>,
  persistedLinkage: Map<string, PersistedLinkageEntry>
): { byId: Map<string, RolloutLinkage>; cacheDirty: boolean } {
  const byId = new Map<string, RolloutLinkage>();
  let cacheDirty = false;
  for (const source of sources) {
    const { linkage, dirty } = resolveRolloutLinkage(
      source,
      statBySource,
      persistedLinkage
    );
    if (dirty) {
      cacheDirty = true;
    }
    if (!byId.has(linkage.rolloutId)) {
      byId.set(linkage.rolloutId, linkage);
    }
  }
  if (pruneMissingPersistedLinkage(persistedLinkage, statBySource)) {
    cacheDirty = true;
  }
  return { byId, cacheDirty };
}

async function buildRolloutByIdWithCacheAsync(
  sources: readonly string[],
  statBySource: Map<string, RolloutStat>,
  persistedLinkage: Map<string, PersistedLinkageEntry>
): Promise<{ byId: Map<string, RolloutLinkage>; cacheDirty: boolean }> {
  const byId = new Map<string, RolloutLinkage>();
  let cacheDirty = false;
  let sinceYield = 0;
  for (const source of sources) {
    if (++sinceYield >= GRAPH_PREP_YIELD_EVERY) {
      sinceYield = 0;
      await yieldToEventLoop();
    }
    const { linkage, dirty } = resolveRolloutLinkage(
      source,
      statBySource,
      persistedLinkage
    );
    if (dirty) {
      cacheDirty = true;
    }
    if (!byId.has(linkage.rolloutId)) {
      byId.set(linkage.rolloutId, linkage);
    }
  }
  if (pruneMissingPersistedLinkage(persistedLinkage, statBySource)) {
    cacheDirty = true;
  }
  return { byId, cacheDirty };
}

function createRolloutGraphCache(
  listSources: () => string[],
  linkageStore?: IngestStorePort
): CodexRolloutGraphCache {
  let cachedKey = "";
  let cachedSources: readonly string[] = [];
  let cachedById = new Map<
    string,
    ReturnType<typeof readCodexRolloutLinkage>
  >();
  let cachedChildrenById: ReturnType<typeof buildCodexChildrenById> = new Map();
  let cachedBySourcePath = new Map<
    string,
    ReturnType<typeof readCodexRolloutLinkage>
  >();
  const persistedLinkage = loadPersistedLinkage(linkageStore);

  const applyBuild = (
    sources: readonly string[],
    key: string,
    byId: Map<string, RolloutLinkage>,
    cacheDirty: boolean
  ): void => {
    cachedKey = key;
    cachedSources = [...sources];
    cachedById = byId;
    cachedChildrenById = buildCodexChildrenById(byId);
    cachedBySourcePath = new Map();
    for (const linkage of byId.values()) {
      cachedBySourcePath.set(linkage.sourcePath, linkage);
    }
    if (cacheDirty) {
      savePersistedLinkage(linkageStore, persistedLinkage);
    }
  };

  const prepare = (sources: readonly string[]): readonly string[] => {
    const { statBySource, key } = statRolloutSources(sources);
    if (key === cachedKey) {
      return cachedSources;
    }
    const { byId, cacheDirty } = buildRolloutByIdWithCache(
      sources,
      statBySource,
      persistedLinkage
    );
    applyBuild(sources, key, byId, cacheDirty);
    return cachedSources;
  };

  const prepareAsync = async (
    sources: readonly string[]
  ): Promise<readonly string[]> => {
    const { statBySource, key } = await statRolloutSourcesAsync(sources);
    if (key === cachedKey) {
      return cachedSources;
    }
    const { byId, cacheDirty } = await buildRolloutByIdWithCacheAsync(
      sources,
      statBySource,
      persistedLinkage
    );
    applyBuild(sources, key, byId, cacheDirty);
    return cachedSources;
  };

  return {
    prepare,
    prepareAsync,
    sources: () =>
      cachedSources.length > 0 ? cachedSources : prepare(listSources()),
    byId: () => {
      if (cachedSources.length === 0) {
        prepare(listSources());
      }
      return cachedById;
    },
    childrenById: () => {
      if (cachedSources.length === 0) {
        prepare(listSources());
      }
      return cachedChildrenById;
    },
    linkageForSource: (source: string) => {
      if (cachedSources.length === 0) {
        prepare(listSources());
      }
      return cachedBySourcePath.get(source);
    },
  };
}

function buildCodexChildMeta(
  child: CodexRolloutLinkage
): Record<string, unknown> {
  const meta: Record<string, unknown> = {
    codexDepth: child.depth,
    codexParentThreadId: child.parentThreadId,
  };
  if (child.forkedFromId && !child.parentThreadId) {
    meta.codexForkedFromId = child.forkedFromId;
  }
  return meta;
}

export async function foldCodexDescendants(
  root: NormalizedSession,
  rootPath: string,
  allSources: readonly string[],
  sourcesByRolloutId = mapCodexRolloutsById(allSources)
): Promise<void> {
  const rootLinkage = readCodexRolloutLinkage(rootPath);
  const normalizedIdByRolloutId = new Map<string, string>([
    [rootLinkage.rolloutId, ""],
  ]);
  const subagents: NormalizedSubagent[] = [...(root.subagents ?? [])];
  const foldedToolUses = [...root.toolUses];
  const seenCompactionTimestamps = new Set(
    asCompactions(root)
      .map((c) => c.timestamp)
      .filter((t): t is string => t != null)
  );
  const replayedUsageIdentitiesBySource = new Map<string, Set<string>>();
  for (const child of findCodexDescendants(
    rootPath,
    allSources,
    sourcesByRolloutId
  )) {
    const forkedFromSource = child.forkedFromId
      ? sourcesByRolloutId.get(child.forkedFromId)?.sourcePath
      : null;
    let replayedUsageIdentities: Set<string> | undefined;
    if (forkedFromSource) {
      replayedUsageIdentities =
        replayedUsageIdentitiesBySource.get(forkedFromSource);
      if (!replayedUsageIdentities) {
        replayedUsageIdentities =
          await collectRolloutUsageSnapshotIdentities(forkedFromSource);
        replayedUsageIdentitiesBySource.set(
          forkedFromSource,
          replayedUsageIdentities
        );
      }
    }
    const parsedChild = await parseRolloutFile(child.sourcePath, {
      mergeWorkflowJournalTokens: false,
      replayedUsageIdentities,
    });
    if (!parsedChild) {
      continue;
    }
    const subagentId = child.rolloutId;
    normalizedIdByRolloutId.set(child.rolloutId, subagentId);
    for (const record of parsedChild.tokenSeries) {
      record.subagentId = subagentId;
    }
    const effectiveParent = effectiveParentId(child);
    const parentId = effectiveParent
      ? normalizedIdByRolloutId.get(effectiveParent)
      : null;
    const ownedToolUses = parsedChild.toolUses.map((toolUse) => ({
      ...toolUse,
      subagentId: toolUse.subagentId ?? subagentId,
    }));
    const childMeta = buildCodexChildMeta(child);
    subagents.push({
      id: subagentId,
      parentId: parentId || null,
      name:
        child.agentNickname ??
        child.agentRole ??
        parsedChild.name ??
        `Codex subagent ${child.rolloutId.slice(0, 8)}`,
      type: child.agentRole,
      task: parsedChild.name,
      startedAt: parsedChild.startedAt,
      endedAt: parsedChild.endedAt,
      status: "completed",
      nativeSubagentId: child.rolloutId,
      toolUses: ownedToolUses,
      tokensByModel: parsedChild.tokensByModel,
      tokenSeries: parsedChild.tokenSeries,
      metadata: childMeta,
    });
    foldedToolUses.push(...ownedToolUses);
    foldChildMcpCallEvidence(root, parsedChild, subagentId);
    mergeTokensByModel(root.tokensByModel, parsedChild.tokensByModel);
    root.tokenSeries.push(...parsedChild.tokenSeries);
    if (parsedChild.codexLastTokenUsage?.length) {
      root.codexLastTokenUsage = [
        ...(root.codexLastTokenUsage ?? []),
        ...parsedChild.codexLastTokenUsage,
      ];
    }
    root.usageExtras.reasoning_output_tokens +=
      parsedChild.usageExtras.reasoning_output_tokens;
    root.parseQuality = mergeParseQuality(
      root.parseQuality,
      parsedChild.parseQuality
    );
    foldChildCompactions(root, parsedChild, seenCompactionTimestamps);
  }
  root.toolUses = foldedToolUses;
  root.artifacts = collectArtifacts(root.toolUses, root.cwd);
  root.subagents = subagents;
}

function asCompactions(
  session: NormalizedSession
): Array<{ uuid: string | null; timestamp: string | null }> {
  return session.compactions as Array<{
    uuid: string | null;
    timestamp: string | null;
  }>;
}

function foldChildCompactions(
  root: NormalizedSession,
  child: NormalizedSession,
  seenTimestamps: Set<string>
): void {
  for (const compaction of asCompactions(child)) {
    if (compaction.timestamp && seenTimestamps.has(compaction.timestamp)) {
      continue;
    }
    if (compaction.timestamp) {
      seenTimestamps.add(compaction.timestamp);
    }
    root.compactions.push(compaction);
  }
}

function mergeParseQuality(
  target: NormalizedParseQuality | undefined,
  source: NormalizedParseQuality | undefined
): NormalizedParseQuality | undefined {
  if (!source) {
    return target;
  }
  if (!target) {
    return { ...source };
  }
  const childTruncatedFinalLines =
    (target.childTruncatedFinalLines ?? 0) +
    (source.childTruncatedFinalLines ?? 0) +
    (source.truncatedFinalLine ? 1 : 0);
  const descendantCorrupt = corruptLineCount(source);
  const foldedDescendantMalformedLines =
    (target.foldedDescendantMalformedLines ?? 0) +
    (source.foldedDescendantMalformedLines ?? 0) +
    Math.max(0, descendantCorrupt - (source.foldedChildMalformedLines ?? 0));
  const foldedChildMalformedLines =
    (target.foldedChildMalformedLines ?? 0) +
    (source.foldedChildMalformedLines ?? 0);
  return {
    totalLines: target.totalLines + source.totalLines,
    malformedLines: target.malformedLines + descendantCorrupt,
    truncatedFinalLine: target.truncatedFinalLine,
    ...(childTruncatedFinalLines > 0 ? { childTruncatedFinalLines } : {}),
    ...sumAdditiveParseCounters(target, source),
    ...(foldedChildMalformedLines > 0 ? { foldedChildMalformedLines } : {}),
    ...(foldedDescendantMalformedLines > 0
      ? { foldedDescendantMalformedLines }
      : {}),
  };
}

function maxNullableMtime(
  first: number | null,
  second: number | null
): number | null {
  if (first == null) {
    return second;
  }
  if (second == null) {
    return first;
  }
  return Math.max(first, second);
}

function maxWorkflowJournalMtime(source: string): number | null {
  let maxMtime: number | null = null;
  for (const journal of findWorkflowJournals(path.dirname(source))) {
    try {
      const mtime = statSync(journal).mtimeMs;
      maxMtime = maxMtime == null ? mtime : Math.max(maxMtime, mtime);
    } catch {}
  }
  return maxMtime;
}

const ADDITIVE_PARSE_COUNTERS = [
  "malformedRateLimits",
  "unknownRecords",
  "orphanedToolOutputs",
  "ambiguousToolOutputs",
] as const satisfies readonly (keyof NormalizedParseQuality)[];

type AdditiveParseCounter = (typeof ADDITIVE_PARSE_COUNTERS)[number];

function sumAdditiveParseCounters(
  target: NormalizedParseQuality,
  source: NormalizedParseQuality
): Partial<Record<AdditiveParseCounter, number>> {
  const summed: Partial<Record<AdditiveParseCounter, number>> = {};
  for (const key of ADDITIVE_PARSE_COUNTERS) {
    const total = (target[key] ?? 0) + (source[key] ?? 0);
    if (total > 0) {
      summed[key] = total;
    }
  }
  return summed;
}

function foldChildMcpCallEvidence(
  root: NormalizedSession,
  child: NormalizedSession,
  subagentId: string
): void {
  if (!child.mcpCallEvidence?.length) {
    return;
  }
  root.mcpCallEvidence = [
    ...(root.mcpCallEvidence ?? []),
    ...child.mcpCallEvidence.map((call) => ({
      ...call,
      subagentId: call.subagentId ?? subagentId,
    })),
  ];
}
