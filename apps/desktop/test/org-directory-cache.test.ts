import assert from "node:assert/strict";
import type { BasicUser } from "@repo/api/src/types/user";
import { afterEach, describe, test } from "vitest";
import {
  buildByUserFromCounts,
  buildByUserRollup,
  configureOrgDirectoryPersistence,
  ensureOrgDirectory,
  getOrgDirectorySnapshot,
  type OrgDirectoryPersistence,
  ownerDisplayName,
  resetOrgDirectoryCacheForTest,
  resolveOwner,
} from "../src/main/session/org-directory-cache.js";
import { displayUserName } from "../src/main/session/user-display-name.js";

function user(overrides: Partial<BasicUser> & { id: string }): BasicUser {
  return {
    email: `${overrides.id}@example.com`,
    firstName: null,
    lastName: null,
    avatarUrl: null,
    ...overrides,
  };
}

const ADA = user({ id: "u1", firstName: "Ada", lastName: "Lovelace" });
const SNAPSHOT = new Map<string, BasicUser>([[ADA.id, ADA]]);

const SHA256_HEX = /^[0-9a-f]{64}$/;

const ZERO = {
  inputTokens: 0,
  outputTokens: 0,
  cacheReadTokens: 0,
  cacheWriteTokens: 0,
  estimatedCost: 0,
};

function okUsersResponse(users: BasicUser[]): typeof fetch {
  return (async () =>
    new Response(JSON.stringify({ success: true, data: users }), {
      status: 200,
      headers: { "content-type": "application/json" },
    })) as unknown as typeof fetch;
}

const FETCH_OPTS = {
  getApiOrigin: () => "https://api.test",
  getApiKey: () => "sk_live_test",
};

const NOW = 1_780_000_000_000;

afterEach(() => {
  resetOrgDirectoryCacheForTest();
});

describe("resolveOwner", () => {
  test("returns null for a null/absent id", () => {
    assert.equal(resolveOwner(null, SNAPSHOT), null);
    assert.equal(resolveOwner(undefined, SNAPSHOT), null);
  });

  test("returns null when the id is not in the directory", () => {
    assert.equal(resolveOwner("nope", SNAPSHOT), null);
  });

  test("returns the resolved user on a hit", () => {
    assert.deepEqual(resolveOwner("u1", SNAPSHOT), ADA);
  });
});

describe("ownerDisplayName", () => {
  test("prefers the full name", () => {
    assert.equal(ownerDisplayName(ADA), "Ada Lovelace");
  });

  test("falls back to a single name part", () => {
    assert.equal(
      ownerDisplayName(user({ id: "u2", firstName: "Grace" })),
      "Grace"
    );
  });

  test("falls back to email when no name is present", () => {
    assert.equal(
      ownerDisplayName(user({ id: "u3", email: "hopper@example.com" })),
      "hopper@example.com"
    );
  });

  test("falls back to a single last-name part", () => {
    assert.equal(
      ownerDisplayName(user({ id: "u4", lastName: "Hopper" })),
      "Hopper"
    );
  });

  test("trims a whitespace-only name to fall back to email", () => {
    assert.equal(
      ownerDisplayName(
        user({
          id: "u5",
          firstName: "   ",
          lastName: null,
          email: "ws@example.com",
        })
      ),
      "ws@example.com"
    );
  });

  test("matches the shared displayUserName SSOT for every case", () => {
    const cases: BasicUser[] = [
      ADA,
      user({ id: "c1", firstName: "Grace" }),
      user({ id: "c2", lastName: "Hopper" }),
      user({ id: "c3", email: "only@example.com" }),
      user({ id: "c4", firstName: "  ", email: "ws@example.com" }),
    ];
    for (const u of cases) {
      assert.equal(ownerDisplayName(u), displayUserName(u));
    }
  });
});

