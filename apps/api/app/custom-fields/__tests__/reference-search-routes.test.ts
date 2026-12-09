import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  authContext: {
    clerkOrgId: "clerk-org-1",
    clerkUserId: "clerk-user-1",
    user: { id: "user-1", organizationId: "org-1" },
  },
  authOptions: [] as unknown[],
  service: {
    searchTargets: vi.fn(),
    resolveTargets: vi.fn(),
    resolveLabels: vi.fn(),
  },
}));

vi.mock("@/lib/auth/with-any-auth", () => ({
  withAnyAuth: (
    handler: (...args: unknown[]) => Promise<Response>,
    options?: unknown
  ) => {
    mocks.authOptions.push(options);
    return (request: NextRequest, context: { params: Promise<unknown> }) =>
      handler(mocks.authContext, request, context?.params);
  },
}));

vi.mock("@/app/custom-fields/reference-search-service", async () => {
  const actual = await import("@/app/custom-fields/reference-search-service");
  return {
    referenceSearchService: mocks.service,
    DisallowedReferenceSourceError: actual.DisallowedReferenceSourceError,
    ReferenceFieldNotFoundError: actual.ReferenceFieldNotFoundError,
  };
});

import {
  REFERENCE_RESOLVE_MAX_IDS,
  REFERENCE_SEARCH_MAX_LIMIT,
  ReferenceTargetSource,
} from "@repo/api/src/types/custom-field";
import { LIST_QUERY_MAX_VALUES_PER_CLAUSE } from "@repo/api/src/types/list-query-expression";
import { GET } from "../[id]/reference-targets/route";
import {
  DisallowedReferenceSourceError,
  ReferenceFieldNotFoundError,
} from "../reference-search-service";
import { POST } from "../references/resolve/route";
import { MAX_REFERENCE_TARGET_SOURCES } from "../validators";

const FIELD_ID = "22222222-2222-4222-8222-222222222222";
const TARGET_ID = "11111111-1111-4111-8111-111111111111";
const ORG_ID = "org-1";

const EMPTY_SEARCH = { targets: [], hasMore: false };
const EMPTY_RESOLVE = { targets: [], unresolvable: [] };

function callSearchAs(fieldId: string, query: string): Promise<Response> {
  const request = new NextRequest(
    `https://api.test/custom-fields/${fieldId}/reference-targets${query}`
  );
  return GET(request, {
    params: Promise.resolve({ id: fieldId }),
  }) as unknown as Promise<Response>;
}

function callSearch(query: string): Promise<Response> {
  return callSearchAs(FIELD_ID, query);
}

function callResolve(body: unknown): Promise<Response> {
  const request = new NextRequest(
    "https://api.test/custom-fields/references/resolve",
    { method: "POST", body: JSON.stringify(body) }
  );
  return POST(request, {
    params: Promise.resolve({}),
  }) as unknown as Promise<Response>;
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.service.searchTargets.mockResolvedValue(EMPTY_SEARCH);
  mocks.service.resolveTargets.mockResolvedValue(EMPTY_RESOLVE);
  mocks.service.resolveLabels.mockResolvedValue({
    labelMatches: [],
    ambiguousLabels: [],
  });
});

