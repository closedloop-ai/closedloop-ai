import fs from "node:fs";
import path from "node:path";
import {
  buildOpencodeApiErrorRecord,
  buildOpencodeMessageRecord,
  buildOpencodeSessionRecord,
  buildOpencodeTokenRecord,
  buildOpencodeToolErrorRecord,
  buildOpencodeToolUseRecord,
  buildOpencodeTurnDurationRecord,
  type OpencodeMaterializedRecord,
  serializeOpencodeMaterializedRecord,
} from "@repo/lib/harness/opencode/opencode-materialized-record";
import type { NormalizedSession } from "@repo/lib/harness/types";
import {
  getOpenCodeDbWatchFiles,
  getOpenCodeHome,
} from "../collectors/opencode/opencode-home.js";
import type {
  OpencodeDroppedSession,
  OpencodeSessionLoad,
} from "../collectors/opencode/opencode-parse-failure.js";
import {
  loadOpencodeSessionsFromDb,
  type OpencodeParentLinkRead,
  OpencodeParentLinkReadStatus,
  readSessionParentLinks,
} from "../collectors/opencode/opencode-parser.js";
import {
  isChildSession,
  OPENCODE_SESSION_ID_PREFIX,
  rawSessionId,
  resolveRootRawId,
} from "../collectors/opencode/opencode-session-graph.js";
import {
  subagentFileKey,
  TRANSCRIPT_MAIN_FILE_KEY,
} from "./transcript-sync-types.js";

const OPENCODE_PROJECTION_REVISION = 4;

const TRANSCRIPT_MATERIALIZE_MAX_SESSION_BYTES = 256 * 1024 * 1024;

const MATERIALIZE_LOAD_LOG_PREFIX = "opencode materialize load";

export type OpencodeMaterializerDeps = {
  loadSessions?: () => OpencodeSessionLoad;
  readParentLinks?: () => OpencodeParentLinkRead;
  openCodeHome?: () => string;
  fsImpl?: OpencodeMaterializerFs;
  log?: (message: string) => void;
};

export function opencodeMaterializedRoot(stateDir: string): string {
  return path.join(stateDir, "transcript-materialized", "opencode");
}

export function opencodeMaterializerFingerprintPath(stateDir: string): string {
  return path.join(stateDir, "materialize-opencode-fingerprint.txt");
}

export function serializeSessionToJsonl(session: NormalizedSession): string {
  const records: OpencodeMaterializedRecord[] = [
    buildOpencodeSessionRecord({
      sessionId: session.sessionId,
      name: session.name,
      cwd: session.cwd,
      model: session.model,
      version: session.version,
      slug: session.slug,
      startedAt: session.startedAt,
      endedAt: session.endedAt,
      userMessages: session.userMessages,
      assistantMessages: session.assistantMessages,
      thinkingBlockCount: session.thinkingBlockCount,
      permissionMode: session.permissionMode,
      entrypoint: session.entrypoint,
      fileModifiedAt: session.fileModifiedAt,
      ...(session.fileCreatedAt === undefined
        ? {}
        : { fileCreatedAt: session.fileCreatedAt }),
      tokensByModel: session.tokensByModel,
      messageTimestamps: session.messageTimestamps,
      diffStats: session.diffStats,
    }),
  ];
  for (const message of session.messages) {
    records.push(buildOpencodeMessageRecord(message));
  }
  for (const toolUse of session.toolUses) {
    records.push(buildOpencodeToolUseRecord(toolUse));
  }
  for (const token of session.tokenSeries) {
    records.push(buildOpencodeTokenRecord(token));
  }
  for (const apiError of session.apiErrors) {
    records.push(buildOpencodeApiErrorRecord(apiError));
  }
  for (const toolError of session.toolResultErrors) {
    records.push(buildOpencodeToolErrorRecord(toolError));
  }
  for (const turn of session.turnDurations) {
    records.push(buildOpencodeTurnDurationRecord(turn));
  }
  return `${records.map(serializeOpencodeMaterializedRecord).join("\n")}\n`;
}