describe("buildByUserRollup", () => {
  test("groups sessions by user, sums tokens, and joins identity", () => {
    const rollup = buildByUserRollup(
      [
        {
          userId: "u1",
          totals: { ...ZERO, inputTokens: 10, estimatedCost: 1 },
        },
        { userId: "u1", totals: { ...ZERO, inputTokens: 5, estimatedCost: 2 } },
      ],
      SNAPSHOT
    );
    assert.equal(rollup.length, 1);
    assert.deepEqual(
      {
        userId: rollup[0].userId,
        userName: rollup[0].userName,
        userEmail: rollup[0].userEmail,
        sessionCount: rollup[0].sessionCount,
        inputTokens: rollup[0].inputTokens,
        estimatedCost: rollup[0].estimatedCost,
      },
      {
        userId: "u1",
        userName: "Ada Lovelace",
        userEmail: "u1@example.com",
        sessionCount: 2,
        inputTokens: 15,
        estimatedCost: 3,
      }
    );
  });

  test("drops sessions with a null or unresolved owner", () => {
    const rollup = buildByUserRollup(
      [
        { userId: null, totals: ZERO },
        { userId: "ghost", totals: ZERO },
        { userId: "u1", totals: ZERO },
      ],
      SNAPSHOT
    );
    assert.deepEqual(
      rollup.map((r) => r.userId),
      ["u1"]
    );
  });

  test("orders by session count descending", () => {
    const bob = user({ id: "u2", firstName: "Bob" });
    const snapshot = new Map([...SNAPSHOT, [bob.id, bob]]);
    const rollup = buildByUserRollup(
      [
        { userId: "u1", totals: ZERO },
        { userId: "u2", totals: ZERO },
        { userId: "u2", totals: ZERO },
      ],
      snapshot
    );
    assert.deepEqual(
      rollup.map((r) => r.userId),
      ["u2", "u1"]
    );
  });
});

describe("ISS-10851 — tied owners order by userId on both desktop paths", () => {
  const TIE_SNAPSHOT = new Map<string, BasicUser>([
    ["u-a", user({ id: "u-a", firstName: "Test", lastName: "User" })],
    ["u-b", user({ id: "u-b", firstName: "Test", lastName: "User" })],
    ["u-c", user({ id: "u-c", firstName: "Test", lastName: "User" })],
  ]);

  test("buildByUserRollup breaks a tie on userId", () => {
    const rollup = buildByUserRollup(
      [
        { userId: "u-c", totals: ZERO },
        { userId: "u-b", totals: ZERO },
        { userId: "u-a", totals: ZERO },
      ],
      TIE_SNAPSHOT
    );
    assert.deepEqual(
      rollup.map((r) => r.userId),
      ["u-a", "u-b", "u-c"]
    );
    assert.equal(new Set(rollup.map((r) => r.userName)).size, 1);
  });

  test("buildByUserFromCounts breaks a tie on userId", () => {
    const rollup = buildByUserFromCounts(
      [
        { userId: "u-c", sessionCount: 3 },
        { userId: "u-a", sessionCount: 3 },
        { userId: "u-b", sessionCount: 3 },
      ],
      TIE_SNAPSHOT
    );
    assert.deepEqual(
      rollup.map((r) => r.userId),
      ["u-a", "u-b", "u-c"]
    );
  });

  test("session count still outranks the tiebreak", () => {
    const rollup = buildByUserFromCounts(
      [
        { userId: "u-a", sessionCount: 1 },
        { userId: "u-c", sessionCount: 2 },
      ],
      TIE_SNAPSHOT
    );
    assert.deepEqual(
      rollup.map((r) => r.userId),
      ["u-c", "u-a"]
    );
  });
});

