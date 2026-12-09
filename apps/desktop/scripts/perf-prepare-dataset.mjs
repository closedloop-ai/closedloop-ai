// @ts-check

import { spawnSync } from "node:child_process";
import {
  copyFileSync,
  existsSync,
  lstatSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  realpathSync,
  statSync,
  writeFileSync,
} from "node:fs";
import os from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { fileURLToPath, pathToFileURL } from "node:url";

const APP_DIR_NAME = "Closedloop";
const DB_FILE_NAME = "agent-dashboard.sqlite";
const SETTINGS_FILE_NAME = "desktop-settings.json";

const SAFE_SYNC_STATE = Object.freeze({
  dataSyncLevel: "off",
  cloudConnectionEnabled: false,
  transcriptSyncEnabled: false,
  syncObservabilityTier: "local",
});

const STRIPPED_SETTINGS_KEYS = Object.freeze([
  "savedConfigs",
  "activeConfigId",
]);

const SECRETISH_KEY_PATTERN = /key|token|secret|credential|password|auth/i;

const STAMP_PUNCTUATION_PATTERN = /[-:]/g;
const STAMP_MILLIS_PATTERN = /\.\d{3}Z$/;

const MAX_TRANSCRIPT_SCAN_PROJECTS = 500;

export function defaultSourceUserDataDir(
  platform = process.platform,
  env = process.env,
  homeDir = os.homedir()
) {
  if (platform === "darwin") {
    return path.join(homeDir, "Library", "Application Support", APP_DIR_NAME);
  }
  if (platform === "win32") {
    const appData = env.APPDATA || path.join(homeDir, "AppData", "Roaming");
    return path.join(appData, APP_DIR_NAME);
  }
  const configHome = env.XDG_CONFIG_HOME || path.join(homeDir, ".config");
  return path.join(configHome, APP_DIR_NAME);
}

export function utcStamp(now = new Date()) {
  return now
    .toISOString()
    .replace(STAMP_MILLIS_PATTERN, "Z")
    .replace(STAMP_PUNCTUATION_PATTERN, "");
}

export function isGitIgnored(target, repoRoot, runGit = defaultRunGit) {
  const result = runGit(["check-ignore", "--quiet", target], repoRoot);
  return result.status === 0;
}

export function toSandboxSettings(settings) {
  const sanitized = {};
  for (const [key, value] of Object.entries(settings)) {
    if (STRIPPED_SETTINGS_KEYS.includes(key)) {
      continue;
    }
    if (SECRETISH_KEY_PATTERN.test(key)) {
      continue;
    }
    sanitized[key] = value;
  }
  return { ...sanitized, ...SAFE_SYNC_STATE };
}

export function snapshotDatabase(sourceDb, targetDb) {
  const db = new DatabaseSync(sourceDb, { readOnly: true });
  try {
    db.exec(`VACUUM INTO '${targetDb.replace(/'/g, "''")}'`);
  } finally {
    db.close();
  }
  return statSync(targetDb).size;
}

export function readSessionStats(dbPath) {
  const stats = { sessionCount: null, newestLastActivityAt: null };
  let db;
  try {
    db = new DatabaseSync(dbPath, { readOnly: true });
  } catch {
    return stats;
  }
  try {
    const counted = db.prepare("SELECT COUNT(*) AS total FROM sessions").get();
    const total = Number(counted?.total);
    if (Number.isFinite(total)) {
      stats.sessionCount = total;
    }
  } catch {}
  try {
    const newest = db
      .prepare("SELECT max(last_activity_at) AS newest FROM sessions")
      .get();
    if (typeof newest?.newest === "string" && newest.newest.length > 0) {
      stats.newestLastActivityAt = newest.newest;
    }
  } catch {
  } finally {
    db.close();
  }
  return stats;
}

