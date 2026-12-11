import { HocuspocusProvider } from "@hocuspocus/provider";
import { DOCUMENT_FRAGMENT_FIELD } from "@repo/document-schema/collaboration-field";
import type { InternalStsConfig } from "@repo/http-service/internal-sts";
import { OIDC_CONFIG } from "@repo/http-service/test-support/oidc-fixture";
import {
  fakeSts,
  STS_FIXTURE_REGION,
  STS_FIXTURE_ROLE_ARN,
  stsFixtureSigned,
} from "@repo/http-service/test-support/sts-fixture";
import { log } from "@repo/observability/log";
import {
  DOC_SYNC_INTERNAL_STS_AUDIENCE,
  DOC_SYNC_OWNERS_PATH,
} from "@repo/realtime-contract/doc-sync-internal";
import { GrantAccess } from "@repo/realtime-contract/grants";
import { afterEach, describe, expect, it, vi } from "vitest";
import { applyUpdate, Doc } from "yjs";
import { DEFAULT_DOC_SYNC_SHUTDOWN_DEADLINE_MS } from "../env";
import { createDocSyncServer } from "../server";
import {
  busLockKey,
  DOC_SYNC_STS_REPLAY_KEY_PREFIX,
  REDIS_BUS_LOCK_UNAVAILABLE_EVENT,
} from "../spike/redis-bus";
import { DocSyncSpikeArm, type DocSyncSpikeConfig } from "../spike/spike-env";
import type { DocumentStorage } from "../storage/document-storage";
import {
  DOCUMENT_NAME,
  documentToken,
  PUBLIC_KEYS,
} from "../test-support/test-tokens";
import { waitFor } from "./integration/test-schema";
import { appendParagraph } from "./support/documents";
import { FakeRedisBus } from "./support/fake-redis-bus";
import { memoryStorage } from "./support/memory-storage";

const WAIT_MS = 8000;
const HTTP_OK = 200;
const HTTP_UNAUTHORIZED = 401;
const BUS_CONFIG = {
  arm: DocSyncSpikeArm.OptionA,
  redisBus: { url: "redis://bus.test:6379" },
} as const;
const STS_CONFIG: InternalStsConfig = {
  allowedRoleArns: [STS_FIXTURE_ROLE_ARN],
  region: STS_FIXTURE_REGION,
};

const running: ReturnType<typeof createDocSyncServer>[] = [];
const providers: HocuspocusProvider[] = [];

afterEach(async () => {
  for (const provider of providers.splice(0)) {
    provider.configuration.websocketProvider.destroy();
    provider.destroy();
  }
  await Promise.all(running.splice(0).map(({ shutdown }) => shutdown()));
  vi.restoreAllMocks();
});

type TaskOptions = {
  spike?: DocSyncSpikeConfig;
  storage?: DocumentStorage;
  internalSts?: InternalStsConfig;
  stsFetch?: typeof fetch;
  createBusClient?: () => ReturnType<FakeRedisBus["client"]>;
};

async function task(
  bus: FakeRedisBus,
  options: TaskOptions = {}
): Promise<ReturnType<typeof createDocSyncServer>> {
  const started = createDocSyncServer(
    {
      port: 0,
      shutdownDeadlineMs: DEFAULT_DOC_SYNC_SHUTDOWN_DEADLINE_MS,
      tokenPublicKeys: PUBLIC_KEYS,
      allowedOrigins: [],
      internalOidc: OIDC_CONFIG,
      spike: options.spike ?? BUS_CONFIG,
      ...(options.internalSts ? { internalSts: options.internalSts } : {}),
    },
    options.storage ?? memoryStorage().storage,
    {
      createBusClient: options.createBusClient ?? (() => bus.client()),
      stsFetch: options.stsFetch,
      flushLogs: () => Promise.resolve(),
    }
  );
  running.push(started);
  await started.server.listen();
  return started;
}

async function editor(port: number): Promise<HocuspocusProvider> {
  const token = await documentToken(GrantAccess.Write);
  const provider = new HocuspocusProvider({
    url: `ws://127.0.0.1:${port}`,
    name: DOCUMENT_NAME,
    document: new Doc(),
    token: () => token,
  });
  providers.push(provider);
  await waitFor(() => provider.isSynced, "the editor to sync", WAIT_MS);
  return provider;
}

async function typeAndLeave(
  started: ReturnType<typeof createDocSyncServer>,
  text: string
): Promise<void> {
  const provider = await editor(started.server.address.port);
  appendParagraph(provider.document, text);
  await waitFor(
    () =>
      started.server.hocuspocus.documents
        .get(DOCUMENT_NAME)
        ?.getXmlFragment(DOCUMENT_FRAGMENT_FIELD)
        .toString()
        .includes(text) === true,
    "the task to hold the edit",
    WAIT_MS
  );
  provider.configuration.websocketProvider.destroy();
  provider.destroy();
}

