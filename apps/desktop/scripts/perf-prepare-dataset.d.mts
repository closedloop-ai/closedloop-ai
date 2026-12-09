type SpawnProbeResult = {
  status: number | null;
  error?: Error;
};

export function defaultSourceUserDataDir(
  platform?: NodeJS.Platform,
  env?: NodeJS.ProcessEnv,
  homeDir?: string
): string;

export function utcStamp(now?: Date): string;

export function isGitIgnored(
  target: string,
  repoRoot: string,
  runGit?: (args: readonly string[], cwd: string) => SpawnProbeResult
): boolean;

export function toSandboxSettings(
  settings: Record<string, unknown>
): Record<string, unknown>;

export function snapshotDatabase(sourceDb: string, targetDb: string): number;

export type SessionStats = {
  sessionCount: number | null;
  newestLastActivityAt: string | null;
};

export function readSessionStats(dbPath: string): SessionStats;

export function copyTranscripts(
  sourceClaudeHome: string,
  sandboxClaudeHome: string,
  limit: number
): number;

export function isDesktopRunning(
  runProbe?: () => SpawnProbeResult
): boolean | null;

export function prepareDataset(options: {
  sourceDir: string;
  targetDir: string;
  repoRoot: string;
  withTranscripts?: number;
  sourceClaudeHome?: string;
  runGit?: (args: readonly string[], cwd: string) => SpawnProbeResult;
}): SessionStats & {
  targetDir: string;
  targetDb: string;
  dbBytes: number;
  transcriptsCopied: number;
  sandboxClaudeHome: string;
  settingsKeys: string[];
};
