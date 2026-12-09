import { EventEmitter } from "node:events";
import { PassThrough } from "node:stream";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const spawnMock = vi.hoisted(() => vi.fn());
const recoverMigrateDeployFailureMock = vi.hoisted(() => vi.fn());

vi.mock("node:child_process", () => ({ spawn: spawnMock }));
vi.mock("./migrate-deploy-recovery", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./migrate-deploy-recovery")>()),
  recoverMigrateDeployFailure: recoverMigrateDeployFailureMock,
}));

const { runMigrateWithRetry } = await import("./migration-pipeline");
const { PRISMA_CLI_ENTRY_ENV } = await import("./prisma-cli");

const DATABASE_URL = "postgresql://user:placeholder@example.com:5432/cl";
const SCHEMA = "public";
const MIGRATION = "20260101000000_add_widget";

type SpawnResult = {
  status?: number | null;
  stdout?: string;
  stderr?: string;
  error?: Error;
};

function spawnReturns(result: SpawnResult) {
  spawnMock.mockImplementation(() => {
    const child = new EventEmitter() as EventEmitter & {
      stdout: PassThrough;
      stderr: PassThrough;
      kill: ReturnType<typeof vi.fn>;
    };
    child.stdout = new PassThrough();
    child.stderr = new PassThrough();
    child.kill = vi.fn();

    let drained = 0;
    const settle = () => {
      drained += 1;
      if (drained < 2) {
        return;
      }
      if (result.error) {
        child.emit("error", result.error);
      }
      child.emit("close", "status" in result ? result.status : 0);
    };
    child.stdout.on("end", settle);
    child.stderr.on("end", settle);

    setImmediate(() => {
      child.stdout.end(result.stdout ?? "");
      child.stderr.end(result.stderr ?? "");
    });

    return child;
  });
}

function firstRecoveryCall() {
  const call = recoverMigrateDeployFailureMock.mock.calls[0];
  if (!call) {
    throw new Error(
      "recovery was never invoked — the migrate under test did not fail"
    );
  }
  return call;
}

function capturedRecoveryDeps() {
  return firstRecoveryCall()[1] as {
    resolveFailedMigration: (url: string, name: string) => Promise<void>;
  };
}

function capturedMigrateError(): Error & {
  stdout?: string;
  stderr?: string;
} {
  return firstRecoveryCall()[0].error;
}

let stdoutSpy: ReturnType<typeof vi.spyOn>;
let stderrSpy: ReturnType<typeof vi.spyOn>;
let logSpy: ReturnType<typeof vi.spyOn>;

