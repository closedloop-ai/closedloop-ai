// @vitest-environment node
import { EventEmitter } from "node:events";
import { afterEach, describe, expect, it, vi } from "vitest";
import { launchPlaysBrowser } from "../scripts/branches-list-play-result.mjs";

const port = 4321;
const playwrightCore = { dir: "/repo/playwright-core", version: "9.8.7" };
const image = "mcr.microsoft.com/playwright:v9.8.7-noble";
const container = `branches-plays-${port}`;
const startupMs = 60_000;
const pullMs = 5 * startupMs;

describe("launchPlaysBrowser", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it("on macOS drives CI's Linux browser through a loopback-published server", async () => {
    const connected = { name: "linux" };
    const chromium = fakeChromium(connected);
    const spawn = fakeSpawn({ imagePresent: true });

    const plays = await launch("darwin", chromium, spawn);

    expect(plays.browser).toBe(connected);
    expect(chromium.launch).not.toHaveBeenCalled();
    expect(chromium.connect).toHaveBeenCalledWith(`ws://127.0.0.1:${port}/`, {
      exposeNetwork: "<loopback>",
    });
    expect(dockerArgs(spawn)).toEqual([
      ["image", "inspect", image],
      [
        "run",
        "--rm",
        "--init",
        "--name",
        container,
        "--publish",
        `127.0.0.1:${port}:${port}`,
        "--volume",
        "/repo/playwright-core:/playwright-core:ro",
        image,
        "node",
        "/playwright-core/cli.js",
        "run-server",
        "--port",
        String(port),
        "--host",
        "0.0.0.0",
      ],
    ]);
    await plays.stop();
    expect(spawn.mock.results[1]?.value.kill).toHaveBeenCalled();
    expect(dockerArgs(spawn)[2]).toEqual(["rm", "--force", container]);
  });

  it("on Linux, CI's runner, launches the local browser and starts no container", async () => {
    const local = { name: "local" };
    const chromium = fakeChromium(local);
    const spawn = fakeSpawn({ imagePresent: true });

    const plays = await launch("linux", chromium, spawn);

    expect(plays.browser).toBe(local);
    expect(chromium.launch).toHaveBeenCalledWith({ headless: true });
    expect(chromium.connect).not.toHaveBeenCalled();
    await plays.stop();
    expect(spawn).not.toHaveBeenCalled();
  });

  it("on macOS without the docker CLI fails closed instead of using the macOS browser", async () => {
    const chromium = fakeChromium({});
    const spawn = fakeSpawn({
      imagePresent: true,
      inspect: (child) => child.emit("error", new Error("spawn docker ENOENT")),
    });

    await expect(launch("darwin", chromium, spawn)).rejects.toThrow(
      `On macOS the Branches plays run in CI's Linux Chromium (${image}), which needs Docker running: spawn docker ENOENT`
    );
    expect(chromium.launch).not.toHaveBeenCalled();
    expect(chromium.connect).not.toHaveBeenCalled();
  });

  it("on macOS with the Docker daemon down fails closed with Docker's reason", async () => {
    const chromium = fakeChromium({});
    const spawn = fakeSpawn({
      imagePresent: true,
      inspect: exitWith(1, "failed to connect to the docker API\n"),
    });

    await expect(launch("darwin", chromium, spawn)).rejects.toThrow(
      "which needs Docker running: docker image inspect exited 1: failed to connect to the docker API"
    );
    expect(dockerArgs(spawn)).toEqual([["image", "inspect", image]]);
    expect(chromium.launch).not.toHaveBeenCalled();
  });

  it("on macOS a `docker run` that exits fails closed with Docker's reason and removes the container", async () => {
    const chromium = fakeChromium({});
    const spawn = fakeSpawn({
      imagePresent: true,
      run: (child) => {
        child.emit("exit", 125);
        child.stderr.emit("data", "port is already allocated\n");
        child.emit("close", 125);
      },
    });

    await expect(launch("darwin", chromium, spawn)).rejects.toThrow(
      "which needs Docker running: docker exited 125: port is already allocated"
    );
    expect(chromium.launch).not.toHaveBeenCalled();
    expect(dockerArgs(spawn)[2]).toEqual(["rm", "--force", container]);
  });

  it("on macOS, a server that never starts times out and kills `docker run`", async () => {
    vi.useFakeTimers({
      toFake: ["setTimeout", "clearTimeout", "setImmediate"],
    });
    const chromium = fakeChromium({});
    const spawn = fakeSpawn({ imagePresent: true, run: () => undefined });

    const rejection = expect(launch("darwin", chromium, spawn)).rejects.toThrow(
      `which needs Docker running: no server after ${startupMs} ms`
    );
    await vi.runAllTimersAsync();
    await rejection;

    expect(spawn.mock.results[1]?.value.kill).toHaveBeenCalled();
    expect(chromium.connect).not.toHaveBeenCalled();
  });

  it("on macOS pulls a missing image before, and outside, the startup wait", async () => {
    vi.useFakeTimers({
      toFake: ["setTimeout", "clearTimeout", "setImmediate"],
    });
    const connected = { name: "linux" };
    const chromium = fakeChromium(connected);
    const spawn = fakeSpawn({ imagePresent: false });

    const resolution = expect(
      launch("darwin", chromium, spawn)
    ).resolves.toMatchObject({ browser: connected });
    await vi.runAllTimersAsync();
    await resolution;

    expect(dockerArgs(spawn).map((args) => args[0])).toEqual([
      "image",
      "pull",
      "run",
    ]);
    expect(dockerArgs(spawn)[1]).toEqual(["pull", image]);
  });

  it("on macOS reports a failed pull as a pull failure, not as Docker missing", async () => {
    const chromium = fakeChromium({});
    const spawn = fakeSpawn({
      imagePresent: false,
      pull: exitWith(1, "manifest unknown\n"),
    });

    await expect(launch("darwin", chromium, spawn)).rejects.toThrow(
      new Error(
        `Could not pull ${image} for the macOS Branches plays: docker pull exited 1: manifest unknown\n`
      )
    );
    expect(dockerArgs(spawn).map((args) => args[0])).toEqual(["image", "pull"]);
    expect(chromium.connect).not.toHaveBeenCalled();
  });

  it("reports a failed container removal with Docker's reason", async () => {
    const spawn = fakeSpawn({
      imagePresent: true,
      rm: exitWith(1, "removal of container is already in progress\n"),
    });

    const plays = await launch("darwin", fakeChromium({}), spawn);

    await expect(plays.stop()).rejects.toThrow(
      `Could not remove the ${container} container: docker rm exited 1: removal of container is already in progress`
    );
  });

  it("treats a container that is already gone as a clean stop", async () => {
    const spawn = fakeSpawn({
      imagePresent: true,
      rm: exitWith(
        1,
        `Error response from daemon: No such container: ${container}\n`
      ),
    });

    const plays = await launch("darwin", fakeChromium({}), spawn);

    await expect(plays.stop()).resolves.toBeUndefined();
    expect(dockerArgs(spawn)[2]).toEqual(["rm", "--force", container]);
  });
});

