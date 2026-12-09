import fs from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { type ElectronApplication, expect } from "@playwright/test";

export const PerfLane = {
  Desktop: "desktop",
  DesktopImport: "desktop-import",
} as const;
export type PerfLane = (typeof PerfLane)[keyof typeof PerfLane];
const PERF_RUN_MANIFEST_FILE_NAME = "manifest.json";

export const DESKTOP_USER_DATA_DIR_ENV = "CLOSEDLOOP_DESKTOP_USER_DATA_DIR";

export const WORKLOAD_MARKS_FILE_NAME = "workload-marks.jsonl";

export const PerfSurface = {
  Dashboard: "dashboard",
  Sessions: "sessions",
  Branches: "branches",
  Agents: "agents",
} as const;
export type PerfSurface = (typeof PerfSurface)[keyof typeof PerfSurface];

export const WORKLOAD_PHASES_FILE_NAME = "workload-phases.jsonl";

export const DESKTOP_DB_FILE_NAME = "agent-dashboard.sqlite";

export const DESKTOP_SETTINGS_FILE_NAME = "desktop-settings.json";

export const TIMEOUT_STEP_SUFFIX = ":timeout";

export const SESSIONS_PAGE_SIZE = 25;

export const GRACEFUL_CLOSE_MS = 120_000;

export const EMPTY_COLLECTOR_HOMES_DIR_NAME = "collector-homes";

export const COLLECTOR_HOME_ENV = {
  CLAUDE_HOME: "claude",
  CLAUDE_DESKTOP_SESSIONS_HOME: "claude-desktop-sessions",
  CODEX_HOME: "codex",
  COPILOT_HOME: "copilot",
  COPILOT_VSCODE_STORAGE_DIR: "copilot-vscode",
  CURSOR_HOME: "cursor",
  OPENCODE_DATA_DIR: "opencode",
  OPENCODE_CONFIG_DIR: "opencode-config",
  GROK_HOME: "grok",
} as const;

export type ClosableApp = {
  app: ElectronApplication;
  cleanup: () => Promise<void>;
};

export function requireAbsoluteDirEnv(name: string, remedy: string): string {
  const value = process.env[name];
  if (!value?.trim()) {
    throw new Error(`${name} is not set. ${remedy}`);
  }
  const trimmed = value.trim();
  if (!path.isAbsolute(trimmed)) {
    throw new Error(
      `${name} must be an absolute path (got "${trimmed}"). ${remedy}`
    );
  }
  return trimmed;
}

export function writeRunManifest(
  runDir: string,
  lane: string,
  details: Readonly<Record<string, string>> = {}
): void {
  fs.writeFileSync(
    path.join(runDir, PERF_RUN_MANIFEST_FILE_NAME),
    `${JSON.stringify({ ...details, lane }, null, 2)}\n`,
    "utf8"
  );
}

export function appendJsonlRow(
  runDir: string,
  fileName: string,
  row: object
): void {
  fs.appendFileSync(
    path.join(runDir, fileName),
    `${JSON.stringify(row)}\n`,
    "utf8"
  );
}

export function appendMark(runDir: string, step: string, ms: number): void {
  appendJsonlRow(runDir, WORKLOAD_MARKS_FILE_NAME, {
    step,
    ms,
    ts: Date.now(),
  });
}

export function appendPhase(
  runDir: string,
  phase: {
    surface: PerfSurface;
    step: string;
    ms: number;
    startedAtEpochMs: number;
    endedAtEpochMs: number;
  }
): void {
  appendJsonlRow(runDir, WORKLOAD_PHASES_FILE_NAME, phase);
}

export async function closeAppForProfileWrite(
  launched: ClosableApp
): Promise<void> {
  const closed = launched.app.close();
  closed.catch(() => {});
  const settled = await Promise.race([
    closed.then(
      () => true,
      () => false
    ),
    new Promise<boolean>((resolve) => {
      setTimeout(() => resolve(false), GRACEFUL_CLOSE_MS).unref();
    }),
  ]);
  if (!settled) {
    console.warn(
      `[perf] the app did not exit within ${GRACEFUL_CLOSE_MS}ms; CPU profiles may be truncated.`
    );
  }
  try {
    await launched.cleanup();
  } catch (error) {
    console.warn(`[perf] cleanup backstop failed: ${describeError(error)}`);
  }
}

