import { describe, expect, it } from "vitest";
import {
  ApiKeyAuthorizationStatus,
  readApiKeyAuthorization,
} from "../api-key-authorization";
import { ApiKeySource } from "../generated/enums";
import type { TransactionClient } from "../generated/internal/prismaNamespace";

const NOW = new Date("2026-11-26T03:00:00.000Z");
const KEY_HASH = "hash_abc";
const KEY_ID = "key_1";
const USER_ID = "00000000-0000-4000-8000-000000000001";
const ORG_ID = "00000000-0000-4000-8000-000000000002";

const ACTIVE_KEY_ROW = {
  id: KEY_ID,
  userId: USER_ID,
  organizationId: ORG_ID,
  scopes: ["read", "write"],
  source: ApiKeySource.DESKTOP_MANAGED,
  gatewayId: "gw_1",
  boundPublicKey: "pk_1",
  userActive: true,
  clerkUserId: "user_clerk",
  organizationActive: true,
  organizationClerkId: "org_clerk",
};

const INACTIVE_IDS = {
  apiKeyId: KEY_ID,
  userId: USER_ID,
  organizationId: ORG_ID,
};

describe("readApiKeyAuthorization", () => {
  it("binds the key hash and the clock into the one query", async () => {
    const { db, calls } = fakeDb([]);
    await readApiKeyAuthorization(db, KEY_HASH, NOW);
    expect(calls).toEqual([[KEY_HASH, NOW]]);
  });

  it("reports a key with no usable row as unusable", async () => {
    const { db } = fakeDb([]);
    await expect(readApiKeyAuthorization(db, KEY_HASH, NOW)).resolves.toEqual({
      status: ApiKeyAuthorizationStatus.KeyUnusable,
    });
  });

  it("authorizes an active member of an active organization", async () => {
    const { db } = fakeDb([ACTIVE_KEY_ROW]);
    await expect(readApiKeyAuthorization(db, KEY_HASH, NOW)).resolves.toEqual({
      status: ApiKeyAuthorizationStatus.Authorized,
      key: {
        id: KEY_ID,
        userId: USER_ID,
        organizationId: ORG_ID,
        scopes: ["read", "write"],
        source: ApiKeySource.DESKTOP_MANAGED,
        gatewayId: "gw_1",
        boundPublicKey: "pk_1",
        clerkUserId: "user_clerk",
        organizationClerkId: "org_clerk",
      },
    });
  });

  it("refuses a member whose user row is inactive", async () => {
    const { db } = fakeDb([{ ...ACTIVE_KEY_ROW, userActive: false }]);
    await expect(readApiKeyAuthorization(db, KEY_HASH, NOW)).resolves.toEqual({
      status: ApiKeyAuthorizationStatus.UserInactive,
      ...INACTIVE_IDS,
    });
  });

  it("refuses a key whose user row is missing from its organization", async () => {
    const { db } = fakeDb([
      { ...ACTIVE_KEY_ROW, userActive: null, clerkUserId: null },
    ]);
    await expect(readApiKeyAuthorization(db, KEY_HASH, NOW)).resolves.toEqual({
      status: ApiKeyAuthorizationStatus.UserInactive,
      ...INACTIVE_IDS,
    });
  });

  it("refuses an active user row that carries no Clerk id", async () => {
    const { db } = fakeDb([{ ...ACTIVE_KEY_ROW, clerkUserId: null }]);
    await expect(readApiKeyAuthorization(db, KEY_HASH, NOW)).resolves.toEqual({
      status: ApiKeyAuthorizationStatus.UserInactive,
      ...INACTIVE_IDS,
    });
  });

  it("refuses an active member of an inactive organization", async () => {
    const { db } = fakeDb([{ ...ACTIVE_KEY_ROW, organizationActive: false }]);
    await expect(readApiKeyAuthorization(db, KEY_HASH, NOW)).resolves.toEqual({
      status: ApiKeyAuthorizationStatus.OrganizationInactive,
      ...INACTIVE_IDS,
    });
  });

  it("refuses an active organization row that carries no Clerk id", async () => {
    const { db } = fakeDb([{ ...ACTIVE_KEY_ROW, organizationClerkId: null }]);
    await expect(readApiKeyAuthorization(db, KEY_HASH, NOW)).resolves.toEqual({
      status: ApiKeyAuthorizationStatus.OrganizationInactive,
      ...INACTIVE_IDS,
    });
  });
});

function fakeDb(rows: readonly object[]) {
  const calls: unknown[][] = [];
  const queryRaw = (_strings: TemplateStringsArray, ...values: unknown[]) => {
    calls.push(values);
    return Promise.resolve(rows);
  };
  const db = { $queryRaw: queryRaw } as unknown as Pick<
    TransactionClient,
    "$queryRaw"
  >;
  return { db, calls };
}
