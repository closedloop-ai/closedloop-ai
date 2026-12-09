import assert from "node:assert/strict";
import fs from "node:fs/promises";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { afterEach, test } from "vitest";
import { DesktopGatewayServer } from "../src/server/server.js";
import { EMPTY_CAPABILITIES } from "../src/shared/contracts.js";

const serversToClose: DesktopGatewayServer[] = [];
const blockersToClose: net.Server[] = [];
const tempPathsToClean: string[] = [];

afterEach(async () => {
  for (const server of serversToClose.splice(0)) {
    await server.stop();
  }

  for (const blocker of blockersToClose.splice(0)) {
    await new Promise<void>((resolve, reject) => {
      blocker.close((error) => {
        if (error) {
          reject(error);
          return;
        }
        resolve();
      });
    });
  }

  for (const tempPath of tempPathsToClean.splice(0)) {
    await fs.rm(tempPath, { recursive: true, force: true });
  }
});

async function makeTrackedTempDir(prefix: string): Promise<string> {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), prefix));
  tempPathsToClean.push(dir);
  return dir;
}

test("uses closedloop-ai discovery file path by default", () => {
  const server = new DesktopGatewayServer({
    host: "127.0.0.1",
    preferredPort: 0,
    fallbackPorts: [0],
    webAppOrigin: "https://app.symphony.com",
    machineName: "discovery-default-machine",
    version: "0.1.0-test",
    capabilities: EMPTY_CAPABILITIES,
  });

  assert.equal(
    server.getAddress().discoveryFilePath,
    path.join(os.homedir(), ".closedloop-ai", "electron-port")
  );
});

test("returns health contract with active port and CORS headers", async () => {
  const tmpDir = await makeTrackedTempDir("desktop-gateway-test-");
  const discoveryFile = path.join(tmpDir, "electron-port");

  const server = new DesktopGatewayServer({
    host: "127.0.0.1",
    preferredPort: 0,
    fallbackPorts: [0],
    webAppOrigin: "https://app.symphony.com",
    machineName: "test-machine",
    version: "0.1.0-test",
    capabilities: EMPTY_CAPABILITIES,
    getGatewayId: () => "019dd8f5-5a1a-4bce-ae72-a3c973850f81",
    getOnboardingCompleted: () => true,
    discoveryFilePath: discoveryFile,
  });
  serversToClose.push(server);
  await server.start();

  const healthResponse = await fetch(
    `http://127.0.0.1:${server.getActivePort()}/health`
  );
  assert.equal(healthResponse.status, 200);
  assert.equal(
    healthResponse.headers.get("access-control-allow-origin"),
    "https://app.symphony.com"
  );

  const healthBody = (await healthResponse.json()) as {
    status: string;
    port: number;
    machineName: string;
    gatewayId?: string;
    onboardingCompleted?: boolean;
  };
  assert.equal(healthBody.status, "ok");
  assert.equal(healthBody.machineName, "test-machine");
  assert.equal(healthBody.gatewayId, "019dd8f5-5a1a-4bce-ae72-a3c973850f81");
  assert.equal(healthBody.onboardingCompleted, true);
  assert.equal(healthBody.port, server.getActivePort());

  const discoveryPort = await fs.readFile(discoveryFile, "utf-8");
  assert.equal(Number(discoveryPort), server.getActivePort());
});

test("returns 204 for CORS preflight requests", async () => {
  const tmpDir = await makeTrackedTempDir("desktop-gateway-preflight-");

  const server = new DesktopGatewayServer({
    host: "127.0.0.1",
    preferredPort: 0,
    fallbackPorts: [0],
    webAppOrigin: "https://staging.symphony.com",
    machineName: "preflight-machine",
    version: "0.1.0-test",
    capabilities: EMPTY_CAPABILITIES,
    discoveryFilePath: path.join(tmpDir, "electron-port"),
  });
  serversToClose.push(server);
  await server.start();

  const preflight = await fetch(
    `http://127.0.0.1:${server.getActivePort()}/health`,
    {
      method: "OPTIONS",
    }
  );

  assert.equal(preflight.status, 204);
  assert.equal(
    preflight.headers.get("access-control-allow-origin"),
    "https://staging.symphony.com"
  );
  assert.equal(
    preflight.headers.get("access-control-allow-headers"),
    "Content-Type"
  );
});

