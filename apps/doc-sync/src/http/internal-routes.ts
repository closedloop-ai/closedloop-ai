import { internalBodyLimit } from "@repo/http-service/body-limit";
import {
  emptyResponse,
  errorResponse,
  HttpServiceErrorCode,
} from "@repo/http-service/errors";
import { jsonBody } from "@repo/http-service/json-body";
import type { NodeBindings } from "@repo/http-service/node-listener";
import { COMMENT_ANCHORS_MAX_BODY_BYTES } from "@repo/realtime-contract/comment-anchor-body-limit";
import {
  DocSyncDocumentCommand,
  DocSyncInternalErrorCode,
  placeCommentAnchorsRequestSchema,
  removeCommentAnchorsRequestSchema,
  renameCommentAnchorsRequestSchema,
  seedIfNeverStoredRequestSchema,
  seedVersionRequestSchema,
} from "@repo/realtime-contract/doc-sync-internal";
import { internalRevokeBodySchema } from "@repo/realtime-contract/internal";
import { type Context, Hono, type MiddlewareHandler } from "hono";
import { isCanonicalDocumentName } from "../auth/authorize";
import { CommandOutcome } from "../commands/document-commands";
import {
  commandLabel,
  type InternalCommandEnv,
  InternalCommandLabel,
} from "./command-outcome";
import type { DocSyncHttpDeps } from "./deps";

export const MAX_INTERNAL_BODY_BYTES = 16 * 1024;

export const SEED_VERSION_MAX_BODY_BYTES = 5 * 1024 * 1024;

type InternalEnv = { Bindings: NodeBindings } & InternalCommandEnv;