describe("ensureOrgDirectory", () => {
  test("awaits and populates the snapshot on an empty cache", async () => {
    await ensureOrgDirectory(
      { ...FETCH_OPTS, fetchImpl: okUsersResponse([ADA]) },
      NOW
    );
    assert.deepEqual(resolveOwner("u1", getOrgDirectorySnapshot()), ADA);
  });

  test("serves the cached snapshot within the TTL (no refetch)", async () => {
    let calls = 0;
    const counting = (() => {
      calls += 1;
      return Promise.resolve(
        new Response(JSON.stringify({ success: true, data: [ADA] }), {
          status: 200,
        })
      );
    }) as unknown as typeof fetch;
    await ensureOrgDirectory({ ...FETCH_OPTS, fetchImpl: counting }, NOW);
    await ensureOrgDirectory(
      { ...FETCH_OPTS, fetchImpl: counting },
      NOW + 1000
    );
    assert.equal(calls, 1);
  });

  test("keeps serving null owners when the fetch fails", async () => {
    const failing = (() =>
      Promise.reject(new Error("offline"))) as unknown as typeof fetch;
    await ensureOrgDirectory({ ...FETCH_OPTS, fetchImpl: failing }, NOW);
    assert.equal(getOrgDirectorySnapshot().size, 0);
    assert.equal(resolveOwner("u1", getOrgDirectorySnapshot()), null);
  });

  test("a failed fetch does not re-await/re-fetch on the next list call within the backoff", async () => {
    let calls = 0;
    const failing = (() => {
      calls += 1;
      return Promise.reject(new Error("offline"));
    }) as unknown as typeof fetch;
    await ensureOrgDirectory({ ...FETCH_OPTS, fetchImpl: failing }, NOW);
    assert.equal(calls, 1);
    assert.equal(getOrgDirectorySnapshot().size, 0);
    await ensureOrgDirectory({ ...FETCH_OPTS, fetchImpl: failing }, NOW + 500);
    assert.equal(calls, 1);
    assert.equal(getOrgDirectorySnapshot().size, 0);
  });

  test("retries the failed fetch once the failure backoff elapses", async () => {
    let calls = 0;
    const flaky = (() => {
      calls += 1;
      if (calls === 1) {
        return Promise.reject(new Error("offline"));
      }
      return Promise.resolve(
        new Response(JSON.stringify({ success: true, data: [ADA] }), {
          status: 200,
        })
      );
    }) as unknown as typeof fetch;
    await ensureOrgDirectory({ ...FETCH_OPTS, fetchImpl: flaky }, NOW);
    assert.equal(calls, 1);
    await ensureOrgDirectory({ ...FETCH_OPTS, fetchImpl: flaky }, NOW + 60_000);
    assert.equal(calls, 2);
    assert.deepEqual(resolveOwner("u1", getOrgDirectorySnapshot()), ADA);
  });

  test("an empty (zero-user) fetch is also gated by the failure backoff", async () => {
    let calls = 0;
    const emptyOk = (() => {
      calls += 1;
      return Promise.resolve(
        new Response(JSON.stringify({ success: true, data: [] }), {
          status: 200,
        })
      );
    }) as unknown as typeof fetch;
    await ensureOrgDirectory({ ...FETCH_OPTS, fetchImpl: emptyOk }, NOW);
    assert.equal(calls, 1);
    assert.equal(getOrgDirectorySnapshot().size, 0);
    await ensureOrgDirectory({ ...FETCH_OPTS, fetchImpl: emptyOk }, NOW + 500);
    assert.equal(calls, 1);
  });

  test("is a no-op when origin or key is missing", async () => {
    await ensureOrgDirectory(
      {
        getApiOrigin: () => undefined,
        getApiKey: () => "sk_live_test",
        fetchImpl: okUsersResponse([ADA]),
      },
      NOW
    );
    assert.equal(getOrgDirectorySnapshot().size, 0);
  });

  test("clears the prior account's snapshot when the identity changes", async () => {
    const bob = user({ id: "u2", firstName: "Bob" });
    await ensureOrgDirectory(
      { ...FETCH_OPTS, fetchImpl: okUsersResponse([ADA]) },
      NOW
    );
    assert.deepEqual(resolveOwner("u1", getOrgDirectorySnapshot()), ADA);
    await ensureOrgDirectory(
      {
        getApiOrigin: () => "https://api-b.test",
        getApiKey: () => "sk_live_test",
        fetchImpl: okUsersResponse([bob]),
      },
      NOW + 1000
    );
    assert.equal(resolveOwner("u1", getOrgDirectorySnapshot()), null);
    assert.deepEqual(resolveOwner("u2", getOrgDirectorySnapshot()), bob);
  });

  test("clears the snapshot on sign-out (missing credentials)", async () => {
    await ensureOrgDirectory(
      { ...FETCH_OPTS, fetchImpl: okUsersResponse([ADA]) },
      NOW
    );
    assert.equal(getOrgDirectorySnapshot().size, 1);
    await ensureOrgDirectory(
      {
        getApiOrigin: () => "https://api.test",
        getApiKey: () => null,
        fetchImpl: okUsersResponse([ADA]),
      },
      NOW + 1000
    );
    assert.equal(getOrgDirectorySnapshot().size, 0);
  });

  test("does not commit an in-flight fetch for a since-switched identity", async () => {
    let origin = "https://api.test";
    let release: (() => void) | undefined;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const options = {
      getApiOrigin: () => origin,
      getApiKey: () => "sk_live_test",
      fetchImpl: (async () => {
        await gate;
        return new Response(JSON.stringify({ success: true, data: [ADA] }), {
          status: 200,
        });
      }) as unknown as typeof fetch,
    };
    const pending = ensureOrgDirectory(options, NOW);
    origin = "https://api-b.test";
    release?.();
    await pending;
    assert.equal(getOrgDirectorySnapshot().size, 0);
    assert.equal(resolveOwner("u1", getOrgDirectorySnapshot()), null);
  });
});