describe("GET /custom-fields/:id/reference-targets input validation", () => {
  it("rejects a limit above the server cap", async () => {
    const response = await callSearch(
      `?limit=${REFERENCE_SEARCH_MAX_LIMIT + 1}`
    );

    expect(response.status).toBe(400);
    expect(mocks.service.searchTargets).not.toHaveBeenCalled();
  });

  it("accepts a limit at the cap", async () => {
    const response = await callSearch(`?limit=${REFERENCE_SEARCH_MAX_LIMIT}`);

    expect(response.status).toBe(200);
    expect(mocks.service.searchTargets).toHaveBeenCalledTimes(1);
  });

  it("rejects a limit of zero", async () => {
    const response = await callSearch("?limit=0");

    expect(response.status).toBe(400);
    expect(mocks.service.searchTargets).not.toHaveBeenCalled();
  });

  it("rejects a non-numeric limit rather than passing NaN through", async () => {
    const response = await callSearch("?limit=abc");

    expect(response.status).toBe(400);
    expect(mocks.service.searchTargets).not.toHaveBeenCalled();
  });

  it("rejects a source outside the enum", async () => {
    const response = await callSearch("?sources=NOT_A_SOURCE");

    expect(response.status).toBe(400);
    expect(mocks.service.searchTargets).not.toHaveBeenCalled();
  });

  it("rejects more repeated sources than there are legal sources", async () => {
    const repeated = Array.from(
      { length: MAX_REFERENCE_TARGET_SOURCES + 1 },
      () => `sources=${ReferenceTargetSource.Issue}`
    ).join("&");
    const response = await callSearch(`?${repeated}`);

    expect(response.status).toBe(400);
    expect(mocks.service.searchTargets).not.toHaveBeenCalled();
  });

  it("accepts every legal source at once", async () => {
    const all = Object.values(ReferenceTargetSource);
    const response = await callSearch(
      `?${all.map((source) => `sources=${source}`).join("&")}`
    );

    expect(response.status).toBe(200);
    expect(mocks.service.searchTargets.mock.calls[0][0].sources).toEqual(all);
  });

  it("caps sources at the number of legal values, so OR branches cannot exceed it", () => {
    expect(MAX_REFERENCE_TARGET_SOURCES).toBe(
      Object.values(ReferenceTargetSource).length
    );
  });

  it("rejects a malformed excludeEntityId", async () => {
    const response = await callSearch("?excludeEntityId=not-a-uuid");

    expect(response.status).toBe(400);
    expect(mocks.service.searchTargets).not.toHaveBeenCalled();
  });

  it("rejects a misspelled limit instead of searching under the default", async () => {
    const response = await callSearch("?limt=5");

    expect(response.status).toBe(400);
    expect(mocks.service.searchTargets).not.toHaveBeenCalled();
  });

  it("rejects a misspelled sources filter instead of widening the search", async () => {
    const response = await callSearch(`?source=${ReferenceTargetSource.Issue}`);

    expect(response.status).toBe(400);
    expect(mocks.service.searchTargets).not.toHaveBeenCalled();
  });

  it("rejects a malformed field id with 400 rather than a 500 from the driver", async () => {
    mocks.service.searchTargets.mockRejectedValue(
      new Error('invalid input syntax for type uuid: "not-a-uuid"')
    );

    const response = await callSearchAs("not-a-uuid", "");

    expect(response.status).toBe(400);
    expect(mocks.service.searchTargets).not.toHaveBeenCalled();
  });

  it("accepts the uuid v7 shape the id column actually stores", async () => {
    const response = await callSearchAs(
      "019c435c-9d43-747e-8d26-7b377f2c45c5",
      ""
    );

    expect(response.status).toBe(200);
    expect(mocks.service.searchTargets).toHaveBeenCalledTimes(1);
  });

  it("still accepts every parameter the route implements", async () => {
    const response = await callSearch(
      `?query=grid&sources=${ReferenceTargetSource.Issue}&limit=5&excludeEntityId=${TARGET_ID}`
    );

    expect(response.status).toBe(200);
    expect(mocks.service.searchTargets).toHaveBeenCalledTimes(1);
  });
});

describe("GET /custom-fields/:id/reference-targets wiring", () => {
  it("forwards the parsed query to the service with the authenticated org", async () => {
    await callSearch(
      `?query=grid&sources=${ReferenceTargetSource.Issue}&limit=5&excludeEntityId=${TARGET_ID}`
    );

    expect(mocks.service.searchTargets).toHaveBeenCalledWith({
      fieldId: FIELD_ID,
      organizationId: ORG_ID,
      query: "grid",
      sources: [ReferenceTargetSource.Issue],
      limit: 5,
      excludeEntityId: TARGET_ID,
    });
  });

  it("normalizes a repeated sources param into a list", async () => {
    await callSearch(
      `?sources=${ReferenceTargetSource.Issue}&sources=${ReferenceTargetSource.Branch}`
    );

    expect(mocks.service.searchTargets.mock.calls[0][0].sources).toEqual([
      ReferenceTargetSource.Issue,
      ReferenceTargetSource.Branch,
    ]);
  });

  it("returns the service payload unchanged", async () => {
    const payload = {
      targets: [
        {
          id: TARGET_ID,
          slug: "ISS-1",
          name: "An issue",
          artifactType: "DOCUMENT",
          subtype: "FEATURE",
          status: "TODO",
        },
      ],
      hasMore: true,
    };
    mocks.service.searchTargets.mockResolvedValue(payload);

    const response = await callSearch("?query=iss");

    expect(response.status).toBe(200);
    expect((await response.json()).data).toEqual(payload);
  });

  it("maps an unknown field to 404", async () => {
    mocks.service.searchTargets.mockRejectedValue(
      new ReferenceFieldNotFoundError(FIELD_ID)
    );

    expect((await callSearch("")).status).toBe(404);
  });

  it("maps a disallowed source to 400, not 500", async () => {
    mocks.service.searchTargets.mockRejectedValue(
      new DisallowedReferenceSourceError("nope")
    );

    expect((await callSearch("")).status).toBe(400);
  });
});