const textOf = (provider: HocuspocusProvider): string =>
  provider.document.getXmlFragment(DOCUMENT_FRAGMENT_FIELD).toString();

function storedText(rows: Map<string, Uint8Array>): string {
  const row = rows.get(DOCUMENT_NAME);
  if (row === undefined) {
    return "";
  }
  const doc = new Doc();
  applyUpdate(doc, row);
  return doc.getXmlFragment(DOCUMENT_FRAGMENT_FIELD).toString();
}

describe("arm A: the Redis bus", () => {
  it("shows an edit made on one task to an editor connected to the other", async () => {
    const bus = new FakeRedisBus();
    const first = await editor((await task(bus)).server.address.port);
    const second = await editor((await task(bus)).server.address.port);

    appendParagraph(first.document, "typed on task one");

    await waitFor(
      () => textOf(second).includes("typed on task one"),
      "the edit to reach the other task's editor",
      WAIT_MS
    );
  }, 20_000);

  it("stores an edit while Valkey cannot answer the lock, instead of dropping the store (PR #9609 review)", async () => {
    const warn = vi.spyOn(log, "warn").mockImplementation(() => undefined);
    const bus = new FakeRedisBus();
    bus.failLocks = new Error("Connection is closed.");
    const { storage, rows } = memoryStorage();

    await typeAndLeave(await task(bus, { storage }), "typed during an outage");

    await waitFor(
      () => storedText(rows).includes("typed during an outage"),
      "the edit to be stored",
      WAIT_MS
    );
    expect(
      warn.mock.calls.some(
        ([, fields]) =>
          (fields as { event?: string } | undefined)?.event ===
          REDIS_BUS_LOCK_UNAVAILABLE_EVENT
      )
    ).toBe(true);
  }, 20_000);

  it("still leaves the store to the task that holds the lock", async () => {
    const bus = new FakeRedisBus();
    bus.locks.set(busLockKey(DOCUMENT_NAME), "another task");
    const { storage } = memoryStorage();
    const started = await task(bus, { storage });

    await typeAndLeave(started, "stored by the lock holder");

    await waitFor(
      () => !started.server.hocuspocus.documents.has(DOCUMENT_NAME),
      "the document to unload",
      WAIT_MS
    );
    expect(storage.store).not.toHaveBeenCalled();
  }, 20_000);
});

describe("the STS replay cache by arm (ISS-13642 scope note, 2026-11-03)", () => {
  async function presignOnTwoTasks(
    bus: FakeRedisBus,
    options: TaskOptions
  ): Promise<number[]> {
    const headers = await stsFixtureSigned(DOC_SYNC_INTERNAL_STS_AUDIENCE);
    const statuses: number[] = [];
    for (const started of [
      await task(bus, options),
      await task(bus, options),
    ]) {
      const response = await fetch(
        `http://127.0.0.1:${started.server.address.port}${DOC_SYNC_OWNERS_PATH}`,
        { headers }
      );
      statuses.push(response.status);
    }
    return statuses;
  }

  it("arm A: refuses on the second task a presign the first admitted, through the bus's Valkey", async () => {
    vi.spyOn(log, "warn").mockImplementation(() => undefined);
    const bus = new FakeRedisBus();

    const statuses = await presignOnTwoTasks(bus, {
      internalSts: STS_CONFIG,
      stsFetch: fakeSts(),
    });

    expect(statuses).toEqual([HTTP_OK, HTTP_UNAUTHORIZED]);
    expect(
      [...bus.strings.keys()].every((key) =>
        key.startsWith(DOC_SYNC_STS_REPLAY_KEY_PREFIX)
      )
    ).toBe(true);
    expect(bus.strings.size).toBe(1);
  });

  it.each([
    ["off", { arm: DocSyncSpikeArm.Off }],
    [
      "b2",
      {
        arm: DocSyncSpikeArm.OptionB2,
        ownerRouting: { region: "us-east-1", targetGroupArns: ["arn:tg:0"] },
      },
    ],
  ] as const)(
    "arm %s keeps the replay cache in each process and opens no Redis client",
    async (_arm, spike) => {
      const bus = new FakeRedisBus();
      const createBusClient = vi.fn(() => bus.client());

      const statuses = await presignOnTwoTasks(bus, {
        spike,
        internalSts: STS_CONFIG,
        stsFetch: fakeSts(),
        createBusClient,
      });

      expect(statuses).toEqual([HTTP_OK, HTTP_OK]);
      expect(createBusClient).not.toHaveBeenCalled();
      expect(bus.strings.size).toBe(0);
    }
  );
});