function fingerprintDbFiles(
  home: string,
  fsImpl: NonNullable<OpencodeMaterializerDeps["fsImpl"]>
): string {
  const parts: string[] = [`rev:${OPENCODE_PROJECTION_REVISION}`];
  for (const name of getOpenCodeDbWatchFiles()) {
    try {
      const stat = fsImpl.statSync(path.join(home, name));
      parts.push(`${name}:${stat.mtimeMs}:${stat.size}`);
    } catch {
      parts.push(`${name}:missing`);
    }
  }
  return parts.join("|");
}

function resolveTarget(
  session: NormalizedSession,
  parentById: ReadonlyMap<string, string | null>,
  rootCache: Map<string, string>
): { externalSessionId: string; fileKey: string } {
  const rawId = rawSessionId(session.sessionId);
  if (!isChildSession(rawId, parentById)) {
    return {
      externalSessionId: session.sessionId,
      fileKey: TRANSCRIPT_MAIN_FILE_KEY,
    };
  }
  const rootRawId = resolveRootRawId(rawId, parentById, rootCache);
  return {
    externalSessionId: `${OPENCODE_SESSION_ID_PREFIX}${rootRawId}`,
    fileKey: subagentFileKey(rawId),
  };
}

function assertContained(root: string, child: string): void {
  const relative = path.relative(root, child);
  if (relative.startsWith("..") || path.isAbsolute(relative)) {
    throw new Error(`materialize target escapes root: ${child}`);
  }
}

function writeSessionFile(
  root: string,
  externalSessionId: string,
  fileKey: string,
  body: string,
  fsImpl: NonNullable<OpencodeMaterializerDeps["fsImpl"]>
): void {
  const dir = path.join(root, externalSessionId);
  const filePath = path.join(dir, `${fileKey}.jsonl`);
  assertContained(root, filePath);
  try {
    if (
      fsImpl.existsSync(filePath) &&
      fsImpl.readFileSync(filePath, "utf8") === body
    ) {
      return;
    }
  } catch {}
  fsImpl.mkdirSync(dir, { recursive: true });
  const tempPath = path.join(
    dir,
    `.${fileKey}.jsonl.${process.pid}.${Date.now()}.tmp`
  );
  try {
    fsImpl.writeFileSync(tempPath, body);
    fsImpl.renameSync(tempPath, filePath);
  } catch (error) {
    try {
      fsImpl.rmSync(tempPath, { force: true });
    } catch {}
    throw error;
  }
}

type PlannedProjection = {
  session: NormalizedSession;
  externalSessionId: string;
  fileKey: string;
};

function planProjections(
  sessions: readonly NormalizedSession[],
  parentById: ReadonlyMap<string, string | null>,
  preserved: PreservedProjections,
  log: (message: string) => void
): {
  expected: Set<string>;
  planned: PlannedProjection[];
  allPlanned: boolean;
} {
  const expected = new Set<string>();
  const planned: PlannedProjection[] = [];
  const rootCache = new Map<string, string>();
  let allPlanned = true;
  for (const session of sessions) {
    try {
      const { externalSessionId, fileKey } = resolveTarget(
        session,
        parentById,
        rootCache
      );
      if (preserved.sessionDirs.has(externalSessionId)) {
        log(
          `opencode materialize withheld ${session.sessionId}: its root ${externalSessionId} failed to parse this load, so publishing it would archive a subagent under a session that has no record`
        );
        continue;
      }
      expected.add(projectionKey(externalSessionId, fileKey));
      planned.push({ session, externalSessionId, fileKey });
    } catch (error) {
      allPlanned = false;
      log(
        `opencode materialize skipped ${session.sessionId}: ${error instanceof Error ? error.message : String(error)}`
      );
    }
  }
  return { expected, planned, allPlanned };
}

function writePlannedProjections(
  planned: readonly PlannedProjection[],
  root: string,
  fsImpl: NonNullable<OpencodeMaterializerDeps["fsImpl"]>,
  log: (message: string) => void
): boolean {
  let allWritesSucceeded = true;
  for (const target of planned) {
    if (!writeOnePlannedProjection(target, root, fsImpl, log)) {
      allWritesSucceeded = false;
    }
  }
  return allWritesSucceeded;
}

