import type { Document, Hocuspocus } from "@hocuspocus/server";
import { DOCUMENT_FRAGMENT_FIELD } from "@repo/document-schema/collaboration-field";
import { fragmentPlainText } from "@repo/document-schema/comment-anchor";
import { markdownToDocument } from "@repo/document-schema/markdown";
import { log } from "@repo/observability/log";
import {
  DocSyncChangeSource,
  type SeedIfNeverStoredRequest,
  type SeedVersionRequest,
} from "@repo/realtime-contract/doc-sync-internal";
import type { DocumentStorage } from "../storage/document-storage";
import { errorCode } from "../storage/error-code";
import { CommandName, commandTimer } from "./command-timer";
import {
  type CommentAnchorCommands,
  createCommentAnchorCommands,
} from "./comment-anchor-commands";
import { storedPlainText, withDirectConnection } from "./direct-connection";
import {
  applyFirstOpenSeed,
  type FirstOpenSeedProbeResult,
  firstOpenSeedState,
  type NeverStoredTracker,
  type SeedIfNeverStoredResult,
} from "./first-open-seed";
import { raceDeadline, unloadWaiter } from "./unload-waiter";
import { applyVersionSeed, measuredSeed } from "./version-seed";

export const DOC_SYNC_DELETE_UNLOAD_TIMEOUT_EVENT =
  "doc_sync.delete_unload_timeout";
export const DOC_SYNC_VERSION_SEED_FAILED_EVENT =
  "doc_sync.version_seed_failed";

export const DELETE_UNLOAD_DEADLINE_MS = 5000;

export const CommandOutcome = {
  Done: "done",
  Deleted: "deleted",
  NotFound: "not_found",
  UnloadTimeout: "unload_timeout",
  Seeded: "seeded",
  SeedFailed: "seed_failed",
} as const;

export type DocumentDeleted = { kind: typeof CommandOutcome.Deleted };

export type ClearResult =
  | { kind: typeof CommandOutcome.Done; cleared: boolean }
  | DocumentDeleted;

export type ReadTextResult =
  | { kind: typeof CommandOutcome.Done; text: string }
  | { kind: typeof CommandOutcome.NotFound }
  | DocumentDeleted;

export type DeleteResult =
  | { kind: typeof CommandOutcome.Done; deleted: boolean; wasLoaded: boolean }
  | { kind: typeof CommandOutcome.UnloadTimeout };

export type SeedVersionResult =
  | {
      kind: typeof CommandOutcome.Seeded;
      applied: boolean;
      stale: boolean;
      updateBytes: number;
    }
  | { kind: typeof CommandOutcome.SeedFailed }
  | DocumentDeleted;

export type DocSyncCommands = {
  seedVersion: (
    documentName: string,
    request: SeedVersionRequest
  ) => Promise<SeedVersionResult>;
  probeFirstOpenSeed: (
    documentName: string
  ) => Promise<FirstOpenSeedProbeResult>;
  seedIfNeverStored: (
    documentName: string,
    request: SeedIfNeverStoredRequest
  ) => Promise<SeedIfNeverStoredResult>;
  clear: (documentName: string) => Promise<ClearResult>;
  readText: (documentName: string) => Promise<ReadTextResult>;
  deleteDocument: (documentName: string) => Promise<DeleteResult>;
} & CommentAnchorCommands;

export type DocumentCommands = {
  commands: DocSyncCommands;
  documentUnloaded: (documentName: string) => void;
};

export type DocumentCommandDeps = {
  hocuspocus: Pick<
    Hocuspocus,
    | "documents"
    | "loadingDocuments"
    | "unloadingDocuments"
    | "closeConnections"
    | "unloadDocument"
    | "openDirectConnection"
    | "debouncer"
  >;
  storage: DocumentStorage;
  neverStored: Pick<NeverStoredTracker, "has">;
  unloadDeadlineMs?: number;
  now?: () => number;
};

