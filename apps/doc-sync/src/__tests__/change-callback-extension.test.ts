import { DOCUMENT_FRAGMENT_FIELD } from "@repo/document-schema/collaboration-field";
import { LiveblocksSchemaName } from "@repo/document-schema/liveblocks";
import {
  type DocSyncChangeCallback,
  DocSyncMentionKind,
} from "@repo/realtime-contract/doc-sync-internal";
import { describe, expect, it, vi } from "vitest";
import { Doc, XmlElement } from "yjs";
import { changeCallbackExtension } from "../callbacks/change-callback-extension";
import { createChangeLedger } from "../callbacks/change-ledger";

const DOCUMENT = "org:artifact:PLN-1";

function connectionChange(userId: string) {
  const context = { userId, orgId: "org", tokenIssuedAt: 1 };
  return {
    documentName: DOCUMENT,
    transactionOrigin: { source: "connection", connection: { context } },
    context,
  };
}

function mention(doc: Doc, id: string) {
  const node = new XmlElement(LiveblocksSchemaName.Mention);
  node.setAttribute("id", id);
  doc.getXmlFragment(DOCUMENT_FRAGMENT_FIELD).push([node]);
}

function setup(isDeleted = () => Promise.resolve(false)) {
  const enqueue = vi.fn<(callback: DocSyncChangeCallback) => void>();
  const extension = changeCallbackExtension({
    ledger: createChangeLedger(),
    queue: { enqueue },
    isDeleted,
  });
  const document = new Doc();
  const debounce = vi.fn(() => Promise.resolve());
  const payload = {
    documentName: DOCUMENT,
    document,
    instance: { debouncer: { debounce, isDebounced: () => false } },
  } as never;
  return {
    enqueue,
    debounce,
    document,
    change: (userId: string) =>
      extension.onChange?.({ ...connectionChange(userId), document } as never),
    load: () => extension.afterLoadDocument?.(payload),
    storeStarts: () => extension.onStoreDocument?.(payload),
    storeSucceeds: () => extension.afterStoreDocument?.(payload),
  };
}

describe("changeCallbackExtension", () => {
  it("reports what a store persisted; a change during the write goes in the next store's callback", async () => {
    const { enqueue, document, change, storeStarts, storeSucceeds } = setup();
    await change("user-a");
    await storeStarts();

    mention(document, "user-m");
    await change("user-b");
    await storeSucceeds();
    await storeStarts();
    await storeSucceeds();

    expect(enqueue).toHaveBeenCalledTimes(2);
    expect(enqueue.mock.calls[0]?.[0]).toMatchObject({
      editorUserIds: ["user-a"],
      mentions: [],
    });
    expect(enqueue.mock.calls[1]?.[0]).toMatchObject({
      editorUserIds: ["user-b"],
      mentions: [{ kind: DocSyncMentionKind.User, id: "user-m" }],
    });
  });

  it("carries a failed store's changes into the next successful store's callback", async () => {
    const { enqueue, change, storeStarts, storeSucceeds } = setup();
    await change("user-a");
    await storeStarts();

    await change("user-b");
    await storeStarts();
    await storeSucceeds();

    expect(enqueue).toHaveBeenCalledTimes(1);
    expect(enqueue.mock.calls[0]?.[0]).toMatchObject({
      editorUserIds: ["user-a", "user-b"],
    });
  });

  it("carries a store's changes into the next callback when its tombstone check fails", async () => {
    const isDeleted = vi
      .fn<() => Promise<boolean>>()
      .mockRejectedValueOnce(new Error("database unreachable"))
      .mockResolvedValue(false);
    const { enqueue, debounce, change, storeStarts, storeSucceeds } =
      setup(isDeleted);
    await change("user-a");
    await storeStarts();
    await expect(storeSucceeds()).rejects.toThrow("database unreachable");
    expect(debounce).toHaveBeenCalledTimes(1);

    await change("user-b");
    await storeStarts();
    await storeSucceeds();

    expect(enqueue).toHaveBeenCalledTimes(1);
    expect(enqueue.mock.calls[0]?.[0]).toMatchObject({
      editorUserIds: ["user-a", "user-b"],
    });
  });

  it("sends nothing for a store with no change since the last", async () => {
    const { enqueue, change, storeStarts, storeSucceeds } = setup();
    await change("user-a");
    await storeStarts();
    await storeSucceeds();

    await storeStarts();
    await storeSucceeds();

    expect(enqueue).toHaveBeenCalledTimes(1);
  });
});