function launch(
  platform: string,
  chromium: ReturnType<typeof fakeChromium>,
  spawn: ReturnType<typeof fakeSpawn>
) {
  return launchPlaysBrowser({
    platform,
    chromium,
    spawn,
    port,
    playwrightCore,
    timeoutMs: startupMs,
  });
}

function fakeChromium(browser: object) {
  return {
    launch: vi.fn(() => Promise.resolve(browser)),
    connect: vi.fn(() => Promise.resolve(browser)),
  };
}

function dockerArgs(spawn: ReturnType<typeof fakeSpawn>) {
  return spawn.mock.calls.map((call) => call[1]);
}

function fakeSpawn(docker: FakeDocker) {
  return vi.fn((_command: string, args: string[], _options: object) => {
    const child: FakeChild = Object.assign(new EventEmitter(), {
      stdout: new EventEmitter(),
      stderr: new EventEmitter(),
      kill: vi.fn(),
    });
    setImmediate(() => dockerStep(docker, args[0])(child));
    return child;
  });
}

function dockerStep(docker: FakeDocker, subcommand: string | undefined) {
  if (subcommand === "image") {
    return docker.inspect ?? inspectStep(docker);
  }
  if (subcommand === "pull") {
    return docker.pull ?? afterPull(docker, exitWith(0));
  }
  if (subcommand === "run") {
    return docker.run ?? runStep(docker);
  }
  return docker.rm ?? exitWith(0);
}

function inspectStep(docker: FakeDocker): DockerStep {
  if (docker.imagePresent) {
    return exitWith(0);
  }
  return exitWith(1, `Error response from daemon: No such image: ${image}\n`);
}

function runStep(docker: FakeDocker): DockerStep {
  if (docker.imagePresent) {
    return listen;
  }
  return afterPull(docker, listen);
}

function afterPull(docker: FakeDocker, then: DockerStep): DockerStep {
  return (child) =>
    setTimeout(() => {
      docker.imagePresent = true;
      then(child);
    }, pullMs);
}

function listen(child: FakeChild) {
  child.stdout.emit("data", `Listening on ws://0.0.0.0:${port}/\n`);
}

function exitWith(code: number, stderr = ""): DockerStep {
  return (child) => {
    child.stderr.emit("data", stderr);
    child.emit("exit", code);
    child.emit("close", code);
  };
}

type DockerStep = (child: FakeChild) => void;

type FakeDocker = {
  imagePresent: boolean;
  inspect?: DockerStep;
  pull?: DockerStep;
  run?: DockerStep;
  rm?: DockerStep;
};

type FakeChild = EventEmitter & {
  stdout: EventEmitter;
  stderr: EventEmitter;
  kill: () => void;
};
