import { log } from "@repo/observability/log";
import {
  DOC_SYNC_INTERNAL_DOCUMENTS_PATH,
  DocSyncDocumentCommand,
  DocSyncInternalErrorCode,
  docSyncDocumentPath,
} from "@repo/realtime-contract/doc-sync-internal";
import { generateDocumentRoomId } from "@repo/realtime-contract/document-room";
import { InternalCallFailure } from "@repo/realtime-server/internal-call";
import { getVercelOidcToken } from "@vercel/oidc";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  answering,
  CONFIG,
  json,
  OIDC_TOKEN,
  STALL_TEST_TIMEOUT_MS,
  STALL_TIMEOUT_MS,
  sent,
  stalling,
} from "@/__tests__/support/doc-sync/internal/internal-client.test-fixtures";
import {
  createDocSyncInternalClient,
  DOC_SYNC_INTERNAL_CALL_FAILED_EVENT,
  DOC_SYNC_INTERNAL_NOT_CONFIGURED_EVENT,
  DocSyncClientErrorCode,
} from "../internal-client";

vi.mock("@vercel/oidc", () => ({ getVercelOidcToken: vi.fn() }));

const ORG_ID = "0190a1b2-c3d4-7e5f-8a9b-0c1d2e3f4a5b";
const ROOM_ID = generateDocumentRoomId(ORG_ID, "PRD-42");

function loggedFailurePaths() {
  return vi
    .mocked(log.error)
    .mock.calls.map(([, fields]) => (fields as { path?: string }).path);
}

