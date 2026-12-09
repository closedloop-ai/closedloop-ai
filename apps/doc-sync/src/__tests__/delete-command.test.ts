import { Document, Hocuspocus } from "@hocuspocus/server";
import { log } from "@repo/observability/log";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  CommandOutcome,
  createDocumentCommands,
  DOC_SYNC_DELETE_UNLOAD_TIMEOUT_EVENT,
} from "../commands/document-commands";
import { createNeverStoredTracker } from "../commands/first-open-seed";
import { memoryStorage } from "./support/memory-storage";

const NAME = "doc-a";
const OTHER = "doc-b";
const STATE = new Uint8Array([1, 2, 3]);
const DEADLINE_MS = 50;

let error: ReturnType<typeof vi.spyOn>;

beforeEach(() => {
  vi.spyOn(log, "info").mockImplementation(() => undefined);
  error = vi.spyOn(log, "error").mockImplementation(() => undefined);
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

function setup(rows: Iterable<[string, Uint8Array]> = [[NAME, STATE]]) {
  const hocuspocus = new Hocuspocus();
  const { storage, rows: stored, deleted: tombstones } = memoryStorage(rows);
  const built = createDocumentCommands({
    hocuspocus,
    storage,
    neverStored: createNeverStoredTracker(),
    unloadDeadlineMs: DEADLINE_MS,
  });
  const closeConnections = vi
    .spyOn(hocuspocus, "closeConnections")
    .mockImplementation(() => undefined);
  return { hocuspocus, stored, tombstones, closeConnections, ...built };
}

describe("deleteDocument", () => {
  it("deletes a document nothing has loaded and reports it was not loaded", async () => {
    const { commands, stored, tombstones, closeConnections } = setup();

    const result = await commands.deleteDocument(NAME);

    expect(result).toEqual({
      kind: CommandOutcome.Done,
      deleted: true,
      wasLoaded: false,
    });
    expect(stored.has(NAME)).toBe(false);
    expect(tombstones.has(NAME)).toBe(true);
    expect(closeConnections).toHaveBeenCalledTimes(1);
  });

  it("reports deleted false for a document storage never held", async () => {
    const { commands } = setup([]);

    await expect(commands.deleteDocument(NAME)).resolves.toEqual({
      kind: CommandOutcome.Done,
      deleted: false,
      wasLoaded: false,
    });
  });

  it("waits out a failing load, closes connections again, and counts it as loaded", async () => {
    const { hocuspocus, commands, stored, closeConnections } = setup();
    let failLoad: (reason: Error) => void = () => undefined;
    const load = new Promise<Document>((_, reject) => {
      failLoad = reject;
    });
    hocuspocus.loadingDocuments.set(NAME, load);

    const pending = commands.deleteDocument(NAME);
    await Promise.resolve();
    await Promise.resolve();
    expect(closeConnections).toHaveBeenCalledTimes(1);
    expect(stored.has(NAME)).toBe(true);

    failLoad(new Error("load"));
    const result = await pending;

    expect(result).toEqual({
      kind: CommandOutcome.Done,
      deleted: true,
      wasLoaded: true,
    });
    expect(closeConnections).toHaveBeenCalledTimes(2);
    expect(closeConnections).toHaveBeenNthCalledWith(2, NAME);
    expect(stored.has(NAME)).toBe(false);
  });

  it("deletes a loaded document once documentUnloaded signals its unload", async () => {
    const { hocuspocus, commands, documentUnloaded, stored } = setup();
    const document = new Document(NAME);
    hocuspocus.documents.set(NAME, document);
    const unload = vi
      .spyOn(hocuspocus, "unloadDocument")
      .mockImplementation(() => {
        hocuspocus.documents.delete(NAME);
        documentUnloaded(NAME);
        return Promise.resolve();
      });
    const flush = vi.spyOn(hocuspocus.debouncer, "executeNow");

    const result = await commands.deleteDocument(NAME);

    expect(flush).toHaveBeenCalledWith(`onStoreDocument-${NAME}`);
    expect(unload).toHaveBeenCalledWith(document);
    expect(result).toEqual({
      kind: CommandOutcome.Done,
      deleted: true,
      wasLoaded: true,
    });
    expect(stored.has(NAME)).toBe(false);
    expect(error).not.toHaveBeenCalled();
  });

  it("one documentUnloaded releases every concurrent delete waiting on the name", async () => {
    const { hocuspocus, commands, documentUnloaded } = setup();
    hocuspocus.documents.set(NAME, new Document(NAME));
    let unloads = 0;
    vi.spyOn(hocuspocus, "unloadDocument").mockImplementation(() => {
      unloads += 1;
      if (unloads === 2) {
        documentUnloaded(NAME);
      }
      return Promise.resolve();
    });

    const results = await Promise.all([
      commands.deleteDocument(NAME),
      commands.deleteDocument(NAME),
    ]);

    expect(results).toEqual([
      { kind: CommandOutcome.Done, deleted: true, wasLoaded: true },
      { kind: CommandOutcome.Done, deleted: false, wasLoaded: true },
    ]);
    expect(error).not.toHaveBeenCalled();
  });

  it("answers unload_timeout, logs, and keeps the row and the tombstone when no unload arrives by the deadline", async () => {
    vi.useFakeTimers();
    const { hocuspocus, commands, stored, tombstones } = setup();
    hocuspocus.documents.set(NAME, new Document(NAME));
    vi.spyOn(hocuspocus, "unloadDocument").mockResolvedValue(undefined);

    const pending = commands.deleteDocument(NAME);
    await vi.advanceTimersByTimeAsync(DEADLINE_MS);

    await expect(pending).resolves.toEqual({
      kind: CommandOutcome.UnloadTimeout,
    });
    expect(stored.has(NAME)).toBe(true);
    expect(tombstones.has(NAME)).toBe(true);
    expect(error).toHaveBeenCalledWith(
      expect.any(String),
      expect.objectContaining({
        event: DOC_SYNC_DELETE_UNLOAD_TIMEOUT_EVENT,
        documentName: NAME,
        unloadDeadlineMs: DEADLINE_MS,
      })
    );
  });

  it("documentUnloaded for a name with no waiter is a no-op", () => {
    const { documentUnloaded } = setup();

    expect(() => documentUnloaded(OTHER)).not.toThrow();
  });
});
