import { generateKeyPairSync } from "node:crypto";
import { connect as netConnect } from "node:net";
import { isDeepStrictEqual } from "node:util";
import { HocuspocusProvider } from "@hocuspocus/provider";
import { HttpServiceErrorCode } from "@repo/http-service/errors";
import {
  createInternalOidcVerifier,
  type InternalOidcVerifier,
} from "@repo/http-service/internal-oidc";
import {
  createOidcFixture,
  OIDC_CONFIG,
  OIDC_JWKS_URL,
  type OidcFixture,
} from "@repo/http-service/test-support/oidc-fixture";
import { log } from "@repo/observability/log";
import { COMMENT_ANCHORS_MAX_BODY_BYTES } from "@repo/realtime-contract/comment-anchor-body-limit";
import {
  COMMENT_ANCHORS_PLACE_MAX,
  CommentAnchorPlaceMode,
  CommentAnchorPlacementState,
  DOC_SYNC_INTERNAL_DOCUMENTS_PATH,
  DocSyncDocumentCommand,
  DocSyncInternalErrorCode,
  docSyncDocumentPath,
  FirstOpenSeedState,
} from "@repo/realtime-contract/doc-sync-internal";
import {
  generateDocumentRoomId,
  RoomNamespace,
} from "@repo/realtime-contract/document-room";
import { RealtimeErrorCode } from "@repo/realtime-contract/error-codes";
import {
  LOCAL_INTERNAL_TOKEN_MAX_AGE_SECONDS,
  parseRealtimeTokenLocalKey,
  REALTIME_TOKEN_KMS_ALGORITHM,
  type RealtimeTokenPublicKeys,
} from "@repo/realtime-contract/token";
import { parseRealtimeTokenPublicKeys } from "@repo/realtime-contract/token-public-keys";
import { SignJWT } from "jose";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { DOC_SYNC_COMMAND_COMPLETED_EVENT } from "../commands/command-timer";
import type { DocSyncCommands } from "../commands/document-commands";
import { DEFAULT_DOC_SYNC_SHUTDOWN_DEADLINE_MS } from "../env";
import { MAX_INTERNAL_BODY_BYTES } from "../http/internal-routes";
import {
  createDocSyncServer,
  DOC_SYNC_INTERNAL_LOCAL_KEY_VERIFIER_SELECTED_EVENT,
  DOC_SYNC_INTERNAL_OIDC_JWKS_UNAVAILABLE_EVENT,
} from "../server";
import type { DocumentStorage } from "../storage/document-storage";
import { PUBLIC_KEYS } from "../test-support/test-tokens";
import { waitFor } from "./integration/test-schema";
import { appendParagraph, documentState } from "./support/documents";
import { memoryStorage } from "./support/memory-storage";

const ORG = "0190f6a1-5b2c-7d3e-8f40-6a7b8c9d0e1f";
const NAME = generateDocumentRoomId(ORG, "PLN-1");
const NON_CANONICAL = `${ORG}:${RoomNamespace.Document}:PLN-1`;
const ANCHOR_TEXT = "repeated anchor phrase";
const UNSAVED_TEXT = "an unsaved provider edit";
const FIRST_OPEN_SEED_BODY = JSON.stringify({ markdown: "# Plan", version: 1 });

type Started = {
  port: number;
  commands: DocSyncCommands;
  storage: DocumentStorage;
  shutdown: () => Promise<void>;
};

let fixture: OidcFixture;
let started: Started | undefined;
const providers: HocuspocusProvider[] = [];

beforeAll(async () => {
  fixture = await createOidcFixture();
});

afterEach(async () => {
  vi.restoreAllMocks();
  for (const provider of providers.splice(0)) {
    provider.configuration.websocketProvider.destroy();
    provider.destroy();
  }
  await started?.shutdown();
  started = undefined;
});

