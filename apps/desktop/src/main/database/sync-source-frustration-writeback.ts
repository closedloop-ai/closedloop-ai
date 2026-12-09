import type { SyncedAgentSession } from "../agent-sync/agent-session-sync-contract.js";
import type { DesktopPrisma } from "./prisma-client.js";

export async function persistLocalFrustration(
  prisma: DesktopPrisma,
  sessions: readonly SyncedAgentSession[]
): Promise<void> {
  const updates = sessions.filter(
    (session) =>
      typeof session.frustrationRaw === "number" &&
      typeof session.frustrationScoreVersion === "number"
  );
  if (updates.length === 0) {
    return;
  }
  await prisma.write(async (client) => {
    for (const session of updates) {
      await client.session.updateMany({
        where: { id: session.externalSessionId },
        data: {
          frustrationRaw: session.frustrationRaw,
          frustrationScoreVersion: session.frustrationScoreVersion,
        },
      });
    }
  });
}
