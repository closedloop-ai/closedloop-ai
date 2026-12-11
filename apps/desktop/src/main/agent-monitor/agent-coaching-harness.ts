import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import os from "node:os";
import path from "node:path";
import { createClaudeCodeShellEnvProvider } from "../../server/otel/claude-code-env.js";
import { resolveBinaryFromLoginShell } from "../../server/shell-path.js";
import type { CoachingHarnessResult } from "../../shared/coaching-pack-contract.js";
import { gatewayLog } from "../logging/gateway-logger.js";
import {
  getOtlpReceiverState,
  toClaudeCodeOtelReceiverStatus,
} from "../telemetry/otlp-receiver-state.js";
import { installCoachingSkillArtifact } from "./agent-coaching-skill-install.js";

export type CoachingApplyKind = "create-new-file" | "edit-existing";
const DEFAULT_APPLY_KIND: CoachingApplyKind = "create-new-file";

function resolveApplyKind(value: unknown): CoachingApplyKind {
  return value === "edit-existing" || value === "create-new-file"
    ? value
    : DEFAULT_APPLY_KIND;
}

function resolveClaudeSkillsDir(): string {
  const home = process.env.CLAUDE_HOME || path.join(os.homedir(), ".claude");
  return path.join(home, "skills");
}

const LOG_TAG = "agent-coaching";

const COACHING_HARNESSES = ["claude", "codex", "opencode"] as const;
export type CoachingHarness = (typeof COACHING_HARNESSES)[number];

function isCoachingHarness(value: unknown): value is CoachingHarness {
  return (
    typeof value === "string" &&
    (COACHING_HARNESSES as readonly string[]).includes(value)
  );
}

const MAX_OUTPUT_BYTES = 1_000_000;
const DEFAULT_HARNESS_TIMEOUT_MS = 300_000;
function resolveHarnessTimeoutMs(): number {
  return (
    Number(process.env.CLOSEDLOOP_COACHING_HARNESS_TIMEOUT_MS) ||
    DEFAULT_HARNESS_TIMEOUT_MS
  );
}

export type { CoachingHarnessResult } from "../../shared/coaching-pack-contract.js";

const EXIT_AFTER_OUTPUT_MS = 4000;
const KILL_GRACE_MS = 2000;
const HARNESS_ARGS: Record<CoachingHarness, string[]> = {
  claude: ["-p"],
  codex: ["exec", "-"],
  opencode: ["run", "-"],
};
const getCoachingClaudeCodeShellEnv = createClaudeCodeShellEnvProvider({
  getReceiverStatus: () =>
    toClaudeCodeOtelReceiverStatus(getOtlpReceiverState()),
  diagnostics: gatewayLog,
});

const activeGenerateCoachingTipsByPromptHash = new Map<
  string,
  Promise<CoachingHarnessResult>
>();