export function createDocumentCommands({
  hocuspocus,
  storage,
  neverStored,
  unloadDeadlineMs = DELETE_UNLOAD_DEADLINE_MS,
  now = Date.now,
}: DocumentCommandDeps): DocumentCommands {
  const unloadWaiters = new Map<string, Set<() => void>>();
  const timed = commandTimer(now);
  const firstOpenSeed = { hocuspocus, storage, neverStored };

  const unlessDeleted =
    <T>(documentName: string, work: () => Promise<T>) =>
    async (): Promise<T | DocumentDeleted> => {
      if (await storage.isDeleted(documentName)) {
        return DELETED;
      }
      const result = await work();
      return (await storage.isDeleted(documentName)) ? DELETED : result;
    };

  const hasState = async (documentName: string) =>
    hocuspocus.documents.has(documentName) ||
    hocuspocus.loadingDocuments.has(documentName) ||
    (await storage.exists(documentName));

  const waitForUnload = (
    documentName: string,
    document: Document
  ): Promise<boolean> => {
    const { promise, cancel } = unloadWaiter(unloadWaiters, documentName);
    const storeId = `onStoreDocument-${documentName}`;
    Promise.resolve(hocuspocus.debouncer.executeNow(storeId)).catch(
      () => undefined
    );
    hocuspocus.unloadDocument(document).catch(() => undefined);
    return raceDeadline(promise, unloadDeadlineMs, cancel);
  };

  const commands: DocSyncCommands = {
    seedVersion: (documentName, request) =>
      timed(
        CommandName.SeedVersion,
        documentName,
        unlessDeleted(documentName, () =>
          seedVersion(hocuspocus, documentName, request)
        ),
        (result) => seedLogFields(result, request.version)
      ),

    probeFirstOpenSeed: (documentName) =>
      timed(
        CommandName.FirstOpenSeed,
        documentName,
        unlessDeleted(documentName, async () => ({
          kind: CommandOutcome.Done,
          state: await firstOpenSeedState(firstOpenSeed, documentName),
        })),
        (result): Record<string, string> =>
          result.kind === CommandOutcome.Done ? { state: result.state } : {}
      ),

    seedIfNeverStored: (documentName, request) =>
      timed(
        CommandName.SeedIfNeverStored,
        documentName,
        unlessDeleted(documentName, () =>
          applyFirstOpenSeed(firstOpenSeed, documentName, request).then(
            (seeded): SeedIfNeverStoredResult => ({
              kind: CommandOutcome.Done,
              ...seeded,
            }),
            (error: unknown) =>
              seedFailed(
                CommandName.SeedIfNeverStored,
                documentName,
                request.version,
                error
              )
          )
        ),
        (result) => firstOpenSeedLogFields(result, request.version)
      ),

    clear: (documentName) =>
      timed(
        CommandName.Clear,
        documentName,
        unlessDeleted(documentName, async (): Promise<ClearResult> => {
          if (!(await hasState(documentName))) {
            return { kind: CommandOutcome.Done, cleared: false };
          }
          await withDirectConnection(
            hocuspocus,
            documentName,
            DocSyncChangeSource.Clear,
            (document) => {
              const fragment = document.getXmlFragment(DOCUMENT_FRAGMENT_FIELD);
              fragment.delete(0, fragment.length);
            }
          );
          return { kind: CommandOutcome.Done, cleared: true };
        })
      ),

    ...createCommentAnchorCommands({
      hocuspocus,
      storage,
      run: (command, documentName, work) =>
        timed(
          command,
          documentName,
          unlessDeleted(documentName, async () => ({
            kind: CommandOutcome.Done,
            ...(await work()),
          }))
        ),
    }),

    readText: (documentName) =>
      timed(
        CommandName.Text,
        documentName,
        unlessDeleted(documentName, async (): Promise<ReadTextResult> => {
          const loaded = hocuspocus.documents.get(documentName);
          if (loaded) {
            return {
              kind: CommandOutcome.Done,
              text: fragmentPlainText(
                loaded.getXmlFragment(DOCUMENT_FRAGMENT_FIELD)
              ),
            };
          }
          const stored = await storage.fetch(documentName);
          if (stored === null) {
            return { kind: CommandOutcome.NotFound };
          }
          return { kind: CommandOutcome.Done, text: storedPlainText(stored) };
        })
      ),

    deleteDocument: (documentName) =>
      timed(
        CommandName.Delete,
        documentName,
        async (): Promise<DeleteResult> => {
          await storage.markDeleted(documentName);
          hocuspocus.closeConnections(documentName);
          const loading = hocuspocus.loadingDocuments.get(documentName);
          if (loading) {
            await loading.catch(() => undefined);
            hocuspocus.closeConnections(documentName);
          }
          const document = hocuspocus.documents.get(documentName);
          const wasLoaded = loading !== undefined || document !== undefined;
          if (document && !(await waitForUnload(documentName, document))) {
            log.error("Doc sync delete timed out waiting for unload", {
              event: DOC_SYNC_DELETE_UNLOAD_TIMEOUT_EVENT,
              documentName,
              unloadDeadlineMs,
            });
            return { kind: CommandOutcome.UnloadTimeout };
          }
          await hocuspocus.unloadingDocuments.get(documentName);
          const deleted = await storage.delete(documentName);
          return { kind: CommandOutcome.Done, deleted, wasLoaded };
        }
      ),
  };

  return {
    commands,
    documentUnloaded: (documentName) => {
      const waiters = unloadWaiters.get(documentName);
      unloadWaiters.delete(documentName);
      for (const resolve of waiters ?? []) {
        resolve();
      }
    },
  };
}

