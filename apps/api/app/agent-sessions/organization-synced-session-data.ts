import { ArtifactType } from "@repo/api/src/types/artifact";
import { KnownFlag } from "@repo/api/src/types/onboarding-phase";
import { withDb } from "@repo/database";
import { log } from "@repo/observability/log";

export async function organizationHasSyncedSessionData(
  organizationId: string
): Promise<KnownFlag> {
  try {
    const session = await withDb((db) =>
      db.artifact.findFirst({
        where: { organizationId, type: ArtifactType.Session },
        select: { id: true },
      })
    );
    return session ? KnownFlag.Yes : KnownFlag.No;
  } catch (error) {
    log.error(
      "[organization-synced-session-data] synced session probe failed",
      {
        organizationId,
        error: error instanceof Error ? error.message : String(error),
      }
    );
    return KnownFlag.Unknown;
  }
}
