import type { JsonObject } from "@repo/api/src/types/common";
import { SESSION_FRUSTRATION_SETTING_KEY } from "@repo/api/src/types/settings";
import { Prisma, withDb } from "@repo/database";
import { writeOrganizationSettings } from "@/lib/organization-settings-write";

export const frustrationSettingService = {
  async isFrustrationEnabled(organizationId: string): Promise<boolean> {
    const org = await withDb((db) =>
      db.organization.findUnique({
        where: { id: organizationId },
        select: { settings: true },
      })
    );

    const settings = (org?.settings ?? {}) as JsonObject;
    return settings[SESSION_FRUSTRATION_SETTING_KEY] === true;
  },

  async setFrustrationEnabled(
    organizationId: string,
    enabled: boolean
  ): Promise<void> {
    await writeOrganizationSettings(
      Prisma.sql`
        UPDATE "organizations"
        SET "settings" = jsonb_set(
          COALESCE("settings", '{}'::jsonb),
          ARRAY[${SESSION_FRUSTRATION_SETTING_KEY}]::text[],
          to_jsonb(${enabled}::boolean),
          true
        ),
        "updated_at" = GREATEST("updated_at", ${new Date()})
        WHERE "id" = ${organizationId}::uuid
      `,
      { organizationId, subject: FRUSTRATION_SETTING_WRITE_SUBJECT }
    );
  },
};

export const FRUSTRATION_SETTING_WRITE_SUBJECT = "Session frustration setting";