const DELETED: DocumentDeleted = { kind: CommandOutcome.Deleted };

async function seedVersion(
  hocuspocus: DocumentCommandDeps["hocuspocus"],
  documentName: string,
  { markdown, version, mode }: SeedVersionRequest
): Promise<SeedVersionResult> {
  try {
    const content = markdownToDocument(markdown);
    const connection = await hocuspocus.openDirectConnection(documentName, {
      source: DocSyncChangeSource.SeedVersion,
      version,
    });
    try {
      const { document } = connection;
      if (!document) {
        throw new Error("The direct connection closed before the seed ran");
      }
      const { applied, updateBytes } = await measuredSeed(
        document,
        (edit) => connection.transact(edit),
        (live) => applyVersionSeed(live, content, version, mode).applied
      );
      return {
        kind: CommandOutcome.Seeded,
        applied,
        stale: !applied,
        updateBytes,
      };
    } finally {
      await connection.disconnect();
    }
  } catch (error) {
    return seedFailed(CommandName.SeedVersion, documentName, version, error);
  }
}

function seedFailed(
  command: CommandName,
  documentName: string,
  version: number,
  error: unknown
): { kind: typeof CommandOutcome.SeedFailed } {
  log.error("Doc sync version seed failed", {
    event: DOC_SYNC_VERSION_SEED_FAILED_EVENT,
    command,
    documentName,
    version,
    code: errorCode(error),
  });
  return { kind: CommandOutcome.SeedFailed };
}

const SeedLogOutcome = {
  Applied: "applied",
  Stale: "stale",
  Skipped: "skipped",
} as const;

function seedLogFields(
  result: SeedVersionResult,
  version: number
): Record<string, string | number> {
  if (result.kind !== CommandOutcome.Seeded) {
    return { version };
  }
  return {
    outcome: result.applied ? SeedLogOutcome.Applied : SeedLogOutcome.Stale,
    version,
    updateBytes: result.updateBytes,
  };
}

function firstOpenSeedLogFields(
  result: SeedIfNeverStoredResult,
  version: number
): Record<string, string | number> {
  if (result.kind !== CommandOutcome.Done) {
    return { version };
  }
  return {
    outcome: result.applied ? SeedLogOutcome.Applied : SeedLogOutcome.Skipped,
    version,
    updateBytes: result.updateBytes,
  };
}
