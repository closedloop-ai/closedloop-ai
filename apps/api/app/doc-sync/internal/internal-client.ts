import { httpServiceErrorBodySchema } from "@repo/http-service/errors";
import {
  type ClosedConnectionsResponse,
  closedConnectionsResponseSchema,
  type DeleteResponse,
  DOC_SYNC_INTERNAL_STS_AUDIENCE,
  DOC_SYNC_OWNERS_PATH,
  DOC_SYNC_REVOKE_PATH,
  DocSyncDocumentCommand,
  deleteResponseSchema,
  docSyncDocumentPath,
  docSyncOwnerInternalPath,
  type FirstOpenSeedProbeResponse,
  firstOpenSeedProbeResponseSchema,
  type OwnersResponse,
  ownersResponseSchema,
  type ReadTextResponse,
  readTextResponseSchema,
  type SeedIfNeverStoredRequest,
  type SeedIfNeverStoredResponse,
  type SeedVersionRequest,
  type SeedVersionResponse,
  seedIfNeverStoredRequestSchema,
  seedIfNeverStoredResponseSchema,
  seedVersionRequestSchema,
  seedVersionResponseSchema,
} from "@repo/realtime-contract/doc-sync-internal";
import {
  internalRevokeBodySchema,
  type RevokeTarget,
} from "@repo/realtime-contract/internal";
import {
  createInternalServiceCaller,
  type InternalCallFailed,
  InternalCallFailure,
  type InternalServiceConfig,
  parseInternalServiceConfig,
} from "@repo/realtime-server/internal-call";
import type { z } from "zod";
import { env, runsOnEcs } from "@/env";
import { ownerPathFor } from "../owner/owner-routing";
import {
  createCommentAnchorCommands,
  type DocSyncCallRequest,
  type DocSyncCommentAnchorCommands,
  documentPathTemplate,
} from "./internal-client-comment-anchors";

export type DocSyncCallFailure = {
  ok: false;
  failure: InternalCallFailure;
  status?: number;
  code?: string;
};

export type DocSyncCallResult<T> = { ok: true; value: T } | DocSyncCallFailure;

export const DocSyncClientErrorCode = {
  InvalidResponse: "invalid_response",
} as const;
export type DocSyncClientErrorCode =
  (typeof DocSyncClientErrorCode)[keyof typeof DocSyncClientErrorCode];

export type DocSyncInternalClient = DocSyncCommentAnchorCommands & {
  readText(documentName: string): Promise<DocSyncCallResult<ReadTextResponse>>;
  seedVersion(
    documentName: string,
    request: SeedVersionRequest
  ): Promise<DocSyncCallResult<SeedVersionResponse>>;
  probeFirstOpenSeed(
    documentName: string,
    options: { timeoutMs: number }
  ): Promise<DocSyncCallResult<FirstOpenSeedProbeResponse>>;
  seedIfNeverStored(
    documentName: string,
    request: SeedIfNeverStoredRequest,
    options: { timeoutMs: number }
  ): Promise<DocSyncCallResult<SeedIfNeverStoredResponse>>;
  deleteDocument(
    documentName: string
  ): Promise<DocSyncCallResult<DeleteResponse>>;
  listOwners(): Promise<OwnersResponse["owners"]>;
  revoke(
    target: RevokeTarget
  ): Promise<DocSyncCallResult<ClosedConnectionsResponse>>;
};

export type DocSyncInternalClientOptions = {
  config: InternalServiceConfig | undefined;
  fetch?: typeof fetch;
  timeoutMs?: number;
  commentAnchorTimeoutMs?: number;
  ownerRouting?: boolean;
};

