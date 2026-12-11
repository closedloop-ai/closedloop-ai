import { ChannelKind } from "@repo/realtime-contract/channels";
import { DocumentVersionSignalType } from "@repo/realtime-contract/signals";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { DocSyncDrainOutcome } from "@/app/doc-sync/outbox/drain-outcome";
import { DB_FANOUT_MAX_CONCURRENCY } from "@/lib/db-fanout";

const mockDrainDeleteDocumentRequest = vi.fn();
const mockWaitUntil = vi.fn();

vi.mock("@vercel/functions", () => ({
  waitUntil: (promise: Promise<unknown>) => mockWaitUntil(promise),
}));

vi.mock("@/app/doc-sync/internal/delete-document-drain", () => ({
  drainDeleteDocumentRequest: (...args: unknown[]) =>
    mockDrainDeleteDocumentRequest(...args),
}));

const mockDrainPublishLatestForArtifact = vi.fn();
const mockEmitSignal = vi.fn();

vi.mock("@/app/doc-sync/internal/publish-latest-drain", () => ({
  drainPublishLatestForArtifact: (...args: unknown[]) =>
    mockDrainPublishLatestForArtifact(...args),
}));

vi.mock("@repo/database", () => ({
  withDb: (fn: (db: unknown) => unknown) => fn({}),
}));

vi.mock("@repo/realtime-server/emit-signal", () => ({
  emitSignal: (...args: unknown[]) => mockEmitSignal(...args),
}));

vi.mock("@/app/realtime/internal/server-client", async () => {
  const { InternalCallFailure } = await import(
    "@repo/realtime-server/internal-call"
  );
  return {
    realtimeServerClient: () => ({
      publish: () =>
        Promise.resolve({
          ok: false,
          failure: InternalCallFailure.NotConfigured,
        }),
    }),
  };
});

const { deleteDocumentRoom, resetDocumentRoom, resetMergedDocumentRoom } =
  await import("../room-utils");

const ORG_ID = "0190a1b2-c3d4-7e5f-8a9b-0c1d2e3f4a5b";

const baseDocument = {
  id: "doc-1",
  organizationId: ORG_ID,
  slug: "PRD-42",
  latestVersion: 3,
};

const PUBLISHED_SIGNAL = [
  expect.anything(),
  `${ChannelKind.DocumentVersions}:${ORG_ID}:doc-1`,
  { type: DocumentVersionSignalType.Published, data: { version: 3 } },
];

function heldDrain(events: string[]): () => void {
  let finish: () => void = () => undefined;
  mockDrainPublishLatestForArtifact.mockReturnValue(
    new Promise((resolve) => {
      finish = () => {
        events.push("drain");
        resolve(DocSyncDrainOutcome.Drained);
      };
    })
  );
  return () => finish();
}

function recordSignal(events: string[]): void {
  mockEmitSignal.mockImplementation(() => {
    events.push("signal");
    return Promise.resolve();
  });
}

describe("resetDocumentRoom", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockDrainPublishLatestForArtifact.mockResolvedValue(
      DocSyncDrainOutcome.Drained
    );
    mockEmitSignal.mockResolvedValue(undefined);
  });

  it("drains the document's publish request (PLN-2245 T-2.1)", async () => {
    await resetDocumentRoom(baseDocument);

    expect(mockDrainPublishLatestForArtifact).toHaveBeenCalledExactlyOnceWith(
      "doc-1"
    );
  });

  it("waits for the drain (PLN-2245 D-5), and signals after the response", async () => {
    const events: string[] = [];
    const finishDrain = heldDrain(events);
    recordSignal(events);

    let resolved = false;
    const reset = resetDocumentRoom(baseDocument).then(() => {
      resolved = true;
    });
    await Promise.resolve();
    expect(resolved).toBe(false);
    expect(mockWaitUntil).not.toHaveBeenCalled();
    finishDrain();
    await reset;

    expect(mockWaitUntil).toHaveBeenCalledTimes(1);
    await mockWaitUntil.mock.calls[0]?.[0];
    expect(events).toEqual(["drain", "signal"]);
    expect(mockEmitSignal).toHaveBeenCalledWith(...PUBLISHED_SIGNAL);
  });

  it("resolves and still signals when the drain rejects, leaving the request for the cron", async () => {
    mockDrainPublishLatestForArtifact.mockRejectedValue(
      new Error("drain down")
    );

    await expect(resetDocumentRoom(baseDocument)).resolves.toBeUndefined();
    await mockWaitUntil.mock.calls[0]?.[0];
    expect(mockEmitSignal).toHaveBeenCalledWith(...PUBLISHED_SIGNAL);
  });
});

