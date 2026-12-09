import {
  createServer,
  type IncomingMessage,
  type ServerResponse,
} from "node:http";
import { DOCUMENT_FRAGMENT_FIELD } from "@repo/document-schema/collaboration-field";
import { documentTextSnapshot } from "@repo/document-schema/comment-anchor";
import type { InternalOidcConfig } from "@repo/http-service/internal-oidc";
import { generateDocumentRoomId } from "@repo/realtime-contract/document-room";
import { GrantAccess } from "@repo/realtime-contract/grants";
import { applyUpdate, Doc } from "yjs";
import { CommandOutcome } from "../commands/document-commands";
import { DEFAULT_DOC_SYNC_SHUTDOWN_DEADLINE_MS } from "../env";
import { createDocSyncServer } from "../server";
import {
  MEMORY_DOC_SYNC_MINT_PATH,
  MEMORY_DOC_SYNC_READY_PREFIX,
  MEMORY_DOC_SYNC_SEED_PATH,
  MEMORY_DOC_SYNC_SNAPSHOT_PATH,
  type MemoryDocSyncReady,
  type MemoryDocSyncSnapshot,
  memoryDocSyncMintRequestSchema,
  memoryDocSyncSeedRequestSchema,
  memoryDocSyncSnapshotRequestSchema,
  parseJson,
} from "./memory-launcher-contract";
import { inMemoryDocumentStorage } from "./memory-storage";
import { issueDocumentToken, PUBLIC_KEYS } from "./test-tokens";

const LOOPBACK = "127.0.0.1";
const MAX_MINT_BODY_BYTES = 4096;

const INTERNAL_OIDC_PLACEHOLDER: InternalOidcConfig = {
  issuer: "https://oidc.invalid/doc-sync-memory",
  audience: "doc-sync-memory-internal",
  ownerId: "team_placeholder",
  projectId: "prj_placeholder",
  environment: "test",
};

const { storage } = inMemoryDocumentStorage();
const docSync = createDocSyncServer(
  {
    port: 0,
    shutdownDeadlineMs: DEFAULT_DOC_SYNC_SHUTDOWN_DEADLINE_MS,
    tokenPublicKeys: PUBLIC_KEYS,
    allowedOrigins: [],
    internalOidc: INTERNAL_OIDC_PLACEHOLDER,
  },
  storage
);
const mint = createServer((request, response) => {
  answerControl(request, response).catch(() => {
    if (!response.headersSent) {
      response.writeHead(500);
    }
    response.end();
  });
});

await docSync.server.listen();
await new Promise<void>((resolve, reject) => {
  mint.once("error", reject);
  mint.listen(0, LOOPBACK, () => resolve());
});

const mintAddress = mint.address();
if (mintAddress === null || typeof mintAddress === "string") {
  throw new Error("the mint server is not listening on a TCP port");
}
const ready: MemoryDocSyncReady = {
  docSyncPort: docSync.server.address.port,
  mintPort: mintAddress.port,
};
process.stdout.write(
  `${MEMORY_DOC_SYNC_READY_PREFIX}${JSON.stringify(ready)}\n`
);

let stopping = false;
const stop = (): void => {
  if (stopping) {
    return;
  }
  stopping = true;
  mint.close();
  docSync.shutdown().finally(() => process.exit(0));
};
process.on("SIGTERM", stop);
process.on("SIGINT", stop);
process.stdin.on("end", stop);
process.stdin.resume();

type ControlAnswer = { status: number; json?: unknown };

const BAD_REQUEST: ControlAnswer = { status: 400 };

const CONTROL_ROUTES: Record<
  string,
  (body: unknown) => Promise<ControlAnswer>
> = Object.assign(Object.create(null), {
  [MEMORY_DOC_SYNC_MINT_PATH]: answerMint,
  [MEMORY_DOC_SYNC_SEED_PATH]: answerSeed,
  [MEMORY_DOC_SYNC_SNAPSHOT_PATH]: answerSnapshot,
});

async function answerControl(
  request: IncomingMessage,
  response: ServerResponse
): Promise<void> {
  const route =
    request.method === "POST" ? CONTROL_ROUTES[request.url ?? ""] : undefined;
  if (!route) {
    response.writeHead(404).end();
    return;
  }
  const body = await readBody(request);
  if (body === null) {
    response.writeHead(413).end();
    return;
  }
  const answer = await route(parseJson(body));
  if (answer.json === undefined) {
    response.writeHead(answer.status).end();
    return;
  }
  response
    .writeHead(answer.status, { "content-type": "application/json" })
    .end(JSON.stringify(answer.json));
}

async function answerMint(body: unknown): Promise<ControlAnswer> {
  const parsed = memoryDocSyncMintRequestSchema.safeParse(body);
  if (!parsed.success) {
    return BAD_REQUEST;
  }
  const issued = await issueDocumentToken(GrantAccess.Write, {
    org: parsed.data.organizationId,
    slug: parsed.data.slug,
  });
  return { status: 200, json: issued };
}

async function answerSeed(body: unknown): Promise<ControlAnswer> {
  const parsed = memoryDocSyncSeedRequestSchema.safeParse(body);
  if (!parsed.success) {
    return BAD_REQUEST;
  }
  const result = await docSync.commands.seedVersion(
    generateDocumentRoomId(parsed.data.organizationId, parsed.data.slug),
    { markdown: parsed.data.markdown, version: 1 }
  );
  if (result.kind !== CommandOutcome.Seeded) {
    return { status: 500 };
  }
  return { status: result.applied ? 204 : 409 };
}

async function answerSnapshot(body: unknown): Promise<ControlAnswer> {
  const parsed = memoryDocSyncSnapshotRequestSchema.safeParse(body);
  if (!parsed.success) {
    return BAD_REQUEST;
  }
  const name = generateDocumentRoomId(
    parsed.data.organizationId,
    parsed.data.slug
  );
  const live = docSync.server.hocuspocus.documents.get(name);
  if (live) {
    return { status: 200, json: snapshotOf(live) };
  }
  const stored = await storage.fetch(name);
  if (stored === null) {
    return { status: 404 };
  }
  const document = new Doc();
  try {
    applyUpdate(document, stored);
    return { status: 200, json: snapshotOf(document) };
  } finally {
    document.destroy();
  }
}

function snapshotOf(document: Doc): MemoryDocSyncSnapshot {
  return documentTextSnapshot(document.getXmlFragment(DOCUMENT_FRAGMENT_FIELD));
}

async function readBody(request: IncomingMessage): Promise<string | null> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of request) {
    const bytes = Buffer.from(chunk);
    size += bytes.length;
    if (size > MAX_MINT_BODY_BYTES) {
      return null;
    }
    chunks.push(bytes);
  }
  return Buffer.concat(chunks).toString("utf8");
}
