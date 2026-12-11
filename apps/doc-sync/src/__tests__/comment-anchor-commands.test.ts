import { HocuspocusProvider } from "@hocuspocus/provider";
import { DOCUMENT_FRAGMENT_FIELD } from "@repo/document-schema/collaboration-field";
import { COMMENT_ANCHOR_CONTEXT_LENGTH } from "@repo/document-schema/comment-anchor-selector";
import {
  applyCommentMarkToRange,
  readCommentMarks,
  setCommentMarkOrphan,
} from "@repo/document-schema/yjs-comment-marks";
import { OIDC_CONFIG } from "@repo/http-service/test-support/oidc-fixture";
import {
  CommentAnchorPlaceMode,
  CommentAnchorPlacementState,
  type PlaceCommentAnchorsRequest,
} from "@repo/realtime-contract/doc-sync-internal";
import { afterEach, describe, expect, it } from "vitest";
import { applyUpdate, Doc } from "yjs";
import {
  CommandOutcome,
  type DocSyncCommands,
} from "../commands/document-commands";
import { DEFAULT_DOC_SYNC_SHUTDOWN_DEADLINE_MS } from "../env";
import { createDocSyncServer } from "../server";
import type { DocumentStorage } from "../storage/document-storage";
import { DOCUMENT_NAME, PUBLIC_KEYS } from "../test-support/test-tokens";
import { waitFor } from "./integration/test-schema";
import { appendParagraph, documentState } from "./support/documents";
import { memoryStorage } from "./support/memory-storage";

const QUOTE = "repeated phrase";
const BLOCKS = [
  `alpha ${QUOTE} one`,
  `beta ${QUOTE} two`,
  `gamma ${QUOTE} three`,
];
const TEXT = BLOCKS.join("\n");
const OCCURRENCES = BLOCKS.map(
  (block, index) =>
    BLOCKS.slice(0, index).reduce(
      (offset, prior) => offset + prior.length + 1,
      0
    ) + block.indexOf(QUOTE)
);

type Started = {
  port: number;
  commands: DocSyncCommands;
  storage: DocumentStorage;
  rows: Map<string, Uint8Array>;
  shutdown: () => Promise<void>;
};

let started: Started | undefined;
const providers: HocuspocusProvider[] = [];

afterEach(async () => {
  for (const provider of providers.splice(0)) {
    provider.configuration.websocketProvider.destroy();
    provider.destroy();
  }
  await started?.shutdown();
  started = undefined;
});

async function start(seed: [string, Uint8Array][] = []): Promise<Started> {
  const { storage, rows } = memoryStorage(seed);
  const { server, shutdown, commands } = createDocSyncServer(
    {
      port: 0,
      shutdownDeadlineMs: DEFAULT_DOC_SYNC_SHUTDOWN_DEADLINE_MS,
      tokenPublicKeys: PUBLIC_KEYS,
      allowedOrigins: [],
      internalOidc: OIDC_CONFIG,
    },
    storage,
    {
      onAuthenticate: () => Promise.resolve(),
      flushLogs: () => Promise.resolve(),
    }
  );
  await server.listen();
  started = {
    port: server.address.port,
    commands,
    storage,
    rows,
    shutdown,
  };
  return started;
}

function storedWithBlocks(): [string, Uint8Array][] {
  return [[DOCUMENT_NAME, documentState(...BLOCKS)]];
}

function selectorOf(index: number) {
  const start = OCCURRENCES[index] ?? -1;
  const end = start + QUOTE.length;
  return {
    quote: {
      exact: QUOTE,
      prefix: TEXT.slice(
        Math.max(0, start - COMMENT_ANCHOR_CONTEXT_LENGTH),
        start
      ),
      suffix: TEXT.slice(end, end + COMMENT_ANCHOR_CONTEXT_LENGTH),
    },
    position: { start, end },
  };
}

function place(
  commands: DocSyncCommands,
  mode: CommentAnchorPlaceMode,
  anchors: PlaceCommentAnchorsRequest["anchors"]
) {
  return commands.placeCommentAnchors(DOCUMENT_NAME, { mode, anchors });
}

