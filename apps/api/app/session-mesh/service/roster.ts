import type { SessionMeshWorkspace } from "@repo/api/src/types/session-mesh";
import { Prisma, withDb } from "@repo/database";
import { z } from "zod";
import { boundedMeshPage } from "./bounded-page";

type RosterWorkspace = Partial<
  Pick<SessionMeshWorkspace, "repository" | "revision">
>;

export async function readRosterPage(
  organizationId: string,
  workspace?: RosterWorkspace,
  cursor?: string,
  viewerUserId?: string
) {
  const now = new Date();
  const { rows, families } = await withDb(async (db) => {
    const live = await db.sessionMeshPresence.findMany({
      where: {
        organizationId,
        expiresAt: { gt: now },
        ...(workspace?.repository ? { repository: workspace.repository } : {}),
        ...(workspace?.revision ? { revision: workspace.revision } : {}),
        ...(cursor ? { agentId: { gt: cursor } } : {}),
      },
      select: {
        agentId: true,
        label: true,
        repository: true,
        revision: true,
        dirtyStateHash: true,
        configurationHash: true,
        harness: true,
        capabilities: true,
        lineage: true,
        context: true,
        paths: true,
        symbols: true,
        expiresAt: true,
        user: { select: { id: true, firstName: true, lastName: true } },
      },
      orderBy: { agentId: "asc" },
      take: 501,
    });
    const counted = live.some((row) => sessionIdOf(row.lineage) !== undefined)
      ? familiesFrom(
          await db.$queryRaw(Prisma.sql`
            SELECT
              user_id AS "userId",
              harness,
              lineage->>'sessionId' AS "sessionId",
              COUNT(*)::int AS "members",
              BOOL_OR(agent_id = harness || ':' || (lineage->>'sessionId')) AS "hasParent"
            FROM session_mesh_presences
            WHERE organization_id = ${organizationId}::uuid
              AND expires_at > ${now}
              AND lineage->>'sessionId' IS NOT NULL
              ${workspace?.repository ? Prisma.sql`AND repository = ${workspace.repository}` : Prisma.empty}
              ${workspace?.revision ? Prisma.sql`AND revision = ${workspace.revision}` : Prisma.empty}
            GROUP BY user_id, harness, lineage->>'sessionId'
          `)
        )
      : new Map<string, Family>();
    return { rows: live, families: counted };
  });
  const page = boundedMeshPage(rows, 500);
  const hasMore = rows.length > page.length;
  const agents = page.flatMap(({ context, label, agentId, ...rest }) => {
    const presence = { agentId, ...(label ? { label } : {}), ...rest };
    const sessionId = sessionIdOf(presence.lineage);
    const family = sessionId
      ? families.get(familyKey(presence.user.id, presence.harness, sessionId))
      : undefined;
    const isParent =
      sessionId !== undefined &&
      presence.agentId === `${presence.harness}:${sessionId}`;
    if (
      family?.hasParent &&
      sessionId !== undefined &&
      !isParent &&
      presence.user.id !== viewerUserId
    ) {
      return [];
    }
    const subagents = isParent && family ? family.members - 1 : 0;
    return [
      {
        ...presence,
        context:
          context &&
          typeof context === "object" &&
          !Array.isArray(context) &&
          context.sensitivity === "restricted"
            ? { sensitivity: "restricted" }
            : context,
        ...(subagents > 0 ? { subagents } : {}),
      },
    ];
  });
  return {
    agents,
    ...(hasMore ? { nextCursor: page.at(-1)?.agentId } : {}),
  };
}

type Family = { members: number; hasParent: boolean };

const familyRows = z.array(
  z.object({
    userId: z.string(),
    harness: z.string(),
    sessionId: z.string(),
    members: z.number().int().nonnegative(),
    hasParent: z.boolean(),
  })
);
const lineageSession = z.object({ sessionId: z.string().min(1) });

function familyKey(userId: string, harness: string, sessionId: string): string {
  return JSON.stringify([userId, harness, sessionId]);
}

function familiesFrom(rows: unknown): Map<string, Family> {
  return new Map(
    familyRows
      .parse(rows)
      .map((row) => [
        familyKey(row.userId, row.harness, row.sessionId),
        { members: row.members, hasParent: row.hasParent },
      ])
  );
}

function sessionIdOf(lineage: unknown): string | undefined {
  const parsed = lineageSession.safeParse(lineage);
  return parsed.success ? parsed.data.sessionId : undefined;
}
