import { LOCAL_TRUSTED_ORG_ID } from "@repo/auth/auth-mode";
import { beforeEach, describe, expect, it, vi } from "vitest";

const ORG_ID = "f4d2740a-097f-5505-9f67-f5ee56235ffc";
const SEEDED_AT = new Date("2026-11-02T18:00:00.000Z");
const SEEDED_ORG_ID = "e643e71a-8bda-524e-876c-70946ce38365";
const USER_ID = "3908c75b-616d-59f4-bada-f3ef6c52a875";

const fakes = vi.hoisted(() => {
  const order: string[] = [];
  return {
    order,
    organizationUpsert: vi.fn(() => {
      order.push("organization");
      return Promise.resolve({ id: "f4d2740a-097f-5505-9f67-f5ee56235ffc" });
    }),
    userUpsert: vi.fn(() => {
      order.push("reservation");
      return Promise.resolve({ id: "3908c75b-616d-59f4-bada-f3ef6c52a875" });
    }),
    profileUpsert: vi.fn(() => {
      order.push("profile");
      return Promise.resolve({ id: "3908c75b-616d-59f4-bada-f3ef6c52a875" });
    }),
  };
});

vi.mock("@repo/database", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@repo/database")>()),
  withDb: (fn: (db: unknown) => unknown) =>
    fn({
      organization: { upsert: fakes.organizationUpsert },
      user: { upsert: fakes.userUpsert },
    }),
}));
vi.mock("@/app/users/service", () => ({
  usersService: { upsertByClerkIdAndOrg: fakes.profileUpsert },
}));

import { ensureSeedIdentity } from "./local-trusted-identity";
import { VIBE_SEED_SIGNED_IN_PERSON } from "./seed-people";

describe("ensureSeedIdentity", () => {
  beforeEach(() => {
    fakes.order.length = 0;
    fakes.organizationUpsert.mockClear();
    fakes.userUpsert.mockClear();
    fakes.profileUpsert.mockClear();
  });

  it("creates the stable organization and reserves its user before profile write", async () => {
    await expect(ensureSeedIdentity(SEEDED_AT)).resolves.toEqual({
      organizationId: ORG_ID,
      userId: USER_ID,
    });

    expect(fakes.organizationUpsert).toHaveBeenCalledWith({
      where: { clerkId: LOCAL_TRUSTED_ORG_ID },
      create: {
        id: SEEDED_ORG_ID,
        clerkId: LOCAL_TRUSTED_ORG_ID,
        name: "Acme Co",
        slug: "acme-co",
      },
      update: { name: "Acme Co", slug: "acme-co" },
      select: { id: true },
    });
    expect(fakes.userUpsert).toHaveBeenCalledWith({
      where: {
        clerkId_organizationId: {
          clerkId: VIBE_SEED_SIGNED_IN_PERSON.clerkId,
          organizationId: ORG_ID,
        },
      },
      create: {
        id: USER_ID,
        clerkId: VIBE_SEED_SIGNED_IN_PERSON.clerkId,
        organizationId: ORG_ID,
        email: VIBE_SEED_SIGNED_IN_PERSON.email,
      },
      update: {},
    });
    expect(fakes.profileUpsert).toHaveBeenCalledWith(
      expect.objectContaining({
        clerkId: VIBE_SEED_SIGNED_IN_PERSON.clerkId,
        organizationId: ORG_ID,
      })
    );
    expect(fakes.order).toEqual(["organization", "reservation", "profile"]);
  });
});
