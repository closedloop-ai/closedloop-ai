import { spawn } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import http from "node:http";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  claimRehearsalOwnerIdentity,
  injectMissingSourceFixture,
  openRehearsalDb,
} from "../scripts/rehearsal-build-store.js";

const RE_RUNTIME_METHOD_MISSING =
  /isInitialSessionProjectionReady is not a function/;

const DESKTOP_DIR = join(dirname(fileURLToPath(import.meta.url)), "..");
const SCRIPT_PATH = join(DESKTOP_DIR, "scripts", "live-sync-harness.ts");

const SPAWN_TIMEOUT_MS = 60_000;
const CASE_TIMEOUT_MS = 90_000;

const DRAIN_BUDGET_MS = "4000";

const REGISTERED_COMPUTE_TARGET_ID = "11111111-1111-4111-8111-111111111111";
const REGISTER_PATH = "/compute-targets/register";

type RecordedRequest = { method: string; url: string };

let workDir = "";
let stubServer: http.Server | null = null;
let stubPort = 0;
let recordedRequests: RecordedRequest[] = [];

beforeEach(() => {
  workDir = mkdtempSync(join(tmpdir(), "live-sync-harness-iss12097-"));
  recordedRequests = [];
});

afterEach(async () => {
  rmSync(workDir, { force: true, recursive: true });
  await stopStub();
});

async function answerStubRequest(
  req: http.IncomingMessage,
  res: http.ServerResponse
): Promise<void> {
  const chunks: Buffer[] = [];
  for await (const chunk of req) {
    chunks.push(typeof chunk === "string" ? Buffer.from(chunk) : chunk);
  }
  recordedRequests.push({ method: req.method ?? "", url: req.url ?? "" });
  if (req.method === "POST" && req.url === REGISTER_PATH) {
    res.statusCode = 200;
    res.setHeader("content-type", "application/json");
    res.end(
      JSON.stringify({
        success: true,
        data: { id: REGISTERED_COMPUTE_TARGET_ID },
      })
    );
    return;
  }
  res.statusCode = 503;
  res.end();
}

function startStub(): Promise<void> {
  stubServer = http.createServer((req, res) => {
    answerStubRequest(req, res).catch((error: unknown) => {
      res.destroy(error instanceof Error ? error : new Error(String(error)));
    });
  });
  return new Promise<void>((resolve, reject) => {
    stubServer?.listen(0, "127.0.0.1", () => resolve());
    stubServer?.once("error", reject);
  }).then(() => {
    const address = stubServer?.address();
    if (!address || typeof address === "string") {
      throw new Error("failed to bind the stub-API test server");
    }
    stubPort = address.port;
  });
}

function stopStub(): Promise<void> {
  if (!stubServer) {
    return Promise.resolve();
  }
  const server = stubServer;
  stubServer = null;
  return new Promise((resolve, reject) => {
    server.close((err) => (err ? reject(err) : resolve()));
  });
}

async function buildOwnedStore(storeDir: string): Promise<void> {
  const db = await openRehearsalDb(storeDir);
  try {
    await db.whenBootMaintenanceSettled();
    await injectMissingSourceFixture(db);
    await claimRehearsalOwnerIdentity(db);
  } finally {
    await db.close();
  }
}

type HarnessRun = { status: number | null; stdout: string; stderr: string };

function runHarness(reportFile: string, storeDir: string): Promise<HarnessRun> {
  const env: NodeJS.ProcessEnv = {
    ...process.env,
    CL_AUTH_API_ORIGIN: `http://127.0.0.1:${stubPort}`,
    CLOSEDLOOP_API_KEY: "sk_live_iss12097",
  };
  return new Promise((resolve, reject) => {
    const child = spawn(
      process.execPath,
      [
        "--import",
        "tsx",
        SCRIPT_PATH,
        "--store",
        storeDir,
        "--report",
        reportFile,
        "--budget-ms",
        DRAIN_BUDGET_MS,
      ],
      { cwd: DESKTOP_DIR, env }
    );
    let stdout = "";
    let stderr = "";
    child.stdout.on("data", (chunk: Buffer) => {
      stdout += chunk.toString("utf8");
    });
    child.stderr.on("data", (chunk: Buffer) => {
      stderr += chunk.toString("utf8");
    });
    const timer = setTimeout(() => {
      child.kill("SIGTERM");
    }, SPAWN_TIMEOUT_MS);
    child.on("error", (error) => {
      clearTimeout(timer);
      reject(new Error(`the harness did not run: ${error.message}`));
    });
    child.on("close", (code) => {
      clearTimeout(timer);
      resolve({ status: code, stdout, stderr });
    });
  });
}

describe("live-sync-harness drain phase against the stub-API repro", () => {
  it("clears the owner check and calls through the fake runtime's isInitialSessionProjectionReady without crashing", {
    timeout: CASE_TIMEOUT_MS,
  }, async () => {
    await startStub();
    const storeDir = join(workDir, "store");
    await buildOwnedStore(storeDir);
    const reportFile = join(workDir, "report.json");

    const run = await runHarness(reportFile, storeDir);

    expect(run.stderr).not.toMatch(RE_RUNTIME_METHOD_MISSING);
    expect(run.status).toBe(0);
    expect(
      recordedRequests.some(
        (r) => r.method === "POST" && r.url === REGISTER_PATH
      )
    ).toBe(true);
    expect(recordedRequests.some((r) => r.url !== REGISTER_PATH)).toBe(true);
    expect(() => readFileSync(reportFile)).not.toThrow();
  });
});