beforeEach(() => {
  vi.spyOn(log, "warn").mockImplementation(() => undefined);
  vi.spyOn(log, "error").mockImplementation(() => undefined);
  vi.mocked(getVercelOidcToken).mockReset().mockResolvedValue(OIDC_TOKEN);
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe("each command's request", () => {
  const bearer = { authorization: `Bearer ${OIDC_TOKEN}` };

  it("readText gets the text path", async () => {
    const fetch = answering(json(200, { text: "one\ntwo" }));
    const client = createDocSyncInternalClient({ config: CONFIG, fetch });

    await expect(client.readText(ROOM_ID)).resolves.toEqual({
      ok: true,
      value: { text: "one\ntwo" },
    });
    expect(sent(fetch)).toEqual({
      url: `${CONFIG.url}${docSyncDocumentPath(ROOM_ID, DocSyncDocumentCommand.Text)}`,
      method: "GET",
      headers: bearer,
      body: undefined,
    });
  });

  it("deleteDocument sends DELETE to the document's own path, name verbatim", async () => {
    const fetch = answering(json(200, { deleted: true, wasLoaded: false }));
    const client = createDocSyncInternalClient({ config: CONFIG, fetch });

    await expect(client.deleteDocument(ROOM_ID)).resolves.toEqual({
      ok: true,
      value: { deleted: true, wasLoaded: false },
    });
    expect(sent(fetch)).toEqual({
      url: `${CONFIG.url}${DOC_SYNC_INTERNAL_DOCUMENTS_PATH}/${ROOM_ID}`,
      method: "DELETE",
      headers: bearer,
      body: undefined,
    });
  });
});

describe("refusals", () => {
  it("maps a name that cannot be addressed to invalid with no request", async () => {
    const name = "org:artifact:PRD/1";
    const fetch = answering();
    const client = createDocSyncInternalClient({ config: CONFIG, fetch });

    const results = await Promise.all([
      client.readText(name),
      client.deleteDocument(name),
    ]);

    expect(results).toEqual(
      Array.from({ length: 2 }, () => ({
        ok: false,
        failure: InternalCallFailure.Invalid,
      }))
    );
    expect(fetch).not.toHaveBeenCalled();
    expect(loggedFailurePaths()).toEqual([
      `${DOC_SYNC_INTERNAL_DOCUMENTS_PATH}/:documentName/${DocSyncDocumentCommand.Text}`,
      `${DOC_SYNC_INTERNAL_DOCUMENTS_PATH}/:documentName`,
    ]);
  });

  it("maps a 410 to document_deleted", async () => {
    const client = createDocSyncInternalClient({
      config: CONFIG,
      fetch: answering(
        json(410, { code: DocSyncInternalErrorCode.DocumentDeleted })
      ),
    });

    await expect(client.readText(ROOM_ID)).resolves.toEqual({
      ok: false,
      failure: InternalCallFailure.Rejected,
      status: 410,
      code: DocSyncInternalErrorCode.DocumentDeleted,
    });
    expect(vi.mocked(log.error).mock.calls[0]?.[1]).toEqual({
      event: DOC_SYNC_INTERNAL_CALL_FAILED_EVENT,
      path: docSyncDocumentPath(ROOM_ID, DocSyncDocumentCommand.Text),
      failure: InternalCallFailure.Rejected,
      httpStatus: 410,
      cause: undefined,
    });
  });

  it("maps a response missing a field to invalid_response", async () => {
    const client = createDocSyncInternalClient({
      config: CONFIG,
      fetch: answering(json(200, { deleted: true })),
    });

    await expect(client.deleteDocument(ROOM_ID)).resolves.toEqual({
      ok: false,
      failure: InternalCallFailure.Rejected,
      status: 200,
      code: DocSyncClientErrorCode.InvalidResponse,
    });
    expect(vi.mocked(log.error)).toHaveBeenCalledTimes(1);
  });

  it("parses a response carrying an unknown extra field", async () => {
    const client = createDocSyncInternalClient({
      config: CONFIG,
      fetch: answering(json(200, { text: "one", addedLater: 1 })),
    });

    await expect(client.readText(ROOM_ID)).resolves.toEqual({
      ok: true,
      value: { text: "one" },
    });
  });

  it(
    "maps a stalled service to unreachable at the timeout",
    async () => {
      const client = createDocSyncInternalClient({
        config: CONFIG,
        fetch: stalling(),
        timeoutMs: STALL_TIMEOUT_MS,
      });

      await expect(client.readText(ROOM_ID)).resolves.toEqual({
        ok: false,
        failure: InternalCallFailure.Unreachable,
      });
    },
    STALL_TEST_TIMEOUT_MS
  );

  it("sends nothing when unconfigured, and logs that once", async () => {
    const fetch = answering();
    const client = createDocSyncInternalClient({ config: undefined, fetch });

    const results = await Promise.all([
      client.deleteDocument(ROOM_ID),
      client.readText(ROOM_ID),
    ]);

    expect(results).toEqual([
      { ok: false, failure: InternalCallFailure.NotConfigured },
      { ok: false, failure: InternalCallFailure.NotConfigured },
    ]);
    expect(fetch).not.toHaveBeenCalled();
    expect(vi.mocked(log.warn).mock.calls.map(([, fields]) => fields)).toEqual([
      { event: DOC_SYNC_INTERNAL_NOT_CONFIGURED_EVENT },
    ]);
    expect(log.error).not.toHaveBeenCalled();
  });
});

describe("a delete that answers 503 unload_timeout", () => {
  it("returns the refusal after one attempt, leaving the retry to the delete request's drain (ISS-13470)", async () => {
    const fetch = answering(
      json(503, { code: DocSyncInternalErrorCode.UnloadTimeout }),
      json(200, { deleted: true, wasLoaded: true })
    );
    const client = createDocSyncInternalClient({ config: CONFIG, fetch });

    await expect(client.deleteDocument(ROOM_ID)).resolves.toEqual({
      ok: false,
      failure: InternalCallFailure.Rejected,
      status: 503,
      code: DocSyncInternalErrorCode.UnloadTimeout,
    });
    expect(fetch).toHaveBeenCalledTimes(1);
  });
});

describe("seedVersion", () => {
  const SEED = { markdown: "# Plan\n\nbody", version: 3 };
  const seedPath = docSyncDocumentPath(
    ROOM_ID,
    DocSyncDocumentCommand.SeedVersion
  );

  it("posts the markdown and version as JSON with the bearer, and parses the answer", async () => {
    const answer = { applied: true, stale: false, updateBytes: 256 };
    const fetch = answering(json(200, answer));
    const client = createDocSyncInternalClient({ config: CONFIG, fetch });

    await expect(client.seedVersion(ROOM_ID, SEED)).resolves.toEqual({
      ok: true,
      value: answer,
    });
    expect(sent(fetch)).toEqual({
      url: `${CONFIG.url}${seedPath}`,
      method: "POST",
      headers: {
        authorization: `Bearer ${OIDC_TOKEN}`,
        "content-type": "application/json",
      },
      body: SEED,
    });
  });

  it("maps a request the contract refuses to invalid with no request", async () => {
    const fetch = answering();
    const client = createDocSyncInternalClient({ config: CONFIG, fetch });

    await expect(
      client.seedVersion(ROOM_ID, { ...SEED, version: 0 })
    ).resolves.toEqual({ ok: false, failure: InternalCallFailure.Invalid });
    expect(fetch).not.toHaveBeenCalled();
  });
});
