import type { Hocuspocus } from "@hocuspocus/server";
import { DOCUMENT_FRAGMENT_FIELD } from "@repo/document-schema/collaboration-field";
import { fragmentPlainText } from "@repo/document-schema/comment-anchor";
import {
  resolveTextSelector,
  textSelectorAt,
} from "@repo/document-schema/comment-anchor-selector";
import {
  applyCommentMarkToRange,
  type FlatTextRange,
  isMarkableCommentRange,
  readCommentMarks,
  removeCommentMarks,
  renameCommentMarks,
} from "@repo/document-schema/yjs-comment-marks";
import {
  CommentAnchorPlaceMode,
  CommentAnchorPlacementState,
  DocSyncChangeSource,
  type PlaceCommentAnchorsRequest,
  type PlaceCommentAnchorsResponse,
  type ReadCommentAnchorsResponse,
  type RemoveCommentAnchorsRequest,
  type RemoveCommentAnchorsResponse,
  type RenameCommentAnchorsRequest,
  type RenameCommentAnchorsResponse,
} from "@repo/realtime-contract/doc-sync-internal";
import { applyUpdate, Doc, encodeStateAsUpdate, type XmlFragment } from "yjs";
import type { DocumentStorage } from "../storage/document-storage";
import { CommandName } from "./command-timer";
import { withDirectConnection } from "./direct-connection";
import type { CommandOutcome, DocumentDeleted } from "./document-commands";
import { settledDocument } from "./first-open-seed";

type Done<T> = { kind: typeof CommandOutcome.Done } & T;

export type ReadCommentAnchorsResult =
  | Done<ReadCommentAnchorsResponse>
  | DocumentDeleted;
export type PlaceCommentAnchorsResult =
  | Done<PlaceCommentAnchorsResponse>
  | DocumentDeleted;
export type RenameCommentAnchorsResult =
  | Done<RenameCommentAnchorsResponse>
  | DocumentDeleted;
export type RemoveCommentAnchorsResult =
  | Done<RemoveCommentAnchorsResponse>
  | DocumentDeleted;

export type CommentAnchorCommands = {
  readCommentAnchors: (
    documentName: string
  ) => Promise<ReadCommentAnchorsResult>;
  placeCommentAnchors: (
    documentName: string,
    request: PlaceCommentAnchorsRequest
  ) => Promise<PlaceCommentAnchorsResult>;
  renameCommentAnchors: (
    documentName: string,
    request: RenameCommentAnchorsRequest
  ) => Promise<RenameCommentAnchorsResult>;
  removeCommentAnchors: (
    documentName: string,
    request: RemoveCommentAnchorsRequest
  ) => Promise<RemoveCommentAnchorsResult>;
};

export type CommentAnchorCommandDeps = {
  hocuspocus: Pick<
    Hocuspocus,
    | "documents"
    | "loadingDocuments"
    | "unloadingDocuments"
    | "openDirectConnection"
  >;
  storage: Pick<DocumentStorage, "exists" | "fetch">;
  run: <T extends object>(
    command: CommandName,
    documentName: string,
    work: () => Promise<T>
  ) => Promise<Done<T> | DocumentDeleted>;
};

