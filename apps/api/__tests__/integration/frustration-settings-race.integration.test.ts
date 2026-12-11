import { SESSION_FRUSTRATION_SETTING_KEY } from "@repo/api/src/types/settings";
import { withDb } from "@repo/database";
import { keys } from "@repo/database/keys";
import { afterEach, describe, expect, it } from "vitest";
import {
  installOrganizationSettingsWriteBarrier,
  type OrganizationSettingsWriteBarrier,
} from "@/__tests__/support/organizations/organization-settings-write-barrier";
import { createCommittedTestOrganizationTracker } from "@/__tests__/utils/db-helpers";
import { frustrationSettingService } from "@/app/settings/frustration-setting-service";

const hasDatabase = Boolean(keys().DATABASE_URL);
const describeIfDb = hasDatabase ? describe : describe.skip;

const COMPETING_SETTING_KEY = "siblingSetting";
const COMPETING_SETTING_VALUE = "kept";

type PersistedSettings = Record<string, unknown>;

async function readSettings(
  organizationId: string
): Promise<PersistedSettings> {
  const org = await withDb((db) =>
    db.organization.findUnique({
      where: { id: organizationId },
      select: { settings: true },
    })
  );
  return (org?.settings ?? {}) as PersistedSettings;
}

describeIfDb("setFrustrationEnabled settings write (ISS-7147)", () => {
  const tracker = createCommittedTestOrganizationTracker();
  let barrier: OrganizationSettingsWriteBarrier | null = null;

  afterEach(async () => {
    await barrier?.dispose();
    barrier = null;
    await tracker.cleanup();
  });

  it("keeps a sibling settings key written concurrently by another service", async () => {
    const organizationId = await tracker.create();
    const active = await installOrganizationSettingsWriteBarrier({
      subject: "setFrustrationEnabled",
    });
    barrier = active;

    const set = frustrationSettingService.setFrustrationEnabled(
      organizationId,
      true
    );
    await active.waitUntilBlocked();
    await active.commitCompetingSettingsKey(
      organizationId,
      COMPETING_SETTING_KEY,
      COMPETING_SETTING_VALUE
    );
    await active.release();
    await set;

    const settings = await readSettings(organizationId);
    expect(settings[SESSION_FRUSTRATION_SETTING_KEY]).toBe(true);
    expect(settings[COMPETING_SETTING_KEY]).toBe(COMPETING_SETTING_VALUE);
    await expect(
      frustrationSettingService.isFrustrationEnabled(organizationId)
    ).resolves.toBe(true);
  });

  it("round-trips the opt-in and the opt-out through the public read path", async () => {
    const organizationId = await tracker.create();

    await frustrationSettingService.setFrustrationEnabled(organizationId, true);
    await expect(
      frustrationSettingService.isFrustrationEnabled(organizationId)
    ).resolves.toBe(true);
    expect(await readSettings(organizationId)).toEqual({
      [SESSION_FRUSTRATION_SETTING_KEY]: true,
    });

    await frustrationSettingService.setFrustrationEnabled(
      organizationId,
      false
    );

    await expect(
      frustrationSettingService.isFrustrationEnabled(organizationId)
    ).resolves.toBe(false);
    expect(await readSettings(organizationId)).toEqual({
      [SESSION_FRUSTRATION_SETTING_KEY]: false,
    });
  });
});