test("returns private-network CORS allow header for preflight", async () => {
  const tmpDir = await makeTrackedTempDir("desktop-gateway-pna-preflight-");

  const server = new DesktopGatewayServer({
    host: "127.0.0.1",
    preferredPort: 0,
    fallbackPorts: [0],
    webAppOrigin: "https://app.closedloop.ai",
    machineName: "pna-preflight-machine",
    version: "0.1.0-test",
    capabilities: EMPTY_CAPABILITIES,
    discoveryFilePath: path.join(tmpDir, "electron-port"),
  });
  serversToClose.push(server);
  await server.start();

  const preflight = await fetch(
    `http://127.0.0.1:${server.getActivePort()}/health`,
    {
      method: "OPTIONS",
      headers: {
        Origin: "https://app.closedloop.ai",
        "Access-Control-Request-Method": "POST",
        "Access-Control-Request-Headers": "content-type",
        "Access-Control-Request-Private-Network": "true",
      },
    }
  );

  assert.equal(preflight.status, 204);
  assert.equal(
    preflight.headers.get("access-control-allow-origin"),
    "https://app.closedloop.ai"
  );
  assert.equal(
    preflight.headers.get("access-control-allow-methods"),
    "GET,OPTIONS"
  );
  assert.equal(
    preflight.headers.get("access-control-allow-private-network"),
    "true"
  );
});

test("allows loopback origin variants for CORS preflight", async () => {
  const tmpDir = await makeTrackedTempDir("desktop-gateway-loopback-origin-");

  const server = new DesktopGatewayServer({
    host: "127.0.0.1",
    preferredPort: 0,
    fallbackPorts: [0],
    webAppOrigin: "http://localhost:3000",
    machineName: "loopback-origin-machine",
    version: "0.1.0-test",
    capabilities: EMPTY_CAPABILITIES,
    discoveryFilePath: path.join(tmpDir, "electron-port"),
  });
  serversToClose.push(server);
  await server.start();

  const preflight = await fetch(
    `http://127.0.0.1:${server.getActivePort()}/health`,
    {
      method: "OPTIONS",
      headers: {
        Origin: "http://127.0.0.1:3001",
        "Access-Control-Request-Method": "POST",
        "Access-Control-Request-Headers": "content-type",
      },
    }
  );

  assert.equal(preflight.status, 204);
  assert.equal(
    preflight.headers.get("access-control-allow-origin"),
    "http://127.0.0.1:3001"
  );
});

test("normal mode: 127.0.0.2 loopback variant echoed back in CORS preflight", async () => {
  const tmpDir = await makeTrackedTempDir("desktop-gateway-127-2-");

  const server = new DesktopGatewayServer({
    host: "127.0.0.1",
    preferredPort: 0,
    fallbackPorts: [0],
    webAppOrigin: "https://app.closedloop.ai",
    machineName: "loopback-127-2-machine",
    version: "0.1.0-test",
    capabilities: EMPTY_CAPABILITIES,
    discoveryFilePath: path.join(tmpDir, "electron-port"),
  });
  serversToClose.push(server);
  await server.start();

  const preflight = await fetch(
    `http://127.0.0.1:${server.getActivePort()}/health`,
    {
      method: "OPTIONS",
      headers: {
        Origin: "http://127.0.0.2:8080",
        "Access-Control-Request-Method": "POST",
        "Access-Control-Request-Headers": "content-type",
      },
    }
  );

  assert.equal(preflight.status, 204);
  assert.equal(
    preflight.headers.get("access-control-allow-origin"),
    "http://127.0.0.2:8080"
  );
});

