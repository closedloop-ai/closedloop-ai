import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { createServer, type Server } from "node:net";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, test } from "vitest";
import {
  claimRendererPort,
  devLaunchBuildSteps,
  listenRendererServer,
  RENDERER_PORT_ENV,
  RENDERER_PORT_HANDOFF,
  REUSE_BUILD_ARG,
  rendererServerPort,
} from "../scripts/dev-launch-steps.mjs";

const DESKTOP_ROOT = path.dirname(
  fileURLToPath(new URL("../package.json", import.meta.url))
);
const DEV_LAUNCH = path.join(DESKTOP_ROOT, "scripts/dev-launch.mjs");
const PREPARE_ONLY_TIMEOUT_MS = 60_000;
const NOT_A_TCP_PORT = new RegExp(`${RENDERER_PORT_ENV} must be a TCP port`);

test("an ordinary launch rebuilds the main bundle", () => {
  const steps = devLaunchBuildSteps(["--browser-bridge"]);

  assert.deepEqual(steps.beforeServer, ["build:deps"]);
  assert.deepEqual(steps.afterServer, [
    "prebuild",
    "db:generate",
    "build:main:dev",
  ]);
});

test("--static-renderer adds the renderer build to an ordinary launch", () => {
  const steps = devLaunchBuildSteps(["--static-renderer"]);

  assert.deepEqual(steps.afterServer, [
    "prebuild",
    "db:generate",
    "build:main:dev",
    "build:renderer",
  ]);
});

test("--reuse-build runs no build step, in either position", () => {
  for (const argv of [
    [REUSE_BUILD_ARG],
    ["--browser-bridge", REUSE_BUILD_ARG],
    ["--static-renderer", REUSE_BUILD_ARG],
  ]) {
    const steps = devLaunchBuildSteps(argv);

    assert.deepEqual(
      steps.beforeServer,
      [],
      `${REUSE_BUILD_ARG} still ran a pre-server build for ${argv.join(" ")}`
    );
    assert.deepEqual(
      steps.afterServer,
      [],
      `${REUSE_BUILD_ARG} still ran a post-server build for ${argv.join(" ")} — ` +
        "`build:main:dev` empties dist/main and must never run under it"
    );
  }
});

test("a pinned renderer port is bound strictly, and an unpinned one floats", () => {
  assert.deepEqual(rendererServerPort({ [RENDERER_PORT_ENV]: "4150" }), {
    port: 4150,
    strictPort: true,
  });
  for (const env of [{}, { [RENDERER_PORT_ENV]: "" }]) {
    assert.deepEqual(rendererServerPort(env), { port: 0, strictPort: false });
  }
});

test("a renderer port that is not a TCP port is refused, not coerced", () => {
  for (const raw of ["0", "65536", "41.5", "abc", "-1"]) {
    assert.throws(
      () => rendererServerPort({ [RENDERER_PORT_ENV]: raw }),
      NOT_A_TCP_PORT,
      raw
    );
  }
});

test("the launcher honors --reuse-build and shells out to nothing", {
  timeout: PREPARE_ONLY_TIMEOUT_MS,
}, async () => {
  const result = await runLauncher([
    "--prepare-only",
    REUSE_BUILD_ARG,
    "--browser-bridge",
  ]);

  assert.equal(result.code, 0, `launcher stderr: ${result.stderr}`);
  assert.equal(
    result.stdout,
    "",
    "a reused-build launch must run no build step"
  );
});

test("the launcher reads the renderer pin, refusing a bad one before any step", {
  timeout: PREPARE_ONLY_TIMEOUT_MS,
}, async () => {
  const result = await runLauncher(
    ["--prepare-only", REUSE_BUILD_ARG, "--browser-bridge"],
    { [RENDERER_PORT_ENV]: "abc" }
  );

  assert.notEqual(result.code, 0);
  assert.match(result.stderr, NOT_A_TCP_PORT);
});

const holders: Server[] = [];

afterEach(async () => {
  await Promise.all(holders.splice(0).map(closeServer));
});

test("a pinned port's holder is asked for it, with this launcher's pid, before the server listens", async () => {
  const holder = await listenUntilAsked();
  const order: string[] = [];

  await listenRendererServer(
    {
      listen: () => {
        order.push(`listen after ${holder.requests.length} request(s)`);
        return Promise.resolve();
      },
    },
    { port: holder.port, strictPort: true }
  );

  assert.deepEqual(holder.requests, [
    `${RENDERER_PORT_HANDOFF} ${process.pid}`,
  ]);
  assert.deepEqual(order, ["listen after 1 request(s)"]);
});

test("an unpinned port asks nobody before the server listens", async () => {
  const holder = await listenUntilAsked();
  let listened = false;

  await listenRendererServer(
    {
      listen: () => {
        listened = true;
        return Promise.resolve();
      },
    },
    { port: 0, strictPort: false }
  );

  assert.equal(listened, true);
  assert.deepEqual(holder.requests, []);
});

test("a holder that never lets go is asked until the timeout, and the bind is left to report it", async () => {
  const holder = await listenUntilAsked({ letGo: false });

  await claimRendererPort(holder.port, { timeoutMs: 200, retryMs: 10 });

  assert.ok(
    holder.requests.length > 1,
    `asked ${holder.requests.length} time(s)`
  );
});

function runLauncher(
  args: readonly string[],
  env: NodeJS.ProcessEnv = {}
): Promise<{ code: number | null; stderr: string; stdout: string }> {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [DEV_LAUNCH, ...args], {
      cwd: DESKTOP_ROOT,
      env: { ...process.env, ...env },
      stdio: ["ignore", "pipe", "pipe"],
    });
    let stdout = "";
    let stderr = "";
    child.stdout.on("data", (chunk: Buffer) => {
      stdout += chunk.toString();
    });
    child.stderr.on("data", (chunk: Buffer) => {
      stderr += chunk.toString();
    });
    child.on("error", reject);
    child.on("close", (code) => resolve({ code, stderr, stdout }));
  });
}

async function listenUntilAsked({ letGo = true } = {}): Promise<{
  port: number;
  requests: string[];
}> {
  const requests: string[] = [];
  const server = createServer((socket) => {
    socket.setEncoding("utf8");
    socket.on("error", () => undefined);
    socket.on("data", (chunk: string) => {
      requests.push(chunk.trimEnd());
      socket.destroy();
      if (letGo) {
        server.close();
      }
    });
  });
  holders.push(server);
  await new Promise<void>((resolveListen) =>
    server.listen({ port: 0, host: "127.0.0.1" }, resolveListen)
  );
  const address = server.address();
  if (typeof address !== "object" || address === null) {
    throw new Error("the holder has no TCP address");
  }
  return { port: address.port, requests };
}

function closeServer(server: Server): Promise<void> {
  return new Promise((resolveClose) => {
    if (!server.listening) {
      resolveClose();
      return;
    }
    server.close(() => resolveClose());
  });
}
