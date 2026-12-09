import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, afterEach, describe, test } from "vitest";
import { createUtilityProcessHistoricalParseRunner } from "../src/main/collectors/engine/utility-process-historical-parse-runner.js";
import { Harness } from "../src/main/collectors/types.js";
import { DbHostClient } from "../src/main/database/db-host/db-host-client.js";
import { createUtilityProcessPackScanRunner } from "../src/main/packs/utility-process-pack-scan-runner.js";
import { createUtilityProcessOpencodeMaterializeRunner } from "../src/main/transcript-sync/utility-process-opencode-materialize-runner.js";
import {
  forkSourceWorker,
  installFakeElectron,
  uninstallFakeElectron,
} from "./helpers/node-utility-process-test-fork.js";

const WORKER_TIMEOUT_MS = 60_000;
const ROOT = mkdtempSync(path.join(tmpdir(), "iss13453-workers-"));
const noop = (): void => undefined;

afterAll(() => {
  rmSync(ROOT, { recursive: true, force: true });
});

function scratchDir(name: string): string {
  const dir = path.join(ROOT, name);
  mkdirSync(dir, { recursive: true });
  return dir;
}

describe("worker entries under plain Node via forkNodeUtilityProcess", () => {
  test(
    "historical-parse-worker parses a Claude transcript",
    async () => {
      const claudeHome = scratchDir("claude-home");
      const source = path.join(
        scratchDir("claude-home/projects/-repo"),
        "iss13453-sess.jsonl"
      );
      writeFileSync(
        source,
        [
          {
            type: "user",
            timestamp: "2026-10-30T10:00:00.000Z",
            cwd: "/repo",
            message: { role: "user", content: "hello" },
          },
          {
            type: "assistant",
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
      const runner = createUtilityProcessHistoricalParseRunner({
        forkWorker: (modulePath, args, options) =>
          forkSourceWorker(modulePath, args, options, {
            CLAUDE_HOME: claudeHome,
          }),
      });

      try {
        const result = await runner.parseSource(Harness.Claude, source);

        assert.deepEqual(
          result.sessions.map((session) => ({
            sessionId: session.sessionId,
            startedAt: session.startedAt,
            userMessages: session.userMessages,
          })),
          [
            {
              sessionId: "iss13453-sess",
              startedAt: "2026-10-30T10:00:00.000Z",
              userMessages: 1,
            },
          ]
        );
      } finally {
        runner.stop();
      }
    },
    WORKER_TIMEOUT_MS
  );

  test(
    "pack-scan-worker discovers a sub-agent definition",
    async () => {
      const claudeRoot = scratchDir("dot-claude");
      mkdirSync(path.join(claudeRoot, "agents"), { recursive: true });
      writeFileSync(
        path.join(claudeRoot, "agents", "iss13453-reviewer.md"),
        "---\nname: iss13453-reviewer\ndescription: Reviews.\n---\n\nBody.\n"
      );
      const runner = createUtilityProcessPackScanRunner({
        forkWorker: (modulePath, args, options) =>
          forkSourceWorker(modulePath, args, options),
      });

      try {
        const outcome = await runner.computeDefinitions({
          claudeRoots: [claudeRoot],
        });

        assert.equal(outcome.omitted, false);
        assert.deepEqual(
          outcome.omitted
            ? []
            : outcome.definitions.map((wire) => wire.primary.name),
          ["iss13453-reviewer"]
        );
      } finally {
        runner.stop();
      }
    },
    WORKER_TIMEOUT_MS
  );

  test(
    "opencode-materialize-worker completes a pass over an empty OpenCode home",
    async () => {
      const openCodeHome = scratchDir("opencode-home");
      const runner = createUtilityProcessOpencodeMaterializeRunner({
        stateDir: scratchDir("opencode-state"),
        forkWorker: (modulePath, args, options) =>
          forkSourceWorker(modulePath, args, options, {
            OPENCODE_DATA_DIR: openCodeHome,
          }),
      });

      try {
        await runner.materialize();
      } finally {
        runner.stop();
      }
    },
    WORKER_TIMEOUT_MS
  );

  test(
    "db-host-worker opens a fresh store and answers an invoke",
    async () => {
      const client = new DbHostClient({
        onEmit: noop,
        onLog: noop,
        fork: (modulePath, args, options) =>
          forkSourceWorker(modulePath, args, options),
      });

      try {
        await client.start({
          dataDir: path.join(scratchDir("db-host"), "agent-dashboard.sqlite"),
        });

        assert.deepEqual(await client.invoke("sessions.getAll", []), []);
      } finally {
        await client.close();
      }
    },
    WORKER_TIMEOUT_MS
  );
});

describe("with no fork injected, each runner still forks an Electron utility process", () => {
  const forks: ForkCall[] = [];

  afterEach(() => {
    forks.length = 0;
    uninstallFakeElectron();
  });

  function recordForks(): void {
    installFakeElectron({
      fork: (...args: unknown[]) => {
        const [modulePath, , options] = args;
        forks.push({
          worker: path.basename(String(modulePath)),
          serviceName:
            typeof options === "object" && options !== null
              ? Reflect.get(options, "serviceName")
              : undefined,
        });
        return new FakeUtilityProcess();
      },
    });
  }

  test("historical parse runner", async () => {
    recordForks();
    const runner = createUtilityProcessHistoricalParseRunner();
    const dispatched = new Promise<void>((resolve) => {
      runner.parseSource(Harness.Claude, "/nowhere.jsonl", resolve).catch(noop);
    });
    await dispatched;
    runner.stop();
    assert.deepEqual(
      forks.map((call) => call.worker),
      ["historical-parse-worker.js"]
    );
  });

  test("pack scan runner", () => {
    recordForks();
    const runner = createUtilityProcessPackScanRunner();
    runner.computeDefinitions({}).catch(noop);
    runner.stop();
    assert.deepEqual(
      forks.map((call) => call.worker),
      ["pack-scan-worker.js"]
    );
  });

  test("opencode materialize runner", () => {
    recordForks();
    const runner = createUtilityProcessOpencodeMaterializeRunner({
      stateDir: scratchDir("default-opencode-state"),
    });
    runner.materialize().catch(noop);
    runner.stop();
    assert.deepEqual(
      forks.map((call) => call.worker),
      ["opencode-materialize-worker.js"]
    );
  });

  test("db-host client", () => {
    recordForks();
    const client = new DbHostClient({ onEmit: noop, onLog: noop });
    client.start({ dataDir: scratchDir("default-db-host") }).catch(noop);
    assert.deepEqual(forks, [
      { worker: "db-host-worker.js", serviceName: "closedloop-db-host" },
    ]);
  });
});

type ForkCall = { worker: string; serviceName: unknown };

class FakeUtilityProcess extends EventEmitter {
  readonly stderr = null;
  postMessage(): void {}
  kill(): boolean {
    return true;
  }
}
