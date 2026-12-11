import { type ChildProcess, spawn } from "node:child_process";
import path from "node:path";
import readline from "node:readline";
import { fileURLToPath } from "node:url";
import type { Page, WebSocketRoute } from "@playwright/test";
import {
  MEMORY_DOC_SYNC_MINT_PATH,
  MEMORY_DOC_SYNC_READY_PREFIX,
  MEMORY_DOC_SYNC_SEED_PATH,
  MEMORY_DOC_SYNC_SNAPSHOT_PATH,
  type MemoryDocSyncMintResponse,
  type MemoryDocSyncReady,
  type MemoryDocSyncSnapshot,
  memoryDocSyncMintResponseSchema,
  memoryDocSyncReadySchema,
  memoryDocSyncSnapshotSchema,
  parseJson,
} from "../../../../doc-sync/src/test-support/memory-launcher-contract";
import { captureProcessGroupId, killProcessGroup } from "./process-group-kill";

export const DOC_SYNC_STAGE_URL = "wss://doc-sync.stage.example";

const DOC_SYNC_ROOT = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "../../../../doc-sync"
);
const LAUNCHER = "src/test-support/serve-memory.ts";
const LOOPBACK = "127.0.0.1";
const READY_TIMEOUT_MS = 30_000;
const EXIT_TIMEOUT_MS = 5000;
const STDERR_TAIL_CHARS = 4000;
const RESERVED_CLOSE_CODES = new Set([1005, 1006, 1015]);

export type DocSyncTestServer = {
  readonly docSyncPort: number;
  mintToken: (
    organizationId: string,
    slug: string
  ) => Promise<MemoryDocSyncMintResponse>;
  seedDocument: (
    organizationId: string,
    slug: string,
    markdown: string
  ) => Promise<void>;
  snapshotDocument: (
    organizationId: string,
    slug: string
  ) => Promise<MemoryDocSyncSnapshot>;
  routeDocSync: (page: Page) => Promise<void>;
  stop: () => Promise<void>;
};

export async function startDocSyncServer(): Promise<DocSyncTestServer> {
  const child = spawn(process.execPath, ["--import", "tsx", LAUNCHER], {
    cwd: DOC_SYNC_ROOT,
    detached: true,
    stdio: ["pipe", "pipe", "pipe"],
  });
  const groupId = captureProcessGroupId(child);
  const stderrTail = drainStderr(child);
  let stopping = false;
  let unexpectedExit: Error | undefined;
  child.once("exit", (code, signal) => {
    if (!stopping) {
      unexpectedExit = new Error(
        `doc-sync launcher exited before stop (code ${code}, signal ${signal})\n${stderrTail()}`
      );
    }
  });
  const stop = async () => {
    stopping = true;
    await stopLauncher(child, groupId);
    if (unexpectedExit) {
      throw unexpectedExit;
    }
  };
  let ready: MemoryDocSyncReady;
  try {
    ready = await waitForReady(child, stderrTail);
  } catch (error) {
    stopping = true;
    await stopLauncher(child, groupId);
    throw error;
  }
  return {
    docSyncPort: ready.docSyncPort,
    mintToken: async (organizationId, slug) =>
      memoryDocSyncMintResponseSchema.parse(
        await postControl(ready.mintPort, MEMORY_DOC_SYNC_MINT_PATH, 200, {
          organizationId,
          slug,
        })
      ),
    seedDocument: async (organizationId, slug, markdown) => {
      await postControl(ready.mintPort, MEMORY_DOC_SYNC_SEED_PATH, 204, {
        organizationId,
        slug,
        markdown,
      });
    },
    snapshotDocument: async (organizationId, slug) =>
      memoryDocSyncSnapshotSchema.parse(
        await postControl(ready.mintPort, MEMORY_DOC_SYNC_SNAPSHOT_PATH, 200, {
          organizationId,
          slug,
        })
      ),
    routeDocSync: async (page) => {
      await page.routeWebSocket(
        (url) => url.origin === DOC_SYNC_STAGE_URL,
        (route) => bridge(route, ready.docSyncPort)
      );
      await page.reload();
    },
    stop,
  };
}

