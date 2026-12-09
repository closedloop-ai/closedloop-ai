import { randomUUID } from "node:crypto";
import { DesktopProvisioningAttemptStatus } from "@repo/api/src/types/electron";
import { withDb } from "@repo/database";
import { keys } from "@repo/database/keys";
import { log } from "@repo/observability/log";
import { NextRequest } from "next/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import { z } from "zod";
import {
  type Install,
  seedManagedInstall,
} from "@/__tests__/support/compute-targets/registration-auth.test-fixtures";
import { waitForRegistrationLockWaiters } from "@/__tests__/support/compute-targets/registration-lock.test-fixtures";
import {
  createCommittedTestOrganizationTracker,
  createTestUser,
} from "@/__tests__/utils/db-helpers";
import type { AuthContext } from "@/lib/auth/with-auth";
import { desktopOnboardingAttemptsService } from "../desktop/onboarding-attempt/service";
import { POST } from "./register/route";
import { computeTargetsService } from "./service";

const sessions = vi.hoisted(() => new Map<string, AuthContext>());
vi.mock("@/lib/auth/with-any-auth", () => ({
  withAnyAuth:
    (
      handler: (
        auth: AuthContext,
        request: NextRequest,
        params: Promise<object>
      ) => Promise<Response>
    ) =>
    (request: NextRequest, context: { params: Promise<object> }) => {
      const auth = sessions.get(request.headers.get("x-fixture-auth") ?? "");
      if (!auth) {
        throw new Error("No synthetic authentication for request");
      }
      return handler(auth, request, context.params);
    },
}));
vi.mock(
  "@/lib/attribution-evidence-policy-feature",
  async (importOriginal) => ({
    ...(await importOriginal<
      typeof import("@/lib/attribution-evidence-policy-feature")
    >()),
    isAttributionEvidenceEnabledForOrganization: vi.fn(async () => false),
  })
);

const organizations = createCommittedTestOrganizationTracker();
const HOST = "synthetic-host";
const DIGEST_A = "a".repeat(64);
const DIGEST_B = "b".repeat(64);
const DIGEST_C = "c".repeat(64);
const PRIVATE_KEY = "_registrationMachineIdentityV1";
const NATURAL_NUMBERED_NAME = `${HOST} (12)`;
const RESPONSE_TARGET = z.object({
  data: z.object({ id: z.string(), machineName: z.string() }),
});

type Registration = {
  gatewayId?: string | null;
  machineIdentityDigest?: string;
  machineName?: string;
  capabilities?: object;
};

