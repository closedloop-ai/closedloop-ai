import fs from "node:fs";
import path from "node:path";
import type { HistoricalParseWorkerResumePoint } from "../engine/historical-parse-worker-protocol.js";
import {
  type BatchHarnessCollector,
  CollectorParseScope,
  type CollectorParseSideReport,
  type NormalizedSession,
} from "../types.js";
import {
  getOpenCodeDbPath,
  getOpenCodeDbWatchFiles,
  getOpenCodeHome,
} from "./opencode-home.js";
import type { OpencodeSessionLoad } from "./opencode-parse-failure.js";
import {
  loadOpencodeSessionsFromDb,
  type OpencodeParentLinkRead,
  OpencodeParentLinkReadStatus,
  readSessionParentLinks,
} from "./opencode-parser.js";
import { foldOpencodeSubagents } from "./opencode-subagent-fold.js";
import type {
  OpencodeWithheldSubagentReport,
  OpencodeWithheldSubagentRoot,
} from "./opencode-withheld-subagents.js";

export function createOpencodeCollector(opts?: {
  fingerprintPath?: string;
  dataDir?: string;
  dataDirs?: readonly string[];
  log?: (message: string) => void;
  readParentLinks?: (dbPath: string) => OpencodeParentLinkRead;
  recordWithheld?: (
    report: OpencodeWithheldSubagentReport
  ) => void | Promise<void>;
  hasRecordedWithheldScan?: (dbPath: string) => boolean;
}): BatchHarnessCollector {
  const fingerprintPath = opts?.fingerprintPath;
  const log = opts?.log ?? (() => undefined);
  const recordWithheld = opts?.recordWithheld ?? (() => undefined);
  const hasRecordedWithheldScan =
    opts?.hasRecordedWithheldScan ?? ((): boolean => true);
  const readParentLinks = opts?.readParentLinks ?? readSessionParentLinks;
  const overrideDataDirs = resolveOverrideDataDirs(opts);
  if (overrideDataDirs && overrideDataDirs.length > 1 && fingerprintPath) {
    throw new Error(
      "opencode collector: fingerprintPath holds ONE high-water mark and cannot describe multiple data dirs"
    );
  }
  const resolveHomes = (): readonly string[] =>
    overrideDataDirs ?? [getOpenCodeHome()];
  const resolveDbPaths = (): string[] =>
    overrideDataDirs
      ? overrideDataDirs.map((dir) => path.join(dir, "opencode.db"))
      : [getOpenCodeDbPath()];
  const ingestByStore = new Map<string, OpencodeIngestState>();

  function ingestFor(dbPath: string): OpencodeIngestState {
    const existing = ingestByStore.get(dbPath);
    if (existing) {
      return existing;
    }
    const created = createOpencodeIngestState();
    ingestByStore.set(dbPath, created);
    return created;
  }

  function loadPersistedFingerprint(): string | null {
    if (!fingerprintPath) {
      return null;
    }
    try {
      return fs.readFileSync(fingerprintPath, "utf8");
    } catch {
      return null;
    }
  }

  function persistFingerprint(fingerprint: string): void {
    if (!fingerprintPath) {
      return;
    }
    try {
      fs.mkdirSync(path.dirname(fingerprintPath), { recursive: true });
      fs.writeFileSync(fingerprintPath, fingerprint);
    } catch {}
  }

  function ensureSeeded(dbPath: string): void {
    const ingest = ingestFor(dbPath);
    if (ingest.seeded) {
      return;
    }
    ingest.seeded = true;
    ingest.lastFingerprint = loadPersistedFingerprint();
    if (ingest.lastFingerprint === null) {
      return;
    }
    if (hasRecordedWithheldScan(dbPath)) {
      return;
    }
    ingest.lastFingerprint = null;
    log(
      `collector opencode rescanning store for withheld-subagent verdict (no prior scan): ${dbPath}`
    );
  }

  function resolveReportStore(
    report: CollectorParseSideReport
  ): string | undefined {
    if (report.sourcePath) {
      return report.sourcePath;
    }
    const dbPaths = resolveDbPaths();
    if (dbPaths.length === 1) {
      return dbPaths[0];
    }
    return report.withheldOpencodeSubagents?.sourcePath;
  }

  async function applyWithheldReport(
    report: OpencodeWithheldSubagentReport,
    ownsSealLatch = true
  ): Promise<void> {
    const ingest = ingestFor(report.sourcePath);
    try {
      await recordWithheld(report);
      if (ownsSealLatch) {
        ingest.withheldRecordFailed = false;
      }
    } catch (error) {
      if (ownsSealLatch) {
        ingest.withheldRecordFailed = true;
      }
      log(
        `collector opencode withheld-subagent record failed: ${error instanceof Error ? error.message : String(error)}`
      );
    }
  }

  function fingerprintDbFiles(home: string): string {
    const parts: string[] = [];
    for (const name of getOpenCodeDbWatchFiles()) {
      try {
        const stat = fs.statSync(path.join(home, name));
        parts.push(`${name}:${stat.mtimeMs}:${stat.size}`);
      } catch {
        parts.push(`${name}:missing`);
      }
    }
    return parts.join("|");
  }

  function fingerprintForSource(dbPath: string): string {
    return fingerprintDbFiles(path.dirname(dbPath));
  }

  return {
    key: "opencode",
    cacheName: "opencode",
    batch: true,

    watchRoots(): string[] {
      return [...resolveHomes()];
    },

    watchMatch(filename: string): boolean {
      return getOpenCodeDbWatchFiles().some(
        (n) => filename === n || filename.endsWith(`/${n}`)
      );
    },

    sourcePathsForWatchEvent(): string[] {
      return resolveDbPaths();
    },

    listSources(): string[] {
      const sources: string[] = [];
      for (const dbPath of resolveDbPaths()) {
        ensureSeeded(dbPath);
        if (!fs.existsSync(dbPath)) {
          continue;
        }
        if (
          fingerprintForSource(dbPath) === ingestFor(dbPath).lastFingerprint
        ) {
          continue;
        }
        sources.push(dbPath);
      }
      return sources;
    },

    async parse(dbPath: string): Promise<NormalizedSession[]> {
      let load: OpencodeSessionLoad;
      try {
        load = loadOpencodeSessionsFromDb(dbPath, { log });
      } catch (error) {
        const detail = error instanceof Error ? error.message : String(error);
        log(
          `collector opencode import failed: OpenCode session store unreadable at ${dbPath} (${detail}); skipping this import tick so a short read is not sealed in by the fingerprint`
        );
        return Promise.reject(
          new Error(
            `OpenCode session store unreadable at ${dbPath}; skipping this import tick so a short read is not sealed in by the fingerprint`,
            { cause: error }
          )
        );
      }
      const sessions = load.sessions;
      const parentLinks = readParentLinks(dbPath);
      if (parentLinks.status === OpencodeParentLinkReadStatus.Unreadable) {
        const cause = parentLinks.error;
        const detail = cause instanceof Error ? cause.message : String(cause);
        log(
          `collector opencode import failed: OpenCode parent linkage unreadable at ${dbPath} (${detail}); skipping this import tick so subagents are not flattened`
        );
        return Promise.reject(
          new Error(
            `OpenCode parent linkage unreadable at ${dbPath}; skipping this import tick so subagents are not flattened`,
            { cause }
          )
        );
      }
      const links =
        parentLinks.status === OpencodeParentLinkReadStatus.Linked
          ? parentLinks.links
          : [];
      const withheld: OpencodeWithheldSubagentRoot[] = [];
      const roots = foldOpencodeSubagents(sessions, links, {
        droppedRoots: new Map(
          load.droppedSessions.map((dropped) => [
            dropped.sessionId,
            dropped.reason,
          ])
        ),
        log,
        onWithheld: (record) => withheld.push(record),
      });
      await applyWithheldReport({ sourcePath: dbPath, roots: withheld });
      return roots;
    },

    applyParseSideReport(report): Promise<void> {
      const store = resolveReportStore(report);
      for (const dbPath of resolveDbPaths()) {
        ingestFor(dbPath).unattributedSideReport = store === undefined;
      }
      if (store === undefined) {
        log(
          "collector opencode import failed: parse side-report names no store and more than one is configured; refusing every seal this pass so a short load is not sealed in"
        );
        return Promise.resolve();
      }
      const ingest = ingestFor(store);
      const ownsSealGate = report.scope !== CollectorParseScope.Rebuild;
      if (ownsSealGate) {
        ingest.truncatedByBudget = Boolean(report.droppedSessions);
        ingest.pendingResumeAfter = report.resumeAfter;
      }
      if (!report.withheldOpencodeSubagents) {
        return Promise.resolve();
      }
      return applyWithheldReport(
        report.withheldOpencodeSubagents,
        ownsSealGate
      );
    },

    sourceFingerprint(source): string {
      return fingerprintForSource(source);
    },

    resumeAfterForSource(source): HistoricalParseWorkerResumePoint | undefined {
      const confirmed = ingestFor(source).confirmedResumeAfter;
      if (!confirmed) {
        return undefined;
      }
      return confirmed.fingerprint === fingerprintForSource(source)
        ? confirmed.point
        : undefined;
    },

    markSourceImported(source, snapshot): boolean {
      const ingest = ingestFor(source);
      ingest.confirmedResumeAfter = ingest.pendingResumeAfter
        ? {
            point: ingest.pendingResumeAfter,
            fingerprint: snapshot?.fingerprint ?? fingerprintForSource(source),
          }
        : undefined;
      if (ingest.unattributedSideReport) {
        return false;
      }
      if (ingest.withheldRecordFailed) {
        return false;
      }
      if (ingest.truncatedByBudget) {
        return false;
      }
      const currentFingerprint = fingerprintForSource(source);
      if (
        snapshot?.fingerprint &&
        snapshot.fingerprint !== currentFingerprint
      ) {
        return false;
      }
      ingest.lastFingerprint = snapshot?.fingerprint ?? currentFingerprint;
      ingest.seeded = true;
      persistFingerprint(ingest.lastFingerprint);
      return true;
    },

    resetIngestState(): void {
      ingestByStore.clear();
      if (!fingerprintPath) {
        return;
      }
      try {
        fs.rmSync(fingerprintPath, { force: true });
      } catch {}
    },

    listSourcesForRebuild(): string[] {
      return resolveDbPaths().filter((dbPath) => fs.existsSync(dbPath));
    },
  };
}