function storedMarks(rows: Map<string, Uint8Array>): string[] {
  const doc = new Doc();
  const state = rows.get(DOCUMENT_NAME);
  if (state) {
    applyUpdate(doc, state);
  }
  return readCommentMarks(doc.getXmlFragment(DOCUMENT_FRAGMENT_FIELD)).map(
    ({ threadId, start, orphan }) => `${threadId}@${start}${orphan ? "!" : ""}`
  );
}

describe("placeCommentAnchors", () => {
  it("lands repeated quotes ANCHORED, MOVED and ORPHANED, and stores the marks it placed", async () => {
    const { commands, rows } = await start(storedWithBlocks());
    const second = selectorOf(1);
    const third = selectorOf(2);

    const result = await place(commands, CommentAnchorPlaceMode.Full, [
      { threadId: "th_exact", ...second },
      {
        threadId: "th_moved",
        quote: third.quote,
        position: {
          start: third.position.start - 3,
          end: third.position.end - 3,
        },
      },
      {
        threadId: "th_gone",
        quote: { exact: "not in the document", prefix: "", suffix: "" },
      },
    ]);

    expect(result).toEqual({
      kind: CommandOutcome.Done,
      results: [
        {
          threadId: "th_exact",
          state: CommentAnchorPlacementState.Anchored,
          ...second,
        },
        {
          threadId: "th_moved",
          state: CommentAnchorPlacementState.Moved,
          ...third,
        },
        { threadId: "th_gone", state: CommentAnchorPlacementState.Orphaned },
      ],
    });
    expect(storedMarks(rows)).toEqual([
      `th_exact@${second.position.start}`,
      `th_moved@${third.position.start}`,
    ]);
  });

  it("keeps a live mark in missing mode and reports it ANCHORED where it is", async () => {
    const { commands, rows } = await start(storedWithBlocks());
    await place(commands, CommentAnchorPlaceMode.Full, [
      { threadId: "th_1", ...selectorOf(1) },
    ]);

    const result = await place(commands, CommentAnchorPlaceMode.Missing, [
      { threadId: "th_1", ...selectorOf(0) },
    ]);

    expect(result).toEqual({
      kind: CommandOutcome.Done,
      results: [
        {
          threadId: "th_1",
          state: CommentAnchorPlacementState.Anchored,
          ...selectorOf(1),
        },
      ],
    });
    expect(storedMarks(rows)).toEqual([`th_1@${OCCURRENCES[1]}`]);
  });

  it("moves a live mark in full mode to the selector it is given", async () => {
    const { commands, rows } = await start(storedWithBlocks());
    await place(commands, CommentAnchorPlaceMode.Full, [
      { threadId: "th_1", ...selectorOf(1) },
    ]);

    await place(commands, CommentAnchorPlaceMode.Full, [
      { threadId: "th_1", ...selectorOf(0) },
    ]);

    expect(storedMarks(rows)).toEqual([`th_1@${OCCURRENCES[0]}`]);
  });

  it("places an orphaned-only thread in missing mode, replacing its orphaned mark", async () => {
    const { commands, rows } = await start(storedWithBlocks());
    await place(commands, CommentAnchorPlaceMode.Full, [
      { threadId: "th_1", ...selectorOf(0) },
    ]);
    await orphanStoredMark(commands, "th_1");
    expect(storedMarks(rows)).toEqual([`th_1@${OCCURRENCES[0]}!`]);

    const result = await place(commands, CommentAnchorPlaceMode.Missing, [
      { threadId: "th_1", ...selectorOf(2) },
    ]);

    expect(result).toMatchObject({
      results: [
        { threadId: "th_1", state: CommentAnchorPlacementState.Anchored },
      ],
    });
    expect(storedMarks(rows)).toEqual([`th_1@${OCCURRENCES[2]}`]);
  });

  it.each([
    ["is not in the document", "not in the document"],
    ["covers only a block separator", "\n"],
  ])(
    "leaves an unplaceable thread's orphaned mark as it is, adding none, when its quote %s",
    async (_case, exact) => {
      const { commands, rows } = await start(storedWithBlocks());
      await place(commands, CommentAnchorPlaceMode.Full, [
        { threadId: "th_1", ...selectorOf(0) },
      ]);
      await orphanStoredMark(commands, "th_1");

      const result = await place(commands, CommentAnchorPlaceMode.Missing, [
        { threadId: "th_1", quote: { exact, prefix: "", suffix: "" } },
      ]);

      expect(result).toMatchObject({
        results: [
          { threadId: "th_1", state: CommentAnchorPlacementState.Orphaned },
        ],
      });
      expect(storedMarks(rows)).toEqual([`th_1@${OCCURRENCES[0]}!`]);
    }
  );

  it("answers every anchor ORPHANED on a never-stored document, storing nothing", async () => {
    const { commands, storage } = await start();

    const result = await place(commands, CommentAnchorPlaceMode.Missing, [
      { threadId: "th_1", ...selectorOf(0) },
    ]);

    expect(result).toEqual({
      kind: CommandOutcome.Done,
      results: [
        { threadId: "th_1", state: CommentAnchorPlacementState.Orphaned },
      ],
    });
    expect(storage.store).not.toHaveBeenCalled();
  });
});

