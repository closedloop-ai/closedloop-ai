import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import type { CodexRolloutLinkage } from "../src/main/collectors/codex/codex-subagent-rollouts.js";
import {
  type BatchHarnessCollector,
  createNormalizedSession,
  type FileHarnessCollector,
  type Harness,
  type HarnessCollector,
  type NormalizedSession,
  type NormalizedToolUse,
} from "../src/main/collectors/types.js";
import { createTempDirManager } from "./helpers/temp-dir.js";

export function makeSession(
  overrides: Partial<NormalizedSession> = {}
): NormalizedSession {
  const sessionId = overrides.sessionId ?? "test-session";
  return createNormalizedSession({
    sessionId,
    name: sessionId,
    cwd: "/test/project",
    model: "test-model",
    startedAt: "2026-01-01T00:00:00.000Z",
    endedAt: "2026-01-01T00:05:00.000Z",
    entrypoint: "claude",
    plans: [],
    ...overrides,
  });
}

export function makePopulatedSession(
  overrides: Partial<NormalizedSession> = {}
): NormalizedSession {
  return makeSession({
    sessionId: "test-session-1",
    name: "Test Session",
    cwd: "/workspace/test",
    model: "claude-sonnet-4-5",
    version: "1.0.0",
    gitBranch: "main",
    startedAt: "2026-06-07T10:00:00.000Z",
    endedAt: "2026-06-07T11:00:00.000Z",
    userMessages: 1,
    assistantMessages: 1,
    tokensByModel: {
      "claude-sonnet-4-5": {
        input: 100,
        output: 50,
        cacheRead: 10,
        cacheWrite: 5,
      },
    },
    messageTimestamps: ["2026-06-07T10:00:30.000Z"],
    tokenSeries: [
      {
        timestamp: "2026-06-07T10:00:30.000Z",
        model: "claude-sonnet-4-5",
        input: 100,
        output: 50,
        cacheRead: 10,
        cacheWrite: 5,
      },
    ],
    ...overrides,
  });
}

export function toolUse(
  name: string,
  timestamp: string | null
): NormalizedToolUse {
  return { name, timestamp };
}

export function codexLinkage(
  rolloutId: string,
  parentThreadId: string | null,
  depth: number | null = parentThreadId ? 1 : 0,
  sourcePath = `/codex/${rolloutId}.jsonl`,
  forkedFromId: string | null = null
): CodexRolloutLinkage {
  return {
    rolloutId,
    parentThreadId,
    depth,
    agentNickname: null,
    agentRole: null,
    forkedFromId,
    sourcePath,
  };
}

const tempDirManager = createTempDirManager("normalized-session-test-");

export function makeTempDir(prefix: string): string {
  return tempDirManager.makeTempDir(prefix);
}

export function cleanupTempDirs(): Promise<void> {
  return tempDirManager.cleanupTempDirs();
}

type FakeCollectorOptions = {
  sources?: string[];
  sessions?: NormalizedSession[];
  parse?: (source: string) => Promise<NormalizedSession[]>;
  sessionIdForSource?: (source: string) => string | null;
  isBurstArtifactSource?: (source: string) => boolean;
  listSourcesForRebuild?: () => string[];
  batch?: boolean;
  watchRoots?: string[];
};

export function fakeCollector(
  key: Harness,
  opts: FakeCollectorOptions & { batch: true }
): BatchHarnessCollector;
export function fakeCollector(
  key: Harness,
  opts?: FakeCollectorOptions
): HarnessCollector;
export function fakeCollector(
  key: Harness,
  opts: FakeCollectorOptions = {}
): HarnessCollector {
  const base = {
    key,
    cacheName: key,
    allowUnscopedSourceAdmission: true,
    watchRoots: () => opts.watchRoots ?? [],
    watchMatch: () => true,
    listSources: () => opts.sources ?? [],
    parse: opts.parse ?? (() => Promise.resolve(opts.sessions ?? [])),
  };
  if (opts.batch) {
    return {
      ...base,
      batch: true,
      listSourcesForRebuild: opts.listSourcesForRebuild,
    } satisfies BatchHarnessCollector;
  }
  return {
    ...base,
    sessionIdForSource: opts.sessionIdForSource,
    isBurstArtifactSource: opts.isBurstArtifactSource,
  } satisfies FileHarnessCollector;
}

export function writeJsonl(
  dir: string,
  name: string,
  lines: readonly unknown[]
): string {
  const filePath = path.join(dir, name);
  writeFileSync(
    filePath,
    `${lines.map((line) => JSON.stringify(line)).join("\n")}\n`,
    "utf8"
  );
  return filePath;
}

export function writeClaudeTranscript(
  sessionId: string,
  lines: unknown[],
  opts?: { subagents?: Record<string, unknown[]> }
): string {
  const projDir = mkdtempSync(path.join(os.tmpdir(), "claude-proj-"));
  const filePath = path.join(projDir, `${sessionId}.jsonl`);
  writeFileSync(
    filePath,
    `${lines.map((l) => JSON.stringify(l)).join("\n")}\n`,
    "utf8"
  );
  if (opts?.subagents) {
    const subDir = path.join(projDir, sessionId, "subagents");
    mkdirSync(subDir, { recursive: true });
    for (const [name, subLines] of Object.entries(opts.subagents)) {
      writeFileSync(
        path.join(subDir, `agent-${name}.jsonl`),
        `${subLines.map((l) => JSON.stringify(l)).join("\n")}\n`,
        "utf8"
      );
    }
  }
  return filePath;
}
