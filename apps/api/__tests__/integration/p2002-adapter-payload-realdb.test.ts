import { randomUUID } from "node:crypto";
import { withDb } from "@repo/database";
import { keys } from "@repo/database/keys";
import { describe, expect, it } from "vitest";
import {
  getPrismaP2002ConstraintTarget,
  getPrismaP2002Target,
} from "@/lib/db-utils";

const hasDatabase = Boolean(keys().DATABASE_URL);

describe.skipIf(!hasDatabase)("adapter-pg P2002 payload (realdb)", () => {
  it("raises P2002 with an unset meta.target and the constraint under driverAdapterError", async () => {
    const slug = `p2002-payload-${randomUUID()}`;

    await withDb(async (db) => {
      try {
        await db.organization.create({
          data: { name: slug, slug, clerkId: `${slug}-a` },
          select: { id: true },
        });

        const error = await db.organization
          .create({
            data: { name: slug, slug, clerkId: `${slug}-b` },
            select: { id: true },
          })
          .catch((raised: unknown) => raised);

        expect(error).toMatchObject({ code: "P2002" });
        expect((error as { meta: object }).meta).not.toHaveProperty("target");

        expect(getPrismaP2002Target(error)).toBeUndefined();

        expect(getPrismaP2002ConstraintTarget(error)).toBe(
          "organizations_slug_key"
        );
      } finally {
        await db.organization.deleteMany({ where: { slug } }).catch(() => {});
      }
    });
  });
});
