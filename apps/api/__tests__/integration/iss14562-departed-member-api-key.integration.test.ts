import {
  generateKeyPairSync,
  type KeyObject,
  randomUUID,
  sign,
} from "node:crypto";
import {
  DESKTOP_POP_GATEWAY_ID_HEADER,
  DESKTOP_POP_SIGNATURE_HEADER,
  DESKTOP_POP_TIMESTAMP_HEADER,
} from "@repo/api/src/types/api-key";
import type {
  DeletedObjectJSON,
  OrganizationMembershipJSON,
} from "@repo/auth/server";
import { withDb } from "@repo/database";
import { keys } from "@repo/database/keys";
import { NextRequest } from "next/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import { z } from "zod";
import {
  createCommittedTestOrganizationTracker,
  createTestUser,
} from "@/__tests__/utils/db-helpers";
import { apiKeysService } from "@/app/api-keys/service";
import { POST as verifyPost } from "@/app/internal/api-keys/verify/route";
import { GET as meGet } from "@/app/me/route";
import {
  handleOrganizationDeleted,
  handleOrganizationMembershipDeleted,
} from "@/app/webhooks/auth/auth-hooks";
import { resolveAnyAuthContext } from "@/lib/auth/resolve-any-auth-context";

vi.mock("@repo/analytics/server", () => ({
  analytics: { identify: vi.fn(), capture: vi.fn(), groupIdentify: vi.fn() },
}));

vi.mock("@/app/doc-sync/internal/internal-client", async (importOriginal) => ({
  ...(await importOriginal<
    typeof import("@/app/doc-sync/internal/internal-client")
  >()),
  docSyncInternalClient: () => ({
    revoke: vi.fn(async () => ({ ok: true, value: { closedConnections: 0 } })),
  }),
}));

const hasDatabase = Boolean(keys().DATABASE_URL);
const describeIfDb = hasDatabase ? describe : describe.skip;

const API_BASE = "https://api.example.test";
const VERIFY_PATH = "/internal/api-keys/verify";
const GATEWAY_ID = "iss14562-gateway";

const meBodySchema = z.object({
  data: z.object({ id: z.string(), organizationId: z.string() }),
});
const verifyBodySchema = z.object({
  data: z.object({ userId: z.string(), organizationId: z.string() }),
});

type Organization = { organizationId: string; clerkOrgId: string };

type Member = Organization & { userId: string; clerkUserId: string };

type MintedKey = { id: string; plaintext: string; signer: KeyObject | null };

type Principal = { userId: string; organizationId: string };

type PathOutcomes = {
  me: Principal | number;
  verify: Principal | number;
  anyAuth: Principal | null;
};

const REFUSED_EVERYWHERE: PathOutcomes = {
  me: 401,
  verify: 401,
  anyAuth: null,
};

const organizations = createCommittedTestOrganizationTracker();
const memberOrganizationIds: string[] = [];

afterEach(async () => {
  const organizationIds = memberOrganizationIds.splice(0);
  await withDb((db) =>
    db.apiKey.deleteMany({ where: { organizationId: { in: organizationIds } } })
  );
  await organizations.cleanup();
});

async function createOrganization(): Promise<Organization> {
  const clerkOrgId = `org_iss14562_${randomUUID().slice(0, 8)}`;
  const organizationId = await organizations.create({ clerkId: clerkOrgId });
  memberOrganizationIds.push(organizationId);
  return { organizationId, clerkOrgId };
}

async function createMember(
  organization?: Organization,
  clerkUserId?: string
): Promise<Member> {
  const { organizationId, clerkOrgId } =
    organization ?? (await createOrganization());
  const user = await createTestUser(
    organizationId,
    clerkUserId ? { clerkId: clerkUserId } : undefined
  );
  return {
    organizationId,
    clerkOrgId,
    userId: user.id,
    clerkUserId: user.clerkId,
  };
}

function acceptedEverywhere(member: Member): PathOutcomes {
  const principal = {
    userId: member.userId,
    organizationId: member.organizationId,
  };
  return {
    me: principal,
    verify: principal,
    anyAuth: principal,
  };
}

async function mintUserCreatedKey(member: Member): Promise<MintedKey> {
  const created = await apiKeysService.generate(
    member.organizationId,
    member.userId,
    { name: "iss14562 user-created" }
  );
  return { id: created.id, plaintext: created.plaintext, signer: null };
}

async function mintDesktopManagedKey(member: Member): Promise<MintedKey> {
  const { publicKey, privateKey } = generateKeyPairSync("ed25519");
  const created = await apiKeysService.rotateDesktopManagedKey({
    organizationId: member.organizationId,
    userId: member.userId,
    gatewayId: GATEWAY_ID,
    boundPublicKey: publicKey
      .export({ type: "spki", format: "pem" })
      .toString(),
  });
  return { id: created.id, plaintext: created.plaintext, signer: privateKey };
}