it("sends attributed insertions only after the store, retaining the original actor across a failed store", async () => {
  const { enqueue, document, load, change, storeStarts, storeSucceeds } =
    setup();
  mention(document, "legacy");
  await load();
  mention(document, "recipient");
  await change("actor");
  await storeStarts();
  expect(enqueue).not.toHaveBeenCalled();
  await change("other-editor");
  await storeStarts();
  await storeSucceeds();
  expect(enqueue).toHaveBeenCalledOnce();
  expect(enqueue.mock.calls[0]?.[0]).toMatchObject({
    editorUserIds: ["actor", "other-editor"],
    mentions: [
      { kind: DocSyncMentionKind.User, id: "legacy" },
      { kind: DocSyncMentionKind.User, id: "recipient", actorIndex: 0 },
    ],
  });
  await change("other-editor");
  await storeStarts();
  await storeSucceeds();
  expect(
    enqueue.mock.calls[1]?.[0].mentions.every(
      (entry) => entry.actorIndex === undefined
    )
  ).toBe(true);
  document.destroy();
});

describe("changeCallbackExtension store outcomes", () => {
  it("enqueues nothing for a deleted document, and consumes its snapshot", async () => {
    const isDeleted = vi
      .fn<() => Promise<boolean>>()
      .mockResolvedValueOnce(true)
      .mockResolvedValue(false);
    const { enqueue, change, storeStarts, storeSucceeds } = setup(isDeleted);
    await change("user-a");
    await storeStarts();
    await storeSucceeds();

    await storeStarts();
    await storeSucceeds();

    expect(enqueue).not.toHaveBeenCalled();
  });

  it("rejects afterStoreDocument once with a snapshot failure and enqueues nothing, and an unload clears a pending failure", async () => {
    const enqueue = vi.fn<(callback: DocSyncChangeCallback) => void>();
    const extension = changeCallbackExtension({
      ledger: createChangeLedger(),
      queue: { enqueue },
      isDeleted: () => Promise.resolve(false),
    });
    const failure = new Error("fragment unreadable");
    const payload = {
      documentName: DOCUMENT,
      document: {
        getXmlFragment: () => {
          throw failure;
        },
      },
    } as never;

    await extension.onStoreDocument?.(payload);
    await expect(extension.afterStoreDocument?.(payload)).rejects.toBe(failure);
    await expect(
      extension.afterStoreDocument?.(payload)
    ).resolves.toBeUndefined();

    await extension.onStoreDocument?.(payload);
    await extension.afterUnloadDocument?.(payload);
    await expect(
      extension.afterStoreDocument?.(payload)
    ).resolves.toBeUndefined();
    expect(enqueue).not.toHaveBeenCalled();
  });

  it("merges a snapshot whose tombstone check failed under the newer store's, keeping each mention's actor", async () => {
    let failCheck: (error: Error) => void = () => undefined;
    const isDeleted = vi
      .fn<() => Promise<boolean>>()
      .mockImplementationOnce(
        () =>
          new Promise<boolean>((_resolve, reject) => {
            failCheck = reject;
          })
      )
      .mockResolvedValue(false);
    const { enqueue, document, load, change, storeStarts, storeSucceeds } =
      setup(isDeleted);
    await load();
    mention(document, "recipient-a");
    await change("actor-a");
    await storeStarts();
    const firstStore = storeSucceeds();
    const firstOutcome = expect(firstStore).rejects.toThrow("check failed");

    mention(document, "recipient-b");
    await change("actor-b");
    await storeStarts();
    failCheck(new Error("check failed"));
    await firstOutcome;
    await storeStarts();
    await storeSucceeds();

    expect(enqueue).toHaveBeenCalledTimes(1);
    expect(enqueue.mock.calls[0]?.[0]).toMatchObject({
      editorUserIds: ["actor-a", "actor-b"],
      mentions: [
        { kind: DocSyncMentionKind.User, id: "recipient-a", actorIndex: 0 },
        { kind: DocSyncMentionKind.User, id: "recipient-b", actorIndex: 1 },
      ],
    });
  });
});
