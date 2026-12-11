import { isRecognizedCommandHead } from "./command-semantics.js";
import {
  bareTokensAfter,
  blankQuotedSpans,
  firstNonEnvIndex,
  headToken,
  isScriptInvocation,
  MAX_WRAPPER_TOKENS,
  packageBinaryName,
  segmentTokens,
  splitSegments,
  stripHeredocBodies,
} from "./command-tokens.js";

const TEST_RUNNER_HEADS = new Set([
  "vitest",
  "jest",
  "mocha",
  "ava",
  "jasmine",
  "karma",
  "tap",
  "uvu",
  "cypress",
  "testcafe",
  "nightwatch",
  "pytest",
  "py.test",
  "nose2",
  "tox",
  "behave",
  "rspec",
  "minitest",
  "cucumber",
  "phpunit",
  "pest",
  "ctest",
  "gotestsum",
  "nextest",
]);

const TASK_RUNNER_HEADS = new Set([
  "npm",
  "pnpm",
  "yarn",
  "bun",
  "npx",
  "pnpx",
  "deno",
  "turbo",
  "nx",
  "lerna",
  "grunt",
  "gulp",
  "make",
  "just",
  "task",
  "rake",
  "invoke",
  "cargo",
  "go",
  "dotnet",
  "swift",
  "mix",
  "dart",
  "flutter",
  "composer",
  "bundle",
  "poetry",
  "uv",
  "pipenv",
  "hatch",
  "python",
  "python3",
  "mvn",
  "gradle",
  "sbt",
  "lein",
  "bazel",
  "stack",
]);

const UNIVERSAL_TEST_TASKS = new Set(["test", "tests", "spec", "specs"]);

const HEAD_TEST_TASKS = new Map<string, ReadonlySet<string>>([
  ["gradle", new Set(["check"])],
  ["mvn", new Set(["verify"])],
  ["make", new Set(["check"])],
  ["rake", new Set(["spec"])],
  ["sbt", new Set(["testonly", "testquick"])],
  ["bazel", new Set(["coverage"])],
  ["flutter", new Set(["drive"])],
]);

const DELEGATING_TASK_WORDS = new Set([
  "run",
  "run-script",
  "exec",
  "dlx",
  "x",
]);

const EXECUTING_DELEGATION_WORDS = new Set(["exec", "dlx", "x"]);

const MODULE_EXECUTOR_HEADS = new Set(["python", "python3"]);

const TEST_SCRIPT_NAME_RE = /^test(?::[\w.-]+)+$/;

const RUNTIME_TEST_FLAG_HEADS = new Set(["node", "tsx", "ts-node", "swc-node"]);

const RUNTIME_TEST_FLAG = "--test";

const RUNTIME_VALUE_FLAGS = new Set([
  "--loader",
  "--experimental-loader",
  "--import",
  "--require",
  "-r",
  "--conditions",
  "-C",
  "--env-file",
]);

const RUNTIME_ENTRY_FLAGS = new Set(["-e", "--eval", "-p", "--print"]);
const STDIN_ENTRY = "-";

const ARGUMENT_SEPARATOR = "--";

const RUNNER_COLLECTION_MODES: ReadonlyMap<
  string,
  ReadonlySet<string>
> = new Map([
  ["vitest", new Set(["list"])],
  ["jest", new Set(["--listtests"])],
  ["pytest", new Set(["--collect-only", "--co"])],
  ["py.test", new Set(["--collect-only", "--co"])],
  ["ctest", new Set(["-n", "--show-only"])],
  ["nextest", new Set(["list"])],
  ["gotestsum", new Set(["--list"])],
  ["mocha", new Set(["--dry-run"])],
  ["rspec", new Set(["--dry-run"])],
  ["cucumber", new Set(["--dry-run"])],
  ["behave", new Set(["--dry-run"])],
  ["phpunit", new Set(["--list-tests", "--list-suites", "--list-groups"])],
  ["pest", new Set(["--list-tests"])],
  ["tox", new Set(["--listenvs", "--listenvs-all"])],
  ["go", new Set(["-list"])],
  ["cargo", new Set(["--list"])],
  ["dotnet", new Set(["--list-tests", "-t"])],
]);

const HEAD_VALUE_FLAGS: ReadonlyMap<string, ReadonlySet<string>> = new Map([
  [
    "pnpm",
    new Set(["--filter", "--filter-prod", "-C", "--dir", "-w", "--workspace"]),
  ],
  ["npm", new Set(["-w", "--workspace", "--prefix", "-C"])],
  ["yarn", new Set(["--cwd"])],
  ["bun", new Set(["--filter", "--cwd"])],
  ["turbo", new Set(["--filter", "--cwd"])],
  ["nx", new Set(["--project", "--projects"])],
]);