beforeEach(() => {
  spawnMock.mockReset();
  recoverMigrateDeployFailureMock.mockReset();
  recoverMigrateDeployFailureMock.mockResolvedValue(false);
  stdoutSpy = vi.spyOn(process.stdout, "write").mockReturnValue(true);
  stderrSpy = vi.spyOn(process.stderr, "write").mockReturnValue(true);
  logSpy = vi.spyOn(console, "log").mockImplementation(() => undefined);
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe("runMigrateDeploy — invocation", () => {
  it("runs prisma migrate deploy against the URL it was given", async () => {
    spawnReturns({ status: 0 });

    await runMigrateWithRetry(DATABASE_URL, SCHEMA, undefined);

    expect(spawnMock).toHaveBeenCalledWith(
      "prisma",
      ["migrate", "deploy"],
      expect.objectContaining({
        env: expect.objectContaining({ DATABASE_URL }),
      })
    );
  });

  it("reports no recovery was needed on success", async () => {
    spawnReturns({ status: 0 });

    await expect(
      runMigrateWithRetry(DATABASE_URL, SCHEMA, undefined)
    ).resolves.toBe(false);
    expect(recoverMigrateDeployFailureMock).not.toHaveBeenCalled();
  });
});

describe("runMigrateDeploy — output forwarding", () => {
  it("forwards prisma's stdout and stderr to the build log", async () => {
    spawnReturns({
      status: 0,
      stdout: "1 migration applied\n",
      stderr: "warning: slow\n",
    });

    await runMigrateWithRetry(DATABASE_URL, SCHEMA, undefined);

    expect(stdoutSpy).toHaveBeenCalledWith("1 migration applied\n");
    expect(stderrSpy).toHaveBeenCalledWith("warning: slow\n");
  });

  it("writes nothing when prisma produced no output", async () => {
    spawnReturns({ status: 0, stdout: "", stderr: "" });

    await runMigrateWithRetry(DATABASE_URL, SCHEMA, undefined);

    expect(stdoutSpy).not.toHaveBeenCalled();
    expect(stderrSpy).not.toHaveBeenCalled();
  });
});

describe("runMigrateDeploy — failure", () => {
  it("fails on a non-zero exit code and names it", async () => {
    spawnReturns({ status: 1, stderr: "migration failed\n" });

    await runMigrateWithRetry(DATABASE_URL, SCHEMA, undefined);

    expect(capturedMigrateError().message).toContain("exit code 1");
    expect(spawnMock).toHaveBeenCalledTimes(1);
  });

  it("says the exit code is unknown rather than printing null", async () => {
    spawnReturns({ status: null });

    await runMigrateWithRetry(DATABASE_URL, SCHEMA, undefined);

    expect(capturedMigrateError().message).toContain("exit code unknown");
  });

  it("propagates the spawn error itself when the process never started", async () => {
    const spawnError = new Error("spawn prisma ENOENT");
    spawnReturns({ status: null, error: spawnError });

    await runMigrateWithRetry(DATABASE_URL, SCHEMA, undefined);

    expect(capturedMigrateError()).toBe(spawnError);
  });

  it("attaches prisma's output to the error for the recovery classifier", async () => {
    spawnReturns({
      status: 1,
      stdout: "Applying migration...\n",
      stderr: "Error: P3009\n",
    });

    await runMigrateWithRetry(DATABASE_URL, SCHEMA, undefined);

    const error = capturedMigrateError();
    expect(error.stdout).toBe("Applying migration...\n");
    expect(error.stderr).toBe("Error: P3009\n");
  });

  it("attaches empty strings rather than undefined when prisma wrote nothing", async () => {
    spawnReturns({ status: 1 });

    await runMigrateWithRetry(DATABASE_URL, SCHEMA, undefined);

    const error = capturedMigrateError();
    expect(error.stdout).toBe("");
    expect(error.stderr).toBe("");
  });
});

describe("resolveFailedMigration", () => {
  let resolveFailedMigration: (url: string, name: string) => Promise<void>;

  beforeEach(async () => {
    spawnReturns({ status: 1 });
    await runMigrateWithRetry(DATABASE_URL, SCHEMA, undefined);
    resolveFailedMigration = capturedRecoveryDeps().resolveFailedMigration;
    spawnMock.mockClear();
  });

  it("is the helper wired into recovery", () => {
    expect(resolveFailedMigration).toBeTypeOf("function");
  });

  it("marks the migration rolled-back through the prisma CLI", async () => {
    spawnReturns({ status: 0, stdout: "rolled back\n" });
    await resolveFailedMigration(DATABASE_URL, MIGRATION);

    expect(spawnMock).toHaveBeenCalledWith(
      "prisma",
      ["migrate", "resolve", "--rolled-back", MIGRATION],
      expect.objectContaining({
        env: expect.objectContaining({ DATABASE_URL }),
      })
    );
    expect(stdoutSpy).toHaveBeenCalledWith("rolled back\n");
    expect(logSpy).toHaveBeenCalledWith(expect.stringContaining(MIGRATION));
  });

  it("REFUSES to report success when prisma migrate resolve fails", async () => {
    spawnReturns({ status: 1, stderr: "P3012 not in a failed state" });
    await expect(
      resolveFailedMigration(DATABASE_URL, MIGRATION)
    ).rejects.toThrow("P3012 not in a failed state");
  });

  it("falls back to the spawn error message when prisma wrote no stderr", async () => {
    spawnReturns({
      status: null,
      stderr: "",
      error: new Error("spawn prisma ENOENT"),
    });
    await expect(
      resolveFailedMigration(DATABASE_URL, MIGRATION)
    ).rejects.toThrow("spawn prisma ENOENT");
  });

  it("names the migration in the failure so an operator knows which one", async () => {
    spawnReturns({ status: 1, stderr: "boom" });
    await expect(
      resolveFailedMigration(DATABASE_URL, MIGRATION)
    ).rejects.toThrow(MIGRATION);
  });
});

describe("prisma CLI invocation — PRISMA_CLI_ENTRY", () => {
  const CLI_ENTRY = "/var/task/node_modules/.pnpm/prisma@7.8.0/build/index.js";
  let previousEntry: string | undefined;

  beforeEach(() => {
    previousEntry = process.env[PRISMA_CLI_ENTRY_ENV];
  });

  afterEach(() => {
    if (previousEntry === undefined) {
      Reflect.deleteProperty(process.env, PRISMA_CLI_ENTRY_ENV);
      return;
    }
    process.env[PRISMA_CLI_ENTRY_ENV] = previousEntry;
  });

  it("runs migrate deploy as an entrypoint under the current node", async () => {
    process.env[PRISMA_CLI_ENTRY_ENV] = CLI_ENTRY;
    spawnReturns({ status: 0 });

    await runMigrateWithRetry(DATABASE_URL, SCHEMA, undefined);

    expect(spawnMock).toHaveBeenCalledWith(
      process.execPath,
      [CLI_ENTRY, "migrate", "deploy"],
      expect.objectContaining({
        env: expect.objectContaining({ DATABASE_URL }),
      })
    );
  });

  it("runs the rolled-back recovery through the same entrypoint", async () => {
    process.env[PRISMA_CLI_ENTRY_ENV] = CLI_ENTRY;
    spawnReturns({ status: 1 });
    await runMigrateWithRetry(DATABASE_URL, SCHEMA, undefined);
    const { resolveFailedMigration } = capturedRecoveryDeps();
    spawnMock.mockClear();
    spawnReturns({ status: 0 });

    await resolveFailedMigration(DATABASE_URL, MIGRATION);

    expect(spawnMock).toHaveBeenCalledWith(
      process.execPath,
      [CLI_ENTRY, "migrate", "resolve", "--rolled-back", MIGRATION],
      expect.objectContaining({
        env: expect.objectContaining({ DATABASE_URL }),
      })
    );
  });

  it("keeps resolving through PATH when the entrypoint is empty", async () => {
    process.env[PRISMA_CLI_ENTRY_ENV] = "";
    spawnReturns({ status: 0 });

    await runMigrateWithRetry(DATABASE_URL, SCHEMA, undefined);

    expect(spawnMock).toHaveBeenCalledWith(
      "prisma",
      ["migrate", "deploy"],
      expect.objectContaining({
        env: expect.objectContaining({ DATABASE_URL }),
      })
    );
  });
});

describe("prisma CLI invocation — per-invocation cwd", () => {
  const CONFIG_DIR = "/var/task/packages/database/prisma-runtime";

  it("spawns migrate deploy in the config directory it was handed", async () => {
    spawnReturns({ status: 0 });

    await runMigrateWithRetry(
      DATABASE_URL,
      SCHEMA,
      undefined,
      undefined,
      {},
      {
        cwd: CONFIG_DIR,
      }
    );

    expect(spawnMock).toHaveBeenCalledWith(
      "prisma",
      ["migrate", "deploy"],
      expect.objectContaining({ cwd: CONFIG_DIR })
    );
  });

  it("spawns the rolled-back recovery in that same directory", async () => {
    spawnReturns({ status: 1 });
    await runMigrateWithRetry(
      DATABASE_URL,
      SCHEMA,
      undefined,
      undefined,
      {},
      {
        cwd: CONFIG_DIR,
      }
    );
    const { resolveFailedMigration } = capturedRecoveryDeps();
    spawnMock.mockClear();
    spawnReturns({ status: 0 });

    await resolveFailedMigration(DATABASE_URL, MIGRATION);

    expect(spawnMock).toHaveBeenCalledWith(
      "prisma",
      ["migrate", "resolve", "--rolled-back", MIGRATION],
      expect.objectContaining({ cwd: CONFIG_DIR })
    );
  });

  it("inherits this process's cwd when the caller names none", async () => {
    spawnReturns({ status: 0 });

    await runMigrateWithRetry(DATABASE_URL, SCHEMA, undefined);

    expect(spawnMock).toHaveBeenCalledWith(
      "prisma",
      ["migrate", "deploy"],
      expect.objectContaining({ cwd: undefined })
    );
  });

  it("treats a blank directory as unset", async () => {
    spawnReturns({ status: 0 });

    await runMigrateWithRetry(
      DATABASE_URL,
      SCHEMA,
      undefined,
      undefined,
      {},
      {
        cwd: "   ",
      }
    );

    expect(spawnMock).toHaveBeenCalledWith(
      "prisma",
      ["migrate", "deploy"],
      expect.objectContaining({ cwd: undefined })
    );
  });

  it("REFUSES to read the cwd off the process environment", async () => {
    vi.stubEnv("PRISMA_CLI_CWD", "/var/task/some/other/config");
    spawnReturns({ status: 0 });

    await runMigrateWithRetry(DATABASE_URL, SCHEMA, undefined);

    expect(spawnMock).toHaveBeenCalledWith(
      "prisma",
      ["migrate", "deploy"],
      expect.objectContaining({ cwd: undefined })
    );
    vi.unstubAllEnvs();
  });
});

describe("prisma CLI invocation — per-invocation ESM resolver preload", () => {
  const CLI_ENTRY = "/var/task/node_modules/.pnpm/prisma@7.8.0/build/index.js";
  const PRELOAD =
    "/var/task/packages/database/prisma-runtime/esm-store-resolver.mjs";
  const PRELOAD_URL =
    "file:///var/task/packages/database/prisma-runtime/esm-store-resolver.mjs";
  let previousEntry: string | undefined;

  beforeEach(() => {
    previousEntry = process.env[PRISMA_CLI_ENTRY_ENV];
    process.env[PRISMA_CLI_ENTRY_ENV] = CLI_ENTRY;
  });

  afterEach(() => {
    if (previousEntry === undefined) {
      Reflect.deleteProperty(process.env, PRISMA_CLI_ENTRY_ENV);
      return;
    }
    process.env[PRISMA_CLI_ENTRY_ENV] = previousEntry;
  });

  it("preloads the resolver into migrate deploy, as a file URL before the entrypoint", async () => {
    const inherited = "--max-old-space-size=4096";
    vi.stubEnv("NODE_OPTIONS", inherited);
    spawnReturns({ status: 0 });

    try {
      await runMigrateWithRetry(
        DATABASE_URL,
        SCHEMA,
        undefined,
        undefined,
        {},
        {
          preload: PRELOAD,
        }
      );
    } finally {
      vi.unstubAllEnvs();
    }

    expect(spawnMock).toHaveBeenCalledWith(
      process.execPath,
      ["--import", PRELOAD_URL, CLI_ENTRY, "migrate", "deploy"],
      expect.objectContaining({
        env: expect.objectContaining({ NODE_OPTIONS: inherited }),
      })
    );
  });

  it("preloads it into the rolled-back recovery too", async () => {
    spawnReturns({ status: 1 });
    await runMigrateWithRetry(
      DATABASE_URL,
      SCHEMA,
      undefined,
      undefined,
      {},
      {
        preload: PRELOAD,
      }
    );
    const { resolveFailedMigration } = capturedRecoveryDeps();
    spawnMock.mockClear();
    spawnReturns({ status: 0 });

    await resolveFailedMigration(DATABASE_URL, MIGRATION);

    expect(spawnMock).toHaveBeenCalledWith(
      process.execPath,
      [
        "--import",
        PRELOAD_URL,
        CLI_ENTRY,
        "migrate",
        "resolve",
        "--rolled-back",
        MIGRATION,
      ],
      expect.anything()
    );
  });

  it("spawns the bare entrypoint when no preload is named, or a blank one", async () => {
    spawnReturns({ status: 0 });

    await runMigrateWithRetry(DATABASE_URL, SCHEMA, undefined);
    await runMigrateWithRetry(
      DATABASE_URL,
      SCHEMA,
      undefined,
      undefined,
      {},
      {
        preload: "  ",
      }
    );

    expect(spawnMock).toHaveBeenCalledTimes(2);
    for (const call of spawnMock.mock.calls) {
      expect(call[0]).toBe(process.execPath);
      expect(call[1]).toEqual([CLI_ENTRY, "migrate", "deploy"]);
    }
  });

  it("does not pass node flags to a PATH `prisma`, which cannot take them", async () => {
    Reflect.deleteProperty(process.env, PRISMA_CLI_ENTRY_ENV);
    spawnReturns({ status: 0 });

    await runMigrateWithRetry(
      DATABASE_URL,
      SCHEMA,
      undefined,
      undefined,
      {},
      {
        preload: PRELOAD,
      }
    );

    expect(spawnMock).toHaveBeenCalledWith(
      "prisma",
      ["migrate", "deploy"],
      expect.anything()
    );
  });
});

describe("prisma CLI invocation — output ceiling", () => {
  function spawnFloods(total: number) {
    spawnMock.mockImplementation(() => {
      const child = new EventEmitter() as EventEmitter & {
        stdout: PassThrough;
        stderr: PassThrough;
        kill: ReturnType<typeof vi.fn>;
      };
      child.stdout = new PassThrough();
      child.stderr = new PassThrough();
      child.kill = vi.fn(() => {
        child.stdout.end();
        child.stderr.end();
      });

      let drained = 0;
      const settle = () => {
        drained += 1;
        if (drained === 2) {
          child.emit("close", 0);
        }
      };
      child.stdout.on("end", settle);
      child.stderr.on("end", settle);

      setImmediate(() => {
        const chunk = "x".repeat(100_000);
        for (let written = 0; written < total; written += chunk.length) {
          if (child.stdout.writableEnded) {
            break;
          }
          child.stdout.write(chunk);
        }
        if (!child.stdout.writableEnded) {
          child.stdout.end();
        }
        if (!child.stderr.writableEnded) {
          child.stderr.end();
        }
      });

      return child;
    });
  }

  it("terminates the child and fails when output blows past the ceiling", async () => {
    spawnFloods(3_000_000);

    await runMigrateWithRetry(DATABASE_URL, SCHEMA, undefined);

    const error = capturedMigrateError();
    expect(error.message).toContain("terminated");
    expect(spawnMock.mock.results[0]?.value.kill).toHaveBeenCalled();
  });

  it("keeps a BOUNDED diagnostic rather than discarding the output", async () => {
    spawnFloods(3_000_000);

    await runMigrateWithRetry(DATABASE_URL, SCHEMA, undefined);

    const error = capturedMigrateError();
    expect(error.stdout?.length).toBeGreaterThan(0);
    expect(error.stdout?.length).toBeLessThan(1_100_000);
    expect(error.stdout).toContain("output truncated");
  });

  it("leaves output under the ceiling completely untouched", async () => {
    spawnReturns({ status: 0, stdout: "1 migration applied\n" });

    await expect(
      runMigrateWithRetry(DATABASE_URL, SCHEMA, undefined)
    ).resolves.toBe(false);
    expect(stdoutSpy).toHaveBeenCalledWith("1 migration applied\n");
  });
});

describe("prisma CLI invocation — non-blocking spawn", () => {
  it("drives the CLI through async spawn, never spawnSync", async () => {
    spawnReturns({ status: 0 });

    await runMigrateWithRetry(DATABASE_URL, SCHEMA, undefined);

    expect(spawnMock).toHaveBeenCalledTimes(1);
  });

  it("reassembles output split across several stream chunks", async () => {
    spawnMock.mockImplementation(() => {
      const child = new EventEmitter() as EventEmitter & {
        stdout: PassThrough;
        stderr: PassThrough;
      };
      child.stdout = new PassThrough();
      child.stderr = new PassThrough();
      let drained = 0;
      const settle = () => {
        drained += 1;
        if (drained === 2) {
          child.emit("close", 1);
        }
      };
      child.stdout.on("end", settle);
      child.stderr.on("end", settle);
      setImmediate(() => {
        child.stdout.write("Applying migration ");
        child.stdout.end("20260101_add\n");
        child.stderr.write("Error: ");
        child.stderr.end("P3009\n");
      });
      return child;
    });

    await runMigrateWithRetry(DATABASE_URL, SCHEMA, undefined);

    const error = capturedMigrateError();
    expect(error.stdout).toBe("Applying migration 20260101_add\n");
    expect(error.stderr).toBe("Error: P3009\n");
  });
});