function drainStderr(child: ChildProcess): () => string {
  let tail = "";
  child.stderr?.on("data", (chunk: Buffer) => {
    tail = (tail + chunk.toString("utf8")).slice(-STDERR_TAIL_CHARS);
  });
  return () => tail;
}

function waitForReady(
  child: ChildProcess,
  stderrTail: () => string
): Promise<MemoryDocSyncReady> {
  const lines = child.stdout
    ? readline.createInterface({ input: child.stdout })
    : undefined;
  return new Promise((resolve, reject) => {
    const fail = (reason: string) => {
      clearTimeout(timer);
      reject(new Error(`doc-sync launcher ${reason}\n${stderrTail()}`));
    };
    const timer = setTimeout(
      () => fail(`printed no ready line within ${READY_TIMEOUT_MS} ms`),
      READY_TIMEOUT_MS
    );
    child.once("error", (error) => fail(`failed to spawn: ${error.message}`));
    child.once("exit", (code, signal) =>
      fail(`exited before ready (code ${code}, signal ${signal})`)
    );
    lines?.on("line", (line) => {
      if (!line.startsWith(MEMORY_DOC_SYNC_READY_PREFIX)) {
        return;
      }
      clearTimeout(timer);
      const parsed = memoryDocSyncReadySchema.safeParse(
        parseJson(line.slice(MEMORY_DOC_SYNC_READY_PREFIX.length))
      );
      if (parsed.success) {
        resolve(parsed.data);
      } else {
        fail(`printed a malformed ready line: ${line}`);
      }
    });
  });
}

async function stopLauncher(
  child: ChildProcess,
  groupId: number | undefined
): Promise<void> {
  if (
    child.pid === undefined ||
    child.exitCode !== null ||
    child.signalCode !== null
  ) {
    return;
  }
  const exited = new Promise<void>((resolve) => {
    child.once("exit", () => resolve());
  });
  child.stdin?.end();
  killProcessGroup(child, groupId);
  let timer: NodeJS.Timeout | undefined;
  const timedOut = new Promise<"timed_out">((resolve) => {
    timer = setTimeout(() => resolve("timed_out"), EXIT_TIMEOUT_MS);
  });
  const outcome = await Promise.race([exited, timedOut]);
  clearTimeout(timer);
  if (outcome === "timed_out") {
    throw new Error(
      `doc-sync launcher (pid ${child.pid}) did not exit within ${EXIT_TIMEOUT_MS} ms of SIGKILL`
    );
  }
}

async function postControl(
  controlPort: number,
  pathname: string,
  expectedStatus: number,
  body: unknown
): Promise<unknown> {
  const response = await fetch(`http://${LOOPBACK}:${controlPort}${pathname}`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
  if (response.status !== expectedStatus) {
    throw new Error(
      `doc-sync launcher ${pathname} answered ${response.status}`
    );
  }
  const text = await response.text();
  return text === "" ? undefined : parseJson(text);
}

function bridge(route: WebSocketRoute, docSyncPort: number): void {
  const target = new URL(route.url());
  const upstream = new WebSocket(
    `ws://${LOOPBACK}:${docSyncPort}${target.pathname}${target.search}`
  );
  upstream.binaryType = "arraybuffer";
  let pending: (string | Uint8Array<ArrayBuffer>)[] | null = [];
  upstream.addEventListener("open", () => {
    for (const frame of pending ?? []) {
      upstream.send(frame);
    }
    pending = null;
  });
  route.onMessage((message) => {
    const frame =
      typeof message === "string" ? message : new Uint8Array(message);
    if (pending) {
      pending.push(frame);
    } else if (upstream.readyState === WebSocket.OPEN) {
      upstream.send(frame);
    }
  });
  upstream.addEventListener("message", (event) => {
    route.send(
      typeof event.data === "string" ? event.data : Buffer.from(event.data)
    );
  });
  upstream.addEventListener("close", (event) => {
    route
      .close({
        code: RESERVED_CLOSE_CODES.has(event.code) ? undefined : event.code,
        reason: event.reason,
      })
      .catch(() => undefined);
  });
  route.onClose((code, reason) => {
    const sendable =
      code === 1000 || (code !== undefined && code >= 3000 && code <= 4999);
    upstream.close(sendable ? code : undefined, sendable ? reason : undefined);
  });
}
