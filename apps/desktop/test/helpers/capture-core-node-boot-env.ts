/**
 * @file capture-core-node-boot-env.ts
 * @description The process environment a capture core booted under plain Node
 * needs (ISS-13452): every harness home resolver pointed at a fixture HOME, and
 * the loopback listeners bound ephemerally. Shared by the capture-core boot
 * suites.
 */
import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { configureAgentMonitorHooksStore } from "../../src/main/agent-monitor/agent-monitor-hooks.js";
import { AGENT_MONITOR_PORT_ENV } from "../../src/main/agent-monitor/agent-monitor-listener.js";
import { E2E_EPHEMERAL_LOOPBACK_PORTS_ARG } from "../../src/main/lifecycle/loopback-port-isolation.js";

/**
 * Every variable a harness home resolver reads before falling back to HOME, so
 * the core enumerates only the fixture HOME, never the machine's own sessions.
 */
const HOME_ENV_KEYS = [
  "HOME",
  "CLAUDE_HOME",
  "CODEX_HOME",
  "CURSOR_HOME",
  "COPILOT_HOME",
  "GROK_HOME",
  "OPENCODE_DATA_DIR",
  "OPENCODE_CONFIG_DIR",
  "OPENCODE_CONFIG",
  "XDG_CONFIG_HOME",
  "XDG_DATA_HOME",
  "APPDATA",
  // The hook listener publishes its ephemeral port here for spawned agents.
  AGENT_MONITOR_PORT_ENV,
] as const;

/**
 * Point the process at `<root>/home` and `<root>/user-data`. Returns the restore,
 * which puts back every variable exactly as it was (deleting the ones that were
 * unset) and the original `process.argv`.
 */
export function installCaptureCoreNodeBootEnv(root: string): () => void {
  const savedEnv = new Map<string, string | undefined>();
  const savedArgv = [...process.argv];
  for (const key of HOME_ENV_KEYS) {
    savedEnv.set(key, process.env[key]);
    Reflect.deleteProperty(process.env, key);
  }
  process.env.HOME = path.join(root, "home");
  // An unpackaged launch with this argument binds the hook listener and the
  // OTLP receiver ephemerally, so the suite never contends with an installed
  // app for their fixed ports.
  process.argv.push(E2E_EPHEMERAL_LOOPBACK_PORTS_ARG);
  configureAgentMonitorHooksStore({ cwd: path.join(root, "user-data") });
  return () => {
    process.argv.splice(0, process.argv.length, ...savedArgv);
    configureAgentMonitorHooksStore({});
    for (const [key, value] of savedEnv) {
      if (value === undefined) {
        Reflect.deleteProperty(process.env, key);
      } else {
        process.env[key] = value;
      }
    }
  };
}

/** A two-line Claude transcript for `sessionId` under `home`'s projects dir. */
export function writeClaudeFixtureTranscript(
  home: string,
  sessionId: string
): void {
  const projectDir = path.join(home, ".claude", "projects", "-repo");
  mkdirSync(projectDir, { recursive: true });
  writeFileSync(
    path.join(projectDir, `${sessionId}.jsonl`),
    [
      {
        type: "user",
        sessionId,
        timestamp: "2026-10-30T10:00:00.000Z",
        cwd: "/repo",
        message: { role: "user", content: "hello" },
      },
      {
        type: "assistant",
        sessionId,
        timestamp: "2026-10-30T10:00:05.000Z",
        message: {
          model: "claude-opus-4-5",
          usage: { input_tokens: 3, output_tokens: 2 },
          content: [{ type: "text", text: "hi" }],
        },
      },
    ]
      .map((line) => JSON.stringify(line))
      .join("\n")
  );
}
