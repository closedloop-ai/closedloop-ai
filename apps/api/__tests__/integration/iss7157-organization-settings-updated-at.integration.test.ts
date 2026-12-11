import { SESSION_FRUSTRATION_SETTING_KEY } from "@repo/api/src/types/settings";
import { withDb } from "@repo/database";
import { keys } from "@repo/database/keys";
import { afterEach, describe, expect, it } from "vitest";
import {
  holdOrganizationRowLock,
  type OrganizationRowLockHolder,
} from "@/__tests__/support/organizations/organization-row-lock-holder";
import {
  installOrganizationSettingsWriteBarrier,
  type OrganizationSettingsWriteBarrier,
} from "@/__tests__/support/organizations/organization-settings-write-barrier";
import { createCommittedTestOrganizationTracker } from "@/__tests__/utils/db-helpers";
import {
  ONBOARDING_SETTINGS_KEY,
  onboardingService,
} from "@/app/onboarding/service";
import { frustrationSettingService } from "@/app/settings/frustration-setting-service";
import { writeOrganizationSettingsKey } from "@/lib/organization-settings-write";

const hasDatabase = Boolean(keys().DATABASE_URL);
const describeIfDb = hasDatabase ? describe : describe.skip;

const BACKDATED_AT = new Date("2000-01-01T00:00:00.000Z");

const SHARED_WRITER_SETTINGS_KEY = "iss7157Marker";
const SHARED_WRITER_SUBJECT = "ISS-7157 probe write";

const COMPETING_WRITE_LEAD_MS = 60_000;

const CONTENDED_HOLD_MS = 300;

type OrganizationRow = {
  readonly settings: Record<string, unknown>;
  readonly updatedAt: Date;
};

async function readOrganization(
  organizationId: string
): Promise<OrganizationRow> {
  const org = await withDb((db) =>
    db.organization.findUniqueOrThrow({
      where: { id: organizationId },
      select: { settings: true, updatedAt: true },
    })
  );
  return {
    settings: (org.settings ?? {}) as Record<string, unknown>,
    updatedAt: org.updatedAt,
  };
}

async function backdateUpdatedAt(organizationId: string): Promise<void> {
  await withDb(
    (db) =>
      db.$executeRaw`
        UPDATE "organizations"
        SET "updated_at" = ${BACKDATED_AT}
        WHERE "id" = ${organizationId}::uuid
      `
  );
}

const WRITERS = [
  {
    name: "frustrationSettingService.setFrustrationEnabled",
    write: (organizationId: string) =>
      frustrationSettingService.setFrustrationEnabled(organizationId, true),
    readWritten: (settings: Record<string, unknown>) =>
      settings[SESSION_FRUSTRATION_SETTING_KEY],
    written: true as unknown,
  },
  {
    name: "onboardingService.recordInvitesSent",
    write: (organizationId: string) =>
      onboardingService.recordInvitesSent(organizationId),
    readWritten: (settings: Record<string, unknown>) =>
      typeof (settings[ONBOARDING_SETTINGS_KEY] as Record<string, unknown>)
        ?.invitesSentAt === "string",
    written: true as unknown,
  },
  {
    name: "writeOrganizationSettingsKey (backfill lane and run gate)",
    write: (organizationId: string) =>
      writeOrganizationSettingsKey(
        organizationId,
        SHARED_WRITER_SETTINGS_KEY,
        { written: true },
        SHARED_WRITER_SUBJECT
      ),
    readWritten: (settings: Record<string, unknown>) =>
      settings[SHARED_WRITER_SETTINGS_KEY],
    written: { written: true } as unknown,
  },
] as const;

describeIfDb(
  "raw Organization.settings writers advance updated_at (ISS-7157)",
  () => {
    const tracker = createCommittedTestOrganizationTracker();
    let barrier: OrganizationSettingsWriteBarrier | null = null;
    let lockHolder: OrganizationRowLockHolder | null = null;

    afterEach(async () => {
      await barrier?.dispose();
      barrier = null;
      await lockHolder?.dispose();
      lockHolder = null;
      await tracker.cleanup();
    });

    for (const writer of WRITERS) {
      it(`${writer.name} sets updated_at`, async () => {
        const organizationId = await tracker.create();
        await backdateUpdatedAt(organizationId);
        expect((await readOrganization(organizationId)).updatedAt).toEqual(
          BACKDATED_AT
        );

        const startedAt = new Date();
        await writer.write(organizationId);
        const finishedAt = new Date();
        const after = await readOrganization(organizationId);

        expect(writer.readWritten(after.settings)).toEqual(writer.written);
        expect(after.updatedAt.getTime()).toBeGreaterThanOrEqual(
          startedAt.getTime()
        );
        expect(after.updatedAt.getTime()).toBeLessThanOrEqual(
          finishedAt.getTime()
        );
      });
    }

    it("reads its updated_at stamp after the row lock, not before it waited", async () => {
      const organizationId = await tracker.create();
      const holder = await holdOrganizationRowLock(
        organizationId,
        BACKDATED_AT,
        "the ISS-7157 shared settings writer"
      );
      lockHolder = holder;

      const startedAt = new Date();
      const write = writeOrganizationSettingsKey(
        organizationId,
        SHARED_WRITER_SETTINGS_KEY,
        { written: true },
        SHARED_WRITER_SUBJECT
      );
      await holder.waitUntilContended();
      const releasedAt = new Date(startedAt.getTime() + CONTENDED_HOLD_MS);
      await holder.commitAfter(releasedAt);
      await write;

      const after = await readOrganization(organizationId);

      expect(after.settings[SHARED_WRITER_SETTINGS_KEY]).toEqual({
        written: true,
      });
      expect(after.updatedAt.getTime()).toBeGreaterThanOrEqual(
        releasedAt.getTime()
      );
    });

    it("does not move updated_at backwards behind a newer concurrent write", async () => {
      const organizationId = await tracker.create();
      const active = await installOrganizationSettingsWriteBarrier({
        subject: "the ISS-7157 shared settings writer",
      });
      barrier = active;

      const competingAt = new Date(Date.now() + COMPETING_WRITE_LEAD_MS);
      const write = writeOrganizationSettingsKey(
        organizationId,
        SHARED_WRITER_SETTINGS_KEY,
        { written: true },
        SHARED_WRITER_SUBJECT
      );
      await active.waitUntilBlocked();
      await active.commitCompetingUpdatedAt(organizationId, competingAt);
      await active.release();
      await write;

      const after = await readOrganization(organizationId);

      expect(after.settings[SHARED_WRITER_SETTINGS_KEY]).toEqual({
        written: true,
      });
      expect(after.updatedAt.getTime()).toBeGreaterThanOrEqual(
        competingAt.getTime()
      );
    });
  }
);
