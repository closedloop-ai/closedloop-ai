import type { Hocuspocus } from "@hocuspocus/server";
import { log } from "@repo/observability/log";
import { SeedVersionMode } from "@repo/realtime-contract/doc-sync-internal";
import { afterEach, describe, expect, it, vi } from "vitest";
import { CommandName } from "../commands/command-timer";
import {
  CommandOutcome,
  createDocumentCommands,
  DOC_SYNC_VERSION_SEED_FAILED_EVENT,
} from "../commands/document-commands";
import {
  applyFirstOpenSeed,
  createNeverStoredTracker,
} from "../commands/first-open-seed";
import { DOCUMENT_NAME } from "../test-support/test-tokens";
import { memoryStorage } from "./support/memory-storage";

const MARKDOWN = "# Plan\n\nbody";
const CLOSED_BEFORE_SEED = "The direct connection closed before the seed ran";

afterEach(() => {
  vi.restoreAllMocks();
});

function hocuspocusWithClosedConnection() {
  const transact = vi.fn();
  const disconnect = vi.fn(() => Promise.resolve());
  const openDirectConnection = vi.fn(() =>
    Promise.resolve({ document: null, transact, disconnect })
  );
  const hocuspocus = {
    documents: new Map(),
    loadingDocuments: new Map(),
    unloadingDocuments: new Map(),
    openDirectConnection,
  } as unknown as Hocuspocus;
  return { hocuspocus, transact, disconnect };
}

describe("applyFirstOpenSeed", () => {
  it("throws, and disconnects, when the direct connection holds no document, without running the seed", async () => {
    const { hocuspocus, transact, disconnect } =
      hocuspocusWithClosedConnection();

    await expect(
      applyFirstOpenSeed(
        {
          hocuspocus,
          storage: memoryStorage().storage,
          neverStored: createNeverStoredTracker(),
        },
        DOCUMENT_NAME,
        { markdown: MARKDOWN, version: 1 }
      )
    ).rejects.toThrow(CLOSED_BEFORE_SEED);
    expect(transact).not.toHaveBeenCalled();
    expect(disconnect).toHaveBeenCalledTimes(1);
  });
});

describe("seedVersion", () => {
  it("answers seed_failed, logs the failure by error code, and disconnects, when the direct connection holds no document", async () => {
    const error = vi.spyOn(log, "error").mockImplementation(() => undefined);
    vi.spyOn(log, "info").mockImplementation(() => undefined);
    const { hocuspocus, transact, disconnect } =
      hocuspocusWithClosedConnection();
    const { commands } = createDocumentCommands({
      hocuspocus,
      storage: memoryStorage().storage,
      neverStored: createNeverStoredTracker(),
    });

    const result = await commands.seedVersion(DOCUMENT_NAME, {
      markdown: MARKDOWN,
      version: 2,
      mode: SeedVersionMode.Publish,
    });

    expect(result).toEqual({ kind: CommandOutcome.SeedFailed });
    expect(transact).not.toHaveBeenCalled();
    expect(disconnect).toHaveBeenCalledTimes(1);
    expect(error).toHaveBeenCalledWith("Doc sync version seed failed", {
      event: DOC_SYNC_VERSION_SEED_FAILED_EVENT,
      command: CommandName.SeedVersion,
      documentName: DOCUMENT_NAME,
      version: 2,
      code: "Error",
    });
  });
});
