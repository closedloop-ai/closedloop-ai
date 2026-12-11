import assert from "node:assert/strict";
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, describe, it } from "vitest";
import {
  type CoachingHarnessResult,
  generateCoachingTips,
  installCoachingArtifact,
} from "../src/main/agent-monitor/agent-coaching-harness.js";
import {
  resetShellPathCache,
  setShellPathForTest,
  withShellPathEnvForTest,
} from "../src/server/shell-path.js";
import { omitClaudeCodeOtelEnv } from "./helpers/ambient-otel-env.js";

const INSTALLED_SKILL_PATTERN = /^Installed skill at /;
const ONE_MB = 1_000_000;

const ENV_KEYS = [
  "CLAUDE_HOME",
  "HOME",
  "CLOSEDLOOP_COACHING_HARNESS_TIMEOUT_MS",
] as const;
const savedEnv = new Map<string, string | undefined>(
  ENV_KEYS.map((key) => [key, process.env[key]])
);
const tempDirs: string[] = [];

afterEach(() => {
  resetShellPathCache();
  for (const [key, value] of savedEnv) {
    if (value === undefined) {
      Reflect.deleteProperty(process.env, key);
    } else {
      process.env[key] = value;
    }
  }
  for (const dir of tempDirs.splice(0)) {
    rmSync(dir, { recursive: true, force: true });
  }
});

describe("installCoachingArtifact dispatch guards", () => {
  it("rejects a non-string harness for edit-existing without spawning", async () => {
    const result = await installCoachingArtifact("draft", 42, "edit-existing");
    assert.deepEqual(result, {
      ok: false,
      reason: "spawn_failed",
      message: "unsupported coaching harness: 42",
    });
  });

  it("rejects an unlisted harness name for edit-existing", async () => {
    const result = await installCoachingArtifact(
      "draft",
      "bash",
      "edit-existing"
    );
    assert.deepEqual(result, {
      ok: false,
      reason: "spawn_failed",
      message: "unsupported coaching harness: bash",
    });
  });

  it("an unknown kind falls back to create-new-file under HOME/.claude when CLAUDE_HOME is unset", async () => {
    const home = makeTempDir("coaching-home-");
    Reflect.deleteProperty(process.env, "CLAUDE_HOME");
    process.env.HOME = home;
    const result = await installCoachingArtifact(
      "# Fallback Skill\n\nDo the thing.",
      "bash",
      "not-a-kind"
    );
    assert.equal(result.ok, true);
    if (result.ok) {
      assert.match(result.output, INSTALLED_SKILL_PATTERN);
    }
    assert.ok(
      existsSync(
        path.join(home, ".claude", "skills", "fallback-skill", "SKILL.md")
      )
    );
  });

  it("edit-existing runs the chosen harness with its args and the recommendation", async () => {
    const result = await withFakeHarness("codex", "echo", () =>
      installCoachingArtifact("make it better", "codex", "edit-existing")
    );
    const payload = parsePayload(expectOk(result));
    assert.deepEqual(payload.args, ["exec", "-"]);
    assert.ok(payload.input.endsWith("--- RECOMMENDATION ---\nmake it better"));
  });
});

describe("harness process lifecycle", () => {
  it("stops collecting stdout once the output cap is reached", async () => {
    const result = await withFakeHarness("claude", "flood", () =>
      generateCoachingTips("flood prompt")
    );
    const output = expectOk(result);
    assert.ok(output.length >= ONE_MB, `got ${output.length}`);
    assert.ok(output.length < 3 * ONE_MB, `got ${output.length}`);
  });

  it("terminates a harness that lingers after output and still reports success", async () => {
    const result = await withFakeHarness("claude", "linger", () =>
      generateCoachingTips("linger prompt")
    );
    assert.deepEqual(result, { ok: true, output: "tip-text" });
  }, 20_000);

  it("SIGKILLs a lingering harness that ignores SIGTERM and still reports success", async () => {
    const result = await withFakeHarness("claude", "linger-stubborn", () =>
      generateCoachingTips("stubborn prompt")
    );
    assert.deepEqual(result, { ok: true, output: "tip-text" });
  }, 20_000);

  it("SIGKILLs a silent harness that ignores SIGTERM and reports a timeout", async () => {
    process.env.CLOSEDLOOP_COACHING_HARNESS_TIMEOUT_MS = "150";
    const result = await withFakeHarness("claude", "hang-stubborn", () =>
      generateCoachingTips("stubborn hang prompt")
    );
    assert.deepEqual(result, {
      ok: false,
      reason: "timeout",
      message: "claude produced no output within 150ms",
    });
  }, 20_000);
});

type FakeMode =
  | "echo"
  | "flood"
  | "linger"
  | "linger-stubborn"
  | "hang-stubborn";

function makeTempDir(prefix: string): string {
  const dir = mkdtempSync(path.join(tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

function expectOk(result: CoachingHarnessResult): string {
  if (!result.ok) {
    throw new Error(`expected ok result, got ${JSON.stringify(result)}`);
  }
  return result.output;
}

function parsePayload(raw: string): { args: string[]; input: string } {
  const parsed: unknown = JSON.parse(raw);
  if (
    typeof parsed === "object" &&
    parsed !== null &&
    "args" in parsed &&
    "input" in parsed &&
    Array.isArray(parsed.args) &&
    typeof parsed.input === "string"
  ) {
    return { args: parsed.args.map(String), input: parsed.input };
  }
  throw new Error(`unexpected payload ${raw}`);
}

function withFakeHarness<T>(
  binary: string,
  mode: FakeMode,
  fn: () => Promise<T>
): Promise<T> {
  const binDir = path.join(makeTempDir("coaching-lifecycle-"), "bin");
  mkdirSync(binDir, { recursive: true });
  writeFileSync(path.join(binDir, binary), fakeHarnessScript(mode));
  chmodSync(path.join(binDir, binary), 0o755);
  return withShellPathEnvForTest(
    {
      ...omitClaudeCodeOtelEnv(process.env),
      PATH: binDir,
      SHELL: "/bin/sh",
    },
    () => {
      setShellPathForTest();
      return fn();
    }
  );
}

function fakeHarnessScript(mode: FakeMode): string {
  return [
    `#!${process.execPath}`,
    `const mode = ${JSON.stringify(mode)};`,
    'let input = "";',
    'process.stdin.setEncoding("utf8");',
    'process.stdin.on("data", (chunk) => { input += chunk; });',
    'process.stdin.on("end", () => {',
    '  if (mode === "echo") {',
    "    process.stdout.write(JSON.stringify({ args: process.argv.slice(2), input }));",
    "    return;",
    "  }",
    '  if (mode === "flood") {',
    '    const chunk = "x".repeat(65536);',
    "    for (let i = 0; i < 48; i += 1) process.stdout.write(chunk);",
    "    return;",
    "  }",
    '  if (mode === "linger-stubborn" || mode === "hang-stubborn") {',
    '    process.on("SIGTERM", () => {});',
    "  }",
    '  if (mode === "linger" || mode === "linger-stubborn") {',
    '    process.stdout.end("tip-text");',
    "  }",
    "  setInterval(() => {}, 1000);",
    "});",
    "",
  ].join("\n");
}