const MAX_DELEGATION_DEPTH = 2;

const PROJECT_QUALIFIED_TASK_HEADS = new Set(["gradle", "gradlew", "sbt"]);

function terminalTaskName(head: string, task: string): string {
  if (!PROJECT_QUALIFIED_TASK_HEADS.has(head)) {
    return task;
  }
  const separator = Math.max(task.lastIndexOf(":"), task.lastIndexOf("/"));
  return separator < 0 ? task : task.slice(separator + 1);
}

function isTestTask(head: string, task: string): boolean {
  const name = terminalTaskName(head, task);
  return (
    UNIVERSAL_TEST_TASKS.has(name) ||
    TEST_SCRIPT_NAME_RE.test(name) ||
    (HEAD_TEST_TASKS.get(head)?.has(name) ?? false)
  );
}

function usesRuntimeTestFlag(
  head: string,
  tokens: string[],
  headIndex: number
): boolean {
  if (!RUNTIME_TEST_FLAG_HEADS.has(head)) {
    return false;
  }
  for (let i = headIndex + 1; i < tokens.length; i++) {
    const token = tokens[i];
    if (token === ARGUMENT_SEPARATOR) {
      return false;
    }
    if (token === RUNTIME_TEST_FLAG) {
      return true;
    }
    if (RUNTIME_VALUE_FLAGS.has(token)) {
      i++;
      continue;
    }
    if (
      token === STDIN_ENTRY ||
      RUNTIME_ENTRY_FLAGS.has(token) ||
      !token.startsWith("-")
    ) {
      return false;
    }
  }
  return false;
}

function runsInCollectionMode(
  head: string,
  tokens: string[],
  headIndex: number
): boolean {
  const modes = RUNNER_COLLECTION_MODES.get(head);
  if (modes === undefined) {
    return false;
  }
  for (let i = headIndex + 1; i < tokens.length; i++) {
    if (tokens[i] === ARGUMENT_SEPARATOR) {
      return false;
    }
    const flag = tokens[i].toLowerCase().split("=")[0];
    if (modes.has(flag)) {
      return true;
    }
  }
  return false;
}

function headRunsTests(
  tokens: string[],
  headIndex: number,
  depth: number
): boolean | null {
  const token = tokens[headIndex];
  const head = packageBinaryName(token) ?? headToken(token);
  if (TEST_RUNNER_HEADS.has(head)) {
    return !runsInCollectionMode(head, tokens, headIndex);
  }
  if (usesRuntimeTestFlag(head, tokens, headIndex)) {
    return true;
  }
  if (!TASK_RUNNER_HEADS.has(head)) {
    return null;
  }
  return delegatedVerdict(tokens, headIndex, head, depth);
}

function delegatedVerdict(
  tokens: string[],
  headIndex: number,
  head: string,
  depth: number
): boolean {
  const bare = bareTokensAfter(
    tokens,
    headIndex,
    MAX_DELEGATION_DEPTH + 1,
    HEAD_VALUE_FLAGS.get(head)
  );
  let position = 0;
  let executesBinary = false;
  while (
    position < bare.length &&
    DELEGATING_TASK_WORDS.has(bare[position].token)
  ) {
    executesBinary =
      executesBinary || EXECUTING_DELEGATION_WORDS.has(bare[position].token);
    position++;
  }
  const operation = bare[position];
  if (!operation) {
    return false;
  }
  const namesTask = !(executesBinary || MODULE_EXECUTOR_HEADS.has(head));
  if (namesTask && isTestTask(head, operation.token)) {
    return !runsInCollectionMode(head, tokens, operation.index);
  }
  if (depth >= MAX_DELEGATION_DEPTH) {
    return false;
  }
  return headRunsTests(tokens, operation.index, depth + 1) === true;
}

function segmentRunsTests(segment: string): boolean {
  const tokens = segmentTokens(segment);
  const start = firstNonEnvIndex(tokens);
  let examined = 0;
  for (let i = start; i < tokens.length && examined < MAX_WRAPPER_TOKENS; i++) {
    if (tokens[i].startsWith("-")) {
      continue;
    }
    examined++;
    const verdict = headRunsTests(tokens, i, 0);
    if (verdict !== null) {
      return verdict;
    }
    if (isRecognizedCommandHead(tokens[i])) {
      return false;
    }
    if (isScriptInvocation(tokens[i])) {
      return false;
    }
  }
  return false;
}

export function isTestInvocation(command: string): boolean {
  const trimmed = command.trim();
  if (!trimmed) {
    return false;
  }
  const masked = blankQuotedSpans(stripHeredocBodies(trimmed));
  for (const segment of splitSegments(masked)) {
    if (segment.trim() && segmentRunsTests(segment)) {
      return true;
    }
  }
  return false;
}
