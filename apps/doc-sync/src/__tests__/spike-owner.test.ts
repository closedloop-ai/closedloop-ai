import { HocuspocusProvider } from "@hocuspocus/provider";
import { DOCUMENT_FRAGMENT_FIELD } from "@repo/document-schema/collaboration-field";
import { createInternalOidcVerifier } from "@repo/http-service/internal-oidc";
import {
  createOidcFixture,
  OIDC_CONFIG,
  type OidcFixture,
} from "@repo/http-service/test-support/oidc-fixture";
import {
  DOC_SYNC_OWNERS_PATH,
  docSyncOwnerInternalPath,
} from "@repo/realtime-contract/doc-sync-internal";
import { GrantAccess } from "@repo/realtime-contract/grants";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { applyUpdate, Doc, encodeStateAsUpdate } from "yjs";
import { DEFAULT_DOC_SYNC_SHUTDOWN_DEADLINE_MS } from "../env";
import {
  createDocSyncServer,
  DOC_SYNC_INTERNAL_OIDC_JWKS_UNAVAILABLE_EVENT,
} from "../server";
import type { OwnerSlots } from "../spike/owner-slots";
import { DocSyncSpikeArm, type DocSyncSpikeConfig } from "../spike/spike-env";
import type { DocumentStorage } from "../storage/document-storage";
import {
  DOCUMENT_NAME,
  documentToken,
  PUBLIC_KEYS,
} from "../test-support/test-tokens";
import { waitFor } from "./integration/test-schema";
import { appendParagraph } from "./support/documents";
import { memoryStorage } from "./support/memory-storage";

const OWNERS = [
  { slot: 0, draining: false },
  { slot: 1, draining: true },
];
const B2: DocSyncSpikeConfig = {
  arm: DocSyncSpikeArm.OptionB2,
  ownerRouting: { region: "us-east-1", targetGroupArns: ["a", "b"] },
};
const WAIT_MS = 5000;

let fixture: OidcFixture | undefined;
const running: ReturnType<typeof createDocSyncServer>[] = [];
const providers: HocuspocusProvider[] = [];

beforeAll(async () => {
  fixture = await createOidcFixture();
});

afterEach(async () => {
  for (const provider of providers.splice(0)) {
    provider.configuration.websocketProvider.destroy();
    provider.destroy();
  }
  await Promise.all(running.splice(0).map(({ shutdown }) => shutdown()));
  vi.restoreAllMocks();
});

async function start(
  spike: DocSyncSpikeConfig,
  storage: DocumentStorage,
  ownerSlots?: OwnerSlots
): Promise<{ port: number; shutdown: () => Promise<void> }> {
  const started = createDocSyncServer(
    {
      port: 0,
      shutdownDeadlineMs: DEFAULT_DOC_SYNC_SHUTDOWN_DEADLINE_MS,
      tokenPublicKeys: PUBLIC_KEYS,
      allowedOrigins: [],
      internalOidc: OIDC_CONFIG,
      spike,
    },
    storage,
    {
      verifyInternalOidc: createInternalOidcVerifier(OIDC_CONFIG, {
        unavailableEvent: DOC_SYNC_INTERNAL_OIDC_JWKS_UNAVAILABLE_EVENT,
        fetch: requireFixture().servingJwks(),
      }),
      flushLogs: () => Promise.resolve(),
      ownerSlots,
    }
  );
  running.push(started);
  await started.server.listen();
  return { port: started.server.address.port, shutdown: started.shutdown };
}

function requireFixture(): OidcFixture {
  if (!fixture) {
    throw new Error("the OIDC fixture is not ready");
  }
  return fixture;
}

async function internalGet(port: number, path: string): Promise<Response> {
  return fetch(`http://127.0.0.1:${port}${path}`, {
    headers: { authorization: `Bearer ${await requireFixture().mint()}` },
  });
}

async function editor(port: number, text: string): Promise<HocuspocusProvider> {
  const token = await documentToken(GrantAccess.Write);
  const provider = new HocuspocusProvider({
    url: `ws://127.0.0.1:${port}`,
    name: DOCUMENT_NAME,
    document: new Doc(),
    token: () => token,
  });
  providers.push(provider);
  await waitFor(() => provider.isSynced, "the editor to sync", WAIT_MS);
  appendParagraph(provider.document, text);
  return provider;
}

