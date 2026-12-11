import { ARTIFACT_STATUS_ROOT } from "@repo/api/src/types/artifact-status";
import { ListPageMode } from "@repo/api/src/types/list-page-contract";
import { describe, expect, it } from "vitest";
import {
  documentsPagedListFixture,
  documentsPagedRefetchRoutes,
} from "../stories/surfaces-v2/fixtures/documents-list-fixtures";

const INVALID_LIMIT = /Invalid Documents keyset story page size/;
const INVALID_CURSOR = /Invalid Documents keyset story cursor/;

function respond(params: Record<string, string>) {
  const route = documentsPagedRefetchRoutes().routes.find(
    (candidate) => candidate.method === "GET" && candidate.path === "/documents"
  );
  if (!route) {
    throw new Error("The paged routes need GET /documents");
  }
  return route.respond({
    pathname: "/documents",
    search: "",
    searchParams: new URLSearchParams(params),
    method: "GET",
    body: undefined,
  });
}

describe("documentsPagedRefetchRoutes GET /documents", () => {
  it("answers the bare paged fixture for a non-keyset read", () => {
    expect(respond({})).toBe(documentsPagedListFixture);
  });

  it("rejects a keyset page size below 1", () => {
    expect(() =>
      respond({ pageMode: ListPageMode.Keyset, limit: "0" })
    ).toThrow(INVALID_LIMIT);
  });

  it("answers an empty page for any group other than In Progress", () => {
    expect(
      respond({
        pageMode: ListPageMode.Keyset,
        limit: "5",
        groupKey: ARTIFACT_STATUS_ROOT.Done,
      })
    ).toMatchObject({ items: [], total: 0, hasMore: false });
  });

  it("rejects a negative cursor", () => {
    expect(() =>
      respond({ pageMode: ListPageMode.Keyset, limit: "5", cursor: "-1" })
    ).toThrow(INVALID_CURSOR);
  });
});
