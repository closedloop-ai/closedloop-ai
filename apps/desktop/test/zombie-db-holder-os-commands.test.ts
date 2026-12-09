import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

type ExecCallback = (
  error: Error | null,
  value?: { stdout: string; stderr: string }
) => void;

const execFileMock = vi.hoisted(() =>
  vi.fn<
    (file: string, args: string[], options: object, cb: ExecCallback) => void
  >()
);

vi.mock("node:child_process", () => ({ execFile: execFileMock }));

const { buildZombieDbHolderOsDeps } = await import(
  "../src/main/database/database-integrity/zombie-db-holder-os.js"
);

function errnoError(code: string, stdout?: string): Error {
  return Object.assign(new Error(code), { code, stdout });
}

function respondWith(stdout: string): void {
  execFileMock.mockImplementationOnce((_file, _args, _options, cb) => {
    cb(null, { stdout, stderr: "" });
  });
}

function failWith(error: Error): void {
  execFileMock.mockImplementationOnce((_file, _args, _options, cb) => {
    cb(error);
  });
}

function linuxDeps() {
  const deps = buildZombieDbHolderOsDeps("linux", () => undefined, 4242);
  if (!deps) {
    throw new Error("expected deps on linux");
  }
  return deps;
}

beforeEach(() => {
  execFileMock.mockReset();
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.useRealTimers();
});

describe("buildZombieDbHolderOsDeps", () => {
  it("returns null off darwin/linux", () => {
    expect(buildZombieDbHolderOsDeps("win32", () => undefined)).toBeNull();
  });

  it("builds deps on darwin and defaults currentPid to process.pid", () => {
    const log = vi.fn();
    const deps = buildZombieDbHolderOsDeps("darwin", log);
    expect(deps?.currentPid).toBe(process.pid);
    expect(deps?.log).toBe(log);
  });

  it("delay resolves only after the given ms", async () => {
    vi.useFakeTimers();
    const deps = linuxDeps();
    let done = false;
    const { delay } = deps;
    if (!delay) {
      throw new Error("delay not wired");
    }
    delay(50).then(() => {
      done = true;
    });
    await vi.advanceTimersByTimeAsync(49);
    expect(done).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    expect(done).toBe(true);
  });
});

describe("listHolderPids (lsof)", () => {
  it("skips lsof for an empty path list", async () => {
    await expect(linuxDeps().listHolderPids([])).resolves.toEqual([]);
    expect(execFileMock).not.toHaveBeenCalled();
  });

  it("calls lsof -t and returns unique positive pids", async () => {
    respondWith("12\n\n  12 \n0\n-3\nabc\n77\n");
    await expect(linuxDeps().listHolderPids(["/a", "/b"])).resolves.toEqual([
      12, 77,
    ]);
    const [file, args, options] = execFileMock.mock.calls[0] ?? [];
    expect(file).toBe("lsof");
    expect(args).toEqual(["-t", "--", "/a", "/b"]);
    expect(options).toMatchObject({ timeout: 5000, env: { LC_ALL: "C" } });
  });

  it("uses stdout from a non-zero exit", async () => {
    failWith(errnoError("1", "9\n"));
    await expect(linuxDeps().listHolderPids(["/a"])).resolves.toEqual([9]);
  });

  it("returns [] for a non-zero exit with no stdout", async () => {
    failWith(errnoError("1"));
    await expect(linuxDeps().listHolderPids(["/a"])).resolves.toEqual([]);
  });

  it("rethrows ENOENT (no lsof binary)", async () => {
    failWith(errnoError("ENOENT", "5\n"));
    await expect(linuxDeps().listHolderPids(["/a"])).rejects.toMatchObject({
      code: "ENOENT",
    });
  });
});

describe("describeProcess (ps)", () => {
  it("splits STAT from the command line", async () => {
    respondWith("\n  Ss   /usr/bin/node  worker.js --flag \n");
    await expect(linuxDeps().describeProcess(31)).resolves.toEqual({
      stat: "Ss",
      command: "/usr/bin/node  worker.js --flag",
    });
    const [file, args] = execFileMock.mock.calls[0] ?? [];
    expect(file).toBe("ps");
    expect(args).toEqual(["-o", "stat=", "-o", "command=", "-p", "31"]);
  });

  it("returns a STAT-only line with an empty command", async () => {
    respondWith("Z\n");
    await expect(linuxDeps().describeProcess(31)).resolves.toEqual({
      stat: "Z",
      command: "",
    });
  });

  it("returns null when ps exits non-zero with no output", async () => {
    failWith(errnoError("1"));
    await expect(linuxDeps().describeProcess(31)).resolves.toBeNull();
  });

  it("uses stdout from a non-zero exit", async () => {
    failWith(errnoError("1", "R cmd\n"));
    await expect(linuxDeps().describeProcess(31)).resolves.toEqual({
      stat: "R",
      command: "cmd",
    });
  });

  it("rethrows ENOENT (no ps binary)", async () => {
    failWith(errnoError("ENOENT"));
    await expect(linuxDeps().describeProcess(31)).rejects.toMatchObject({
      code: "ENOENT",
    });
  });
});

describe("killProcess", () => {
  it("sends SIGKILL and reports gone", async () => {
    const kill = vi.spyOn(process, "kill").mockImplementation(() => true);
    await expect(linuxDeps().killProcess(55)).resolves.toBe(true);
    expect(kill).toHaveBeenCalledWith(55, "SIGKILL");
  });

  it("treats ESRCH as gone", async () => {
    vi.spyOn(process, "kill").mockImplementation(() => {
      throw errnoError("ESRCH");
    });
    await expect(linuxDeps().killProcess(55)).resolves.toBe(true);
  });

  it("treats EPERM as not gone", async () => {
    vi.spyOn(process, "kill").mockImplementation(() => {
      throw errnoError("EPERM");
    });
    await expect(linuxDeps().killProcess(55)).resolves.toBe(false);
  });
});