async function start(
  seed: [string, Uint8Array][] = [],
  internal?: { internalLocalKeys?: RealtimeTokenPublicKeys }
): Promise<Started> {
  const { storage } = memoryStorage(seed);
  const verifyInternalOidc: InternalOidcVerifier = createInternalOidcVerifier(
    OIDC_CONFIG,
    {
      unavailableEvent: DOC_SYNC_INTERNAL_OIDC_JWKS_UNAVAILABLE_EVENT,
      fetch: fixture.servingJwks(),
    }
  );
  const { server, shutdown, commands } = createDocSyncServer(
    {
      port: 0,
      shutdownDeadlineMs: DEFAULT_DOC_SYNC_SHUTDOWN_DEADLINE_MS,
      tokenPublicKeys: PUBLIC_KEYS,
      allowedOrigins: [],
      internalOidc: OIDC_CONFIG,
      ...internal,
    },
    storage,
    {
      onAuthenticate: () => Promise.resolve(),
      ...(internal === undefined ? { verifyInternalOidc } : {}),
      flushLogs: () => Promise.resolve(),
    }
  );
  await server.listen();
  started = { port: server.address.port, commands, storage, shutdown };
  return started;
}

function pathOf(name: string, command?: DocSyncDocumentCommand): string {
  const path = docSyncDocumentPath(name, command);
  if (path === undefined) {
    throw new Error(`${name} is not addressable`);
  }
  return path;
}

async function call(
  port: number,
  method: string,
  path: string,
  {
    body,
    contentType = "application/json",
    token,
  }: { body?: string; contentType?: string; token?: string | null } = {}
): Promise<Response> {
  const headers: Record<string, string> = { "content-type": contentType };
  const bearer = token === undefined ? await fixture.mint() : token;
  if (bearer !== null) {
    headers.authorization = `Bearer ${bearer}`;
  }
  return fetch(`http://127.0.0.1:${port}${path}`, { method, headers, body });
}

function placeBody(
  anchors: unknown[],
  mode: CommentAnchorPlaceMode = CommentAnchorPlaceMode.Missing
): string {
  return JSON.stringify({ mode, anchors });
}

const PLACE_BODY = placeBody([
  { threadId: "th_1", quote: { exact: ANCHOR_TEXT, prefix: "", suffix: "" } },
]);
const RENAME_BODY = JSON.stringify({ mapping: [{ from: "th_1", to: "th_2" }] });
const REMOVE_BODY = JSON.stringify({ threadIds: ["th_1"] });

function spyOnLogs(): () => string {
  const spies = [
    vi.spyOn(log, "info").mockImplementation(() => undefined),
    vi.spyOn(log, "warn").mockImplementation(() => undefined),
    vi.spyOn(log, "error").mockImplementation(() => undefined),
  ];
  return () => JSON.stringify(spies.map((spy) => spy.mock.calls));
}

type RawResponse = { status: number; head: string; body: string };

function rawRequest(
  port: number,
  requestLine: string,
  token: string
): Promise<RawResponse> {
  return new Promise((resolve, reject) => {
    const socket = netConnect(port, "127.0.0.1");
    let received = "";
    socket.on("data", (chunk) => {
      received += chunk.toString("utf8");
    });
    socket.on("error", reject);
    socket.on("end", () => {
      const [head = "", body = ""] = received.split("\r\n\r\n");
      resolve({ status: Number(head.split(" ")[1]), head, body });
    });
    socket.write(
      `${requestLine} HTTP/1.1\r\nHost: 127.0.0.1\r\nAuthorization: Bearer ${token}\r\nContent-Length: 0\r\nConnection: close\r\n\r\n`
    );
  });
}

