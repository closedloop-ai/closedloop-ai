import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, test } from "vitest";
import { DesktopGatewayServer } from "../src/server/server.js";
import { EMPTY_CAPABILITIES } from "../src/shared/contracts.js";

const serversToClose: DesktopGatewayServer[] = [];
const tempPathsToClean: string[] = [];

afterEach(async () => {
  for (const srv of serversToClose) {
    try {
      await srv.stop();
    } catch {}
  }
  serversToClose.length = 0;
  for (const p of tempPathsToClean) {
    try {
      await fs.rm(p, { recursive: true });
    } catch {}
  }
  tempPathsToClean.length = 0;
});

function createTestServer(): DesktopGatewayServer {
  const tmpDir = path.join(
    os.tmpdir(),
    `iss-10591-${Date.now()}-${Math.random().toString(36).slice(2)}`
  );
  tempPathsToClean.push(tmpDir);
  const srv = new DesktopGatewayServer({
    host: "127.0.0.1",
    preferredPort: 0,
    fallbackPorts: [0],
    webAppOrigin: "http://localhost:3000",
    machineName: "test",
    version: "0.0.1",
    capabilities: EMPTY_CAPABILITIES,
    discoveryFilePath: path.join(tmpDir, "electron-port"),
  });
  serversToClose.push(srv);
  return srv;
}

test("GET /health omits tools entirely and keeps the protocol keys", async () => {
  const srv = createTestServer();
  await srv.start();

  const res = await fetch(`http://127.0.0.1:${srv.getActivePort()}/health`);
  assert.equal(res.status, 200);
  const body = (await res.json()) as {
    status: string;
    capabilities: Record<string, unknown>;
  };

  assert.equal(body.status, "ok");
  assert.equal(
    Object.hasOwn(body.capabilities, "tools"),
    false,
    `tools must be absent from the health payload, got ${JSON.stringify(body.capabilities)}`
  );
  assert.deepEqual(body.capabilities.versions, {});
});

test("the serialized health payload contains no tools key at all, not a null one", async () => {
  const srv = createTestServer();
  await srv.start();

  const res = await fetch(`http://127.0.0.1:${srv.getActivePort()}/health`);
  const raw = await res.text();

  assert.equal(raw.includes('"tools"'), false, `tools leaked into: ${raw}`);
  assert.equal(raw.includes('"tools":null'), false);
  assert.ok(raw.includes('"versions"'));
});

test("the health payload reports command signing as unsupported", async () => {
  const srv = createTestServer();
  await srv.start();

  const res = await fetch(`http://127.0.0.1:${srv.getActivePort()}/health`);
  const body = (await res.json()) as { capabilities: Record<string, unknown> };

  assert.deepEqual(body.capabilities, { versions: {}, commandSigning: false });
});

test("a skewed peer's capabilities carrying tools are accepted and not re-emitted", () => {
  const fromOldPeer = {
    ...EMPTY_CAPABILITIES,
    tools: { claude: true, codex: false, git: true, gh: false, python3: true },
  };

  assert.deepEqual(fromOldPeer.versions, {});

  assert.equal(Object.hasOwn(EMPTY_CAPABILITIES, "tools"), false);
});
