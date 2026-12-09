import { SESSION_FRUSTRATION_SETTING_KEY } from "@repo/api/src/types/settings";
import { Prisma, withDb } from "@repo/database";
import { keys } from "@repo/database/keys";
import { afterEach, describe, expect, it } from "vitest";
import { createCommittedTestOrganizationTracker } from "@/__tests__/utils/db-helpers";
import { ONBOARDING_SETTINGS_KEY } from "@/app/onboarding/service";
import {
  FRUSTRATION_SETTING_WRITE_SUBJECT,
  frustrationSettingService,
} from "@/app/settings/frustration-setting-service";
import {
  organizationSettingsNotPersistedMessage,
  organizationSettingsRowCountRefusedMessage,
  writeOrganizationSettings,
} from "@/lib/organization-settings-write";

const hasDatabase = Boolean(keys().DATABASE_URL);
const describeIfDb = hasDatabase ? describe : describe.skip;

const GUARD_SETTINGS_KEY = "iss7142Marker";
const SEEDED_MARKER = "seeded";
const WRITTEN_MARKER = "written-by-the-guarded-statement";
const TEST_SUBJECT = "ISS-7142 probe write";
const MISSING_ORGANIZATION_ID = "00000000-0000-4000-8000-000000007142";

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

function markerWrite(value: string, predicate: Prisma.Sql): Prisma.Sql {
  return Prisma.sql`
    UPDATE "organizations"
    SET "settings" = jsonb_set(
      COALESCE("settings", '{}'::jsonb),
      ARRAY[${GUARD_SETTINGS_KEY}]::text[],
      to_jsonb(${value}::text),
      true
    )
    WHERE ${predicate}
  `;
}

describeIfDb("organization settings row-count guard (ISS-7142)", () => {
  const tracker = createCommittedTestOrganizationTracker();

  afterEach(async () => {
    await tracker.cleanup();
  });

  async function seedTwoOrganizations(): Promise<[string, string]> {
    const first = await tracker.create();
    const second = await tracker.create();
    await withDb((db) =>
      db.organization.updateMany({
        where: { id: { in: [first, second] } },
        data: { settings: { [GUARD_SETTINGS_KEY]: SEEDED_MARKER } },
      })
    );
    return [first, second];
  }

  it("refuses a widened predicate that matches more than one organization, and rolls it back", async () => {
    const [target, sibling] = await seedTwoOrganizations();

    const widened = markerWrite(
      WRITTEN_MARKER,
      Prisma.sql`"id" = ${target}::uuid OR "id" = ${sibling}::uuid`
    );

    await expect(
      writeOrganizationSettings(widened, {
        organizationId: target,
        subject: TEST_SUBJECT,
      })
    ).rejects.toThrow(
      organizationSettingsRowCountRefusedMessage(TEST_SUBJECT, target, 2)
    );

    expect(await readSettings(target)).toEqual({
      [GUARD_SETTINGS_KEY]: SEEDED_MARKER,
    });
    expect(await readSettings(sibling)).toEqual({
      [GUARD_SETTINGS_KEY]: SEEDED_MARKER,
    });
  });

  it("commits a correctly scoped write and leaves the sibling organization alone", async () => {
    const [target, sibling] = await seedTwoOrganizations();

    await writeOrganizationSettings(
      markerWrite(WRITTEN_MARKER, Prisma.sql`"id" = ${target}::uuid`),
      { organizationId: target, subject: TEST_SUBJECT }
    );

    expect(await readSettings(target)).toEqual({
      [GUARD_SETTINGS_KEY]: WRITTEN_MARKER,
    });
    expect(await readSettings(sibling)).toEqual({
      [GUARD_SETTINGS_KEY]: SEEDED_MARKER,
    });
  });

  it("refuses a write that matched no organization at all", async () => {
    const [, sibling] = await seedTwoOrganizations();

    await expect(
      writeOrganizationSettings(
        markerWrite(
          WRITTEN_MARKER,
          Prisma.sql`"id" = ${MISSING_ORGANIZATION_ID}::uuid`
        ),
        { organizationId: MISSING_ORGANIZATION_ID, subject: TEST_SUBJECT }
      )
    ).rejects.toThrow(
      organizationSettingsNotPersistedMessage(
        TEST_SUBJECT,
        MISSING_ORGANIZATION_ID
      )
    );

    expect(await readSettings(sibling)).toEqual({
      [GUARD_SETTINGS_KEY]: SEEDED_MARKER,
    });
  });
});

describeIfDb(
  "settings writers route through the shared guard (ISS-7142)",
  () => {
    const tracker = createCommittedTestOrganizationTracker();

    afterEach(async () => {
      await tracker.cleanup();
    });

    it("rejects setFrustrationEnabled for an organization that does not exist", async () => {
      await expect(
        frustrationSettingService.setFrustrationEnabled(
          MISSING_ORGANIZATION_ID,
          true
        )
      ).rejects.toThrow(
        organizationSettingsNotPersistedMessage(
          FRUSTRATION_SETTING_WRITE_SUBJECT,
          MISSING_ORGANIZATION_ID
        )
      );
    });

    it("scopes setFrustrationEnabled to one organization and preserves sibling keys", async () => {
      const target = await tracker.create();
      const sibling = await tracker.create();
      await withDb((db) =>
        db.organization.update({
          where: { id: sibling },
          data: { settings: { [SESSION_FRUSTRATION_SETTING_KEY]: false } },
          select: { id: true },
        })
      );
      await withDb((db) =>
        db.organization.update({
          where: { id: target },
          data: {
            settings: {
              [ONBOARDING_SETTINGS_KEY]: { wizardCompletedBy: "u-1" },
            },
          },
          select: { id: true },
        })
      );

      await frustrationSettingService.setFrustrationEnabled(target, true);

      expect(await readSettings(target)).toEqual({
        [ONBOARDING_SETTINGS_KEY]: { wizardCompletedBy: "u-1" },
        [SESSION_FRUSTRATION_SETTING_KEY]: true,
      });
      expect(await readSettings(sibling)).toEqual({
        [SESSION_FRUSTRATION_SETTING_KEY]: false,
      });
      await expect(
        frustrationSettingService.isFrustrationEnabled(sibling)
      ).resolves.toBe(false);
    });
  }
);