export function describeError(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

export function resolveCollectorHomes(options: {
  runDir: string;
  transcriptSourceDir?: string;
}): Record<string, string> {
  const emptyHomesRoot = path.join(
    options.runDir,
    EMPTY_COLLECTOR_HOMES_DIR_NAME
  );
  const homes: Record<string, string> = {};
  for (const [envName, dirName] of Object.entries(COLLECTOR_HOME_ENV)) {
    const sourceHome = options.transcriptSourceDir
      ? path.join(options.transcriptSourceDir, dirName)
      : null;
    if (sourceHome && fs.existsSync(sourceHome)) {
      homes[envName] = sourceHome;
      continue;
    }
    const emptyHome = path.join(emptyHomesRoot, dirName);
    fs.mkdirSync(emptyHome, { recursive: true });
    homes[envName] = emptyHome;
  }
  return homes;
}

export function assertCollectorHomesIsolated(
  homes: Record<string, string>,
  allowedRoots: readonly string[]
): void {
  for (const envName of Object.keys(COLLECTOR_HOME_ENV)) {
    const home = homes[envName];
    expect(home, `${envName} must be mapped before launch`).toBeTruthy();
    expect(
      allowedRoots.some((root) => isInside(root, home)),
      `${envName}="${home}" escapes every directory this run owns (${allowedRoots.join(", ")}) — the app would read the operator's live transcripts.`
    ).toBe(true);
    expect(
      fs.existsSync(home),
      `${envName}="${home}" does not exist; the collector would fall back to its default home.`
    ).toBe(true);
  }
}

export function isInside(root: string, target: string): boolean {
  const relative = path.relative(path.resolve(root), path.resolve(target));
  return (
    relative !== "" && !relative.startsWith("..") && !path.isAbsolute(relative)
  );
}

function readSandboxSessionCount(dbPath: string): number {
  let db: DatabaseSync;
  try {
    db = new DatabaseSync(dbPath, { readOnly: true });
  } catch (error) {
    throw new Error(
      `Cannot open ${dbPath}: ${describeError(error)}. Rebuild the sandbox with ` +
        "`node apps/desktop/scripts/perf-prepare-dataset.mjs`."
    );
  }
  let row: Record<string, unknown> | undefined;
  try {
    row = db.prepare("SELECT COUNT(*) AS total FROM sessions").get();
  } catch (error) {
    throw new Error(
      `${dbPath} has no readable \`sessions\` table (${describeError(error)}). ` +
        `${DESKTOP_USER_DATA_DIR_ENV} is not pointing at a Desktop store; rebuild one with ` +
        "`node apps/desktop/scripts/perf-prepare-dataset.mjs`."
    );
  } finally {
    db.close();
  }

  const total = Number(row?.total);
  if (!Number.isFinite(total)) {
    throw new Error(
      `${dbPath} returned no usable session count. The snapshot is corrupt; rebuild it with ` +
        "`node apps/desktop/scripts/perf-prepare-dataset.mjs`."
    );
  }
  return total;
}

export function requireSandboxDatabase(userDataDir: string): string {
  const dbPath = path.join(userDataDir, DESKTOP_DB_FILE_NAME);
  if (!fs.existsSync(dbPath)) {
    throw new Error(
      `No ${DESKTOP_DB_FILE_NAME} in ${userDataDir}. ` +
        `${DESKTOP_USER_DATA_DIR_ENV} must point at a sandbox built by ` +
        "`node apps/desktop/scripts/perf-prepare-dataset.mjs`, not at a bare directory."
    );
  }
  readSandboxSessionCount(dbPath);
  return dbPath;
}

export function requireSandboxSessions(userDataDir: string): void {
  const dbPath = requireSandboxDatabase(userDataDir);
  const sessionCount = readSandboxSessionCount(dbPath);
  if (sessionCount === 0) {
    throw new Error(
      `${dbPath} holds ZERO sessions, so this run would measure nothing. ` +
        "Rebuild the sandbox from a populated Desktop profile with " +
        "`node apps/desktop/scripts/perf-prepare-dataset.mjs` (or `just profile-desktop-prep`), " +
        "and confirm it with: " +
        `sqlite3 "${dbPath}" "SELECT count(*), max(last_activity_at) FROM sessions;"`
    );
  }
  if (sessionCount <= SESSIONS_PAGE_SIZE) {
    console.warn(
      `[perf] sandbox holds ${sessionCount} session(s), no more than one ${SESSIONS_PAGE_SIZE}-row page. ` +
        "A single-page list loads no further page, so each paginate step waits out " +
        "its full bound and records an unsettled mark rather than a page load. Rebuild the sandbox " +
        "from a fuller profile to measure the browse-at-scale case the lane exists for."
    );
  }
}