test("normal mode: DNS name like 127.evil.com is NOT treated as loopback", async () => {
  const tmpDir = await makeTrackedTempDir("desktop-gateway-127-evil-");

  const server = new DesktopGatewayServer({
    host: "127.0.0.1",
    preferredPort: 0,
    fallbackPorts: [0],
    webAppOrigin: "https://app.closedloop.ai",
    machineName: "loopback-evil-machine",
    version: "0.1.0-test",
    capabilities: EMPTY_CAPABILITIES,
    discoveryFilePath: path.join(tmpDir, "electron-port"),
  });
  serversToClose.push(server);
  await server.start();

  const preflight = await fetch(
    `http://127.0.0.1:${server.getActivePort()}/health`,
    {
      method: "OPTIONS",
      headers: {
        Origin: "http://127.evil.com:8080",
        "Access-Control-Request-Method": "POST",
        "Access-Control-Request-Headers": "content-type",
      },
    }
  );

  assert.equal(preflight.status, 204);
  assert.equal(
    preflight.headers.get("access-control-allow-origin"),
    "https://app.closedloop.ai"
  );
});

test("prodOriginsOnly: preflight from loopback returns configured origin, no PNA header", async () => {
  const tmpDir = await makeTrackedTempDir("desktop-gateway-prod-loopback-");

  const server = new DesktopGatewayServer({
    host: "127.0.0.1",
    preferredPort: 0,
    fallbackPorts: [0],
    webAppOrigin: "https://app.closedloop.ai",
    machineName: "prod-loopback-machine",
    version: "0.1.0-test",
    capabilities: EMPTY_CAPABILITIES,
    discoveryFilePath: path.join(tmpDir, "electron-port"),
    prodOriginsOnly: true,
  });
  serversToClose.push(server);
  await server.start();

  const preflight = await fetch(
    `http://127.0.0.1:${server.getActivePort()}/health`,
    {
      method: "OPTIONS",
      headers: {
        Origin: "http://localhost:3000",
        "Access-Control-Request-Method": "POST",
        "Access-Control-Request-Headers": "content-type",
        "Access-Control-Request-Private-Network": "true",
      },
    }
  );

  assert.equal(preflight.status, 204);
  assert.equal(
    preflight.headers.get("access-control-allow-origin"),
    "https://app.closedloop.ai"
  );
  assert.equal(
    preflight.headers.get("access-control-allow-private-network"),
    null
  );
});

test("prodOriginsOnly: preflight from configured origin returns correct CORS + PNA header", async () => {
  const tmpDir = await makeTrackedTempDir("desktop-gateway-prod-configured-");

  const server = new DesktopGatewayServer({
    host: "127.0.0.1",
    preferredPort: 0,
    fallbackPorts: [0],
    webAppOrigin: "https://app.closedloop.ai",
    machineName: "prod-configured-machine",
    version: "0.1.0-test",
    capabilities: EMPTY_CAPABILITIES,
    discoveryFilePath: path.join(tmpDir, "electron-port"),
    prodOriginsOnly: true,
  });
  serversToClose.push(server);
  await server.start();

  const preflight = await fetch(
    `http://127.0.0.1:${server.getActivePort()}/health`,
    {
      method: "OPTIONS",
      headers: {
        Origin: "https://app.closedloop.ai",
        "Access-Control-Request-Method": "POST",
        "Access-Control-Request-Headers": "content-type",
        "Access-Control-Request-Private-Network": "true",
      },
    }
  );

  assert.equal(preflight.status, 204);
  assert.equal(
    preflight.headers.get("access-control-allow-origin"),
    "https://app.closedloop.ai"
  );
  assert.equal(
    preflight.headers.get("access-control-allow-private-network"),
    "true"
  );
});

test("prodOriginsOnly: preflight from random origin returns configured origin", async () => {
  const tmpDir = await makeTrackedTempDir("desktop-gateway-prod-random-");

  const server = new DesktopGatewayServer({
    host: "127.0.0.1",
    preferredPort: 0,
    fallbackPorts: [0],
    webAppOrigin: "https://app.closedloop.ai",
    machineName: "prod-random-machine",
    version: "0.1.0-test",
    capabilities: EMPTY_CAPABILITIES,
    discoveryFilePath: path.join(tmpDir, "electron-port"),
    prodOriginsOnly: true,
  });
  serversToClose.push(server);
  await server.start();

  const preflight = await fetch(
    `http://127.0.0.1:${server.getActivePort()}/health`,
    {
      method: "OPTIONS",
      headers: {
        Origin: "https://random.example",
        "Access-Control-Request-Method": "POST",
        "Access-Control-Request-Headers": "content-type",
      },
    }
  );

  assert.equal(preflight.status, 204);
  assert.equal(
    preflight.headers.get("access-control-allow-origin"),
    "https://app.closedloop.ai"
  );
});