describe("readCommentAnchors", () => {
  it("reads each mark of a stored document with its selector and orphan flag", async () => {
    const { commands } = await start(storedWithBlocks());
    await place(commands, CommentAnchorPlaceMode.Full, [
      { threadId: "th_live", ...selectorOf(2) },
      { threadId: "th_orphan", ...selectorOf(0) },
    ]);
    await orphanStoredMark(commands, "th_orphan");

    await expect(commands.readCommentAnchors(DOCUMENT_NAME)).resolves.toEqual({
      kind: CommandOutcome.Done,
      marks: [
        { threadId: "th_orphan", ...selectorOf(0), orphan: true },
        { threadId: "th_live", ...selectorOf(2), orphan: false },
      ],
    });
  });

  it("reads a loaded document's unsaved marks without storing it", async () => {
    const { port, commands, storage } = await start(storedWithBlocks());
    const provider = new HocuspocusProvider({
      url: `ws://127.0.0.1:${port}`,
      name: DOCUMENT_NAME,
      token: "any-token",
    });
    providers.push(provider);
    await waitFor(() => provider.isSynced, "the provider's first sync");
    applyCommentMarkToRange(
      provider.document.getXmlFragment(DOCUMENT_FRAGMENT_FIELD),
      selectorOf(1).position,
      "th_editor"
    );
    await waitFor(
      () => !provider.hasUnsyncedChanges,
      "the server to acknowledge the mark"
    );

    const result = await commands.readCommentAnchors(DOCUMENT_NAME);

    expect(result).toEqual({
      kind: CommandOutcome.Done,
      marks: [{ threadId: "th_editor", ...selectorOf(1), orphan: false }],
    });
    expect(storage.store).not.toHaveBeenCalled();
  });

  it("answers no marks for a never-stored document", async () => {
    const { commands } = await start();

    await expect(commands.readCommentAnchors(DOCUMENT_NAME)).resolves.toEqual({
      kind: CommandOutcome.Done,
      marks: [],
    });
  });
});