async function runHarnessOnce(
  harness: CoachingHarness,
  input: string
): Promise<CoachingHarnessResult> {
  const env = await getCoachingClaudeCodeShellEnv();
  const { path, source } = await resolveBinaryFromLoginShell(harness);
  const startedAt = Date.now();
  gatewayLog.info(
    LOG_TAG,
    `${harness}: launching (${path}, resolved via ${source}, ${input.length}-char prompt)`
  );
  if (source === "fallback") {
    gatewayLog.warn(
      LOG_TAG,
      `${harness}: binary not found on PATH — spawn will likely fail (ENOENT)`
    );
  }

  const timeoutMs = resolveHarnessTimeoutMs();
  return new Promise<CoachingHarnessResult>((resolve) => {
    const child = spawn(path, HARNESS_ARGS[harness], {
      env,
      stdio: ["pipe", "pipe", "pipe"],
    });
    let stdout = "";
    let stderr = "";
    let settled = false;
    let closed = false;
    let exitTimer: NodeJS.Timeout | null = null;
    let exitedAfterOutput = false;
    let timedOut = false;

    const killTimer = setTimeout(() => {
      timedOut = true;
      gatewayLog.warn(
        LOG_TAG,
        `${harness}: no response after ${timeoutMs}ms — terminating`
      );
      child.kill("SIGTERM");
      setTimeout(() => {
        if (!closed) {
          child.kill("SIGKILL");
        }
      }, KILL_GRACE_MS);
    }, timeoutMs);

    const settle = (action: () => void) => {
      if (settled) {
        return;
      }
      settled = true;
      clearTimeout(killTimer);
      if (exitTimer) {
        clearTimeout(exitTimer);
      }
      action();
    };

    child.stdout?.setEncoding("utf-8");
    child.stdout?.on("data", (chunk: string) => {
      if (stdout.length < MAX_OUTPUT_BYTES) {
        stdout += chunk;
      }
    });
    child.stdout?.on("end", () => {
      if (settled || exitTimer) {
        return;
      }
      exitTimer = setTimeout(() => {
        if (settled) {
          return;
        }
        exitedAfterOutput = true;
        gatewayLog.info(
          LOG_TAG,
          `${harness}: tip received; ending the session`
        );
        child.kill("SIGTERM");
        setTimeout(() => {
          if (!closed) {
            child.kill("SIGKILL");
          }
        }, KILL_GRACE_MS);
      }, EXIT_AFTER_OUTPUT_MS);
    });
    child.stderr?.setEncoding("utf-8");
    child.stderr?.on("data", (chunk: string) => {
      stderr += chunk;
    });
    child.on("error", (error) => {
      settle(() => {
        gatewayLog.error(LOG_TAG, `${harness}: spawn error — ${error.message}`);
        resolve({
          ok: false,
          reason: "spawn_failed",
          message: `${harness} failed to start: ${error.message}`,
        });
      });
    });
    child.on("close", (code, signal) => {
      closed = true;
      const ms = Date.now() - startedAt;
      if (code === 0 || exitedAfterOutput) {
        settle(() => {
          gatewayLog.info(
            LOG_TAG,
            `${harness}: done in ${ms}ms (${stdout.length} chars of output, signal ${signal ?? "none"})`
          );
          resolve({ ok: true, output: stdout });
        });
        return;
      }
      if (timedOut) {
        settle(() => {
          gatewayLog.warn(
            LOG_TAG,
            `${harness}: produced no output within ${timeoutMs}ms (exited code ${code} signal ${signal ?? "none"} in ${ms}ms)`
          );
          resolve({
            ok: false,
            reason: "timeout",
            message: `${harness} produced no output within ${timeoutMs}ms`,
          });
        });
        return;
      }
      settle(() => {
        gatewayLog.error(
          LOG_TAG,
          `${harness}: exited code ${code} signal ${signal ?? "none"} in ${ms}ms — ${stderr.slice(0, 300)}`
        );
        resolve({
          ok: false,
          reason: "nonzero_exit",
          message: `${harness} exited with code ${code} signal ${signal ?? "none"}: ${stderr.slice(0, 500)}`,
        });
      });
    });

    child.stdin?.write(input);
    child.stdin?.end();
  });
}

export function generateCoachingTips(
  prompt: string
): Promise<CoachingHarnessResult> {
  const promptHash = hashCoachingPrompt(prompt);
  const activeGenerateCoachingTips =
    activeGenerateCoachingTipsByPromptHash.get(promptHash);
  if (activeGenerateCoachingTips) {
    gatewayLog.info(
      LOG_TAG,
      "claude: joining in-flight coaching generation for matching prompt"
    );
    return activeGenerateCoachingTips;
  }
  const pending = runHarnessOnce("claude", prompt).finally(() => {
    if (activeGenerateCoachingTipsByPromptHash.get(promptHash) === pending) {
      activeGenerateCoachingTipsByPromptHash.delete(promptHash);
    }
  });
  activeGenerateCoachingTipsByPromptHash.set(promptHash, pending);
  return pending;
}

export function installCoachingArtifact(
  draft: string,
  harness: unknown = "claude",
  kind: unknown = DEFAULT_APPLY_KIND
): Promise<CoachingHarnessResult> {
  const applyKind = resolveApplyKind(kind);
  if (applyKind === "create-new-file") {
    return Promise.resolve(
      installCoachingSkillArtifact(draft, resolveClaudeSkillsDir())
    );
  }
  if (!isCoachingHarness(harness)) {
    return Promise.resolve({
      ok: false,
      reason: "spawn_failed",
      message: `unsupported coaching harness: ${String(harness)}`,
    });
  }
  const instruction = [
    "You are applying a coaching recommendation that edits this project's",
    "EXISTING .claude/* files (skills, agents, commands, or workflows) for the",
    "user. Make the smallest reviewable change that implements the",
    "recommendation below, editing the relevant existing files in place — do NOT",
    "just drop a new file, and do NOT make unrelated changes. Show a concise diff",
    "of what you changed and confirm the files touched.",
    "",
    "--- RECOMMENDATION ---",
    draft,
  ].join("\n");
  return runHarnessOnce(harness, instruction);
}

function hashCoachingPrompt(prompt: string): string {
  return createHash("sha256").update(prompt).digest("hex");
}