test("prodOriginsOnly: loopback webAppOrigin preflight from that origin echoes it back", async () => {
  const tmpDir = await makeTrackedTempDir(
    "desktop-gateway-prod-loopback-webapp-"
  );

  const server = new DesktopGatewayServer({
    host: "127.0.0.1",
    preferredPort: 0,
    fallbackPorts: [0],
    webAppOrigin: "http://localhost:3000",
    machineName: "prod-loopback-webapp-machine",
    version: "0.1.0-test",
    capabilities: EMPTY_CAPABILITIES,
    discoveryFilePath: path.join(tmpDir, "electron-port"),
    prodOriginsOnly: true,
  });
  serversToClose.push(server);
  await server.start();

  const preflight = await fetch(
    `http://127.0.0.1:${server.getActivePort()}/health`,
    {
      method: "OPTIONS",
      headers: {
        Origin: "http://localhost:3000",
        "Access-Control-Request-Method": "POST",
        "Access-Control-Request-Headers": "content-type",
      },
    }
  );

  assert.equal(preflight.status, 204);
  assert.equal(
    preflight.headers.get("access-control-allow-origin"),
    "http://localhost:3000"
  );
});

test("falls back to the next configured port when preferred port is in use", async () => {
  const blocker = net.createServer();
  await new Promise<void>((resolve, reject) => {
    blocker.once("error", reject);
    blocker.listen(0, "127.0.0.1", resolve);
  });
  blockersToClose.push(blocker);
  const blockerAddress = blocker.address();
  assert.ok(blockerAddress && typeof blockerAddress !== "string");
  const preferredPort = blockerAddress.port;

  const tmpDir = await makeTrackedTempDir("desktop-gateway-fallback-");
  const discoveryFile = path.join(tmpDir, "electron-port");

  const server = new DesktopGatewayServer({
    host: "127.0.0.1",
    preferredPort,
    fallbackPorts: [0],
    webAppOrigin: "https://app.symphony.com",
    machineName: "fallback-machine",
    version: "0.1.0-test",
    capabilities: EMPTY_CAPABILITIES,
    discoveryFilePath: discoveryFile,
  });
  serversToClose.push(server);

  await server.start();

  const activePort = server.getActivePort();
  assert.notEqual(activePort, preferredPort);
  const discoveryPort = await fs.readFile(discoveryFile, "utf-8");
  assert.equal(Number(discoveryPort), activePort);
});

test("getWebAppOrigin getter takes effect on next CORS response without restart", async () => {
  const tmpDir = await makeTrackedTempDir("desktop-gateway-live-origin-");

  let currentWebAppOrigin = "https://initial.example.com";

  const server = new DesktopGatewayServer({
    host: "127.0.0.1",
    preferredPort: 0,
    fallbackPorts: [0],
    webAppOrigin: "https://initial.example.com",
    getWebAppOrigin: () => currentWebAppOrigin,
    machineName: "live-origin-test",
    version: "0.1.0-test",
    capabilities: EMPTY_CAPABILITIES,
    discoveryFilePath: path.join(tmpDir, "electron-port"),
  });
  serversToClose.push(server);
  await server.start();

  const res1 = await fetch(`http://127.0.0.1:${server.getActivePort()}/health`);
  assert.equal(
    res1.headers.get("access-control-allow-origin"),
    "https://initial.example.com"
  );

  currentWebAppOrigin = "https://updated.example.com";

  const res2 = await fetch(`http://127.0.0.1:${server.getActivePort()}/health`);
  assert.equal(
    res2.headers.get("access-control-allow-origin"),
    "https://updated.example.com"
  );
});
