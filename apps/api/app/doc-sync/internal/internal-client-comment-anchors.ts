import {
  DOC_SYNC_INTERNAL_DOCUMENTS_PATH,
  DocSyncDocumentCommand,
  docSyncDocumentPath,
  type PlaceCommentAnchorsRequest,
  type PlaceCommentAnchorsResponse,
  placeCommentAnchorsRequestSchema,
  placeCommentAnchorsResponseSchema,
  type ReadCommentAnchorsResponse,
  type RemoveCommentAnchorsRequest,
  type RemoveCommentAnchorsResponse,
  type RenameCommentAnchorsRequest,
  type RenameCommentAnchorsResponse,
  readCommentAnchorsResponseSchema,
  removeCommentAnchorsRequestSchema,
  removeCommentAnchorsResponseSchema,
  renameCommentAnchorsRequestSchema,
  renameCommentAnchorsResponseSchema,
} from "@repo/realtime-contract/doc-sync-internal";
import type { InternalCallMethod } from "@repo/realtime-server/internal-call";
import type { z } from "zod";
import type { DocSyncCallFailure, DocSyncCallResult } from "./internal-client";

export type DocSyncCommentAnchorCommands = {
  readCommentAnchors(
    documentName: string,
    options?: { timeoutMs: number }
  ): Promise<DocSyncCallResult<ReadCommentAnchorsResponse>>;
  placeCommentAnchors(
    documentName: string,
    request: PlaceCommentAnchorsRequest
  ): Promise<DocSyncCallResult<PlaceCommentAnchorsResponse>>;
  renameCommentAnchors(
    documentName: string,
    request: RenameCommentAnchorsRequest
  ): Promise<DocSyncCallResult<RenameCommentAnchorsResponse>>;
  removeCommentAnchors(
    documentName: string,
    request: RemoveCommentAnchorsRequest
  ): Promise<DocSyncCallResult<RemoveCommentAnchorsResponse>>;
};

export type DocSyncCallRequest = {
  method: InternalCallMethod;
  path: string;
  query?: Record<string, string>;
  body?: unknown;
  timeoutMs?: number;
};

export type DocSyncCommandTransport = {
  call: <T>(
    request: DocSyncCallRequest,
    schema: z.ZodType<T>
  ) => Promise<DocSyncCallResult<T>>;
  invalid: (path: string) => DocSyncCallFailure;
};

export function createCommentAnchorCommands(
  { call, invalid }: DocSyncCommandTransport,
  timeoutMs: number
): DocSyncCommentAnchorCommands {
  const postCommentAnchors = <Req, Res>(
    documentName: string,
    command: DocSyncDocumentCommand,
    request: Req,
    requestSchema: z.ZodType<Req>,
    responseSchema: z.ZodType<Res>
  ): Promise<DocSyncCallResult<Res>> => {
    const path = docSyncDocumentPath(documentName, command);
    if (path === undefined) {
      return Promise.resolve(invalid(documentPathTemplate(command)));
    }
    const body = requestSchema.safeParse(request);
    if (!body.success) {
      return Promise.resolve(invalid(path));
    }
    return call(
      { method: "POST", path, body: body.data, timeoutMs },
      responseSchema
    );
  };

  return {
    readCommentAnchors(documentName, options) {
      const path = docSyncDocumentPath(
        documentName,
        DocSyncDocumentCommand.CommentAnchors
      );
      if (path === undefined) {
        return Promise.resolve(
          invalid(documentPathTemplate(DocSyncDocumentCommand.CommentAnchors))
        );
      }
      return call(
        { method: "GET", path, timeoutMs: options?.timeoutMs ?? timeoutMs },
        readCommentAnchorsResponseSchema
      );
    },
    placeCommentAnchors(documentName, request) {
      return postCommentAnchors(
        documentName,
        DocSyncDocumentCommand.CommentAnchorsPlace,
        request,
        placeCommentAnchorsRequestSchema,
        placeCommentAnchorsResponseSchema
      );
    },
    renameCommentAnchors(documentName, request) {
      return postCommentAnchors(
        documentName,
        DocSyncDocumentCommand.CommentAnchorsRename,
        request,
        renameCommentAnchorsRequestSchema,
        renameCommentAnchorsResponseSchema
      );
    },
    removeCommentAnchors(documentName, request) {
      return postCommentAnchors(
        documentName,
        DocSyncDocumentCommand.CommentAnchorsRemove,
        request,
        removeCommentAnchorsRequestSchema,
        removeCommentAnchorsResponseSchema
      );
    },
  };
}

export function documentPathTemplate(command?: DocSyncDocumentCommand): string {
  const template = `${DOC_SYNC_INTERNAL_DOCUMENTS_PATH}/:documentName`;
  return command === undefined ? template : `${template}/${command}`;
}