function writeOnePlannedProjection(
  target: PlannedProjection,
  root: string,
  fsImpl: NonNullable<OpencodeMaterializerDeps["fsImpl"]>,
  log: (message: string) => void
): boolean {
  try {
    const body = serializeSessionToJsonl(target.session);
    if (body.length > TRANSCRIPT_MATERIALIZE_MAX_SESSION_BYTES) {
      log(
        `opencode materialize skipped ${target.session.sessionId}: projection ${body.length} bytes exceeds ${TRANSCRIPT_MATERIALIZE_MAX_SESSION_BYTES}-byte cap`
      );
      return false;
    }
    writeSessionFile(
      root,
      target.externalSessionId,
      target.fileKey,
      body,
      fsImpl
    );
    return true;
  } catch (error) {
    log(
      `opencode materialize skipped ${target.session.sessionId}: ${error instanceof Error ? error.message : String(error)}`
    );
    return false;
  }
}

export function materializeOpencodeTranscripts(
  stateDir: string,
  deps: OpencodeMaterializerDeps = {}
): void {
  const fsImpl = deps.fsImpl ?? fs;
  const log = deps.log ?? (() => undefined);
  const loadSessions =
    deps.loadSessions ??
    (() =>
      loadOpencodeSessionsFromDb(undefined, {
        log,
        logPrefix: MATERIALIZE_LOAD_LOG_PREFIX,
      }));
  const readParentLinks = deps.readParentLinks ?? readSessionParentLinks;
  const home = (deps.openCodeHome ?? getOpenCodeHome)();

  const fingerprint = fingerprintDbFiles(home, fsImpl);
  const fingerprintPath = opencodeMaterializerFingerprintPath(stateDir);
  let lastFingerprint: string | null = null;
  try {
    lastFingerprint = fsImpl.readFileSync(fingerprintPath, "utf8");
  } catch {
    lastFingerprint = null;
  }
  if (fingerprint === lastFingerprint) {
    return;
  }

  let load: OpencodeSessionLoad;
  let parentLinkRead: OpencodeParentLinkRead;
  try {
    load = loadSessions();
    parentLinkRead = readParentLinks();
  } catch (error) {
    log(
      `opencode materialize load failed: ${error instanceof Error ? error.message : String(error)}`
    );
    return;
  }

  if (parentLinkRead.status === OpencodeParentLinkReadStatus.Unreadable) {
    const cause = parentLinkRead.error;
    log(
      `opencode materialize skipped: parent linkage unreadable (${cause instanceof Error ? cause.message : String(cause)}); leaving projections and fingerprint untouched`
    );
    return;
  }

  const links =
    parentLinkRead.status === OpencodeParentLinkReadStatus.Linked
      ? parentLinkRead.links
      : [];
  const parentById = new Map<string, string | null>(
    links.map((link) => [link.sessionId, link.parentId])
  );
  const root = opencodeMaterializedRoot(stateDir);

  const preserved = buildPreservedProjections(load.droppedSessions);
  if (load.droppedSessions.length > 0) {
    log(
      `opencode materialize incomplete: ${load.droppedSessions.length} session(s) failed to parse (${load.droppedSessions.map((dropped) => dropped.sessionId).join(", ")}); preserving their existing projections and pruning the rest of the store`
    );
  }

  const { expected, planned, allPlanned } = planProjections(
    load.sessions,
    parentById,
    preserved,
    log
  );
  const pruneClean = pruneStaleProjections(
    root,
    expected,
    preserved,
    fsImpl,
    log
  );

  const writesOk = writePlannedProjections(planned, root, fsImpl, log);

  if (!(allPlanned && pruneClean && writesOk)) {
    return;
  }

  try {
    fsImpl.mkdirSync(path.dirname(fingerprintPath), { recursive: true });
    fsImpl.writeFileSync(fingerprintPath, fingerprint);
  } catch {}
}

function projectionKey(externalSessionId: string, fileKey: string): string {
  return `${externalSessionId}/${fileKey}`;
}

