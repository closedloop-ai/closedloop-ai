import { SESSION_FRUSTRATION_SETTING_KEY } from "@repo/api/src/types/settings";
import { withDb } from "@repo/database";
import { keys } from "@repo/database/keys";
import { afterEach, describe, expect, it } from "vitest";
import { createCommittedTestOrganizationTracker } from "@/__tests__/utils/db-helpers";
import { organizationsService } from "@/app/organizations/service";
import { frustrationSettingService } from "@/app/settings/frustration-setting-service";

const hasDatabase = Boolean(keys().DATABASE_URL);
const describeIfDb = hasDatabase ? describe : describe.skip;

const SEEDED_SETTINGS = {
  calculateSessionFrustration: true,
  computeMode: "LOOPS",
  githubBackfillLatestSummary: { repositories: 4 },
  maxConcurrentLoops: 25,
  onboarding: { wizardCompletedBy: "user-iss7121" },
};
const OTHER_ORG_SETTINGS = { maxConcurrentLoops: 99 };

async function readSettings(
  organizationId: string
): Promise<Record<string, unknown>> {
  const organization = await withDb((db) =>
    db.organization.findUnique({
      where: { id: organizationId },
      select: { settings: true },
    })
  );
  return (organization?.settings ?? {}) as Record<string, unknown>;
}

describeIfDb("organization settings replace semantics (ISS-7121)", () => {
  const tracker = createCommittedTestOrganizationTracker();

  afterEach(async () => {
    await tracker.cleanup();
  });

  async function seedTwoOrganizations(): Promise<{
    subjectId: string;
    bystanderId: string;
  }> {
    const subjectId = await tracker.create({ settings: SEEDED_SETTINGS });
    const bystanderId = await tracker.create({ settings: OTHER_ORG_SETTINGS });
    return { subjectId, bystanderId };
  }

  it("drops every settings key the caller did not send", async () => {
    const { subjectId } = await seedTwoOrganizations();

    await organizationsService.update(subjectId, {
      settings: { maxConcurrentLoops: 10 },
    });

    const settings = await readSettings(subjectId);

    expect(settings.maxConcurrentLoops).toBe(10);
    expect(Object.keys(settings)).toEqual(["maxConcurrentLoops"]);
  });

  it("empties the blob when the caller sends an empty settings object", async () => {
    const { subjectId } = await seedTwoOrganizations();

    await organizationsService.update(subjectId, { settings: {} });

    expect(await readSettings(subjectId)).toEqual({});
  });

  it("leaves a second organization's settings untouched", async () => {
    const { subjectId, bystanderId } = await seedTwoOrganizations();

    await organizationsService.update(subjectId, { settings: {} });

    expect(await readSettings(bystanderId)).toEqual(OTHER_ORG_SETTINGS);
  });

  it("destroys a key another service committed through its atomic writer", async () => {
    const { subjectId } = await seedTwoOrganizations();
    await frustrationSettingService.setFrustrationEnabled(subjectId, true);
    expect(
      await frustrationSettingService.isFrustrationEnabled(subjectId)
    ).toBe(true);

    await organizationsService.update(subjectId, {
      settings: { maxConcurrentLoops: 10 },
    });

    expect(await readSettings(subjectId)).not.toHaveProperty(
      SESSION_FRUSTRATION_SETTING_KEY
    );
    expect(
      await frustrationSettingService.isFrustrationEnabled(subjectId)
    ).toBe(false);
  });

  it("turns the frustration opt-in ON through the settings field", async () => {
    const { subjectId } = await seedTwoOrganizations();
    await frustrationSettingService.setFrustrationEnabled(subjectId, false);
    expect(
      await frustrationSettingService.isFrustrationEnabled(subjectId)
    ).toBe(false);

    await organizationsService.update(subjectId, {
      settings: { [SESSION_FRUSTRATION_SETTING_KEY]: true },
    });

    expect(
      await frustrationSettingService.isFrustrationEnabled(subjectId)
    ).toBe(true);
  });

  it("leaves the settings blob alone when the update omits the field", async () => {
    const { subjectId } = await seedTwoOrganizations();

    await organizationsService.update(subjectId, { name: "Renamed Org" });

    expect(await readSettings(subjectId)).toEqual(SEEDED_SETTINGS);
  });
});
