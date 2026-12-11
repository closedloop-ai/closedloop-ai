import { DocumentType } from "@repo/api/src/types/document";
import {
  DOCUMENT_METRIC_TREND_DAYS,
  type DocumentListSummary,
  type DocumentSummaryTrendlines,
} from "@repo/api/src/types/document-list-summary";
import { ApiError } from "@repo/app/shared/api/api-error";
import type { ApiClient } from "@repo/app/shared/api/create-api-client";
import { createMockDocument } from "@repo/app/shared/test-fixtures/documents";
import { describe, expect, it, vi } from "vitest";
import {
  readDocumentPageWithSubtypeUnion,
  readDocumentSummaryWithSubtypeUnion,
  readDocumentsWithSubtypeUnion,
} from "../document-union-read";

const MALFORMED_MESSAGE =
  "Received a malformed (non-JSON) response from the server.";
const BAD_REQUEST = 400;
const BAD_GATEWAY = 502;
const SERVER_ERROR = 500;
const SUBTYPES = [DocumentType.Prd, DocumentType.Doc];

function fakeClient(handler: (path: string) => unknown) {
  const get = vi.fn((path: string) => handler(path));
  const unused = <T>(): Promise<T> => Promise.reject(new Error("unused"));
  const client: ApiClient = {
    honorsAbortSignal: true,
    get: async <T>(path: string): Promise<T> => {
      await Promise.resolve();
      return get(path) as T;
    },
    post: unused,
    put: unused,
    patch: unused,
    delete: unused,
    getRaw: unused,
    getText: () => Promise.resolve(""),
    postRaw: unused,
  };
  return { client, get };
}

function paramsOf(path: string) {
  return new URL(path, "https://api.test").searchParams;
}

function summary(
  overrides: Partial<DocumentListSummary> = {}
): DocumentListSummary {
  return {
    total: 1,
    producedByAgentSessions: 1,
    updatedInWindow: 1,
    neverEdited: 1,
    windowDays: 7,
    ...overrides,
  };
}

function trend(
  startDate: string,
  endDate: string,
  fill: number
): DocumentSummaryTrendlines {
  const days = Array.from({ length: DOCUMENT_METRIC_TREND_DAYS }, () => fill);
  return {
    startDate,
    endDate,
    total: days,
    producedByAgentSessions: days,
    updatedInWindow: days,
  };
}

const parse = (body: unknown) => body as DocumentListSummary;

describe("readDocumentsWithSubtypeUnion branches", () => {
  it("returns every row unfiltered when no types were requested", async () => {
    const rows = [
      createMockDocument({ type: DocumentType.Doc }),
      createMockDocument({ type: DocumentType.Feature }),
    ];
    const { client } = fakeClient(() => rows);
    expect(await readDocumentsWithSubtypeUnion(client, {})).toEqual(rows);
  });

  it("rethrows a 400 whose message does not name types", async () => {
    const { client, get } = fakeClient(() => {
      throw new ApiError("Bad status", BAD_REQUEST);
    });
    await expect(
      readDocumentsWithSubtypeUnion(client, { types: SUBTYPES })
    ).rejects.toMatchObject({ status: BAD_REQUEST });
    expect(get).toHaveBeenCalledTimes(1);
  });

  it("rethrows a non-400 error that mentions types", async () => {
    const { client } = fakeClient(() => {
      throw new ApiError("types exploded", SERVER_ERROR);
    });
    await expect(
      readDocumentsWithSubtypeUnion(client, { types: SUBTYPES })
    ).rejects.toMatchObject({ status: SERVER_ERROR });
  });

  it("rethrows a types error when the request carried no types", async () => {
    const { client } = fakeClient(() => {
      throw new ApiError("Unrecognized key: types", BAD_REQUEST);
    });
    await expect(
      readDocumentsWithSubtypeUnion(client, {})
    ).rejects.toMatchObject({ status: BAD_REQUEST });
  });

  it("orders the legacy fallback by date, then id descending on a tie", async () => {
    const { client } = fakeClient((path) => {
      const params = paramsOf(path);
      if (params.has("types")) {
        throw new ApiError("Unrecognized key: types", BAD_REQUEST);
      }
      const same = new Date("2026-10-06");
      return params.get("type") === DocumentType.Prd
        ? [
            createMockDocument({
              id: "a",
              type: DocumentType.Prd,
              createdAt: same,
            }),
          ]
        : [
            createMockDocument({
              id: "b",
              type: DocumentType.Doc,
              createdAt: same,
            }),
          ];
    });
    const rows = await readDocumentsWithSubtypeUnion(client, {
      types: SUBTYPES,
    });
    expect(rows.map((row) => row.id)).toEqual(["b", "a"]);
  });
});