export function createDocSyncInternalClient(
  options: DocSyncInternalClientOptions
): DocSyncInternalClient {
  const timeoutMs = options.timeoutMs ?? DOC_SYNC_INTERNAL_CALL_TIMEOUT_MS;
  const commentAnchorTimeoutMs =
    options.commentAnchorTimeoutMs ?? DOC_SYNC_COMMENT_ANCHOR_TIMEOUT_MS;
  const caller = createInternalServiceCaller({
    config: options.config,
    fetch: options.fetch,
    events: {
      failed: {
        event: DOC_SYNC_INTERNAL_CALL_FAILED_EVENT,
        message: "Doc-sync internal call failed",
      },
      notConfigured: {
        event: DOC_SYNC_INTERNAL_NOT_CONFIGURED_EVENT,
        message: "Doc-sync internal calls are not configured",
      },
    },
  });

  const callOnce = async <T>(
    request: DocSyncCallRequest,
    schema: z.ZodType<T>
  ): Promise<DocSyncCallResult<T>> => {
    const response = await caller.call({
      ...request,
      timeoutMs: request.timeoutMs ?? timeoutMs,
    });
    if (!response.ok) {
      return refusal(response);
    }
    const parsed = schema.safeParse(response.body);
    if (parsed.success) {
      return { ok: true, value: parsed.data };
    }
    caller.fail(request.path, InternalCallFailure.Rejected, response.status);
    return {
      ok: false,
      failure: InternalCallFailure.Rejected,
      status: response.status,
      code: DocSyncClientErrorCode.InvalidResponse,
    };
  };

  const readOwners = () =>
    callOnce(
      { method: "GET", path: DOC_SYNC_OWNERS_PATH },
      ownersResponseSchema
    );

  const listOwners = async (): Promise<OwnersResponse["owners"]> => {
    if (!options.ownerRouting) {
      return [];
    }
    const result = await readOwners();
    return result.ok ? result.value.owners : [];
  };

  const call = async <T>(
    request: DocSyncCallRequest,
    schema: z.ZodType<T>
  ): Promise<DocSyncCallResult<T>> =>
    callOnce(
      { ...request, path: ownerPathFor(request.path, await listOwners()) },
      schema
    );

  const invalid = (path: string): DocSyncCallFailure =>
    caller.fail(path, InternalCallFailure.Invalid);

  const deleteOnce = (path: string) =>
    call(
      { method: "DELETE", path, timeoutMs: DOC_SYNC_DELETE_TIMEOUT_MS },
      deleteResponseSchema
    );

  return {
    ...createCommentAnchorCommands({ call, invalid }, commentAnchorTimeoutMs),
    readText(documentName) {
      const path = docSyncDocumentPath(
        documentName,
        DocSyncDocumentCommand.Text
      );
      if (path === undefined) {
        return Promise.resolve(
          invalid(documentPathTemplate(DocSyncDocumentCommand.Text))
        );
      }
      return call({ method: "GET", path }, readTextResponseSchema);
    },
    seedVersion(documentName, request) {
      const path = docSyncDocumentPath(
        documentName,
        DocSyncDocumentCommand.SeedVersion
      );
      if (path === undefined) {
        return Promise.resolve(
          invalid(documentPathTemplate(DocSyncDocumentCommand.SeedVersion))
        );
      }
      const body = seedVersionRequestSchema.safeParse(request);
      if (!body.success) {
        return Promise.resolve(invalid(path));
      }
      return call(
        { method: "POST", path, body: body.data },
        seedVersionResponseSchema
      );
    },
    probeFirstOpenSeed(documentName, { timeoutMs: callTimeoutMs }) {
      const path = docSyncDocumentPath(
        documentName,
        DocSyncDocumentCommand.FirstOpenSeed
      );
      if (path === undefined) {
        return Promise.resolve(
          invalid(documentPathTemplate(DocSyncDocumentCommand.FirstOpenSeed))
        );
      }
      return call(
        { method: "GET", path, timeoutMs: callTimeoutMs },
        firstOpenSeedProbeResponseSchema
      );
    },
    seedIfNeverStored(documentName, request, { timeoutMs: callTimeoutMs }) {
      const path = docSyncDocumentPath(
        documentName,
        DocSyncDocumentCommand.SeedIfNeverStored
      );
      if (path === undefined) {
        return Promise.resolve(
          invalid(
            documentPathTemplate(DocSyncDocumentCommand.SeedIfNeverStored)
          )
        );
      }
      const body = seedIfNeverStoredRequestSchema.safeParse(request);
      if (!body.success) {
        return Promise.resolve(invalid(path));
      }
      return call(
        { method: "POST", path, body: body.data, timeoutMs: callTimeoutMs },
        seedIfNeverStoredResponseSchema
      );
    },
    async deleteDocument(documentName) {
      const path = docSyncDocumentPath(documentName);
      if (path === undefined) {
        return invalid(documentPathTemplate());
      }
      return await deleteOnce(path);
    },
    revoke(target) {
      const body = internalRevokeBodySchema.safeParse({ target });
      if (!body.success) {
        return Promise.resolve(invalid(DOC_SYNC_REVOKE_PATH));
      }
      return revokeOnEveryOwner(body.data);
    },
    listOwners,
  };

  async function revokeOnEveryOwner(
    body: z.infer<typeof internalRevokeBodySchema>
  ): Promise<DocSyncCallResult<ClosedConnectionsResponse>> {
    let slots: number[] = [];
    if (options.ownerRouting) {
      const result = await readOwners();
      if (!result.ok) {
        return result;
      }
      slots = result.value.owners
        .filter((owner) => !owner.draining)
        .map((owner) => owner.slot);
    }
    const paths =
      slots.length === 0
        ? [DOC_SYNC_REVOKE_PATH]
        : slots.map((slot) =>
            docSyncOwnerInternalPath(DOC_SYNC_REVOKE_PATH, slot)
          );
    const results = await Promise.all(
      paths.map((path) =>
        callOnce(
          { method: "POST", path, body },
          closedConnectionsResponseSchema
        )
      )
    );
    const failed = results.find((result) => !result.ok);
    if (failed) {
      return failed;
    }
    return {
      ok: true,
      value: {
        closedConnections: results.reduce(
          (total, result) =>
            total + (result.ok ? result.value.closedConnections : 0),
          0
        ),
      },
    };
  }
}