describe("resetMergedDocumentRoom", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockEmitSignal.mockResolvedValue(undefined);
  });

  it("returns at once, and drains and signals after the response (PLN-2245 T-2.2)", async () => {
    const events: string[] = [];
    const finishDrain = heldDrain(events);
    recordSignal(events);

    resetMergedDocumentRoom(baseDocument);

    expect(events).toEqual([]);
    expect(mockDrainPublishLatestForArtifact).toHaveBeenCalledExactlyOnceWith(
      "doc-1"
    );
    expect(mockWaitUntil).toHaveBeenCalledTimes(1);
    finishDrain();
    await mockWaitUntil.mock.calls[0]?.[0];
    expect(events).toEqual(["drain", "signal"]);
    expect(mockEmitSignal).toHaveBeenCalledWith(...PUBLISHED_SIGNAL);
  });
});

describe("deleteDocumentRoom", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockDrainDeleteDocumentRequest.mockResolvedValue(
      DocSyncDrainOutcome.Drained
    );
  });

  it("drains the document's delete request after the response (PLN-2245 T-3.2)", async () => {
    const drain = deferredDrain();
    mockDrainDeleteDocumentRequest.mockReturnValue(drain.promise);

    deleteDocumentRoom("org-1", "PRD-42");

    expect(mockWaitUntil).toHaveBeenCalledTimes(1);
    await vi.waitFor(() =>
      expect(mockDrainDeleteDocumentRequest).toHaveBeenCalledExactlyOnceWith(
        "org-1",
        "PRD-42"
      )
    );
    drain.resolve(DocSyncDrainOutcome.Drained);
    await mockWaitUntil.mock.calls[0]?.[0];
  });

  it("starts at most DB_FANOUT_MAX_CONCURRENCY delete drains at once, and queues the rest (ISS-13470)", async () => {
    const drains: DeferredDrain[] = [];
    mockDrainDeleteDocumentRequest.mockImplementation(() => {
      const drain = deferredDrain();
      drains.push(drain);
      return drain.promise;
    });
    const slugs = Array.from(
      { length: DB_FANOUT_MAX_CONCURRENCY + 2 },
      (_, index) => `PRD-${index}`
    );

    for (const slug of slugs) {
      deleteDocumentRoom("org-1", slug);
    }
    await vi.waitFor(() =>
      expect(mockDrainDeleteDocumentRequest).toHaveBeenCalledTimes(
        DB_FANOUT_MAX_CONCURRENCY
      )
    );

    for (let settled = 0; settled < slugs.length; settled++) {
      await vi.waitFor(() => expect(drains.length).toBeGreaterThan(settled));
      drains[settled]?.resolve(DocSyncDrainOutcome.Drained);
    }
    await Promise.all(mockWaitUntil.mock.calls.map(([pending]) => pending));
    expect(mockDrainDeleteDocumentRequest).toHaveBeenCalledTimes(slugs.length);
  });
});

type DeferredDrain = {
  promise: Promise<DocSyncDrainOutcome>;
  resolve: (outcome: DocSyncDrainOutcome) => void;
};

function deferredDrain(): DeferredDrain {
  let resolve: DeferredDrain["resolve"] = () => undefined;
  const promise = new Promise<DocSyncDrainOutcome>((settle) => {
    resolve = settle;
  });
  return { promise, resolve };
}
