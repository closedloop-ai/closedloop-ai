import { describe, expect, it, vi } from "vitest";
import { queryCacheScopeOf } from "../query-cache-scope";
import {
  DEFAULT_QUERY_STALE_TIME_MS,
  makeQueryClient,
  setQueryCacheScope,
} from "../query-client";

const ORG_A = queryCacheScopeOf("user-1", "org-a");
const ORG_B = queryCacheScopeOf("user-1", "org-b");

const DOCUMENTS_LIST_KEY = ["documents", "list", { status: "draft" }] as const;

function read(
  client: ReturnType<typeof makeQueryClient>,
  queryKey: readonly unknown[],
  queryFn: () => Promise<string>
) {
  return client.fetchQuery({
    queryKey,
    queryFn,
    staleTime: DEFAULT_QUERY_STALE_TIME_MS,
  });
}

describe("queryCacheScopeOf", () => {
  it("leaves the cache unscoped when there is no resolved user", () => {
    expect(queryCacheScopeOf(null, "org-a")).toBeNull();
    expect(queryCacheScopeOf(undefined, undefined)).toBeNull();
  });
});

describe("cross-organization cache identity", () => {
  it("does not let an org-A entry satisfy an org-B read of the same family", () => {
    const client = makeQueryClient();

    setQueryCacheScope(client, ORG_A);
    client.setQueryData(DOCUMENTS_LIST_KEY, "org-a-documents");

    setQueryCacheScope(client, ORG_B);
    expect(client.getQueryData(DOCUMENTS_LIST_KEY)).toBeUndefined();

    setQueryCacheScope(client, ORG_A);
    expect(client.getQueryData(DOCUMENTS_LIST_KEY)).toBe("org-a-documents");
  });

  it("issues a request in org B where org A is served from cache", async () => {
    const client = makeQueryClient();
    const queryFn = vi
      .fn<() => Promise<string>>()
      .mockResolvedValue("fetched-rows");

    setQueryCacheScope(client, ORG_A);
    client.setQueryData(DOCUMENTS_LIST_KEY, "org-a-rows");

    await expect(read(client, DOCUMENTS_LIST_KEY, queryFn)).resolves.toBe(
      "org-a-rows"
    );
    expect(queryFn).not.toHaveBeenCalled();

    setQueryCacheScope(client, ORG_B);
    await expect(read(client, DOCUMENTS_LIST_KEY, queryFn)).resolves.toBe(
      "fetched-rows"
    );
    expect(queryFn).toHaveBeenCalledTimes(1);
  });

  it("does not let one user's entry satisfy another user's read in the same org", () => {
    const client = makeQueryClient();

    setQueryCacheScope(client, queryCacheScopeOf("user-1", "org-a"));
    client.setQueryData(DOCUMENTS_LIST_KEY, "user-1-documents");

    setQueryCacheScope(client, queryCacheScopeOf("user-2", "org-a"));
    expect(client.getQueryData(DOCUMENTS_LIST_KEY)).toBeUndefined();

    setQueryCacheScope(client, queryCacheScopeOf("user-1", "org-a"));
    expect(client.getQueryData(DOCUMENTS_LIST_KEY)).toBe("user-1-documents");
  });

  it("isolates a brand-new family whose key factory was never folded", () => {
    const newFamilyKey = ["widgets", "list", { ownerId: "team-9" }] as const;
    const client = makeQueryClient();

    setQueryCacheScope(client, ORG_A);
    client.setQueryData(newFamilyKey, "org-a-widgets");

    setQueryCacheScope(client, ORG_B);
    expect(client.getQueryData(newFamilyKey)).toBeUndefined();

    setQueryCacheScope(client, ORG_A);
    expect(client.getQueryData(newFamilyKey)).toBe("org-a-widgets");
  });

  it("keeps unscoped prefix invalidation reaching a scoped entry", async () => {
    const client = makeQueryClient();
    const queryFn = vi
      .fn<() => Promise<string>>()
      .mockResolvedValue("fresh-rows");

    setQueryCacheScope(client, ORG_A);
    await read(client, DOCUMENTS_LIST_KEY, queryFn);

    await client.invalidateQueries({ queryKey: ["documents", "list"] });
    expect(client.getQueryState(DOCUMENTS_LIST_KEY)?.isInvalidated).toBe(true);
  });

  it("keeps an exact filter reaching a scoped entry", async () => {
    const client = makeQueryClient();

    setQueryCacheScope(client, ORG_A);
    client.setQueryData(DOCUMENTS_LIST_KEY, "org-a-rows");

    expect(
      client.getQueryCache().find({ queryKey: DOCUMENTS_LIST_KEY })
    ).toBeDefined();

    await client.invalidateQueries({
      queryKey: DOCUMENTS_LIST_KEY,
      exact: true,
    });
    expect(client.getQueryState(DOCUMENTS_LIST_KEY)?.isInvalidated).toBe(true);
  });

  it("does not share the pre-identity slot between two identities", () => {
    const client = makeQueryClient();

    setQueryCacheScope(client, null);
    client.setQueryData(DOCUMENTS_LIST_KEY, "user-1-rows");

    setQueryCacheScope(client, ORG_A);
    setQueryCacheScope(client, null);

    expect(client.getQueryData(DOCUMENTS_LIST_KEY)).toBeUndefined();
  });

  it("keeps one pre-identity window reading its own writes", () => {
    const client = makeQueryClient();

    setQueryCacheScope(client, null);
    client.setQueryData(DOCUMENTS_LIST_KEY, "pre-identity-rows");
    setQueryCacheScope(client, null);

    expect(client.getQueryData(DOCUMENTS_LIST_KEY)).toBe("pre-identity-rows");
  });

  it("stops serving an organization's entries once the identity is dropped", () => {
    const client = makeQueryClient();

    setQueryCacheScope(client, ORG_A);
    client.setQueryData(DOCUMENTS_LIST_KEY, "org-a-documents");

    setQueryCacheScope(client, null);
    expect(client.getQueryData(DOCUMENTS_LIST_KEY)).toBeUndefined();
  });
});