export function docSyncInternalClient(): DocSyncInternalClient {
  cachedClient ??= createDocSyncInternalClient({
    ownerRouting: env.DOC_SYNC_OWNER_ROUTING === true,
    config: parseInternalServiceConfig({
      internalUrl: env.DOC_SYNC_INTERNAL_URL,
      oidcAudience: env.DOC_SYNC_INTERNAL_OIDC_AUDIENCE,
      sts: runsOnEcs()
        ? { audience: DOC_SYNC_INTERNAL_STS_AUDIENCE, region: env.AWS_REGION }
        : undefined,
      localPrivateKey: env.DOC_SYNC_INTERNAL_LOCAL_PRIVATE_KEY,
    }),
  });
  return cachedClient;
}

let cachedClient: DocSyncInternalClient | undefined;

function refusal(response: InternalCallFailed): DocSyncCallFailure {
  const result: DocSyncCallFailure = { ok: false, failure: response.failure };
  if (response.status !== undefined) {
    result.status = response.status;
  }
  const body = httpServiceErrorBodySchema.safeParse(response.body);
  if (body.success) {
    result.code = body.data.code;
  }
  return result;
}

export const DOC_SYNC_INTERNAL_CALL_TIMEOUT_MS = 5000;
export const DOC_SYNC_DELETE_TIMEOUT_MS = 8000;

export const DOC_SYNC_COMMENT_ANCHOR_TIMEOUT_MS = 10_000;

export const DOC_SYNC_INTERNAL_CALL_FAILED_EVENT =
  "doc_sync.internal_call_failed";
export const DOC_SYNC_INTERNAL_NOT_CONFIGURED_EVENT =
  "doc_sync.internal_not_configured";