const ROUTES: [method: string, path: string][] = [
  ["POST", pathOf(NAME, DocSyncDocumentCommand.Clear)],
  ["GET", pathOf(NAME, DocSyncDocumentCommand.CommentAnchors)],
  ["POST", pathOf(NAME, DocSyncDocumentCommand.CommentAnchorsPlace)],
  ["POST", pathOf(NAME, DocSyncDocumentCommand.CommentAnchorsRename)],
  ["POST", pathOf(NAME, DocSyncDocumentCommand.CommentAnchorsRemove)],
  ["GET", pathOf(NAME, DocSyncDocumentCommand.Text)],
  ["GET", pathOf(NAME, DocSyncDocumentCommand.FirstOpenSeed)],
  ["POST", pathOf(NAME, DocSyncDocumentCommand.SeedIfNeverStored)],
  ["DELETE", pathOf(NAME)],
];

const DOCUMENT_ROUTES: [method: string, path: string, body?: string][] = [
  ["POST", pathOf(NON_CANONICAL, DocSyncDocumentCommand.Clear)],
  ["GET", pathOf(NON_CANONICAL, DocSyncDocumentCommand.CommentAnchors)],
  [
    "POST",
    pathOf(NON_CANONICAL, DocSyncDocumentCommand.CommentAnchorsPlace),
    PLACE_BODY,
  ],
  [
    "POST",
    pathOf(NON_CANONICAL, DocSyncDocumentCommand.CommentAnchorsRename),
    RENAME_BODY,
  ],
  [
    "POST",
    pathOf(NON_CANONICAL, DocSyncDocumentCommand.CommentAnchorsRemove),
    REMOVE_BODY,
  ],
  ["GET", pathOf(NON_CANONICAL, DocSyncDocumentCommand.Text)],
  ["GET", pathOf(NON_CANONICAL, DocSyncDocumentCommand.FirstOpenSeed)],
  [
    "POST",
    pathOf(NON_CANONICAL, DocSyncDocumentCommand.SeedIfNeverStored),
    FIRST_OPEN_SEED_BODY,
  ],
  ["DELETE", pathOf(NON_CANONICAL)],
];

