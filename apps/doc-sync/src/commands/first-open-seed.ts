import type { Document, Hocuspocus } from "@hocuspocus/server";
import { markdownToDocument } from "@repo/document-schema/markdown";
import {
  DocSyncChangeSource,
  FirstOpenSeedState,
  type SeedIfNeverStoredRequest,
  SeedVersionMode,
} from "@repo/realtime-contract/doc-sync-internal";
import type { DocumentStorage } from "../storage/document-storage";
import type { CommandOutcome, DocumentDeleted } from "./document-commands";
import {
  applyVersionSeed,
  isFirstOpenSeedable,
  type MeasuredSeed,
  measuredSeed,
} from "./version-seed";

export type NeverStoredTracker = {
  markLoadedFromNull: (documentName: string) => void;
  watch: (document: Document) => void;
  forget: (documentName: string) => void;
  has: (documentName: string) => boolean;
  readonly size: number;
};

export function createNeverStoredTracker(): NeverStoredTracker {
  const names = new Set<string>();
  return {
    markLoadedFromNull: (documentName) => {
      names.add(documentName);
    },
    watch: (document) => {
      if (names.has(document.name)) {
        document.once("update", () => {
          names.delete(document.name);
        });
      }
    },
    forget: (documentName) => {
      names.delete(documentName);
    },
    has: (documentName) => names.has(documentName),
    get size() {
      return names.size;
    },
  };
}

export type FirstOpenSeedDeps = {
  hocuspocus: Pick<
    Hocuspocus,
    | "documents"
    | "loadingDocuments"
    | "unloadingDocuments"
    | "openDirectConnection"
  >;
  storage: Pick<DocumentStorage, "exists">;
  neverStored: Pick<NeverStoredTracker, "has">;
};

export type FirstOpenSeedProbeResult =
  | { kind: typeof CommandOutcome.Done; state: FirstOpenSeedState }
  | DocumentDeleted;

export type FirstOpenSeedApplied = MeasuredSeed;

export type SeedIfNeverStoredResult =
  | ({ kind: typeof CommandOutcome.Done } & FirstOpenSeedApplied)
  | { kind: typeof CommandOutcome.SeedFailed }
  | DocumentDeleted;

export async function firstOpenSeedState(
  { hocuspocus, storage, neverStored }: FirstOpenSeedDeps,
  documentName: string
): Promise<FirstOpenSeedState> {
  if (await storage.exists(documentName)) {
    return FirstOpenSeedState.Stored;
  }
  const loaded = await settledDocument(hocuspocus, documentName);
  if (loaded === undefined) {
    return FirstOpenSeedState.NeedsSeed;
  }
  return isFirstOpenSeedable(loaded, neverStored)
    ? FirstOpenSeedState.NeedsSeed
    : FirstOpenSeedState.InMemoryNotSeedable;
}

export async function applyFirstOpenSeed(
  { hocuspocus, storage, neverStored }: FirstOpenSeedDeps,
  documentName: string,
  { markdown, version }: SeedIfNeverStoredRequest
): Promise<FirstOpenSeedApplied> {
  if (await storage.exists(documentName)) {
    return { applied: false, updateBytes: 0 };
  }
  const content = markdownToDocument(markdown);
  const seed = (live: Document) =>
    isFirstOpenSeedable(live, neverStored) &&
    applyVersionSeed(live, content, version, SeedVersionMode.Publish).applied;
  const context = { source: DocSyncChangeSource.SeedVersion, version };
  const loaded = await settledDocument(hocuspocus, documentName);
  if (loaded) {
    return measuredSeed(
      loaded,
      (edit) => loaded.transact(edit, { source: "local", context }),
      seed
    );
  }
  const connection = await hocuspocus.openDirectConnection(
    documentName,
    context
  );
  try {
    const { document } = connection;
    if (!document) {
      throw new Error("The direct connection closed before the seed ran");
    }
    return await measuredSeed(
      document,
      (edit) => connection.transact(edit),
      seed
    );
  } finally {
    await connection.disconnect();
  }
}

export async function settledDocument(
  hocuspocus: FirstOpenSeedDeps["hocuspocus"],
  documentName: string
): Promise<Document | undefined> {
  await hocuspocus.loadingDocuments.get(documentName)?.catch(() => undefined);
  await hocuspocus.unloadingDocuments.get(documentName);
  return hocuspocus.documents.get(documentName);
}