describe("readDocumentPageWithSubtypeUnion branches", () => {
  it("returns the server page as is when no types were requested", async () => {
    const page = {
      items: [],
      total: 3,
      limit: 10,
      offset: 0,
      hasMore: false,
    };
    const { client, get } = fakeClient(() => page);
    expect(await readDocumentPageWithSubtypeUnion(client, {})).toEqual(page);
    expect(get).toHaveBeenCalledTimes(1);
  });

  it("falls back when the server applied a different type set", async () => {
    const { client } = fakeClient((path) => {
      const params = paramsOf(path);
      if (params.has("types")) {
        return {
          items: [],
          total: 99,
          limit: null,
          offset: 0,
          hasMore: false,
          appliedTypes: [DocumentType.Prd],
        };
      }
      return [createMockDocument({ id: params.get("type") ?? "" })];
    });
    const page = await readDocumentPageWithSubtypeUnion(client, {
      types: SUBTYPES,
    });
    expect(page.total).toBe(2);
    expect(page.appliedTypes).toEqual(SUBTYPES);
  });

  it("returns every legacy row with a null limit when none was given", async () => {
    const { client } = fakeClient((path) => {
      const params = paramsOf(path);
      if (params.has("types")) {
        throw new ApiError("Unrecognized key: types", BAD_REQUEST);
      }
      return [createMockDocument({ id: params.get("type") ?? "" })];
    });
    const page = await readDocumentPageWithSubtypeUnion(client, {
      types: SUBTYPES,
    });
    expect(page).toMatchObject({
      total: 2,
      limit: null,
      offset: 0,
      hasMore: false,
    });
    expect(page.items).toHaveLength(2);
  });

  it("rethrows a non-union error instead of falling back", async () => {
    const { client } = fakeClient(() => {
      throw new ApiError("Forbidden", 403);
    });
    await expect(
      readDocumentPageWithSubtypeUnion(client, { types: SUBTYPES })
    ).rejects.toMatchObject({ status: 403 });
  });

  it("intersects requested types with the scalar type in the fallback", async () => {
    const { client, get } = fakeClient((path) => {
      if (paramsOf(path).has("types")) {
        throw new ApiError("Unrecognized key: types", BAD_REQUEST);
      }
      return [];
    });
    const page = await readDocumentPageWithSubtypeUnion(client, {
      types: SUBTYPES,
      type: DocumentType.Doc,
    });
    expect(page.appliedTypes).toEqual([DocumentType.Doc]);
    expect(get).toHaveBeenCalledTimes(2);
  });

  it("rethrows a types error from the page read when no types were requested", async () => {
    const { client } = fakeClient(() => {
      throw new ApiError("Unrecognized key: types", BAD_REQUEST);
    });
    await expect(
      readDocumentPageWithSubtypeUnion(client, {})
    ).rejects.toMatchObject({ status: BAD_REQUEST });
  });
});