describe("/internal/documents routes", () => {
  it.each(ROUTES)("refuses %s %s with no bearer 401", async (method, path) => {
    const { port } = await start();

    const response = await call(port, method, path, { token: null });

    expect(response.status).toBe(401);
    expect(await response.json()).toEqual({
      code: RealtimeErrorCode.Unauthorized,
    });
  });

  it.each(DOCUMENT_ROUTES)(
    "refuses %s %s, a non-canonical name, 400",
    async (method, path, body) => {
      const { port } = await start();

      const response = await call(port, method, path, { body });

      expect(response.status).toBe(400);
      expect(await response.json()).toEqual({
        code: DocSyncInternalErrorCode.InvalidDocumentName,
      });
    }
  );

  it("refuses a percent-encoded name 400 rather than running the command on its decoded form", async () => {
    const { port, commands } = await start();
    const clear = vi.spyOn(commands, "clear");

    const response = await call(
      port,
      "POST",
      `${DOC_SYNC_INTERNAL_DOCUMENTS_PATH}/${ORG}:artifact:%50LN-1/${DocSyncDocumentCommand.Clear}`
    );

    expect(response.status).toBe(400);
    expect(clear).not.toHaveBeenCalled();
  });

  const PLACE_PATH = pathOf(NAME, DocSyncDocumentCommand.CommentAnchorsPlace);
  const quoteOf = (exact: string) => ({ exact, prefix: "", suffix: "" });

  it.each([
    ["no anchors", PLACE_PATH, placeBody([])],
    [
      "a repeated threadId",
      PLACE_PATH,
      placeBody([
        { threadId: "th_1", quote: quoteOf("a") },
        { threadId: "th_1", quote: quoteOf("b") },
      ]),
    ],
    [
      "one anchor over the batch limit",
      PLACE_PATH,
      placeBody(
        Array.from({ length: COMMENT_ANCHORS_PLACE_MAX + 1 }, (_, index) => ({
          threadId: `th_${index}`,
          quote: quoteOf("a"),
        }))
      ),
    ],
    [
      "an unknown field",
      PLACE_PATH,
      JSON.stringify({ ...JSON.parse(PLACE_BODY), extra: 1 }),
    ],
    ["a body that is not JSON", PLACE_PATH, "{"],
    [
      "a repeated from id",
      pathOf(NAME, DocSyncDocumentCommand.CommentAnchorsRename),
      JSON.stringify({
        mapping: [
          { from: "th_1", to: "th_2" },
          { from: "th_1", to: "th_3" },
        ],
      }),
    ],
    [
      "no thread ids",
      pathOf(NAME, DocSyncDocumentCommand.CommentAnchorsRemove),
      JSON.stringify({ threadIds: [] }),
    ],
  ])("refuses a comment-anchor body with %s 400", async (_case, path, body) => {
    const { port, storage } = await start();

    const response = await call(port, "POST", path, { body });

    expect(response.status).toBe(400);
    expect(await response.json()).toEqual({
      code: HttpServiceErrorCode.InvalidBody,
    });
    expect(storage.store).not.toHaveBeenCalled();
  });

  it.each([
    [pathOf(NAME, DocSyncDocumentCommand.Clear), MAX_INTERNAL_BODY_BYTES],
    [PLACE_PATH, COMMENT_ANCHORS_MAX_BODY_BYTES],
    [
      pathOf(NAME, DocSyncDocumentCommand.CommentAnchorsRename),
      COMMENT_ANCHORS_MAX_BODY_BYTES,
    ],
    [
      pathOf(NAME, DocSyncDocumentCommand.CommentAnchorsRemove),
      COMMENT_ANCHORS_MAX_BODY_BYTES,
    ],
  ])(
    "refuses a body one byte over the cap on POST %s 413",
    async (path, cap) => {
      const { port } = await start();

      const response = await call(port, "POST", path, {
        body: "x".repeat(cap + 1),
      });

      expect(response.status).toBe(413);
      expect(await response.json()).toEqual({
        code: RealtimeErrorCode.PayloadTooLarge,
      });
    }
  );

  it("accepts a full place batch larger than the other commands' cap", async () => {
    const { port } = await start();
    const body = placeBody(
      Array.from({ length: COMMENT_ANCHORS_PLACE_MAX }, (_, index) => ({
        threadId: `th_${index}`,
        quote: quoteOf("q".repeat(400)),
      }))
    );
    expect(body.length).toBeGreaterThan(MAX_INTERNAL_BODY_BYTES);

    const response = await call(port, "POST", PLACE_PATH, { body });

    expect(response.status).toBe(200);
  });

  it("clears a never-stored document without loading or storing it", async () => {
    const { port, storage } = await start();

    const response = await call(
      port,
      "POST",
      pathOf(NAME, DocSyncDocumentCommand.Clear)
    );

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ cleared: false });
    expect(storage.store).not.toHaveBeenCalled();
  });

  it("reads a loaded document's text, unsaved edits included, without storing it", async () => {
    const { port, storage } = await start();
    const logged = spyOnLogs();
    const provider = new HocuspocusProvider({
      url: `ws://127.0.0.1:${port}`,
      name: NAME,
      token: "any-token",
    });
    providers.push(provider);
    await waitFor(() => provider.isSynced, "the provider's first sync");
    appendParagraph(provider.document, UNSAVED_TEXT);
    await waitFor(
      () => !provider.hasUnsyncedChanges,
      "the server to acknowledge the edit"
    );

    const response = await call(
      port,
      "GET",
      pathOf(NAME, DocSyncDocumentCommand.Text)
    );

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ text: UNSAVED_TEXT });
    expect(storage.store).not.toHaveBeenCalled();
    expect(logged()).not.toContain(UNSAVED_TEXT);
  });

  it("clears a stored document's content and stores the cleared state", async () => {
    const { port, storage } = await start([
      [NAME, documentState("to be cleared")],
    ]);

    const cleared = await call(
      port,
      "POST",
      pathOf(NAME, DocSyncDocumentCommand.Clear)
    );
    const text = await call(
      port,
      "GET",
      pathOf(NAME, DocSyncDocumentCommand.Text)
    );

    expect(await cleared.json()).toEqual({ cleared: true });
    expect(await text.json()).toEqual({ text: "" });
    expect(storage.store).toHaveBeenCalled();
  });

  it("reads a stored document's text without loading it", async () => {
    const { port } = await start([
      [NAME, documentState("first block", "second block")],
    ]);

    const response = await call(
      port,
      "GET",
      pathOf(NAME, DocSyncDocumentCommand.Text)
    );

    expect(await response.json()).toEqual({
      text: "first block\nsecond block",
    });
  });

  it("places an anchor and reads it back through the routes, logging no document text", async () => {
    const before = "the stored ";
    const { port } = await start([
      [NAME, documentState(`${before}${ANCHOR_TEXT}`)],
    ]);
    const logged = spyOnLogs();
    const position = {
      start: before.length,
      end: before.length + ANCHOR_TEXT.length,
    };
    const quote = { exact: ANCHOR_TEXT, prefix: before, suffix: "" };

    const placed = await call(port, "POST", PLACE_PATH, {
      body: placeBody([{ threadId: "th_1", quote, position }]),
    });
    const read = await call(
      port,
      "GET",
      pathOf(NAME, DocSyncDocumentCommand.CommentAnchors)
    );

    expect(placed.status).toBe(200);
    expect(placed.headers.get("cache-control")).toBe("no-store");
    expect(await placed.json()).toEqual({
      results: [
        {
          threadId: "th_1",
          state: CommentAnchorPlacementState.Anchored,
          quote,
          position,
        },
      ],
    });
    expect(read.status).toBe(200);
    expect(await read.json()).toEqual({
      marks: [{ threadId: "th_1", quote, position, orphan: false }],
    });
    expect(logged()).toContain(DOC_SYNC_COMMAND_COMPLETED_EVENT);
    expect(logged()).not.toContain(ANCHOR_TEXT);
    expect(logged()).not.toContain(before);
  });

  it("renames and removes marks through the routes, answering the ids that had one", async () => {
    const { port } = await start([[NAME, documentState(ANCHOR_TEXT)]]);
    await call(port, "POST", PLACE_PATH, { body: PLACE_BODY });

    const renamed = await call(
      port,
      "POST",
      pathOf(NAME, DocSyncDocumentCommand.CommentAnchorsRename),
      {
        body: JSON.stringify({
          mapping: [
            { from: "th_1", to: "th_2" },
            { from: "th_none", to: "th_3" },
          ],
        }),
      }
    );
    const removed = await call(
      port,
      "POST",
      pathOf(NAME, DocSyncDocumentCommand.CommentAnchorsRemove),
      { body: JSON.stringify({ threadIds: ["th_2", "th_1"] }) }
    );
    const read = await call(
      port,
      "GET",
      pathOf(NAME, DocSyncDocumentCommand.CommentAnchors)
    );

    expect(await renamed.json()).toEqual({ renamed: ["th_1"] });
    expect(await removed.json()).toEqual({ removed: ["th_2"] });
    expect(await read.json()).toEqual({ marks: [] });
  });

  it("answers a never-stored document's text 404", async () => {
    const { port } = await start();

    const response = await call(
      port,
      "GET",
      pathOf(NAME, DocSyncDocumentCommand.Text)
    );

    expect(response.status).toBe(404);
    expect(await response.json()).toEqual({
      code: HttpServiceErrorCode.NotFound,
    });
  });

  it("answers every command on a deleted document 410", async () => {
    const { port } = await start();
    const deleted = await call(port, "DELETE", pathOf(NAME));
    expect(await deleted.json()).toEqual({ deleted: false, wasLoaded: false });

    const responses = await Promise.all([
      call(port, "POST", pathOf(NAME, DocSyncDocumentCommand.Clear)),
      call(port, "GET", pathOf(NAME, DocSyncDocumentCommand.CommentAnchors)),
      call(port, "POST", PLACE_PATH, { body: PLACE_BODY }),
      call(
        port,
        "POST",
        pathOf(NAME, DocSyncDocumentCommand.CommentAnchorsRename),
        { body: RENAME_BODY }
      ),
      call(
        port,
        "POST",
        pathOf(NAME, DocSyncDocumentCommand.CommentAnchorsRemove),
        { body: REMOVE_BODY }
      ),
      call(port, "GET", pathOf(NAME, DocSyncDocumentCommand.Text)),
      call(port, "GET", pathOf(NAME, DocSyncDocumentCommand.FirstOpenSeed)),
      call(
        port,
        "POST",
        pathOf(NAME, DocSyncDocumentCommand.SeedIfNeverStored),
        { body: FIRST_OPEN_SEED_BODY }
      ),
    ]);

    for (const response of responses) {
      expect(response.status).toBe(410);
      expect(await response.json()).toEqual({
        code: DocSyncInternalErrorCode.DocumentDeleted,
      });
    }
  });

  it("applies a published version through the seed-version route, answering the outcome uncached", async () => {
    const { port } = await start();

    const response = await call(
      port,
      "POST",
      pathOf(NAME, DocSyncDocumentCommand.SeedVersion),
      { body: JSON.stringify({ markdown: "# Plan", version: 1 }) }
    );

    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(await response.json()).toEqual({
      applied: true,
      stale: false,
      updateBytes: expect.any(Number),
    });
  });

  it("answers the seed-version route 410 on a deleted document", async () => {
    const { port } = await start();
    await call(port, "DELETE", pathOf(NAME));

    const response = await call(
      port,
      "POST",
      pathOf(NAME, DocSyncDocumentCommand.SeedVersion),
      { body: JSON.stringify({ markdown: "# Plan", version: 1 }) }
    );

    expect(response.status).toBe(410);
    expect(await response.json()).toEqual({
      code: DocSyncInternalErrorCode.DocumentDeleted,
    });
  });

  it("probes and applies a first-open seed, then probes the stored document", async () => {
    const { port, storage } = await start();
    const probe = () =>
      call(port, "GET", pathOf(NAME, DocSyncDocumentCommand.FirstOpenSeed));

    const before = await probe();
    const applied = await call(
      port,
      "POST",
      pathOf(NAME, DocSyncDocumentCommand.SeedIfNeverStored),
      { body: FIRST_OPEN_SEED_BODY }
    );
    const after = await probe();

    expect(before.status).toBe(200);
    expect(before.headers.get("cache-control")).toBe("no-store");
    expect(await before.json()).toEqual({
      state: FirstOpenSeedState.NeedsSeed,
    });
    expect(applied.status).toBe(200);
    expect(await applied.json()).toEqual({
      applied: true,
      updateBytes: expect.any(Number),
    });
    await expect(storage.exists(NAME)).resolves.toBe(true);
    expect(await after.json()).toEqual({ state: FirstOpenSeedState.Stored });
  });

  describe("path-normalization probes", () => {
    const clearPath = pathOf(NAME, DocSyncDocumentCommand.Clear);

    it.each([
      `POST /health/..${clearPath}`,
      `POST ${clearPath.replace("/documents/", "/%64ocuments/")}`,
      `POST http://evil${clearPath}`,
    ])("answers %s an empty 404, never reaching clear", async (requestLine) => {
      const { port, commands } = await start();
      const clear = vi.spyOn(commands, "clear");

      const response = await rawRequest(
        port,
        requestLine,
        await fixture.mint()
      );

      expect(response.status).toBe(404);
      expect(response.body).toBe("");
      expect(clear).not.toHaveBeenCalled();
    });

    it("reaches clear through the plain path with the same bearer", async () => {
      const { port, commands } = await start();
      const clear = vi.spyOn(commands, "clear");

      const response = await rawRequest(
        port,
        `POST ${clearPath}`,
        await fixture.mint()
      );

      expect(response.status).toBe(200);
      expect(clear).toHaveBeenCalledOnce();
    });
  });
});