export function copyTranscripts(sourceClaudeHome, sandboxClaudeHome, limit) {
  const sourceProjects = path.join(sourceClaudeHome, "projects");
  if (limit <= 0 || !existsSync(sourceProjects)) {
    return 0;
  }
  const targetProjects = path.join(sandboxClaudeHome, "projects");
  mkdirSync(targetProjects, { recursive: true });
  let copied = 0;
  const projects = readdirSync(sourceProjects, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .sort((a, b) => a.name.localeCompare(b.name))
    .slice(0, MAX_TRANSCRIPT_SCAN_PROJECTS);
  for (const project of projects) {
    if (copied >= limit) {
      break;
    }
    const sourceDir = path.join(sourceProjects, project.name);
    const files = readdirSync(sourceDir, { withFileTypes: true })
      .filter((entry) => entry.isFile() && entry.name.endsWith(".jsonl"))
      .sort((a, b) => a.name.localeCompare(b.name));
    for (const file of files) {
      if (copied >= limit) {
        break;
      }
      const targetDir = path.join(targetProjects, project.name);
      mkdirSync(targetDir, { recursive: true });
      copyFileSync(
        path.join(sourceDir, file.name),
        path.join(targetDir, file.name)
      );
      copied += 1;
    }
  }
  return copied;
}

export function isDesktopRunning(runProbe = defaultRunPgrep) {
  const result = runProbe();
  if (result.status === null || result.error) {
    return null;
  }
  return result.status === 0;
}

export function prepareDataset(options) {
  const {
    sourceDir,
    targetDir,
    repoRoot,
    withTranscripts = 0,
    sourceClaudeHome,
    runGit = defaultRunGit,
  } = options;

  if (!isGitIgnored(targetDir, repoRoot, runGit)) {
    throw new Error(
      `Refusing to write ${targetDir}: git does not report it as ignored.\n` +
        "A dataset copy must never be committable. Add `.perf/` to .gitignore " +
        "(or point --target at an already-ignored path) and re-run."
    );
  }

  if (existsSync(targetDir)) {
    if (lstatSync(targetDir).isSymbolicLink()) {
      throw new Error(
        `Refusing to write to ${targetDir}: it is a symlink. ` +
          "A symlink can traverse into a tracked directory, leaking user data into git."
      );
    }
    const resolved = realpathSync(targetDir);
    if (resolved !== path.resolve(targetDir)) {
      throw new Error(
        `Refusing to write to ${targetDir}: a parent component is a symlink ` +
          `(resolves to ${resolved}). The dataset could escape its gitignored directory.`
      );
    }
  }

  const sourceDb = path.join(sourceDir, DB_FILE_NAME);
  if (!existsSync(sourceDb)) {
    throw new Error(`No Desktop database at ${sourceDb}`);
  }

  mkdirSync(targetDir, { recursive: true });
  const targetDb = path.join(targetDir, DB_FILE_NAME);
  const dbBytes = snapshotDatabase(sourceDb, targetDb);

  const sourceSettings = path.join(sourceDir, SETTINGS_FILE_NAME);
  const settings = existsSync(sourceSettings)
    ? toSandboxSettings(JSON.parse(readFileSync(sourceSettings, "utf8")))
    : { ...SAFE_SYNC_STATE };
  writeFileSync(
    path.join(targetDir, SETTINGS_FILE_NAME),
    `${JSON.stringify(settings, null, 2)}\n`,
    "utf8"
  );

  const sandboxClaudeHome = path.join(targetDir, "claude");
  const transcriptsCopied = copyTranscripts(
    sourceClaudeHome ?? path.join(os.homedir(), ".claude"),
    sandboxClaudeHome,
    withTranscripts
  );

  return {
    targetDir,
    targetDb,
    dbBytes,
    ...readSessionStats(targetDb),
    transcriptsCopied,
    sandboxClaudeHome,
    settingsKeys: Object.keys(settings).sort(),
  };
}

function defaultRunGit(args, cwd) {
  return spawnSync("git", args, { cwd, encoding: "utf8" });
}

function defaultRunPgrep() {
  return spawnSync("pgrep", ["-f", APP_DIR_NAME], { encoding: "utf8" });
}

function parseArgs(argv) {
  const parsed = { withTranscripts: 0 };
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (arg === "--source") {
      parsed.sourceDir = argv[index + 1];
      index += 1;
    } else if (arg === "--target") {
      parsed.targetDir = argv[index + 1];
      index += 1;
    } else if (arg === "--with-transcripts") {
      parsed.withTranscripts = Math.max(
        0,
        Number.parseInt(argv[index + 1] ?? "0", 10) || 0
      );
      index += 1;
    }
  }
  return parsed;
}

function main() {
  const scriptDir = path.dirname(fileURLToPath(import.meta.url));
  const repoRoot = path.resolve(scriptDir, "..", "..", "..");
  const args = parseArgs(process.argv.slice(2));
  const sourceDir = args.sourceDir ?? defaultSourceUserDataDir();
  const targetDir =
    args.targetDir ??
    path.join(repoRoot, ".perf", "datasets", `desktop-${utcStamp()}`);

  const running = isDesktopRunning();
  if (running === true) {
    console.warn(
      "\nWARNING: Closedloop Desktop appears to be RUNNING.\n" +
        "  The snapshot will still be internally consistent, but the population\n" +
        "  keeps changing underneath it, so runs taken now are less comparable.\n" +
        "  Quit Desktop and re-run for a stable dataset.\n"
    );
  }

  const summary = prepareDataset({
    sourceDir,
    targetDir,
    repoRoot,
    withTranscripts: args.withTranscripts,
  });

  console.log("Dataset ready.");
  console.log(`  source:      ${sourceDir}`);
  console.log(`  dataset:     ${summary.targetDir}`);
  console.log(
    `  database:    ${summary.targetDb} (${formatMib(summary.dbBytes)})`
  );
  console.log(
    `  sessions:    ${formatCount(summary.sessionCount)}, newest activity ${formatNewestActivity(summary.newestLastActivityAt)}`
  );
  console.log(`  transcripts: ${summary.transcriptsCopied}`);
  console.log("  sync state:  off (cloud connection disabled)");
  console.log("\nRun a workload against it with:");
  console.log(
    `  export CLOSEDLOOP_PROFILE_DIR="${path.join(repoRoot, ".perf", "runs", utcStamp())}"`
  );
  console.log(
    `  export CLOSEDLOOP_DESKTOP_USER_DATA_DIR="${summary.targetDir}"`
  );
  console.log(`  export CLAUDE_HOME="${summary.sandboxClaudeHome}"`);
  console.log(
    "  # add CLOSEDLOOP_PROFILE_TRACE=1 for a Chromium content trace"
  );
}

function formatMib(bytes) {
  return `${Math.round(bytes / (1024 * 1024))} MB`;
}

function formatCount(count) {
  return count === null ? "unknown" : String(count);
}

function formatNewestActivity(newestLastActivityAt) {
  if (newestLastActivityAt === null) {
    return "unknown";
  }
  const newestMs = Date.parse(newestLastActivityAt);
  if (Number.isNaN(newestMs)) {
    return newestLastActivityAt;
  }
  const ageDays = Math.floor((Date.now() - newestMs) / 86_400_000);
  return `${newestLastActivityAt} (${ageDays}d old)`;
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  try {
    main();
  } catch (error) {
    console.error(
      `perf-prepare-dataset: ${error instanceof Error ? error.message : String(error)}`
    );
    process.exit(1);
  }
}