describe("POST /custom-fields/references/resolve", () => {
  it("rejects labels without a field or above the clause cap", async () => {
    const missingField = await callResolve({
      targetIds: [],
      labels: ["Plan A"],
    });
    expect(missingField.status).toBe(400);
    const tooMany = await callResolve({
      targetIds: [],
      fieldId: FIELD_ID,
      labels: Array.from(
        { length: LIST_QUERY_MAX_VALUES_PER_CLAUSE + 1 },
        (_, index) => `Plan ${index}`
      ),
    });
    expect(tooMany.status).toBe(400);
    expect(mocks.service.resolveLabels).not.toHaveBeenCalled();
  });

  it("uses the authenticated organization for exact label resolution", async () => {
    mocks.service.resolveLabels.mockResolvedValue({
      labelMatches: [{ label: "Plan A", id: TARGET_ID }],
      ambiguousLabels: [],
    });
    const response = await callResolve({
      targetIds: [],
      fieldId: FIELD_ID,
      labels: ["Plan A"],
    });
    expect(response.status).toBe(200);
    expect(mocks.service.resolveLabels).toHaveBeenCalledWith(
      FIELD_ID,
      ["Plan A"],
      ORG_ID
    );
    expect((await response.json()).data).toEqual({
      ...EMPTY_RESOLVE,
      labelMatches: [{ label: "Plan A", id: TARGET_ID }],
      ambiguousLabels: [],
    });
  });
  it("returns ambiguity beside ID evidence without choosing an operand", async () => {
    mocks.service.resolveTargets.mockResolvedValue({
      targets: [{ id: TARGET_ID }],
      unresolvable: [],
    });
    mocks.service.resolveLabels.mockResolvedValue({
      labelMatches: [],
      ambiguousLabels: [TARGET_ID],
    });
    const response = await callResolve({
      targetIds: [TARGET_ID],
      fieldId: FIELD_ID,
      labels: [TARGET_ID],
    });
    expect(response.status).toBe(200);
    expect(mocks.service.resolveTargets).toHaveBeenCalledWith(
      [TARGET_ID],
      ORG_ID
    );
    expect((await response.json()).data).toEqual({
      targets: [{ id: TARGET_ID }],
      unresolvable: [],
      labelMatches: [],
      ambiguousLabels: [TARGET_ID],
    });
  });
  it("rejects a target id that is not an artifact id", async () => {
    const response = await callResolve({ targetIds: ["not-a-uuid"] });

    expect(response.status).toBe(400);
    expect(mocks.service.resolveTargets).not.toHaveBeenCalled();
  });

  it("rejects a batch larger than the cap", async () => {
    const response = await callResolve({
      targetIds: Array.from(
        { length: REFERENCE_RESOLVE_MAX_IDS + 1 },
        (_, i) => `${String(i).padStart(8, "0")}-1111-4111-8111-111111111111`
      ),
    });

    expect(response.status).toBe(400);
    expect(mocks.service.resolveTargets).not.toHaveBeenCalled();
  });

  it("rejects a missing targetIds field", async () => {
    const response = await callResolve({});

    expect(response.status).toBe(400);
    expect(mocks.service.resolveTargets).not.toHaveBeenCalled();
  });

  it("accepts an empty batch as a no-op", async () => {
    const response = await callResolve({ targetIds: [] });

    expect(response.status).toBe(200);
    expect(mocks.service.resolveTargets).toHaveBeenCalledWith([], ORG_ID);
  });

  it("forwards the ids with the authenticated org", async () => {
    await callResolve({ targetIds: [TARGET_ID] });

    expect(mocks.service.resolveTargets).toHaveBeenCalledWith(
      [TARGET_ID],
      ORG_ID
    );
  });

  it("returns both buckets to the caller", async () => {
    const payload = { targets: [], unresolvable: [TARGET_ID] };
    mocks.service.resolveTargets.mockResolvedValue(payload);

    const response = await callResolve({ targetIds: [TARGET_ID] });

    expect((await response.json()).data).toEqual(payload);
  });

  it("declares the read scope so a read-only API key is not locked out", () => {
    expect(mocks.authOptions).toContainEqual({ requiredScopes: ["read"] });
  });
});