describe("renameCommentAnchors and removeCommentAnchors", () => {
  it("swaps two threads' marks, keeping each mark's orphan flag", async () => {
    const { commands, rows } = await start(storedWithBlocks());
    await place(commands, CommentAnchorPlaceMode.Full, [
      { threadId: "th_a", ...selectorOf(0) },
      { threadId: "th_b", ...selectorOf(1) },
    ]);
    await orphanStoredMark(commands, "th_b");

    const result = await commands.renameCommentAnchors(DOCUMENT_NAME, {
      mapping: [
        { from: "th_a", to: "th_b" },
        { from: "th_b", to: "th_a" },
        { from: "th_none", to: "th_c" },
      ],
    });

    expect(result).toEqual({
      kind: CommandOutcome.Done,
      renamed: ["th_a", "th_b"],
    });
    expect(storedMarks(rows)).toEqual([
      `th_b@${OCCURRENCES[0]}`,
      `th_a@${OCCURRENCES[1]}!`,
    ]);
  });

  it("removes only the listed threads' marks and answers the ids that had one", async () => {
    const { commands, rows } = await start(storedWithBlocks());
    await place(commands, CommentAnchorPlaceMode.Full, [
      { threadId: "th_a", ...selectorOf(0) },
      { threadId: "th_b", ...selectorOf(1) },
    ]);

    const result = await commands.removeCommentAnchors(DOCUMENT_NAME, {
      threadIds: ["th_none", "th_a"],
    });

    expect(result).toEqual({ kind: CommandOutcome.Done, removed: ["th_a"] });
    expect(storedMarks(rows)).toEqual([`th_b@${OCCURRENCES[1]}`]);
  });

  it("removes an editor's mark from a loaded, never-stored document and stores it", async () => {
    const { port, commands, rows } = await start();
    const provider = new HocuspocusProvider({
      url: `ws://127.0.0.1:${port}`,
      name: DOCUMENT_NAME,
      token: "any-token",
    });
    providers.push(provider);
    await waitFor(() => provider.isSynced, "the provider's first sync");
    appendParagraph(provider.document, BLOCKS[0] ?? "");
    applyCommentMarkToRange(
      provider.document.getXmlFragment(DOCUMENT_FRAGMENT_FIELD),
      selectorOf(0).position,
      "th_a"
    );
    await waitFor(
      () => !provider.hasUnsyncedChanges,
      "the server to acknowledge the mark"
    );

    const result = await commands.removeCommentAnchors(DOCUMENT_NAME, {
      threadIds: ["th_a"],
    });

    expect(result).toEqual({ kind: CommandOutcome.Done, removed: ["th_a"] });
    expect(rows.has(DOCUMENT_NAME)).toBe(true);
    expect(storedMarks(rows)).toEqual([]);
  });

  it.each([
    [
      "rename",
      (commands: DocSyncCommands) =>
        commands.renameCommentAnchors(DOCUMENT_NAME, {
          mapping: [{ from: "th_a", to: "th_b" }],
        }),
      { renamed: [] },
    ],
    [
      "remove",
      (commands: DocSyncCommands) =>
        commands.removeCommentAnchors(DOCUMENT_NAME, { threadIds: ["th_a"] }),
      { removed: [] },
    ],
  ])(
    "answers %s on a never-stored document with nothing, storing nothing",
    async (_command, run, expected) => {
      const { commands, storage } = await start();

      await expect(run(commands)).resolves.toEqual({
        kind: CommandOutcome.Done,
        ...expected,
      });
      expect(storage.store).not.toHaveBeenCalled();
    }
  );
});

async function orphanStoredMark(
  commands: DocSyncCommands,
  threadId: string
): Promise<void> {
  if (!started) {
    throw new Error("no server");
  }
  const { port, rows } = started;
  const provider = new HocuspocusProvider({
    url: `ws://127.0.0.1:${port}`,
    name: DOCUMENT_NAME,
    token: "any-token",
  });
  providers.push(provider);
  await waitFor(() => provider.isSynced, "the provider's first sync");
  setCommentMarkOrphan(
    provider.document.getXmlFragment(DOCUMENT_FRAGMENT_FIELD),
    threadId
  );
  await waitFor(
    () => !provider.hasUnsyncedChanges,
    "the server to acknowledge the orphan flag"
  );
  await commands.removeCommentAnchors(DOCUMENT_NAME, {
    threadIds: ["th_flush"],
  });
  await waitFor(
    () =>
      storedMarks(rows).some(
        (mark) => mark.startsWith(`${threadId}@`) && mark.endsWith("!")
      ),
    "the orphan flag to be stored"
  );
}