function popHeaders(
  key: MintedKey,
  method: string,
  pathname: string
): Record<string, string> {
  if (!key.signer) {
    return {};
  }
  const timestamp = String(Math.floor(Date.now() / 1000));
  const canonical = [method, pathname, timestamp, GATEWAY_ID].join("\n");
  return {
    [DESKTOP_POP_GATEWAY_ID_HEADER]: GATEWAY_ID,
    [DESKTOP_POP_TIMESTAMP_HEADER]: timestamp,
    [DESKTOP_POP_SIGNATURE_HEADER]: sign(
      null,
      Buffer.from(canonical, "utf8"),
      key.signer
    ).toString("base64url"),
  };
}

async function callMe(key: MintedKey): Promise<Principal | number> {
  const response = await meGet(
    new NextRequest(`${API_BASE}/me`, {
      method: "GET",
      headers: {
        authorization: `Bearer ${key.plaintext}`,
        ...popHeaders(key, "GET", "/me"),
      },
    }),
    { params: Promise.resolve({}) }
  );
  if (response.status !== 200) {
    return response.status;
  }
  const { data } = meBodySchema.parse(await response.json());
  return { userId: data.id, organizationId: data.organizationId };
}

async function callInternalVerify(
  plaintext: string,
  key?: MintedKey
): Promise<{ status: number; body: unknown }> {
  const response = await verifyPost(
    new Request(`${API_BASE}${VERIFY_PATH}`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "X-Internal-Secret": process.env.INTERNAL_API_SECRET ?? "",
        ...(key ? popHeaders(key, "POST", VERIFY_PATH) : {}),
      },
      body: JSON.stringify({
        key: plaintext,
        desktopPopRequired: Boolean(key?.signer),
      }),
    })
  );
  return { status: response.status, body: await response.json() };
}

async function presentKey(key: MintedKey): Promise<PathOutcomes> {
  const me = await callMe(key);

  const verifyResponse = await callInternalVerify(key.plaintext, key);
  const verify =
    verifyResponse.status === 200
      ? verifyBodySchema.parse(verifyResponse.body).data
      : verifyResponse.status;

  const anyAuth = await resolveAnyAuthContext(
    new Request(`${API_BASE}/collaboration/auth`, {
      headers: {
        authorization: `Bearer ${key.plaintext}`,
        ...popHeaders(key, "GET", "/collaboration/auth"),
      },
    })
  );

  return {
    me,
    verify,
    anyAuth: anyAuth.ok
      ? {
          userId: anyAuth.context.userId,
          organizationId: anyAuth.context.organizationId,
        }
      : null,
  };
}

async function verifyBodies(
  key: MintedKey
): Promise<{ refused: unknown; unknown: unknown }> {
  const refused = await callInternalVerify(key.plaintext, key);
  const unknown = await callInternalVerify(`sk_live_${randomUUID()}`);
  return { refused: refused.body, unknown: unknown.body };
}

async function revokedAtOf(key: MintedKey): Promise<Date | null | undefined> {
  const row = await withDb((db) =>
    db.apiKey.findUnique({
      where: { id: key.id },
      select: { revokedAt: true },
    })
  );
  return row?.revokedAt;
}

async function userActiveOf(member: Member): Promise<boolean | undefined> {
  const row = await withDb((db) =>
    db.user.findUnique({
      where: { id: member.userId },
      select: { active: true },
    })
  );
  return row?.active;
}

async function removeMembership(member: Member): Promise<number> {
  const now = Date.now();
  const payload: OrganizationMembershipJSON = {
    id: `orgmem_${member.clerkUserId}`,
    object: "organization_membership",
    role: "org:member",
    permissions: [],
    public_metadata: {},
    private_metadata: {},
    created_at: now,
    updated_at: now,
    organization: {
      object: "organization",
      id: member.clerkOrgId,
      name: "ISS-14562",
      slug: "iss14562",
      image_url: "",
      has_image: false,
      created_at: now,
      updated_at: now,
      public_metadata: {},
      private_metadata: {},
      max_allowed_memberships: 100,
      admin_delete_enabled: false,
      members_count: 0,
    },
    public_user_data: {
      user_id: member.clerkUserId,
      first_name: "Test",
      last_name: "User",
      image_url: "",
      has_image: false,
      identifier: "departed@example.com",
    },
  };
  const response = await handleOrganizationMembershipDeleted(payload);
  return response.status;
}

async function deleteOrganization(member: Member): Promise<number> {
  const payload: DeletedObjectJSON = {
    object: "organization",
    id: member.clerkOrgId,
    deleted: true,
  };
  const response = await handleOrganizationDeleted(payload);
  return response.status;
}

