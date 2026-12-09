import type { OnboardingStatus } from "@repo/api/src/types/onboarding";
import { SESSION_FRUSTRATION_SETTING_KEY } from "@repo/api/src/types/settings";
import { withDb } from "@repo/database";
import { keys } from "@repo/database/keys";
import { afterEach, describe, expect, it } from "vitest";
import {
  installOrganizationSettingsWriteBarrier,
  type OrganizationSettingsWriteBarrier,
} from "@/__tests__/support/organizations/organization-settings-write-barrier";
import { createCommittedTestOrganizationTracker } from "@/__tests__/utils/db-helpers";
import { onboardingService } from "@/app/onboarding/service";

const hasDatabase = Boolean(keys().DATABASE_URL);
const describeIfDb = hasDatabase ? describe : describe.skip;

const NOT_PERSISTED_PATTERN = /not persisted/;

const SIBLING_SETTING_KEY = "siblingSetting";
const SIBLING_SETTING_VALUE = "kept";

const SIBLING_ORG_SETTINGS = {
  onboarding: {
    wizardCompletedAt: "2026-03-04T05:06:07.890Z",
    wizardCompletedBy: "user-from-another-tenant",
    checklistDismissedAt: "2026-03-04T05:06:08.901Z",
  },
  [SIBLING_SETTING_KEY]: SIBLING_SETTING_VALUE,
};

type PersistedSettings = {
  onboarding?: {
    wizardCompletedAt?: string;
    wizardCompletedBy?: string;
    checklistDismissedAt?: string;
  };
  [key: string]: unknown;
};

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

describeIfDb("completeWizard settings write (ISS-7092)", () => {
  const tracker = createCommittedTestOrganizationTracker();
  let barrier: OrganizationSettingsWriteBarrier | null = null;

  afterEach(async () => {
    await barrier?.dispose();
    barrier = null;
    await tracker.cleanup();
  });

  async function interleave(
    organizationId: string,
    userId: string,
    write: (barrier: OrganizationSettingsWriteBarrier) => Promise<void>
  ): Promise<{ settings: PersistedSettings; status: OnboardingStatus }> {
    const active = await installOrganizationSettingsWriteBarrier({
      subject: "completeWizard",
    });
    barrier = active;

    const wizard = onboardingService.completeWizard(organizationId, userId);
    await active.waitUntilBlocked();
    await write(active);
    await active.release();
    const status = await wizard;

    return { settings: await readSettings(organizationId), status };
  }

  async function seedOrg(): Promise<{
    organizationId: string;
    userId: string;
  }> {
    const organizationId = await tracker.create();
    const user = await withDb((db) =>
      db.user.create({
        data: {
          organizationId,
          clerkId: `clerk_iss7092_${organizationId}`,
          email: `iss7092+${organizationId}@example.com`,
          firstName: "Race",
          lastName: "Writer",
          role: "ENGINEER",
          active: true,
        },
      })
    );
    return { organizationId, userId: user.id };
  }

  it("keeps a sibling settings key written concurrently by another service", async () => {
    const { organizationId, userId } = await seedOrg();

    const { settings, status } = await interleave(
      organizationId,
      userId,
      (active) =>
        active.commitCompetingSettingsKey(
          organizationId,
          SESSION_FRUSTRATION_SETTING_KEY,
          true
        )
    );

    expect(settings[SESSION_FRUSTRATION_SETTING_KEY]).toBe(true);
    expect(settings.onboarding?.wizardCompletedBy).toBe(userId);
    expect(settings.onboarding?.wizardCompletedAt).toEqual(expect.any(String));
    expect(status.wizardCompleted).toBe(true);
  });

  it("keeps a sibling settings key that already existed before the wizard ran", async () => {
    const { organizationId, userId } = await seedOrg();
    await withDb((db) =>
      db.organization.update({
        where: { id: organizationId },
        data: { settings: { [SIBLING_SETTING_KEY]: SIBLING_SETTING_VALUE } },
        select: { id: true },
      })
    );

    const { settings, status } = await interleave(
      organizationId,
      userId,
      (active) =>
        active.commitCompetingSettingsKey(
          organizationId,
          SESSION_FRUSTRATION_SETTING_KEY,
          true
        )
    );

    expect(settings[SIBLING_SETTING_KEY]).toBe(SIBLING_SETTING_VALUE);
    expect(settings[SESSION_FRUSTRATION_SETTING_KEY]).toBe(true);
    expect(settings.onboarding?.wizardCompletedBy).toBe(userId);
    expect(status.wizardCompleted).toBe(true);
  });

  it("merges into the onboarding object rather than replacing it, so an unrelated sub-key survives", async () => {
    const { organizationId, userId } = await seedOrg();
    const legacyDismissedAt = "2026-01-02T03:04:05.678Z";
    await withDb((db) =>
      db.organization.update({
        where: { id: organizationId },
        data: {
          settings: { onboarding: { checklistDismissedAt: legacyDismissedAt } },
        },
        select: { id: true },
      })
    );

    await onboardingService.completeWizard(
      organizationId,
      userId,
      "team-7092",
      "project-7092"
    );
    const settings = await readSettings(organizationId);

    expect(settings.onboarding).toMatchObject({
      wizardCompletedBy: userId,
      createdTeamId: "team-7092",
      createdProjectId: "project-7092",
      checklistDismissedAt: legacyDismissedAt,
    });
  });

  it("tolerates a malformed onboarding value instead of failing the request", async () => {
    const { organizationId, userId } = await seedOrg();
    await withDb((db) =>
      db.organization.update({
        where: { id: organizationId },
        data: {
          settings: {
            onboarding: "corrupt",
            [SIBLING_SETTING_KEY]: SIBLING_SETTING_VALUE,
          },
        },
        select: { id: true },
      })
    );

    const status = await onboardingService.completeWizard(
      organizationId,
      userId
    );
    const settings = await readSettings(organizationId);

    expect(status.wizardCompleted).toBe(true);
    expect(settings.onboarding?.wizardCompletedBy).toBe(userId);
    expect(settings[SIBLING_SETTING_KEY]).toBe(SIBLING_SETTING_VALUE);
  });

  it("leaves a sibling organization's settings byte-identical", async () => {
    const { organizationId, userId } = await seedOrg();
    const otherOrganizationId = await tracker.create();
    await withDb((db) =>
      db.organization.update({
        where: { id: otherOrganizationId },
        data: { settings: SIBLING_ORG_SETTINGS },
        select: { id: true },
      })
    );

    await onboardingService.completeWizard(organizationId, userId);

    const mutated = await readSettings(organizationId);
    expect(mutated.onboarding?.wizardCompletedBy).toBe(userId);

    expect(await readSettings(otherOrganizationId)).toEqual(
      SIBLING_ORG_SETTINGS
    );
  });

  it("reports failure rather than success when no organization row matched", async () => {
    const missingOrganizationId = "00000000-0000-4000-8000-000000007092";

    await expect(
      onboardingService.completeWizard(missingOrganizationId, "user-7092")
    ).rejects.toThrow(NOT_PERSISTED_PATTERN);
  });
});
