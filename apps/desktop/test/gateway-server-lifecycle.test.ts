import assert from "node:assert/strict";
import fs from "node:fs/promises";
import type http from "node:http";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { afterEach, test, vi } from "vitest";
import { DesktopGatewayServer } from "../src/server/server.js";
import { EMPTY_CAPABILITIES } from "../src/shared/contracts.js";

const serversToClose: DesktopGatewayServer[] = [];
const blockersToClose: net.Server[] = [];
const tempPathsToClean: string[] = [];

afterEach(async () => {
  vi.restoreAllMocks();
  for (const srv of serversToClose.splice(0)) {
    try {
      await srv.stop();
    } catch {}
  }
  for (const blocker of blockersToClose.splice(0)) {
    await new Promise<void>((resolve) => {
      blocker.close(() => resolve());
    });
  }
  for (const p of tempPathsToClean.splice(0)) {
    try {
      await fs.rm(p, { recursive: true });
    } catch {}
  }
});

function makeTempDiscoveryPath(): string {
  const dir = path.join(
    os.tmpdir(),
    `gw-lifecycle-${Date.now()}-${Math.random().toString(36).slice(2)}`
  );
  tempPathsToClean.push(dir);
  return path.join(dir, "electron-port");
}

function createTestServer(
  overrides: Partial<ConstructorParameters<typeof DesktopGatewayServer>[0]> = {}
): DesktopGatewayServer {
  const srv = new DesktopGatewayServer({
    host: "127.0.0.1",
    preferredPort: 0,
    fallbackPorts: [0],
    webAppOrigin: "http://localhost:3000",
    machineName: "test-machine",
    version: "0.0.1",
    capabilities: EMPTY_CAPABILITIES,
    discoveryFilePath: makeTempDiscoveryPath(),
    ...overrides,
  });
  serversToClose.push(srv);
  return srv;
}

function findFreePort(excluded: number[] = []): Promise<number> {
  return new Promise<number>((resolve, reject) => {
    const probe = net.createServer();
    probe.once("error", reject);
    probe.listen(0, "127.0.0.1", () => {
      const addr = probe.address();
      if (!addr || typeof addr === "string") {
        probe.close(() =>
          reject(new Error("could not resolve a free port from probe"))
        );
        return;
      }
      const { port } = addr;
      probe.close((err) => {
        if (err) {
          reject(err);
          return;
        }
        if (excluded.includes(port)) {
          resolve(findFreePort(excluded));
          return;
        }
        resolve(port);
      });
    });
  });
}

test("start() called twice is a no-op: second call returns early (line 317)", async () => {
  const srv = createTestServer();
  await srv.start();
  const portAfterFirst = srv.getActivePort();
  assert.ok(
    portAfterFirst > 0,
    "should have a real port after the first start()"
  );

  await srv.start();

  assert.ok(
    srv.isAlive(),
    "server must still be alive after the second start()"
  );
  assert.equal(
    srv.getActivePort(),
    portAfterFirst,
    "port must be unchanged after the no-op second start()"
  );
});

test("activePort uses the candidate port when server.address() returns null (line 338)", async () => {
  vi.spyOn(net.Server.prototype, "address").mockImplementation(
    (): net.AddressInfo | string | null => null
  );

  const srv = createTestServer({ preferredPort: 0, fallbackPorts: [0] });
  await srv.start();

  assert.equal(
    srv.getActivePort(),
    0,
    "when address() returns null the non-object arm must fall back to the candidate port (0)"
  );
});

test("non-EADDRINUSE listen error is rethrown, not wrapped in the exhausted-candidates message (line 360)", async () => {
  const srv = new DesktopGatewayServer({
    host: "240.0.0.1",
    preferredPort: 0,
    fallbackPorts: [0],
    webAppOrigin: "http://localhost:3000",
    machineName: "test",
    version: "0.0.1",
    capabilities: EMPTY_CAPABILITIES,
    discoveryFilePath: "",
  });
  serversToClose.push(srv);

  await assert.rejects(
    () => srv.start(),
    (err: NodeJS.ErrnoException) => {
      assert.notEqual(
        err.code,
        "EADDRINUSE",
        `expected a non-EADDRINUSE error; got code=${err.code ?? "(none)"}`
      );
      assert.ok(
        !err.message.includes(
          "failed to bind gateway server to any candidate port"
        ),
        "the raw bind error must propagate directly, not wrapped in the exhausted-candidates message"
      );
      return true;
    }
  );
});

test("start() throws the exhausted-candidates error with lastError.message when all ports are in use (line 364)", async () => {
  const preferredPort = await findFreePort();
  const fallbackPort = await findFreePort([preferredPort]);

  for (const port of [preferredPort, fallbackPort]) {
    const blocker = net.createServer();
    await new Promise<void>((resolve, reject) => {
      blocker.once("error", reject);
      blocker.listen(port, "127.0.0.1", () => resolve());
    });
    blockersToClose.push(blocker);
  }

  const srv = new DesktopGatewayServer({
    host: "127.0.0.1",
    preferredPort,
    fallbackPorts: [fallbackPort],
    webAppOrigin: "http://localhost:3000",
    machineName: "test",
    version: "0.0.1",
    capabilities: EMPTY_CAPABILITIES,
    discoveryFilePath: "",
  });
  serversToClose.push(srv);

  await assert.rejects(
    () => srv.start(),
    (err: Error) => {
      assert.ok(
        err.message.includes(
          "failed to bind gateway server to any candidate port"
        ),
        `expected the exhausted-candidates wrapper message; got: ${err.message}`
      );
      assert.ok(
        err.message.includes("EADDRINUSE"),
        `wrapper message must contain lastError.message (EADDRINUSE); got: ${err.message}`
      );
      return true;
    }
  );
});

test("stop() rejects when the close callback reports a non-ERR_SERVER_NOT_RUNNING error (line 385)", async () => {
  const srv = createTestServer();
  await srv.start();

  const internalRef = (srv as unknown as { server: http.Server | null }).server;
  if (!internalRef) {
    throw new Error("internal server handle must be set after start()");
  }

  const closeErr = Object.assign(new Error("write EPIPE"), { code: "EPIPE" });
  vi.spyOn(internalRef, "close").mockImplementation(function (
    this: http.Server,
    cb?: (err?: Error) => void
  ): http.Server {
    cb?.(closeErr);
    return this;
  });

  blockersToClose.push(internalRef);

  await assert.rejects(
    () => srv.stop(),
    (err: Error) => {
      assert.equal(
        err.message,
        "write EPIPE",
        "stop() must reject with the error from the close callback"
      );
      return true;
    }
  );
});

test("start() succeeds without writing a discovery file when discoveryFilePath is empty (line 416)", async () => {
  const srv = createTestServer({ discoveryFilePath: "" });
  await srv.start();

  assert.ok(
    srv.isAlive(),
    "server must be alive after start() with an empty discoveryFilePath"
  );
  assert.ok(
    srv.getActivePort() > 0,
    "server must have bound to a real port even without writing a discovery file"
  );
});
