import { GitHubInstallationStatus, withDb } from "@repo/database";

export function readContext(organizationId: string, projectMirrorId: string) {
  return withDb(async (db) => {
    const configuration = await db.gitHubIssueSyncConfig.findFirst({
      where: { organizationId, enabled: true },
    });
    const mirror = await db.gitHubProjectMirror.findFirst({
      where: {
        id: projectMirrorId,
        organizationId,
        project: { organizationId },
        installation: {
          organizationId,
          status: GitHubInstallationStatus.ACTIVE,
        },
      },
      include: { project: true },
    });
    return configuration && mirror ? { configuration, mirror } : null;
  });
}
export type Context = NonNullable<Awaited<ReturnType<typeof readContext>>>;