describe.skipIf(!keys().DATABASE_URL)(
  "ISS-14948 machine identity registration",
  () => {
    afterEach(async () => {
      sessions.clear();
      await organizations.cleanup();
    });

    it.each(["A first", "B first", "unbound"] as const)(
      "pins the first accepted digest and splits the other once (%s)",
      async (order) => {
        const { a, b, row } = await seedPair(order === "unbound");
        const [first, second, firstDigest, secondDigest] =
          order === "B first"
            ? [b, a, DIGEST_B, DIGEST_A]
            : [a, b, DIGEST_A, DIGEST_B];
        expect((await register(second)).id).toBe(row.id);
        expect(
          (await register(first, { machineIdentityDigest: firstDigest })).id
        ).toBe(row.id);
        expect((await register(second)).id).toBe(row.id);
        expect.soft(await readBinding(row.id)).toMatchObject({
          gatewayId: first.gatewayId,
          capabilities: { [PRIVATE_KEY]: { digest: firstDigest } },
        });
        const renamed = await register(second, {
          machineIdentityDigest: secondDigest,
        });
        expect.soft(renamed.id).not.toBe(row.id);
        expect.soft(renamed.machineName).not.toBe(HOST);
        expect(
          await register(second, { machineIdentityDigest: secondDigest })
        ).toEqual(renamed);
        expect((await register(first)).id).toBe(row.id);
      }
    );
    it("enrolls an unbound historical record with the first digest", async () => {
      const { a, row } = await seedPair(true);
      expect((await register(a, { machineIdentityDigest: DIGEST_A })).id).toBe(
        row.id
      );
      expect(await readBinding(row.id)).toMatchObject({
        gatewayId: a.gatewayId,
        capabilities: { [PRIVATE_KEY]: { digest: DIGEST_A } },
      });
    });

    it.each([{}, { integrity: DIGEST_C }])(
      "ignores legacy JSON that looks like an accepted machine identity (%j)",
      async (legacyFields) => {
        const { b, row } = await seedPair();
        await withDb((db) =>
          db.computeTarget.update({
            where: { id: row.id },
            data: {
              capabilities: {
                [PRIVATE_KEY]: { digest: DIGEST_A, ...legacyFields },
              },
            },
          })
        );
        expect(await register(b, { machineIdentityDigest: DIGEST_B })).toEqual({
          id: row.id,
          machineName: HOST,
        });
      }
    );
    it("reports a malformed stored identity without reporting the stored value", async () => {
      const { a, row } = await seedPair();
      const malformedDigest = "fixture-value-that-must-not-be-logged";
      await withDb((db) =>
        db.computeTarget.update({
          where: { id: row.id },
          data: {
            capabilities: {
              [PRIVATE_KEY]: { version: 1, digest: malformedDigest },
            },
          },
        })
      );
      const warn = vi.spyOn(log, "warn").mockImplementation(() => undefined);
      try {
        expect(await register(a)).toEqual({ id: row.id, machineName: HOST });
        expect(warn).toHaveBeenCalledWith(
          expect.stringContaining("telemetry.validation_failed")
        );
        expect(JSON.stringify(warn.mock.calls)).not.toContain(malformedDigest);
        expect((await readBinding(row.id)).capabilities).not.toHaveProperty(
          PRIVATE_KEY
        );
      } finally {
        warn.mockRestore();
      }
    });
    it("numbers a third and fourth computer without merging existing records", async () => {
      const { a, b, row } = await seedPair();
      const c = await seedInstall(a.auth.user);
      await register(a, { machineIdentityDigest: DIGEST_A });
      const split = await register(b, { machineIdentityDigest: DIGEST_B });
      expect.soft(split.machineName).toBe(`${HOST} (2)`);
      const third = await register(c, { machineIdentityDigest: DIGEST_C });
      const d = await seedInstall(a.auth.user);
      const fourth = await register(d, {
        machineIdentityDigest: "d".repeat(64),
      });
      expect.soft(third.machineName).toBe(`${HOST} (3)`);
      expect.soft(fourth.machineName).toBe(`${HOST} (4)`);
      expect(new Set([row.id, split.id, third.id, fourth.id]).size).toBe(4);
      expect(await register(c)).toEqual(third);
      expect.soft(await register(a)).toEqual({ id: row.id, machineName: HOST });
      expect.soft((await register(b)).id).toBe(split.id);
      expect(await readBinding(split.id)).toMatchObject({
        gatewayId: b.gatewayId,
        capabilities: {
          [PRIVATE_KEY]: { digest: DIGEST_B, reportedNameAtSplit: HOST },
        },
      });
    });
    it("preserves and masks the split identity through an older client's HTTP refresh", async () => {
      const { a, b } = await seedPair();
      await register(a, { machineIdentityDigest: DIGEST_A });
      const split = await register(b, { machineIdentityDigest: DIGEST_B });
      const oldCapabilities = {
        olderClient: true,
        [PRIVATE_KEY]: { version: 1, digest: DIGEST_C },
      };
      const response = await requestRegistration(b, {
        capabilities: oldCapabilities,
      });
      expect.soft(response.status).toBe(200);
      const body: unknown = await response.json();
      expect(JSON.stringify(body)).not.toContain(DIGEST_B);
      expect(JSON.stringify(body)).not.toContain(PRIVATE_KEY);
      const targets = await computeTargetsService.listByOwner(
        a.auth.user.organizationId,
        a.auth.user.id
      );
      const publicCapabilities = targets.find(
        ({ id }) => id === split.id
      )?.capabilities;
      expect(publicCapabilities).toMatchObject({ olderClient: true });
      expect(publicCapabilities).not.toHaveProperty(PRIVATE_KEY);
      expect((await readBinding(split.id)).capabilities).toMatchObject({
        [PRIVATE_KEY]: { digest: DIGEST_B, reportedNameAtSplit: HOST },
      });
    });
    it("rebinds equal digests and accepts new hardware on the exact gateway", async () => {
      const { a, b, row } = await seedPair();
      await register(a, { machineIdentityDigest: DIGEST_A });
      expect((await register(b, { machineIdentityDigest: DIGEST_A })).id).toBe(
        row.id
      );
      expect((await register(b, { machineIdentityDigest: DIGEST_B })).id).toBe(
        row.id
      );
      expect((await register(b)).id).toBe(row.id);
      expect(await readBinding(row.id)).toMatchObject({
        gatewayId: b.gatewayId,
        capabilities: { [PRIVATE_KEY]: { digest: DIGEST_B } },
      });
    });
    it("retains a numbered record across gateway rotation and a legacy reconnect", async () => {
      const { a, b, row } = await seedPair();
      await register(a, { machineIdentityDigest: DIGEST_A });
      const renamed = await register(b, { machineIdentityDigest: DIGEST_B });
      const reinstalled = await seedInstall(b.auth.user);
      expect.soft(renamed.id).not.toBe(row.id);
      expect.soft(renamed.machineName).not.toBe(HOST);
      expect(
        await register(reinstalled, { machineIdentityDigest: DIGEST_B })
      ).toEqual(renamed);
      expect(await register(reinstalled)).toEqual(renamed);
      expect(await readBinding(renamed.id)).toMatchObject({
        gatewayId: reinstalled.gatewayId,
        capabilities: {
          [PRIVATE_KEY]: { digest: DIGEST_B, reportedNameAtSplit: HOST },
        },
      });
    });
    it("restores the numbered name after a transient hostname", async () => {
      const { a, b, row } = await seedPair();
      await register(a, { machineIdentityDigest: DIGEST_A });
      const numbered = await register(b, { machineIdentityDigest: DIGEST_B });
      const renamed = await register(b, {
        machineIdentityDigest: DIGEST_B,
        machineName: "transient-host",
      });
      expect(renamed).toEqual({
        id: numbered.id,
        machineName: "transient-host",
      });
      expect((await readBinding(numbered.id)).capabilities).not.toHaveProperty([
        PRIVATE_KEY,
        "reportedNameAtSplit",
      ]);

      expect(await register(b, { machineIdentityDigest: DIGEST_B })).toEqual(
        numbered
      );
      expect(await readBinding(numbered.id)).toMatchObject({
        machineName: numbered.machineName,
        capabilities: {
          [PRIVATE_KEY]: { digest: DIGEST_B, reportedNameAtSplit: HOST },
        },
      });
      expect((await readBinding(row.id)).machineName).toBe(HOST);
    });

    it("retains the numbered record after the original is deleted and its gateway rotates", async () => {
      const { a, b, row } = await seedPair();
      await register(a, { machineIdentityDigest: DIGEST_A });
      const numbered = await register(b, { machineIdentityDigest: DIGEST_B });
      expect(
        await computeTargetsService.deleteOwned(
          row.id,
          a.auth.user.organizationId,
          a.auth.user.id
        )
      ).toBe(true);
      expect(await register(b, { machineIdentityDigest: DIGEST_B })).toEqual(
        numbered
      );
      expect(
        await register(await seedInstall(b.auth.user), {
          machineIdentityDigest: DIGEST_B,
        })
      ).toEqual(numbered);
      const returnedA = await register(a, { machineIdentityDigest: DIGEST_A });
      expect(returnedA.machineName).toBe(HOST);
      expect(returnedA.id).not.toBe(row.id);
    });
    it("re-resolves the numbered binding if deletion wins while registration waits", async () => {
      const { a, b } = await seedPair();
      await register(a, { machineIdentityDigest: DIGEST_A });
      const numbered = await register(b, { machineIdentityDigest: DIGEST_B });
      const rotated = await seedInstall(b.auth.user);
      let markHeld: () => void = () => undefined;
      let release: () => void = () => undefined;
      const held = new Promise<void>((resolve) => {
        markHeld = resolve;
      });
      const released = new Promise<void>((resolve) => {
        release = resolve;
      });
      const deletion = withDb.tx(async (db) => {
        await db.$queryRaw`SELECT id FROM compute_targets WHERE id = ${numbered.id}::uuid FOR UPDATE`;
        markHeld();
        await released;
        await db.computeTarget.delete({ where: { id: numbered.id } });
      });
      await Promise.race([held, deletion]);
      const registration = requestRegistration(rotated, {
        machineIdentityDigest: DIGEST_B,
      });
      try {
        expect(await waitForRegistrationLockWaiters(1)).toBe(true);
      } finally {
        release();
        await deletion;
      }
      const response = await registration;
      expect(response.status).toBe(200);
      const replacement = RESPONSE_TARGET.parse(await response.json()).data;
      expect(replacement).toMatchObject({ machineName: numbered.machineName });
      expect(replacement.id).not.toBe(numbered.id);
    });
    it("does not infer cross-name continuity after a genuine rename and gateway rotation", async () => {
      const { a, b } = await seedPair();
      await register(a, { machineIdentityDigest: DIGEST_A });
      const numbered = await register(b, { machineIdentityDigest: DIGEST_B });
      await register(b, {
        machineIdentityDigest: DIGEST_B,
        machineName: "renamed-b",
      });
      const next = await register(await seedInstall(a.auth.user), {
        machineIdentityDigest: DIGEST_B,
      });
      expect(next.id).not.toBe(numbered.id);
      expect((await readBinding(numbered.id)).machineName).toBe("renamed-b");
    });

    it("serializes simultaneous first digests while both database transactions are in flight", async () => {
      const { a, b, row } = await seedPair();
      let markHeld: () => void = () => undefined;
      let release: () => void = () => undefined;
      const held = new Promise<void>((resolve) => {
        markHeld = resolve;
      });
      const released = new Promise<void>((resolve) => {
        release = resolve;
      });
      const locker = withDb.tx(async (db) => {
        await db.$queryRaw`SELECT id FROM compute_targets WHERE id = ${row.id}::uuid FOR UPDATE`;
        markHeld();
        await released;
      });
      await Promise.race([held, locker]);
      const requests = Promise.all([
        register(a, { machineIdentityDigest: DIGEST_A }),
        register(b, { machineIdentityDigest: DIGEST_B }),
      ]);
      try {
        expect(await waitForRegistrationLockWaiters(2)).toBe(true);
      } finally {
        release();
        await locker;
      }
      const outcomes = await requests;
      expect(
        outcomes.filter((target) => target.machineName === HOST)
      ).toHaveLength(1);
      expect(new Set(outcomes.map((target) => target.machineName)).size).toBe(
        2
      );
      expect(outcomes.filter((target) => target.id === row.id)).toHaveLength(1);
      expect(new Set(outcomes.map((target) => target.id)).size).toBe(2);
    });

    it("refreshes the numbered row when its authenticated session declares no gateway", async () => {
      const { a, b, row } = await seedPair();
      await register(a, { machineIdentityDigest: DIGEST_A });
      const numbered = await register(b, { machineIdentityDigest: DIGEST_B });

      expect(await register(b, { gatewayId: null })).toEqual(numbered);
      expect((await readBinding(row.id)).gatewayId).toBe(a.gatewayId);
      expect((await readBinding(numbered.id)).gatewayId).toBe(b.gatewayId);
    });

    it("refuses a session-derived gateway after its split binding rotates", async () => {
      const { a, b, row } = await seedPair();
      await register(a, { machineIdentityDigest: DIGEST_A });
      const numbered = await register(b, { machineIdentityDigest: DIGEST_B });
      const rotated = await seedInstall(b.auth.user);
      expect(
        await register(rotated, { machineIdentityDigest: DIGEST_B })
      ).toEqual(numbered);
      const before = await readBinding(row.id);

      const response = await requestRegistration(b, { gatewayId: null });

      expect(response.status).toBe(409);
      expect(await readBinding(row.id)).toEqual(before);
    });

    it("ignores and reports malformed stored split provenance for a session-derived gateway", async () => {
      const { a, b, row } = await seedPair();
      const other = await register(await seedInstall(a.auth.user), {
        machineName: "malformed-split",
      });
      await withDb((db) =>
        db.computeTarget.update({
          where: { id: other.id },
          data: {
            capabilities: {
              [PRIVATE_KEY]: {
                version: 1,
                sharedBinding: { targetId: row.id, gatewayId: b.gatewayId },
              },
            },
          },
        })
      );
      const warn = vi.spyOn(log, "warn").mockImplementation(() => undefined);
      try {
        expect(await register(b, { gatewayId: null })).toEqual({
          id: row.id,
          machineName: HOST,
        });
        expect(warn).toHaveBeenCalledWith(
          expect.stringContaining("telemetry.validation_failed")
        );
      } finally {
        warn.mockRestore();
      }
    });

    it("rejects both retired gateways after successive rotations", async () => {
      const { a, b, row } = await seedPair();
      await register(a, { machineIdentityDigest: DIGEST_A });
      const numbered = await register(b, { machineIdentityDigest: DIGEST_B });
      const g3 = await seedInstall(b.auth.user);
      const g4 = await seedInstall(b.auth.user);
      for (const install of [g3, g4]) {
        expect(
          await register(install, { machineIdentityDigest: DIGEST_B })
        ).toEqual(numbered);
      }
      await withDb((db) =>
        db.computeTarget.update({
          where: { id: row.id },
          data: { isOnline: false },
        })
      );
      const before = await readBinding(row.id);
      for (const install of [b, g3]) {
        expect.soft((await requestRegistration(install)).status).toBe(409);
      }
      expect(await readBinding(row.id)).toEqual(before);
      expect(await register(g4)).toEqual(numbered);
    });

    it("strips reserved state from each writer and the owned response", async () => {
      const { a, b, row } = await seedPair();
      const capabilities = {
        [PRIVATE_KEY]: { digest: DIGEST_B },
        arbitrary: true,
      };
      await register(a, { machineIdentityDigest: DIGEST_A, capabilities });
      await register(a, { machineIdentityDigest: "invalid" });
      await register(b, {
        gatewayId: a.gatewayId,
        machineIdentityDigest: DIGEST_B,
      });
      await register(b, { gatewayId: null, capabilities });
      expect.soft(await readBinding(row.id)).toMatchObject({
        gatewayId: a.gatewayId,
        capabilities: { [PRIVATE_KEY]: { digest: DIGEST_A }, arbitrary: true },
      });
      const rendered = await computeTargetsService.findOwnedDeviceById(
        row.id,
        a.auth.user.organizationId,
        a.auth.user.id
      );
      expect(rendered?.capabilities).not.toHaveProperty(PRIVATE_KEY);
    });

    it("rejects a foreign owner's gateway and preserves its row", async () => {
      const { a, row } = await seedPair();
      const foreign = await seedInstall(
        await createTestUser(a.auth.user.organizationId)
      );
      const response = await requestRegistration(foreign, {
        gatewayId: a.gatewayId,
        machineIdentityDigest: DIGEST_B,
      });
      expect(response.status).toBe(409);
      expect(await readBinding(row.id)).toMatchObject({
        gatewayId: a.gatewayId,
        machineName: HOST,
      });
    });

    it.each(["split", "released name"] as const)(
      "completes only the verified gateway's active provisioning attempt with %s",
      async (path) => {
        const { a, b, row } = await seedPair();
        const { id: userId, organizationId } = b.auth.user;
        const owner = { userId, organizationId };
        const legacy = await seedManagedInstall(b, sessions);
        const { attemptId } = await withDb((db) =>
          db.desktopOnboardingAttempt.create({
            data: {
              ...owner,
              attemptId: randomUUID(),
              gatewayId: b.gatewayId,
              webAppOrigin: "https://fixture.invalid",
              consumedAt: new Date(),
              expiresAt: new Date("2099-01-01T00:00:00Z"),
            },
          })
        );
        const status = () =>
          desktopOnboardingAttemptsService.getStatus(
            attemptId,
            organizationId,
            userId
          );
        try {
          await register(a, { machineIdentityDigest: DIGEST_A });
          expect(
            (await register({ ...legacy, proofHeaders: undefined })).id
          ).toBe(row.id);
          expect
            .soft((await status())?.status)
            .toBe(DesktopProvisioningAttemptStatus.Claimed);
          expect((await register(legacy)).id).toBe(row.id);
          expect.soft(await status()).toMatchObject({
            status: DesktopProvisioningAttemptStatus.Complete,
            computeTargetId: row.id,
            gatewayId: b.gatewayId,
          });
          expect.soft((await readBinding(row.id)).gatewayId).toBe(a.gatewayId);
          const later = await withDb((db) =>
            db.desktopOnboardingAttempt.create({
              data: {
                ...owner,
                attemptId: randomUUID(),
                gatewayId: b.gatewayId,
                webAppOrigin: "https://fixture.invalid",
                consumedAt: new Date(),
                expiresAt: new Date("2099-01-01T00:00:00Z"),
              },
            })
          );
          const laterStatus = () =>
            desktopOnboardingAttemptsService.getStatus(
              later.attemptId,
              organizationId,
              userId
            );
          expect
            .soft((await laterStatus())?.status)
            .toBe(DesktopProvisioningAttemptStatus.Claimed);
          await withDb((db) =>
            db.desktopOnboardingAttempt.updateMany({
              where: { ...owner, attemptId: later.attemptId },
              data: { expiresAt: new Date(0) },
            })
          );
          expect
            .soft((await laterStatus())?.status)
            .toBe(DesktopProvisioningAttemptStatus.Expired);
          if (path === "released name") {
            await register(a, {
              machineIdentityDigest: DIGEST_A,
              machineName: "renamed-a",
            });
          }
          const own = await register(
            legacy,
            path === "split" ? { machineIdentityDigest: DIGEST_B } : undefined
          );
          expect.soft(own.id).not.toBe(row.id);
          expect((await status())?.computeTargetId).toBe(own.id);
          await withDb((db) =>
            db.computeTarget.updateMany({
              where: { ...owner, id: own.id },
              data: { isOnline: false },
            })
          );
          expect((await status())?.status).toBe(
            DesktopProvisioningAttemptStatus.Claimed
          );
          expect((await readBinding(row.id)).isOnline).toBe(true);
        } finally {
          await withDb.tx(async (db) => {
            await db.desktopOnboardingAttempt.deleteMany({
              where: { ...owner, gatewayId: b.gatewayId },
            });
            await db.apiKey.deleteMany({
              where: { ...owner, id: legacy.auth.apiKeyId },
            });
          });
        }
      }
    );

    it("does not enroll the sentinel as a Desktop", async () => {
      const { a, row } = await seedPair(false, true);
      const target = await register(a, { machineIdentityDigest: DIGEST_A });
      expect(target.id).not.toBe(row.id);
      expect(await readBinding(row.id)).toMatchObject({
        gatewayId: null,
        isCloudSentinel: true,
      });
    });

    it("retains ISS-14321's unrelated exact-gateway name collision", async () => {
      const { a, b, row } = await seedPair();
      const other = await register(b, {
        machineName: NATURAL_NUMBERED_NAME,
        machineIdentityDigest: DIGEST_B,
      });
      const response = await requestRegistration(b, {
        machineIdentityDigest: DIGEST_B,
      });
      expect(response.status).toBe(500);
      expect(await readBinding(row.id)).toMatchObject({
        gatewayId: a.gatewayId,
        machineName: HOST,
      });
      expect(await readBinding(other.id)).toMatchObject({
        gatewayId: b.gatewayId,
        machineName: NATURAL_NUMBERED_NAME,
      });
    });
  }
);