describe("org-directory persistence (FEA-3457)", () => {
  function makePersistence(seed?: {
    identityKey: string;
    users: BasicUser[];
  }): OrgDirectoryPersistence & {
    saves: { identityKey: string; users: BasicUser[] }[];
    clears: number;
    record: { identityKey: string; users: BasicUser[] } | null;
  } {
    const state = {
      record: seed ?? null,
      saves: [] as { identityKey: string; users: BasicUser[] }[],
      clears: 0,
      load() {
        return state.record;
      },
      save(record: { identityKey: string; users: BasicUser[] }) {
        state.record = record;
        state.saves.push(record);
      },
      clear() {
        state.record = null;
        state.clears += 1;
      },
    };
    return state;
  }

  async function captureFetchedRecord(): Promise<{
    identityKey: string;
    users: BasicUser[];
  } | null> {
    const store = makePersistence();
    configureOrgDirectoryPersistence(store);
    await ensureOrgDirectory(
      { ...FETCH_OPTS, fetchImpl: okUsersResponse([ADA]) },
      NOW
    );
    const record = store.record;
    resetOrgDirectoryCacheForTest();
    return record;
  }

  test("persists the directory on a successful fetch", async () => {
    const store = makePersistence();
    configureOrgDirectoryPersistence(store);
    await ensureOrgDirectory(
      { ...FETCH_OPTS, fetchImpl: okUsersResponse([ADA]) },
      NOW
    );
    assert.equal(store.saves.length, 1);
    const persistedKey = store.saves[0].identityKey;
    assert.ok(!persistedKey.includes("sk_live_test"));
    assert.ok(!persistedKey.includes("https://api.test"));
    assert.match(persistedKey, SHA256_HEX);
    assert.deepEqual(store.saves[0].users, [ADA]);
  });

  test("rehydrates a persisted snapshot on a cold start WITHOUT a live fetch", async () => {
    const record = await captureFetchedRecord();
    assert.ok(record);
    const store = makePersistence(record);
    configureOrgDirectoryPersistence(store);
    let fetchCalls = 0;
    const throwingFetch = (() => {
      fetchCalls += 1;
      return Promise.reject(new Error("offline"));
    }) as unknown as typeof fetch;

    await ensureOrgDirectory({ ...FETCH_OPTS, fetchImpl: throwingFetch }, NOW);

    assert.deepEqual(resolveOwner("u1", getOrgDirectorySnapshot()), ADA);
    assert.deepEqual(resolveOwner("u1", getOrgDirectorySnapshot()), ADA);
    assert.ok(fetchCalls <= 1);
  });

  test("a transient boot Loading state preserves the durable account snapshot", async () => {
    const admission = {
      userId: "user-a",
      organizationId: "org-a",
      generation: 1,
    };
    const store = makePersistence();
    configureOrgDirectoryPersistence(store);
    await ensureOrgDirectory(
      {
        getApiOrigin: () => "https://api.test",
        getAccountAdmission: () => admission,
        getAccessToken: () => Promise.resolve("session-token"),
        isAuthoritativelySignedOut: () => false,
        fetchImpl: okUsersResponse([ADA]),
      },
      NOW
    );
    const persisted = store.record;
    assert.ok(persisted);
    resetOrgDirectoryCacheForTest();
    const coldStore = makePersistence(persisted);
    configureOrgDirectoryPersistence(coldStore);
    let currentAdmission: typeof admission | null = null;
    const options = {
      getApiOrigin: () => "https://api.test",
      getAccountAdmission: () => currentAdmission,
      getAccessToken: () => Promise.resolve(null),
      isAuthoritativelySignedOut: () => false,
      fetchImpl: (() =>
        Promise.reject(new Error("offline"))) as unknown as typeof fetch,
    };

    await ensureOrgDirectory(options, NOW + 1000);
    assert.equal(coldStore.clears, 0);
    currentAdmission = admission;
    await ensureOrgDirectory(options, NOW + 2000);

    assert.deepEqual(resolveOwner("u1", getOrgDirectorySnapshot()), ADA);
  });

  test("does NOT rehydrate a persisted snapshot from a different identity", async () => {
    const record = await captureFetchedRecord();
    assert.ok(record);
    const store = makePersistence(record);
    configureOrgDirectoryPersistence(store);
    await ensureOrgDirectory(
      {
        getApiOrigin: () => "https://api-B.test",
        getApiKey: () => "sk_live_B",
        fetchImpl: (() =>
          Promise.reject(new Error("offline"))) as unknown as typeof fetch,
      },
      NOW
    );
    assert.equal(getOrgDirectorySnapshot().size, 0);
    assert.equal(resolveOwner("u1", getOrgDirectorySnapshot()), null);
  });

  test("clears the persisted snapshot on sign-out", async () => {
    const record = await captureFetchedRecord();
    assert.ok(record);
    const store = makePersistence(record);
    configureOrgDirectoryPersistence(store);
    await ensureOrgDirectory(
      { ...FETCH_OPTS, fetchImpl: okUsersResponse([ADA]) },
      NOW
    );
    assert.equal(getOrgDirectorySnapshot().size, 1);
    await ensureOrgDirectory(
      {
        getApiOrigin: () => "https://api.test",
        getApiKey: () => null,
        fetchImpl: okUsersResponse([ADA]),
      },
      NOW + 1000
    );
    assert.equal(getOrgDirectorySnapshot().size, 0);
    assert.ok(store.clears >= 1);
    assert.equal(store.record, null);
  });

  test("survives a full cold-start cycle: fetch -> persist -> reset -> rehydrate", async () => {
    const store = makePersistence();
    configureOrgDirectoryPersistence(store);
    await ensureOrgDirectory(
      { ...FETCH_OPTS, fetchImpl: okUsersResponse([ADA]) },
      NOW
    );
    assert.deepEqual(resolveOwner("u1", getOrgDirectorySnapshot()), ADA);
    const persisted = store.record;
    assert.ok(persisted);

    resetOrgDirectoryCacheForTest();
    assert.equal(getOrgDirectorySnapshot().size, 0);
    configureOrgDirectoryPersistence(makePersistence(persisted ?? undefined));

    await ensureOrgDirectory(
      {
        ...FETCH_OPTS,
        fetchImpl: (() =>
          Promise.reject(new Error("offline"))) as unknown as typeof fetch,
      },
      NOW + 10 * 60 * 1000
    );
    assert.deepEqual(resolveOwner("u1", getOrgDirectorySnapshot()), ADA);
  });

  test("tolerates a throwing persistence store (degrades to in-memory)", async () => {
    const brokenStore: OrgDirectoryPersistence = {
      load() {
        throw new Error("corrupt store");
      },
      save() {
        throw new Error("read-only disk");
      },
      clear() {
        throw new Error("locked");
      },
    };
    configureOrgDirectoryPersistence(brokenStore);
    await ensureOrgDirectory(
      { ...FETCH_OPTS, fetchImpl: okUsersResponse([ADA]) },
      NOW
    );
    assert.deepEqual(resolveOwner("u1", getOrgDirectorySnapshot()), ADA);
  });
});
