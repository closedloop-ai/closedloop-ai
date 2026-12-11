import { DocumentStatus } from "@repo/api/src/types/document";
import { describe, expect, it } from "vitest";
import { documentsListRoutes } from "../stories/surfaces-v2/fixtures/documents-list-fixtures";

describe("documentsListRoutes status write", () => {
  it("answers an empty object when the PUT targets no listed document", async () => {
    const routes = documentsListRoutes([]);
    const route = routes.find(
      (candidate) =>
        candidate.method === "PUT" && candidate.path === "/documents/*"
    );
    const response = await route?.respond({
      pathname: "/documents/doc-missing",
      search: "",
      searchParams: new URLSearchParams(),
      method: "PUT",
      body: { status: DocumentStatus.Approved },
    });
    expect(response).toEqual({});
    const list = routes.find(
      (candidate) =>
        candidate.method === "GET" && candidate.path === "/documents"
    );
    expect(
      await list?.respond({
        pathname: "/documents",
        search: "",
        searchParams: new URLSearchParams(),
        method: "GET",
        body: undefined,
      })
    ).toEqual([]);
  });
});
