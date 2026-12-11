import { afterEach, describe, expect, test } from "vitest";
import {
  type FacetFilterParamMap,
  initialFacetParamsSource,
  parseFacetFilterParams,
  writeFacetFilterParams,
} from "../facet-filter-params";

type TestFilters = {
  statuses: string[];
  owners: string[];
};

const DEFAULTS: TestFilters = { statuses: [], owners: [] };

const PARAM_MAP: FacetFilterParamMap<TestFilters> = {
  statuses: "status",
  owners: "owner",
};

describe("writeFacetFilterParams", () => {
  test("writes one repeated param per selected value and preserves unrelated params", () => {
    const params = new URLSearchParams("page=3&search=fix");

    writeFacetFilterParams(
      params,
      { statuses: ["open", "merged"], owners: ["alex"] },
      PARAM_MAP
    );

    expect(params.getAll("status")).toEqual(["open", "merged"]);
    expect(params.getAll("owner")).toEqual(["alex"]);
    expect(params.get("page")).toBe("3");
    expect(params.get("search")).toBe("fix");
  });

  test("replaces previous values and deletes params for cleared facets", () => {
    const params = new URLSearchParams(
      "status=open&status=merged&owner=alex&page=2"
    );

    writeFacetFilterParams(
      params,
      { statuses: ["closed"], owners: [] },
      PARAM_MAP
    );

    expect(params.getAll("status")).toEqual(["closed"]);
    expect(params.has("owner")).toBe(false);
    expect(params.get("page")).toBe("2");
  });
});

describe("parseFacetFilterParams", () => {
  test("round-trips what writeFacetFilterParams wrote", () => {
    const filters: TestFilters = {
      statuses: ["open", "merged"],
      owners: ["acme/web team"],
    };
    const params = new URLSearchParams();
    writeFacetFilterParams(params, filters, PARAM_MAP);

    const reparsed = parseFacetFilterParams(
      new URLSearchParams(params.toString()),
      DEFAULTS,
      PARAM_MAP
    );

    expect(reparsed).toEqual(filters);
  });

  test("returns the defaults object itself when no facet param is present", () => {
    const parsed = parseFacetFilterParams(
      new URLSearchParams("page=4&search=x"),
      DEFAULTS,
      PARAM_MAP
    );

    expect(parsed).toBe(DEFAULTS);
  });

  test("keeps per-facet defaults for facets without params", () => {
    const parsed = parseFacetFilterParams(
      new URLSearchParams("status=open"),
      DEFAULTS,
      PARAM_MAP
    );

    expect(parsed).toEqual({ statuses: ["open"], owners: [] });
    expect(parsed).not.toBe(DEFAULTS);
  });

  test("drops empty and duplicate values", () => {
    const parsed = parseFacetFilterParams(
      new URLSearchParams("status=&status=open&status=open"),
      DEFAULTS,
      PARAM_MAP
    );

    expect(parsed).toEqual({ statuses: ["open"], owners: [] });
  });
});

describe("initialFacetParamsSource", () => {
  afterEach(() => {
    globalThis.history.replaceState(null, "", "/");
  });

  test("prefers a populated snapshot over the browser URL", () => {
    globalThis.history.replaceState(null, "", "/sessions?status=merged");
    const snapshot = new URLSearchParams("status=open");

    expect(initialFacetParamsSource(snapshot, "/sessions")).toBe(snapshot);
  });

  test("falls back to the browser URL when the snapshot is still empty", () => {
    globalThis.history.replaceState(null, "", "/sessions?status=open&owner=a");
    const source = initialFacetParamsSource(new URLSearchParams(), "/sessions");

    expect(source.getAll("status")).toEqual(["open"]);
    expect(source.getAll("owner")).toEqual(["a"]);
  });

  test("returns the empty snapshot itself when the browser URL has no query", () => {
    const snapshot = new URLSearchParams();

    expect(initialFacetParamsSource(snapshot, "/")).toBe(snapshot);
  });

  test("ignores a browser URL that belongs to another surface", () => {
    globalThis.history.replaceState(
      null,
      "",
      "/closedloop-ai/sessions?owner=019c24ff-4a67-74ae-bd2a-6f990ee13cca"
    );
    const snapshot = new URLSearchParams();

    expect(initialFacetParamsSource(snapshot, "/closedloop-ai/branches")).toBe(
      snapshot
    );
  });

  test("still restores a deep link when the browser URL is this surface", () => {
    globalThis.history.replaceState(
      null,
      "",
      "/closedloop-ai/branches?owner=closedloop%3A019c24ff"
    );
    const source = initialFacetParamsSource(
      new URLSearchParams(),
      "/closedloop-ai/branches"
    );

    expect(source.getAll("owner")).toEqual(["closedloop:019c24ff"]);
  });
});