describeIfDb("ISS-14562: a key acts only for a current member", () => {
  it("(a) a current member's key acts on every path", async () => {
    const member = await createMember();
    const key = await mintUserCreatedKey(member);

    expect(await presentKey(key)).toEqual(acceptedEverywhere(member));
  });

  it("(a) a current member's DESKTOP_MANAGED key acts on every path (AC4)", async () => {
    const member = await createMember();
    const key = await mintDesktopManagedKey(member);

    expect(await presentKey(key)).toEqual(acceptedEverywhere(member));
  });

  it("(b) a member removed by the webhook is refused on every path, and their key is revoked", async () => {
    const member = await createMember();
    const key = await mintUserCreatedKey(member);

    expect(await removeMembership(member)).toBe(204);
    expect(await userActiveOf(member)).toBe(false);

    expect(await presentKey(key)).toEqual(REFUSED_EVERYWHERE);
    expect(await revokedAtOf(key)).toBeInstanceOf(Date);
    const bodies = await verifyBodies(key);
    expect(bodies.refused).toEqual(bodies.unknown);
  });

  it("(b) a member who left with their key unrevoked is refused on every path by the user check alone", async () => {
    const member = await createMember();
    const key = await mintUserCreatedKey(member);
    await withDb((db) =>
      db.user.update({ where: { id: member.userId }, data: { active: false } })
    );

    expect(await presentKey(key)).toEqual(REFUSED_EVERYWHERE);
    expect(await revokedAtOf(key)).toBeNull();
    const bodies = await verifyBodies(key);
    expect(bodies.refused).toEqual(bodies.unknown);
  });

  it("(c) a DESKTOP_MANAGED key of a member removed by the webhook is refused on every path and revoked", async () => {
    const member = await createMember();
    const key = await mintDesktopManagedKey(member);
    expect(await presentKey(key)).toEqual(acceptedEverywhere(member));

    expect(await removeMembership(member)).toBe(204);

    expect(await presentKey(key)).toEqual(REFUSED_EVERYWHERE);
    expect(await revokedAtOf(key)).toBeInstanceOf(Date);
  });

  it("(d) after organization.deleted a member's key is refused on every path and stays unrevoked", async () => {
    const member = await createMember();
    const key = await mintUserCreatedKey(member);

    expect(await deleteOrganization(member)).toBe(204);
    expect(await userActiveOf(member)).toBe(true);

    expect(await presentKey(key)).toEqual(REFUSED_EVERYWHERE);
    expect(await revokedAtOf(key)).toBeNull();
    const bodies = await verifyBodies(key);
    expect(bodies.refused).toEqual(bodies.unknown);
  });

  it("ending a membership revokes the leaving user's keys in that organization only", async () => {
    const leaver = await createMember();
    const leaverElsewhere = await createMember(undefined, leaver.clerkUserId);
    const colleague = await createMember({
      organizationId: leaver.organizationId,
      clerkOrgId: leaver.clerkOrgId,
    });
    const leaverKey = await mintUserCreatedKey(leaver);
    const leaverDesktopKey = await mintDesktopManagedKey(leaver);
    const elsewhereKey = await mintUserCreatedKey(leaverElsewhere);
    const colleagueKey = await mintUserCreatedKey(colleague);

    expect(await removeMembership(leaver)).toBe(204);

    expect(await revokedAtOf(leaverKey)).toBeInstanceOf(Date);
    expect(await revokedAtOf(leaverDesktopKey)).toBeInstanceOf(Date);
    expect(await revokedAtOf(elsewhereKey)).toBeNull();
    expect(await revokedAtOf(colleagueKey)).toBeNull();
    expect(await presentKey(elsewhereKey)).toEqual(
      acceptedEverywhere(leaverElsewhere)
    );
    expect(await presentKey(colleagueKey)).toEqual(
      acceptedEverywhere(colleague)
    );
  });

  it("refuses a key whose user row belongs to another organization", async () => {
    const owner = await createMember();
    const other = await createOrganization();
    const created = await apiKeysService.generate(
      other.organizationId,
      owner.userId,
      { name: "iss14562 cross-org" }
    );

    expect(
      await presentKey({
        id: created.id,
        plaintext: created.plaintext,
        signer: null,
      })
    ).toEqual(REFUSED_EVERYWHERE);
  });

  it("refuses a revoked key and an expired key on every path", async () => {
    const member = await createMember();
    const revoked = await mintUserCreatedKey(member);
    const expired = await mintUserCreatedKey(member);
    await apiKeysService.revoke(
      revoked.id,
      member.organizationId,
      member.userId
    );
    await withDb((db) =>
      db.apiKey.update({
        where: { id: expired.id },
        data: { expiresAt: new Date(Date.now() - 60_000) },
      })
    );

    expect(await presentKey(revoked)).toEqual(REFUSED_EVERYWHERE);
    expect(await presentKey(expired)).toEqual(REFUSED_EVERYWHERE);
  });
});
