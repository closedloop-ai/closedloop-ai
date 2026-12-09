import { availableParallelism } from "node:os";
import path from "node:path";

export function pinnedReporters(): (string | typeof unhandledErrorReporter)[] {
  if (process.env.GITHUB_ACTIONS === "true") {
    return ["default", "github-actions", unhandledErrorReporter];
  }
  return ["default", unhandledErrorReporter];
}

type UnhandledError = {
  name?: string;
  message?: string;
  VITEST_TEST_PATH?: string;
};

type ReporterContext = {
  config?: { root?: string };
  logger?: { error: (message: string) => void };
};

const BANNER =
  "UNHANDLED ERROR(S): the suite is GREEN and the job still fails (ISS-9661).";
const EXPLANATION =
  "No test failed, so `Tests N passed` proves nothing here — the error count is the signal. The usual cause is work a test file scheduled and left behind (a React root never unmounted, a timer never cleared) running after that file's environment was torn down. A worker or pool failure reports here too, so read the error before blaming the file.";
const UNKNOWN_FILE = "unknown (Vitest could not attribute it to a file)";
const ANNOTATION_TITLE = "Unhandled error (green suite, failing job)";

function relativeTestPath(testPath: string, root: string): string {
  const relative = path.relative(
    process.env.GITHUB_WORKSPACE ?? root,
    testPath
  );
  return relative.startsWith("..") ? testPath : relative;
}

export function escapeAnnotationData(value: string): string {
  return value
    .replaceAll("%", "%25")
    .replaceAll("\r", "%0D")
    .replaceAll("\n", "%0A");
}

export function escapeAnnotationProperty(value: string): string {
  return escapeAnnotationData(value)
    .replaceAll(":", "%3A")
    .replaceAll(",", "%2C");
}

function describeError(error: UnhandledError): string {
  return `${error.name ?? "Error"}: ${error.message ?? String(error)}`;
}

export function unhandledErrorReport(
  unhandledErrors: readonly unknown[],
  root: string
): string[] {
  if (unhandledErrors.length === 0) {
    return [];
  }

  const lines = [`\n${BANNER}\n${EXPLANATION}`];
  for (const raw of unhandledErrors) {
    const error = (raw ?? {}) as UnhandledError;
    const testPath = error.VITEST_TEST_PATH;
    const shown = testPath ? relativeTestPath(testPath, root) : UNKNOWN_FILE;
    lines.push(
      `  originating test file: ${shown}`,
      `  ${describeError(error)}`
    );

    if (process.env.GITHUB_ACTIONS === "true" && testPath) {
      lines.push(
        `::error file=${escapeAnnotationProperty(shown)},title=${escapeAnnotationProperty(ANNOTATION_TITLE)}::${escapeAnnotationData(`${BANNER} ${describeError(error)}`)}`
      );
    }
  }
  return lines;
}

export const unhandledErrorReporter = {
  context: undefined as ReporterContext | undefined,

  onInit(context: ReporterContext) {
    unhandledErrorReporter.context = context;
  },

  onTestRunEnd(_testModules: unknown, unhandledErrors: readonly unknown[]) {
    const context = unhandledErrorReporter.context;
    const lines = unhandledErrorReport(
      unhandledErrors,
      context?.config?.root ?? process.cwd()
    );
    for (const line of lines) {
      if (context?.logger) {
        context.logger.error(line);
      } else {
        process.stderr.write(`${line}\n`);
      }
    }
  },
};

export const VITEST_SHARD_ENV = "VITEST_SHARD";

export function shardFromEnv(): { shard?: string } {
  const shard = process.env[VITEST_SHARD_ENV];
  return shard ? { shard } : {};
}

export function automaticJsx(): { jsx: { runtime: "automatic" } } {
  return { jsx: { runtime: "automatic" } };
}

export const TURBO_TEST_LANE_CONCURRENCY = 2;

export function resolveLaneWorkers(): number {
  return laneWorkersFor(availableParallelism(), TURBO_TEST_LANE_CONCURRENCY);
}

export function laneWorkersFor(cores: number, lanes: number): number {
  return Math.max(1, Math.floor(cores / lanes));
}