async function seedInstall(user: AuthContext["user"]): Promise<Install> {
  const gatewayId = randomUUID();
  const { id: desktopSessionId } = await withDb((db) =>
    db.desktopSession.create({
      data: {
        organizationId: user.organizationId,
        userId: user.id,
        gatewayId,
        boundPublicKey: "synthetic-fixture-key",
        expiresAt: new Date("2099-01-01T00:00:00Z"),
      },
      select: { id: true },
    })
  );
  const auth = {
    user,
    desktopSessionId,
    authMethod: "desktop_session" as const,
    clerkUserId: user.clerkId,
    clerkOrgId: "fixture-org",
  };
  sessions.set(desktopSessionId, auth);
  return { auth, gatewayId };
}

async function seedPair(unbound = false, isCloudSentinel = false) {
  const organizationId = await organizations.create();
  const owner = await createTestUser(organizationId);
  const [a, b] = await Promise.all([seedInstall(owner), seedInstall(owner)]);
  const row = await withDb((db) =>
    db.computeTarget.create({
      data: {
        organizationId,
        userId: owner.id,
        machineName: HOST,
        platform: "darwin",
        gatewayId: unbound ? null : a.gatewayId,
        isCloudSentinel,
      },
    })
  );
  return { a, b, row };
}

function requestRegistration(install: Install, body: Registration = {}) {
  return POST(
    new NextRequest("http://localhost/compute-targets/register", {
      method: "POST",
      headers: {
        "x-fixture-auth":
          install.auth.desktopSessionId ?? install.auth.apiKeyId ?? "",
        "content-type": "application/json",
        ...install.proofHeaders?.(),
      },
      body: JSON.stringify({
        machineName: HOST,
        platform: "darwin",
        supportedOperations: [],
        gatewayId: install.gatewayId,
        ...body,
      }),
    }),
    { params: Promise.resolve({}) }
  );
}

async function register(install: Install, body?: Registration) {
  const response = await requestRegistration(install, body);
  if (!response.ok) {
    throw new Error(`Synthetic registration returned ${response.status}`);
  }
  return RESPONSE_TARGET.parse(await response.json()).data;
}

function readBinding(id: string) {
  return withDb((db) => db.computeTarget.findUniqueOrThrow({ where: { id } }));
}
