import { HocuspocusProvider } from "@hocuspocus/provider";
import { DOCUMENT_FRAGMENT_FIELD } from "@repo/document-schema/collaboration-field";
import { createInternalOidcVerifier } from "@repo/http-service/internal-oidc";
import {
  createOidcFixture,
  OIDC_CONFIG,
  type OidcFixture,
} from "@repo/http-service/test-support/oidc-fixture";
import {
  CommentAnchorPlaceMode,
  CommentAnchorPlacementState,
  DocSyncDocumentCommand,
  docSyncDocumentPath,
} from "@repo/realtime-contract/doc-sync-internal";
import { afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { applyUpdate, Doc, XmlElement, XmlText } from "yjs";
import { DEFAULT_DOC_SYNC_SHUTDOWN_DEADLINE_MS } from "../env";
import {
  createDocSyncServer,
  DOC_SYNC_INTERNAL_OIDC_JWKS_UNAVAILABLE_EVENT,
} from "../server";
import { loadDocumentState } from "../storage/document-state";
import { pgDocumentStorage } from "../storage/document-storage";
import { MIGRATIONS_DIR, runMigrations } from "../storage/migrate";
import { DOCUMENT_NAME, PUBLIC_KEYS } from "../test-support/test-tokens";
import { integrationPg } from "./integration/integration-env";
import {
  createTestSchema,
  type TestSchema,
  waitFor,
} from "./integration/test-schema";
import { appendParagraph } from "./support/documents";

const COMMENT_MARK_PREFIX = "liveblocksCommentMark--";

let schema: TestSchema | undefined;
let fixture: OidcFixture;
let shutdown: (() => Promise<void>) | undefined;
const providers: HocuspocusProvider[] = [];

beforeAll(async () => {
  fixture = await createOidcFixture();
});

async function startServer(): Promise<number> {
  if (!schema) {
    throw new Error("no schema");
  }
  const started = createDocSyncServer(
    {
      port: 0,
      shutdownDeadlineMs: DEFAULT_DOC_SYNC_SHUTDOWN_DEADLINE_MS,
      tokenPublicKeys: PUBLIC_KEYS,
      allowedOrigins: [],
      internalOidc: OIDC_CONFIG,
    },
    pgDocumentStorage(schema.connect()),
    {
      onAuthenticate: () => Promise.resolve(),
      verifyInternalOidc: createInternalOidcVerifier(OIDC_CONFIG, {
        unavailableEvent: DOC_SYNC_INTERNAL_OIDC_JWKS_UNAVAILABLE_EVENT,
        fetch: fixture.servingJwks(),
      }),
      flushLogs: () => Promise.resolve(),
    }
  );
  shutdown = started.shutdown;
  await started.server.listen();
  return started.server.address.port;
}

async function connectSynced(port: number): Promise<HocuspocusProvider> {
  const provider = new HocuspocusProvider({
    url: `ws://127.0.0.1:${port}`,
    name: DOCUMENT_NAME,
    token: "any-token",
  });
  providers.push(provider);
  await waitFor(() => provider.isSynced, "the provider's first sync");
  return provider;
}

function markedThreadIds(doc: Doc): string[] {
  const threadIds: string[] = [];
  for (const block of doc.getXmlFragment(DOCUMENT_FRAGMENT_FIELD).toArray()) {
    if (!(block instanceof XmlElement)) {
      continue;
    }
    for (const node of block.toArray()) {
      if (!(node instanceof XmlText)) {
        continue;
      }
      for (const { attributes } of node.toDelta() as {
        attributes?: Record<string, { threadId?: string }>;
      }[]) {
        for (const [key, value] of Object.entries(attributes ?? {})) {
          if (key.startsWith(COMMENT_MARK_PREFIX) && value.threadId) {
            threadIds.push(value.threadId);
          }
        }
      }
    }
  }
  return threadIds;
}

function storedDoc(state: Uint8Array | null): Doc {
  const doc = new Doc();
  if (state) {
    applyUpdate(doc, state);
  }
  return doc;
}

async function post(
  port: number,
  command: DocSyncDocumentCommand,
  body: unknown
): Promise<Response> {
  return fetch(
    `http://127.0.0.1:${port}${docSyncDocumentPath(DOCUMENT_NAME, command)}`,
    {
      method: "POST",
      headers: {
        authorization: `Bearer ${await fixture.mint()}`,
        "content-type": "application/json",
      },
      body: JSON.stringify(body),
    }
  );
}

function storedThreadIds(): Promise<string[]> {
  const pool = schema?.connect();
  if (!pool) {
    throw new Error("no schema");
  }
  return loadDocumentState(pool, DOCUMENT_NAME).then((state) =>
    markedThreadIds(storedDoc(state))
  );
}

const quoteOf = (exact: string, prefix = "", suffix = "") => ({
  exact,
  prefix,
  suffix,
});

describe.skipIf(!integrationPg)("the comment-anchor commands", () => {
  beforeEach(async () => {
    if (!integrationPg) {
      return;
    }
    schema = await createTestSchema(integrationPg);
    await runMigrations(schema.connect(), MIGRATIONS_DIR);
  });

  afterEach(async () => {
    for (const provider of providers.splice(0)) {
      provider.configuration.websocketProvider.destroy();
      provider.destroy();
    }
    await shutdown?.();
    shutdown = undefined;
    await schema?.drop();
    schema = undefined;
  });

  it("places a mark every connected editor receives and the stored row carries, then removes it from both", async () => {
    const port = await startServer();
    const author = await connectSynced(port);
    const reader = await connectSynced(port);
    appendParagraph(author.document, "please anchor this sentence");
    await waitFor(
      () => !author.hasUnsyncedChanges,
      "the server to acknowledge the edit"
    );

    const placed = await post(
      port,
      DocSyncDocumentCommand.CommentAnchorsPlace,
      {
        mode: CommentAnchorPlaceMode.Missing,
        anchors: [{ threadId: "th_unique", quote: quoteOf("anchor this") }],
      }
    );

    expect(placed.status).toBe(200);
    await waitFor(
      () => markedThreadIds(reader.document).includes("th_unique"),
      "the second editor to receive the mark"
    );
    await waitFor(
      async () => (await storedThreadIds()).includes("th_unique"),
      "the stored row to carry the mark"
    );

    const removed = await post(
      port,
      DocSyncDocumentCommand.CommentAnchorsRemove,
      { threadIds: ["th_unique"] }
    );

    expect(await removed.json()).toEqual({ removed: ["th_unique"] });
    await waitFor(
      () => markedThreadIds(reader.document).length === 0,
      "the second editor to lose the mark"
    );
    await waitFor(
      async () => (await storedThreadIds()).length === 0,
      "the stored row to lose the mark"
    );
  });

  it("re-places threads after a seed: repeated quotes land ANCHORED, MOVED and ORPHANED (AC-004)", async () => {
    const port = await startServer();
    const blocks = [
      "alpha repeat me one",
      "beta repeat me two",
      "gamma repeat me three",
    ];
    const seeded = await post(port, DocSyncDocumentCommand.SeedVersion, {
      markdown: blocks.join("\n\n"),
      version: 1,
    });
    expect(seeded.status).toBe(200);
    const text = blocks.join("\n");
    const second = text.indexOf("repeat me two");
    const third = text.indexOf("repeat me three");
    const exact = "repeat me";

    const placed = await post(
      port,
      DocSyncDocumentCommand.CommentAnchorsPlace,
      {
        mode: CommentAnchorPlaceMode.Full,
        anchors: [
          {
            threadId: "th_anchored",
            quote: quoteOf(
              exact,
              text.slice(0, second),
              text.slice(second + exact.length)
            ),
            position: { start: second, end: second + exact.length },
          },
          {
            threadId: "th_moved",
            quote: quoteOf(exact, "gamma ", " three"),
            position: { start: third - 2, end: third - 2 + exact.length },
          },
          { threadId: "th_orphaned", quote: quoteOf("no longer in the text") },
        ],
      }
    );

    expect(placed.status).toBe(200);
    const { results } = (await placed.json()) as {
      results: { threadId: string; state: string; position?: unknown }[];
    };
    expect(
      results.map(({ threadId, state, position }) => ({
        threadId,
        state,
        position,
      }))
    ).toEqual([
      {
        threadId: "th_anchored",
        state: CommentAnchorPlacementState.Anchored,
        position: { start: second, end: second + exact.length },
      },
      {
        threadId: "th_moved",
        state: CommentAnchorPlacementState.Moved,
        position: { start: third, end: third + exact.length },
      },
      {
        threadId: "th_orphaned",
        state: CommentAnchorPlacementState.Orphaned,
        position: undefined,
      },
    ]);
    await waitFor(
      async () => (await storedThreadIds()).join() === "th_anchored,th_moved",
      "the stored row to carry the placed marks"
    );
  });
});