export function createCommentAnchorCommands({
  hocuspocus,
  storage,
  run,
}: CommentAnchorCommandDeps): CommentAnchorCommands {
  const edit =
    <T>(documentName: string, empty: T, work: (fragment: XmlFragment) => T) =>
    async (): Promise<T> => {
      const write = () =>
        withDirectConnection(
          hocuspocus,
          documentName,
          DocSyncChangeSource.CommentAnchor,
          (document) => work(document.getXmlFragment(DOCUMENT_FRAGMENT_FIELD))
        );
      if (await storage.exists(documentName)) {
        return write();
      }
      const loaded = await settledDocument(hocuspocus, documentName);
      if (loaded === undefined) {
        return empty;
      }
      const trial = editCopy(loaded, work);
      return trial.changed ? write() : trial.value;
    };

  const readMarks = async (
    documentName: string
  ): Promise<ReadCommentAnchorsResponse> => {
    const loaded = hocuspocus.documents.get(documentName);
    if (loaded) {
      return {
        marks: markSelectors(loaded.getXmlFragment(DOCUMENT_FRAGMENT_FIELD)),
      };
    }
    const stored = await storage.fetch(documentName);
    if (stored === null) {
      return { marks: [] };
    }
    const doc = new Doc({ gc: true });
    try {
      applyUpdate(doc, stored);
      return {
        marks: markSelectors(doc.getXmlFragment(DOCUMENT_FRAGMENT_FIELD)),
      };
    } finally {
      doc.destroy();
    }
  };

  return {
    readCommentAnchors: (documentName) =>
      run(CommandName.CommentAnchors, documentName, () =>
        readMarks(documentName)
      ),

    placeCommentAnchors: (documentName, request) =>
      run(
        CommandName.CommentAnchorsPlace,
        documentName,
        edit(
          documentName,
          {
            results: request.anchors.map(({ threadId }) => ({
              threadId,
              state: CommentAnchorPlacementState.Orphaned,
            })),
          },
          (fragment) => ({ results: placeAnchors(fragment, request) })
        )
      ),

    renameCommentAnchors: (documentName, { mapping }) =>
      run(
        CommandName.CommentAnchorsRename,
        documentName,
        edit(documentName, { renamed: [] }, (fragment) => ({
          renamed: renameCommentMarks(
            fragment,
            new Map(mapping.map(({ from, to }) => [from, to]))
          ),
        }))
      ),

    removeCommentAnchors: (documentName, { threadIds }) =>
      run(
        CommandName.CommentAnchorsRemove,
        documentName,
        edit(documentName, { removed: [] }, (fragment) => ({
          removed: removeCommentMarks(fragment, threadIds),
        }))
      ),
  };
}

type PlacementResult = PlaceCommentAnchorsResponse["results"][number];

function markSelectors(
  fragment: XmlFragment
): ReadCommentAnchorsResponse["marks"] {
  const text = fragmentPlainText(fragment);
  return readCommentMarks(fragment).map(({ threadId, orphan, ...range }) => ({
    threadId,
    ...textSelectorAt(text, range),
    orphan,
  }));
}

function placeAnchors(
  fragment: XmlFragment,
  { mode, anchors }: PlaceCommentAnchorsRequest
): PlacementResult[] {
  if (mode === CommentAnchorPlaceMode.Full) {
    removeCommentMarks(
      fragment,
      anchors.map(({ threadId }) => threadId)
    );
  }
  const text = fragmentPlainText(fragment);
  const liveRanges = new Map<string, FlatTextRange>();
  for (const { threadId, orphan, start, end } of readCommentMarks(fragment)) {
    if (!(orphan || liveRanges.has(threadId))) {
      liveRanges.set(threadId, { start, end });
    }
  }
  return anchors.map((anchor): PlacementResult => {
    const { threadId } = anchor;
    const live = liveRanges.get(threadId);
    if (live !== undefined) {
      return {
        threadId,
        state: CommentAnchorPlacementState.Anchored,
        ...textSelectorAt(text, live),
      };
    }
    const resolved = resolveTextSelector({ text }, anchor);
    if (resolved !== null && markRange(fragment, resolved, threadId)) {
      return {
        threadId,
        state: resolved.state,
        ...textSelectorAt(text, resolved),
      };
    }
    return { threadId, state: CommentAnchorPlacementState.Orphaned };
  });
}

function markRange(
  fragment: XmlFragment,
  range: FlatTextRange,
  threadId: string
): boolean {
  if (!isMarkableCommentRange(fragment, range)) {
    return false;
  }
  removeCommentMarks(fragment, [threadId]);
  applyCommentMarkToRange(fragment, range, threadId);
  return true;
}

function editCopy<T>(
  document: Doc,
  work: (fragment: XmlFragment) => T
): { value: T; changed: boolean } {
  const copy = new Doc({ gc: true });
  try {
    applyUpdate(copy, encodeStateAsUpdate(document));
    const writes = { changed: false };
    copy.on("update", () => {
      writes.changed = true;
    });
    const value = copy.transact(() =>
      work(copy.getXmlFragment(DOCUMENT_FRAGMENT_FIELD))
    );
    return { value, changed: writes.changed };
  } finally {
    copy.destroy();
  }
}
