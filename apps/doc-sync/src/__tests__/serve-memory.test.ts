import { type ChildProcess, spawn } from "node:child_process";
import path from "node:path";
import readline from "node:readline";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  MEMORY_DOC_SYNC_MINT_PATH,
  MEMORY_DOC_SYNC_READY_PREFIX,
  MEMORY_DOC_SYNC_SEED_PATH,
  MEMORY_DOC_SYNC_SNAPSHOT_PATH,
  type MemoryDocSyncReady,
  memoryDocSyncMintResponseSchema,
  memoryDocSyncReadySchema,
  memoryDocSyncSnapshotSchema,
  parseJson,
} from "../test-support/memory-launcher-contract";
import { ORG, SLUG } from "../test-support/test-tokens";

const DOC_SYNC_ROOT = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "../.."
);
const LAUNCHER = "src/test-support/serve-memory.ts";
const BOOT_TIMEOUT_MS = 60_000;
const EXIT_TIMEOUT_MS = 20_000;
const OVERSIZED_BODY = JSON.stringify({
  organizationId: ORG,
  slug: "x".repeat(5000),
});

let child: ChildProcess;
let ready: MemoryDocSyncReady;

beforeAll(async () => {
  child = spawn(process.execPath, ["--import", "tsx", LAUNCHER], {
    cwd: DOC_SYNC_ROOT,
    stdio: ["pipe", "pipe", "pipe"],
  });
  child.stderr?.resume();
  ready = await readReadyLine(child);
}, BOOT_TIMEOUT_MS);

afterAll(async () => {
  if (child.exitCode === null && child.signalCode === null) {
    const exited = waitForExit(child);
    child.kill("SIGKILL");
    await exited;
  }
}, EXIT_TIMEOUT_MS);

describe("serve-memory launcher", () => {
  it("mints a document token for a well-formed request", async () => {
    const response = await postMint(
      JSON.stringify({ organizationId: ORG, slug: SLUG })
    );

    expect(response.status).toBe(200);
    expect(
      memoryDocSyncMintResponseSchema.safeParse(await response.json()).success
    ).toBe(true);
  });

  it("answers 400 to a body outside the mint request schema", async () => {
    const response = await postMint(JSON.stringify({ organizationId: ORG }));

    expect(response.status).toBe(400);
  });

  it("answers 413 to a body past the mint limit", async () => {
    const response = await postMint(OVERSIZED_BODY);

    expect(response.status).toBe(413);
  });

  it("seeds a document's body once and reads its text and marks back", async () => {
    const document = { organizationId: ORG, slug: "DOC-seeded" };

    const seeded = await post(
      MEMORY_DOC_SYNC_SEED_PATH,
      JSON.stringify({ ...document, markdown: "alpha **beta**" })
    );
    expect(seeded.status).toBe(204);
    const reseeded = await post(
      MEMORY_DOC_SYNC_SEED_PATH,
      JSON.stringify({ ...document, markdown: "other" })
    );
    expect(reseeded.status).toBe(409);

    const snapshot = await post(
      MEMORY_DOC_SYNC_SNAPSHOT_PATH,
      JSON.stringify(document)
    );
    expect(snapshot.status).toBe(200);
    expect(memoryDocSyncSnapshotSchema.parse(await snapshot.json())).toEqual({
      text: "alpha beta",
      marks: [
        { text: "alpha ", types: [] },
        { text: "beta", types: ["bold"] },
      ],
    });
  });

  it("answers 404 to a snapshot of a document never seeded or opened", async () => {
    const response = await post(
      MEMORY_DOC_SYNC_SNAPSHOT_PATH,
      JSON.stringify({ organizationId: ORG, slug: "DOC-absent" })
    );

    expect(response.status).toBe(404);
  });

  it("answers 400 to a seed body outside its schema", async () => {
    const response = await post(
      MEMORY_DOC_SYNC_SEED_PATH,
      JSON.stringify({ organizationId: ORG, slug: SLUG })
    );

    expect(response.status).toBe(400);
  });

  it(
    "exits cleanly once its stdin ends",
    async () => {
      const exited = waitForExit(child);
      child.stdin?.end();

      expect(await exited).toEqual({ code: 0, signal: null });
    },
    EXIT_TIMEOUT_MS
  );
});

function postMint(body: string): Promise<Response> {
  return post(MEMORY_DOC_SYNC_MINT_PATH, body);
}

function post(pathname: string, body: string): Promise<Response> {
  return fetch(`http://127.0.0.1:${ready.mintPort}${pathname}`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body,
  });
}

function readReadyLine(launcher: ChildProcess): Promise<MemoryDocSyncReady> {
  return new Promise((resolve, reject) => {
    if (!launcher.stdout) {
      reject(new Error("the launcher has no stdout pipe"));
      return;
    }
    launcher.once("error", reject);
    launcher.once("exit", (code, signal) =>
      reject(
        new Error(
          `the launcher exited before ready (code ${code}, signal ${signal})`
        )
      )
    );
    readline.createInterface({ input: launcher.stdout }).on("line", (line) => {
      if (!line.startsWith(MEMORY_DOC_SYNC_READY_PREFIX)) {
        return;
      }
      const parsed = memoryDocSyncReadySchema.safeParse(
        parseJson(line.slice(MEMORY_DOC_SYNC_READY_PREFIX.length))
      );
      if (parsed.success) {
        resolve(parsed.data);
      } else {
        reject(
          new Error(`the launcher printed a malformed ready line: ${line}`)
        );
      }
    });
  });
}

function waitForExit(
  launcher: ChildProcess
): Promise<{ code: number | null; signal: NodeJS.Signals | null }> {
  return new Promise((resolve, reject) => {
    launcher.once("error", reject);
    launcher.once("exit", (code, signal) => resolve({ code, signal }));
  });
}