export function createInternalRoutes(deps: DocSyncHttpDeps): Hono<InternalEnv> {
  const routes = new Hono<InternalEnv>();
  const bodyCap = internalBodyLimit({ maxBytes: MAX_INTERNAL_BODY_BYTES });
  const anchorsBodyCap = internalBodyLimit({
    maxBytes: COMMENT_ANCHORS_MAX_BODY_BYTES,
  });
  const documentPath = `${DOCUMENTS_PATH}/:documentName`;

  routes.post(
    `${documentPath}/${DocSyncDocumentCommand.Clear}`,
    commandLabel(InternalCommandLabel.Clear),
    bodyCap,
    documentNameParam,
    async (c) => {
      const result = await deps.commands.clear(documentName(c));
      if (result.kind === CommandOutcome.Deleted) {
        return documentDeleted(c);
      }
      return c.json({ cleared: result.cleared }, HTTP_OK, NO_STORE);
    }
  );

  routes.get(
    `${documentPath}/${DocSyncDocumentCommand.CommentAnchors}`,
    commandLabel(InternalCommandLabel.ReadCommentAnchors),
    anchorsBodyCap,
    documentNameParam,
    async (c) => {
      const result = await deps.commands.readCommentAnchors(documentName(c));
      if (result.kind === CommandOutcome.Deleted) {
        return documentDeleted(c);
      }
      return c.json({ marks: result.marks }, HTTP_OK, NO_STORE);
    }
  );

  routes.post(
    `${documentPath}/${DocSyncDocumentCommand.CommentAnchorsPlace}`,
    commandLabel(InternalCommandLabel.PlaceCommentAnchors),
    anchorsBodyCap,
    documentNameParam,
    jsonBody(placeCommentAnchorsRequestSchema),
    async (c) => {
      const result = await deps.commands.placeCommentAnchors(
        documentName(c),
        c.req.valid("json")
      );
      if (result.kind === CommandOutcome.Deleted) {
        return documentDeleted(c);
      }
      return c.json({ results: result.results }, HTTP_OK, NO_STORE);
    }
  );

  routes.post(
    `${documentPath}/${DocSyncDocumentCommand.CommentAnchorsRename}`,
    commandLabel(InternalCommandLabel.RenameCommentAnchors),
    anchorsBodyCap,
    documentNameParam,
    jsonBody(renameCommentAnchorsRequestSchema),
    async (c) => {
      const result = await deps.commands.renameCommentAnchors(
        documentName(c),
        c.req.valid("json")
      );
      if (result.kind === CommandOutcome.Deleted) {
        return documentDeleted(c);
      }
      return c.json({ renamed: result.renamed }, HTTP_OK, NO_STORE);
    }
  );

  routes.post(
    `${documentPath}/${DocSyncDocumentCommand.CommentAnchorsRemove}`,
    commandLabel(InternalCommandLabel.RemoveCommentAnchors),
    anchorsBodyCap,
    documentNameParam,
    jsonBody(removeCommentAnchorsRequestSchema),
    async (c) => {
      const result = await deps.commands.removeCommentAnchors(
        documentName(c),
        c.req.valid("json")
      );
      if (result.kind === CommandOutcome.Deleted) {
        return documentDeleted(c);
      }
      return c.json({ removed: result.removed }, HTTP_OK, NO_STORE);
    }
  );

  routes.post(
    `${documentPath}/${DocSyncDocumentCommand.SeedVersion}`,
    commandLabel(InternalCommandLabel.SeedVersion),
    internalBodyLimit({ maxBytes: SEED_VERSION_MAX_BODY_BYTES }),
    documentNameParam,
    jsonBody(seedVersionRequestSchema),
    async (c) => {
      const result = await deps.commands.seedVersion(
        documentName(c),
        c.req.valid("json")
      );
      if (result.kind === CommandOutcome.Deleted) {
        return documentDeleted(c);
      }
      if (result.kind === CommandOutcome.SeedFailed) {
        return errorResponse(
          c,
          HTTP_INTERNAL_SERVER_ERROR,
          HttpServiceErrorCode.Internal
        );
      }
      return c.json(
        {
          applied: result.applied,
          stale: result.stale,
          updateBytes: result.updateBytes,
        },
        HTTP_OK,
        NO_STORE
      );
    }
  );

  routes.get(
    `${documentPath}/${DocSyncDocumentCommand.FirstOpenSeed}`,
    commandLabel(InternalCommandLabel.FirstOpenSeed),
    bodyCap,
    documentNameParam,
    async (c) => {
      const result = await deps.commands.probeFirstOpenSeed(documentName(c));
      if (result.kind === CommandOutcome.Deleted) {
        return documentDeleted(c);
      }
      return c.json({ state: result.state }, HTTP_OK, NO_STORE);
    }
  );

  routes.post(
    `${documentPath}/${DocSyncDocumentCommand.SeedIfNeverStored}`,
    commandLabel(InternalCommandLabel.SeedIfNeverStored),
    internalBodyLimit({ maxBytes: SEED_VERSION_MAX_BODY_BYTES }),
    documentNameParam,
    jsonBody(seedIfNeverStoredRequestSchema),
    async (c) => {
      const result = await deps.commands.seedIfNeverStored(
        documentName(c),
        c.req.valid("json")
      );
      if (result.kind === CommandOutcome.Deleted) {
        return documentDeleted(c);
      }
      if (result.kind === CommandOutcome.SeedFailed) {
        return errorResponse(
          c,
          HTTP_INTERNAL_SERVER_ERROR,
          HttpServiceErrorCode.Internal
        );
      }
      return c.json(
        { applied: result.applied, updateBytes: result.updateBytes },
        HTTP_OK,
        NO_STORE
      );
    }
  );

  routes.get(
    `${documentPath}/${DocSyncDocumentCommand.Text}`,
    commandLabel(InternalCommandLabel.ReadText),
    bodyCap,
    documentNameParam,
    async (c) => {
      const result = await deps.commands.readText(documentName(c));
      if (result.kind === CommandOutcome.Deleted) {
        return documentDeleted(c);
      }
      if (result.kind === CommandOutcome.NotFound) {
        return errorResponse(c, HTTP_NOT_FOUND, HttpServiceErrorCode.NotFound);
      }
      return c.json({ text: result.text }, HTTP_OK, NO_STORE);
    }
  );

  routes.delete(
    documentPath,
    commandLabel(InternalCommandLabel.Delete),
    bodyCap,
    documentNameParam,
    async (c) => {
      const result = await deps.commands.deleteDocument(documentName(c));
      if (result.kind === CommandOutcome.UnloadTimeout) {
        return errorResponse(
          c,
          HTTP_SERVICE_UNAVAILABLE,
          DocSyncInternalErrorCode.UnloadTimeout
        );
      }
      return c.json(
        { deleted: result.deleted, wasLoaded: result.wasLoaded },
        HTTP_OK,
        NO_STORE
      );
    }
  );

  routes.post(
    REVOKE_PATH,
    commandLabel(InternalCommandLabel.Revoke),
    bodyCap,
    jsonBody(internalRevokeBodySchema),
    async (c) => {
      const { closedConnections, appendFailed } = await deps.connections.revoke(
        c.req.valid("json").target
      );
      if (appendFailed) {
        return emptyResponse(c, HTTP_SERVICE_UNAVAILABLE);
      }
      return c.json({ closedConnections }, HTTP_OK, NO_STORE);
    }
  );

  routes.get(
    OWNERS_PATH,
    commandLabel(InternalCommandLabel.Owners),
    async (c) =>
      c.json((await deps.owners?.()) ?? { owners: [] }, HTTP_OK, NO_STORE)
  );

  routes.post(
    `${documentPath}/${DocSyncDocumentCommand.Disconnect}`,
    commandLabel(InternalCommandLabel.Disconnect),
    bodyCap,
    documentNameParam,
    (c) => {
      const closedConnections = deps.connections.disconnectDocument(
        documentName(c)
      );
      return c.json({ closedConnections }, HTTP_OK, NO_STORE);
    }
  );

  return routes;
}

const DOCUMENTS_PATH = "/documents";
const REVOKE_PATH = "/revoke";
const OWNERS_PATH = "/owners";
const NO_STORE = { "cache-control": "no-store" };
const HTTP_OK = 200;
const HTTP_BAD_REQUEST = 400;
const HTTP_NOT_FOUND = 404;
const HTTP_GONE = 410;
const HTTP_INTERNAL_SERVER_ERROR = 500;
const HTTP_SERVICE_UNAVAILABLE = 503;

const documentNameParam: MiddlewareHandler<InternalEnv> = async (c, next) => {
  if (c.req.path.includes("%") || !isCanonicalDocumentName(documentName(c))) {
    return errorResponse(
      c,
      HTTP_BAD_REQUEST,
      DocSyncInternalErrorCode.InvalidDocumentName
    );
  }
  await next();
};

function documentName(c: Context<InternalEnv>): string {
  return c.req.param("documentName") ?? "";
}

function documentDeleted(c: Context<InternalEnv>): Response {
  return errorResponse(c, HTTP_GONE, DocSyncInternalErrorCode.DocumentDeleted);
}