function pruneStaleProjections(
  root: string,
  expected: ReadonlySet<string>,
  preserved: PreservedProjections,
  fsImpl: NonNullable<OpencodeMaterializerDeps["fsImpl"]>,
  log: (message: string) => void
): boolean {
  let sessionDirs: OpencodeMaterializerDirent[];
  try {
    sessionDirs = fsImpl.readdirSync(root, { withFileTypes: true });
  } catch {
    return true;
  }
  let clean = true;
  for (const sessionDir of sessionDirs) {
    if (!sessionDir.isDirectory()) {
      continue;
    }
    if (preserved.sessionDirs.has(sessionDir.name)) {
      continue;
    }
    if (
      !pruneSessionDir(root, sessionDir.name, expected, preserved, fsImpl, log)
    ) {
      clean = false;
    }
  }
  return clean;
}

function pruneSessionDir(
  root: string,
  externalSessionId: string,
  expected: ReadonlySet<string>,
  preserved: PreservedProjections,
  fsImpl: NonNullable<OpencodeMaterializerDeps["fsImpl"]>,
  log: (message: string) => void
): boolean {
  const dirPath = path.join(root, externalSessionId);
  let entries: OpencodeMaterializerDirent[];
  try {
    entries = fsImpl.readdirSync(dirPath, { withFileTypes: true });
  } catch {
    return false;
  }
  let clean = true;
  for (const entry of entries) {
    if (!entry.isFile()) {
      continue;
    }
    if (isAbandonedPublishTemp(entry.name)) {
      reapAbandonedPublishTemp(dirPath, entry.name, fsImpl, log);
      continue;
    }
    if (!entry.name.endsWith(".jsonl")) {
      continue;
    }
    const fileKey = entry.name.slice(0, -".jsonl".length);
    if (expected.has(projectionKey(externalSessionId, fileKey))) {
      continue;
    }
    if (preserved.fileKeys.has(fileKey)) {
      continue;
    }
    try {
      fsImpl.rmSync(path.join(dirPath, entry.name), { force: true });
    } catch (error) {
      clean = false;
      log(
        `opencode materialize prune failed ${externalSessionId}/${entry.name}: ${error instanceof Error ? error.message : String(error)}`
      );
    }
  }
  return clean;
}

export type OpencodeMaterializerDirent = {
  name: string;
  isDirectory: () => boolean;
  isFile: () => boolean;
};

export type OpencodeMaterializerFs = {
  existsSync: (target: string) => boolean;
  statSync: (target: string) => { mtimeMs: number; size: number };
  mkdirSync: (target: string, options: { recursive: true }) => void;
  writeFileSync: (target: string, data: string) => void;
  readFileSync: (target: string, encoding: "utf8") => string;
  renameSync: (from: string, to: string) => void;
  rmSync: (target: string, options: { force: true }) => void;
  readdirSync: (
    target: string,
    options: { withFileTypes: true }
  ) => OpencodeMaterializerDirent[];
};

type PreservedProjections = {
  sessionDirs: ReadonlySet<string>;
  fileKeys: ReadonlySet<string>;
};

function buildPreservedProjections(
  droppedSessions: readonly OpencodeDroppedSession[]
): PreservedProjections {
  const sessionDirs = new Set<string>();
  const fileKeys = new Set<string>();
  for (const dropped of droppedSessions) {
    sessionDirs.add(`${OPENCODE_SESSION_ID_PREFIX}${dropped.sessionId}`);
    fileKeys.add(subagentFileKey(dropped.sessionId));
  }
  return { sessionDirs, fileKeys };
}

const PUBLISH_TEMP_RE = /\.(\d+)\.\d+\.tmp$/;

function isAbandonedPublishTemp(name: string): boolean {
  const match = PUBLISH_TEMP_RE.exec(name);
  return match !== null && match[1] !== String(process.pid);
}

function reapAbandonedPublishTemp(
  dirPath: string,
  name: string,
  fsImpl: NonNullable<OpencodeMaterializerDeps["fsImpl"]>,
  log: (message: string) => void
): void {
  try {
    fsImpl.rmSync(path.join(dirPath, name), { force: true });
  } catch (error) {
    log(
      `opencode materialize could not reap abandoned temp ${name}: ${error instanceof Error ? error.message : String(error)}`
    );
  }
}