describe("/internal/* with the per-run test key (PLN-2296 D1)", () => {
  const LOCAL_KID = "7c6b5a49-3827-4615-9a4b-3c2d1e0f9a8b";
  const LOCAL_KEY_PAIR = generateKeyPairSync("rsa", { modulusLength: 2048 });
  const SEED_PROBE = pathOf(NAME, DocSyncDocumentCommand.FirstOpenSeed);

  function localPublicKeys(): RealtimeTokenPublicKeys | undefined {
    return parseRealtimeTokenPublicKeys(
      JSON.stringify({
        [LOCAL_KID]: LOCAL_KEY_PAIR.publicKey.export({
          type: "spki",
          format: "pem",
        }),
      })
    );
  }

  function localBearer(): Promise<string> {
    const key = parseRealtimeTokenLocalKey(
      JSON.stringify({
        ...LOCAL_KEY_PAIR.privateKey.export({ format: "jwk" }),
        kid: LOCAL_KID,
      })
    );
    if (key === undefined) {
      throw new Error("the test key is not a local private key");
    }
    const issuedAt = Math.floor(Date.now() / 1000);
    return new SignJWT()
      .setProtectedHeader({ alg: REALTIME_TOKEN_KMS_ALGORITHM, kid: key.kid })
      .setAudience(OIDC_CONFIG.audience)
      .setIssuedAt(issuedAt)
      .setExpirationTime(issuedAt + LOCAL_INTERNAL_TOKEN_MAX_AGE_SECONDS)
      .sign(key.privateKey);
  }

  function serveOidcJwks(): void {
    const realFetch = globalThis.fetch;
    const jwks = fixture.servingJwks();
    vi.spyOn(globalThis, "fetch").mockImplementation((input, init) =>
      String(input) === OIDC_JWKS_URL
        ? jwks(OIDC_JWKS_URL, {
            headers: new Headers(),
            method: "GET",
            redirect: "manual",
            signal: init?.signal ?? new AbortController().signal,
          })
        : realFetch(input, init)
    );
  }

  it("admits the local-signed bearer while the keys are set", async () => {
    const { port } = await start([], { internalLocalKeys: localPublicKeys() });

    const response = await call(port, "GET", SEED_PROBE, {
      token: await localBearer(),
    });

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({
      state: FirstOpenSeedState.NeedsSeed,
    });
  });

  it("logs once at startup, with no key material, that the local-key verifier is selected while the keys are set", async () => {
    const info = vi.spyOn(log, "info").mockImplementation(() => undefined);

    await start([], { internalLocalKeys: localPublicKeys() });

    expect(
      info.mock.calls.filter(([, fields]) =>
        isDeepStrictEqual(fields, {
          event: DOC_SYNC_INTERNAL_LOCAL_KEY_VERIFIER_SELECTED_EVENT,
        })
      )
    ).toHaveLength(1);
  });

  it("logs no local-key verifier selection while the keys are unset", async () => {
    const logs = spyOnLogs();

    await start([], {});

    expect(logs()).not.toContain(
      DOC_SYNC_INTERNAL_LOCAL_KEY_VERIFIER_SELECTED_EVENT
    );
  });

  it("refuses the local-signed bearer 401 while the keys are unset, admitting the OIDC one", async () => {
    serveOidcJwks();
    const { port } = await start([], {});

    const local = await call(port, "GET", SEED_PROBE, {
      token: await localBearer(),
    });
    const oidc = await call(port, "GET", SEED_PROBE);

    expect(local.status).toBe(401);
    expect(await local.json()).toEqual({
      code: RealtimeErrorCode.Unauthorized,
    });
    expect(oidc.status).toBe(200);
  });
});