describe("readDocumentSummaryWithSubtypeUnion branches", () => {
  it("returns the server summary when it honored the requested types", async () => {
    const body = summary({
      total: 5,
      appliedTypes: [DocumentType.Doc, DocumentType.Prd],
    });
    const { client, get } = fakeClient(() => body);
    expect(
      await readDocumentSummaryWithSubtypeUnion(
        client,
        { types: SUBTYPES },
        parse
      )
    ).toEqual(body);
    expect(get).toHaveBeenCalledTimes(1);
  });

  it("returns the server summary unchanged when no types were requested", async () => {
    const body = summary({ total: 4 });
    const { client } = fakeClient(() => body);
    expect(
      await readDocumentSummaryWithSubtypeUnion(client, {}, parse)
    ).toEqual(body);
  });

  it("falls back to per-type reads when appliedTypes is a different set", async () => {
    const { client, get } = fakeClient((path) =>
      paramsOf(path).has("types")
        ? summary({ total: 99, appliedTypes: [DocumentType.Prd] })
        : summary({ total: 2 })
    );
    const result = await readDocumentSummaryWithSubtypeUnion(
      client,
      { types: SUBTYPES },
      parse
    );
    expect(result.total).toBe(4);
    expect(result.appliedTypes).toEqual(SUBTYPES);
    expect(get).toHaveBeenCalledTimes(3);
  });

  it("rethrows a non-union error from the summary read", async () => {
    const { client } = fakeClient(() => {
      throw new ApiError("Forbidden", 403);
    });
    await expect(
      readDocumentSummaryWithSubtypeUnion(client, { types: SUBTYPES }, parse)
    ).rejects.toMatchObject({ status: 403 });
  });

  it("rejects a summary whose appliedArtifactIds differ from the request", async () => {
    const { client } = fakeClient(() =>
      summary({ appliedArtifactIds: ["other"] })
    );
    await expect(
      readDocumentSummaryWithSubtypeUnion(client, { artifactIds: ["a"] }, parse)
    ).rejects.toMatchObject({
      status: BAD_GATEWAY,
      message: MALFORMED_MESSAGE,
    });
  });

  it("rejects a summary that does not acknowledge the requested ids", async () => {
    const { client } = fakeClient(() => summary());
    await expect(
      readDocumentSummaryWithSubtypeUnion(client, { artifactIds: ["a"] }, parse)
    ).rejects.toMatchObject({ status: BAD_GATEWAY });
  });

  it("rejects a summary acknowledging a different number of ids", async () => {
    const { client } = fakeClient(() =>
      summary({ appliedArtifactIds: ["a", "b"] })
    );
    await expect(
      readDocumentSummaryWithSubtypeUnion(client, { artifactIds: ["a"] }, parse)
    ).rejects.toMatchObject({ status: BAD_GATEWAY });
  });

  it("rejects a summary acknowledging a subset of the requested ids", async () => {
    const { client } = fakeClient(() =>
      summary({ appliedArtifactIds: ["a", "a"] })
    );
    await expect(
      readDocumentSummaryWithSubtypeUnion(
        client,
        { artifactIds: ["a", "b"] },
        parse
      )
    ).rejects.toMatchObject({ status: BAD_GATEWAY });
  });

  it("accepts matching ids and carries them through the per-type fallback", async () => {
    const { client } = fakeClient((path) =>
      paramsOf(path).has("types")
        ? summary({ appliedArtifactIds: ["a", "a"] })
        : summary({ appliedArtifactIds: ["a"] })
    );
    const result = await readDocumentSummaryWithSubtypeUnion(
      client,
      { types: SUBTYPES, artifactIds: ["a", "a"] },
      parse
    );
    expect(result.appliedArtifactIds).toEqual(["a"]);
    expect(result.total).toBe(2);
  });

  it("rejects fallback summaries from servers with different windows", async () => {
    const { client } = fakeClient((path) => {
      const params = paramsOf(path);
      if (params.has("types")) {
        throw new ApiError("Unrecognized key: types", BAD_REQUEST);
      }
      return summary({
        windowDays: params.get("type") === DocumentType.Prd ? 7 : 14,
      });
    });
    await expect(
      readDocumentSummaryWithSubtypeUnion(client, { types: SUBTYPES }, parse)
    ).rejects.toMatchObject({
      status: BAD_GATEWAY,
      message: MALFORMED_MESSAGE,
    });
  });

  it("sums aligned trendlines per day and keeps the latest end date", async () => {
    const { client } = fakeClient((path) => {
      const params = paramsOf(path);
      if (params.has("types")) {
        throw new ApiError("Unrecognized key: types", BAD_REQUEST);
      }
      const isPrd = params.get("type") === DocumentType.Prd;
      return summary({
        trendlines: trend(
          "2026-10-01",
          isPrd ? "2026-10-14" : "2026-10-15",
          isPrd ? 1 : 2
        ),
      });
    });
    const result = await readDocumentSummaryWithSubtypeUnion(
      client,
      { types: SUBTYPES },
      parse
    );
    expect(result.trendlines).toEqual(trend("2026-10-01", "2026-10-15", 3));
  });

  it("drops trendlines when the bins are misaligned", async () => {
    const { client } = fakeClient((path) => {
      const params = paramsOf(path);
      if (params.has("types")) {
        throw new ApiError("Unrecognized key: types", BAD_REQUEST);
      }
      return summary({
        trendlines: trend(
          params.get("type") === DocumentType.Prd ? "2026-10-01" : "2026-10-02",
          "2026-10-15",
          1
        ),
      });
    });
    const result = await readDocumentSummaryWithSubtypeUnion(
      client,
      { types: SUBTYPES },
      parse
    );
    expect(result.trendlines).toBeUndefined();
  });

  it("drops trendlines when one fallback summary lacks them", async () => {
    const { client } = fakeClient((path) => {
      const params = paramsOf(path);
      if (params.has("types")) {
        throw new ApiError("Unrecognized key: types", BAD_REQUEST);
      }
      return params.get("type") === DocumentType.Prd
        ? summary({ trendlines: trend("2026-10-01", "2026-10-15", 1) })
        : summary();
    });
    const result = await readDocumentSummaryWithSubtypeUnion(
      client,
      { types: SUBTYPES },
      parse
    );
    expect(result.trendlines).toBeUndefined();
  });
});
