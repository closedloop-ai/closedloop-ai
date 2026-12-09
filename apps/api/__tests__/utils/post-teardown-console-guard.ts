import path from "node:path";
import { format } from "node:util";
import {
  escapeAnnotationData,
  escapeAnnotationProperty,
} from "@repo/vitest-config";
import { afterAll } from "vitest";

const GUARDED_METHODS = [
  "assert",
  "count",
  "countReset",
  "debug",
  "dir",
  "dirxml",
  "error",
  "group",
  "groupCollapsed",
  "groupEnd",
  "info",
  "log",
  "table",
  "time",
  "timeEnd",
  "timeLog",
  "trace",
  "warn",
] as const;

type GuardedMethod = (typeof GUARDED_METHODS)[number];

type ConsoleLike = Record<GuardedMethod, (...args: unknown[]) => void>;

export type PostTeardownWrite = {
  method: GuardedMethod;
  text: string;
  stack?: string;
};

type GuardState = {
  finished: boolean;
  testPath: string;
};

type GuardHost = {
  closedloopPostTeardownConsoleGuard?: GuardState;
};

const BANNER =
  "POST-TEARDOWN CONSOLE WRITE (ISS-10749): a test file logged after it finished.";
const EXPLANATION =
  'The write was re-routed to stderr so it cannot fail the run as `Closing rpc while "onUserConsoleLog" was pending`. It still means work the file scheduled outlived it — usually an unmocked `waitUntil(...)` seam on a route the file drives. Mock that seam in the file named below.';
const ANNOTATION_TITLE =
  "Post-teardown console write (green suite, leaked work)";
const UNKNOWN_FILE = "unknown (Vitest reported no test path)";

export function guardPostTeardownConsole(options: {
  target: ConsoleLike;
  hasFinished: () => boolean;
  divert: (write: PostTeardownWrite) => void;
}): void {
  const { target, hasFinished, divert } = options;
  for (const method of GUARDED_METHODS) {
    const original = target[method].bind(target);
    target[method] = (...args: unknown[]) => {
      if (hasFinished()) {
        const stack = new Error("post-teardown console write").stack
          ?.split("\n")
          .slice(2)
          .join("\n");
        divert({ method, text: format(...args), stack });
        return;
      }
      original(...args);
    };
  }
}

export function postTeardownWriteReport(
  testPath: string,
  write: PostTeardownWrite
): string[] {
  const shown = repoRelative(testPath);
  const lines = [
    `\n${BANNER}\n${EXPLANATION}`,
    `  originating test file: ${shown}`,
    `  console.${write.method}: ${write.text}`,
  ];
  if (write.stack) {
    lines.push(`  written from:\n${write.stack}`);
  }
  if (process.env.GITHUB_ACTIONS === "true" && shown !== UNKNOWN_FILE) {
    lines.push(
      `::error file=${escapeAnnotationProperty(shown)},title=${escapeAnnotationProperty(ANNOTATION_TITLE)}::${escapeAnnotationData(`${BANNER} console.${write.method}: ${write.text}`)}`
    );
  }
  return lines;
}

export function writePostTeardownReport(
  stderr: { write: (chunk: string) => void },
  testPath: string,
  write: PostTeardownWrite
): void {
  stderr.write(`${postTeardownWriteReport(testPath, write).join("\n")}\n`);
}

export function installPostTeardownConsoleGuard(): void {
  const state = guardWorkerConsole();
  state.finished = false;
  state.testPath = currentTestPath();
  afterAll(() => {
    state.finished = true;
  });
}

export function isPostTeardownConsoleGuardInstalled(): boolean {
  return (
    (globalThis as GuardHost).closedloopPostTeardownConsoleGuard !== undefined
  );
}

function currentTestPath(): string {
  const worker = (globalThis as { __vitest_worker__?: { filepath?: string } })
    .__vitest_worker__;
  return worker?.filepath ?? UNKNOWN_FILE;
}

function repoRelative(testPath: string): string {
  const workspace = process.env.GITHUB_WORKSPACE;
  if (!workspace) {
    return testPath;
  }
  const relative = path.relative(workspace, testPath);
  return relative.startsWith("..") ? testPath : relative;
}

function guardWorkerConsole(): GuardState {
  const host = globalThis as GuardHost;
  const existing = host.closedloopPostTeardownConsoleGuard;
  if (existing) {
    return existing;
  }
  const state: GuardState = { finished: false, testPath: UNKNOWN_FILE };
  host.closedloopPostTeardownConsoleGuard = state;
  guardPostTeardownConsole({
    target: globalThis.console as unknown as ConsoleLike,
    hasFinished: () => state.finished,
    divert: (write) =>
      writePostTeardownReport(process.stderr, state.testPath, write),
  });
  return state;
}