type OpencodeIngestState = {
  lastFingerprint: string | null;
  seeded: boolean;
  withheldRecordFailed: boolean;
  truncatedByBudget: boolean;
  pendingResumeAfter: HistoricalParseWorkerResumePoint | undefined;
  confirmedResumeAfter: ConfirmedResumePoint | undefined;
  unattributedSideReport: boolean;
};

function createOpencodeIngestState(): OpencodeIngestState {
  return {
    lastFingerprint: null,
    seeded: false,
    withheldRecordFailed: false,
    truncatedByBudget: false,
    pendingResumeAfter: undefined,
    confirmedResumeAfter: undefined,
    unattributedSideReport: false,
  };
}

type ConfirmedResumePoint = {
  point: HistoricalParseWorkerResumePoint;
  fingerprint: string;
};

function resolveOverrideDataDirs(opts?: {
  dataDir?: string;
  dataDirs?: readonly string[];
}): readonly string[] | null {
  if (opts?.dataDir !== undefined && opts?.dataDirs !== undefined) {
    throw new Error(
      "opencode collector: pass dataDir or dataDirs, never both — they would disagree about which stores exist"
    );
  }
  if (opts?.dataDirs !== undefined) {
    return opts.dataDirs;
  }
  return opts?.dataDir === undefined ? null : [opts.dataDir];
}