function reached(
  started: ReturnType<typeof createDocSyncServer>,
  text: string
) {
  return waitFor(
    () =>
      started.server.hocuspocus.documents
        .get(DOCUMENT_NAME)
        ?.getXmlFragment(DOCUMENT_FRAGMENT_FIELD)
        .toString()
        .includes(text) === true,
    `the task to hold "${text}"`,
    WAIT_MS
  );
}

function startedAt(index: number): ReturnType<typeof createDocSyncServer> {
  const started = running[index];
  if (!started) {
    throw new Error(`no server ${index}`);
  }
  return started;
}

function slots(overrides: Partial<OwnerSlots> = {}): OwnerSlots {
  return {
    claim: vi.fn(() => Promise.resolve(0)),
    owners: vi.fn(() => Promise.resolve({ owners: OWNERS })),
    drain: vi.fn(() => Promise.resolve()),
    leave: vi.fn(() => Promise.resolve()),
    release: vi.fn(),
    ...overrides,
  };
}

function mergingStorage(): { storage: DocumentStorage; text: () => string } {
  const { storage } = memoryStorage();
  const stored = new Doc({ gc: true });
  const merging: DocumentStorage = {
    ...storage,
    fetch: () => Promise.resolve(encodeStateAsUpdate(stored)),
    store: (_name, state) => {
      applyUpdate(stored, state);
      return Promise.resolve();
    },
  };
  return {
    storage: merging,
    text: () => stored.getXmlFragment(DOCUMENT_FRAGMENT_FIELD).toString(),
  };
}

describe("arm B2: the owners route", () => {
  it("lists what the slots report", async () => {
    const { port } = await start(B2, memoryStorage().storage, slots());

    const response = await internalGet(port, DOC_SYNC_OWNERS_PATH);

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ owners: OWNERS });
  });

  it("serves the same route at an owner's own address, which the load balancer forwards with its prefix", async () => {
    const { port } = await start(B2, memoryStorage().storage, slots());

    const response = await internalGet(
      port,
      docSyncOwnerInternalPath(DOC_SYNC_OWNERS_PATH, 3)
    );

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ owners: OWNERS });
  });

  it("does not strip the prefix on any other arm, so an unchanged service answers 404 there", async () => {
    const { port } = await start(
      { arm: DocSyncSpikeArm.Off },
      memoryStorage().storage
    );

    const response = await internalGet(
      port,
      docSyncOwnerInternalPath(DOC_SYNC_OWNERS_PATH, 3)
    );

    expect(response.status).toBe(404);
  });

  it("names no owner when the arm is off", async () => {
    const { port } = await start(
      { arm: DocSyncSpikeArm.Off },
      memoryStorage().storage
    );

    const response = await internalGet(port, DOC_SYNC_OWNERS_PATH);

    expect(await response.json()).toEqual({ owners: [] });
  });
});

describe("arm B2: a task that is not the owner", () => {
  it("serves an editor that ignored ownerUrl, and no edit of either editor is lost", async () => {
    const { storage, text } = mergingStorage();
    const owner = await start(B2, storage, slots());
    const other = await start(
      B2,
      storage,
      slots({ claim: () => Promise.resolve(undefined) })
    );

    await editor(owner.port, "from the owner's editor");
    await editor(other.port, "from the older client");
    await reached(startedAt(0), "from the owner's editor");
    await reached(startedAt(1), "from the older client");
    await owner.shutdown();
    await other.shutdown();

    expect(text()).toContain("from the owner's editor");
    expect(text()).toContain("from the older client");
  });
});

describe("arm B2: draining", () => {
  it("leaves the owner list before it closes a connection, then stores", async () => {
    const { storage, text } = mergingStorage();
    const order: string[] = [];
    const draining = slots({
      drain: vi.fn(() => {
        order.push("drain");
        return Promise.resolve();
      }),
    });
    const { shutdown } = await start(B2, storage, draining);
    const provider = await editor(
      running[0]?.server.address.port ?? 0,
      "stored before the owner is gone"
    );
    provider.on("close", () => order.push("close"));
    await reached(startedAt(0), "stored before the owner is gone");

    await shutdown();
    await waitFor(() => order.includes("close"), "the close", WAIT_MS);

    expect(order).toEqual(["drain", "close"]);
    expect(draining.leave).toHaveBeenCalledTimes(1);
    expect(draining.release).toHaveBeenCalledTimes(1);
    expect(text()).toContain("stored before the owner is gone");
  });
});
