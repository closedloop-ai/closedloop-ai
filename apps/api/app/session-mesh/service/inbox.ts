import { Prisma, withDb } from "@repo/database";
import { boundedMeshPage } from "./bounded-page";

const PAGE_SIZE = 200;
const DIRECT = "d";
const ROUTED = "r";
const CURSOR_PATTERN = /^([dr]):([0-9a-f-]{36})$/;

export function isMeshInboxCursor(cursor: string): boolean {
  return CURSOR_PATTERN.test(cursor);
}

export function readInboxPage(input: {
  organizationId: string;
  userId: string;
  agentId: string;
  cursor?: string;
}) {
  return withDb(async (db) => {
    const now = new Date();
    const [, part = DIRECT, after] =
      CURSOR_PATTERN.exec(input.cursor ?? "") ?? [];
    const pending: Prisma.SessionMeshDeliveryWhereInput = {
      organizationId: input.organizationId,
      recipientUserId: input.userId,
      recipientAgentId: input.agentId,
      status: { in: ["queued", "attempted"] },
      message: { expiresAt: { gt: now } },
    };
    const read = (
      where: Prisma.SessionMeshDeliveryWhereInput,
      afterId: string | undefined,
      take: number
    ) =>
      db.sessionMeshDelivery.findMany({
        where: {
          ...pending,
          ...where,
          ...(afterId ? { id: { gt: afterId } } : {}),
        },
        include: { message: { omit: { authorIdentity: true } } },
        orderBy: { id: "asc" },
        take,
      });
    const direct =
      part === DIRECT ? await read(EXPLICIT, after, PAGE_SIZE + 1) : [];
    if (direct.length > PAGE_SIZE) {
      const page = boundedMeshPage(direct, PAGE_SIZE);
      return { messages: page, nextCursor: `${DIRECT}:${page.at(-1)?.id}` };
    }
    const muted = (
      await db.sessionMeshSubscription.findMany({
        where: {
          organizationId: input.organizationId,
          userId: input.userId,
          muted: true,
        },
        select: { repository: true },
      })
    ).map((row) => row.repository);
    const routed = await read(
      {
        ...ROUTED_ONLY,
        message: { expiresAt: { gt: now }, repository: { notIn: muted } },
      },
      part === ROUTED ? after : undefined,
      PAGE_SIZE - direct.length + 1
    );
    const rows = [...direct, ...routed];
    const page = boundedMeshPage(rows, PAGE_SIZE);
    const last = page.at(-1);
    return {
      messages: page,
      ...(rows.length > page.length && last
        ? {
            nextCursor: `${page.length > direct.length ? ROUTED : DIRECT}:${last.id}`,
          }
        : {}),
    };
  });
}

const EXPLICIT: Prisma.SessionMeshDeliveryWhereInput = {
  relevance: { path: ["explicit"], equals: true },
};
const ROUTED_ONLY: Prisma.SessionMeshDeliveryWhereInput = {
  OR: [
    { relevance: { path: ["explicit"], equals: Prisma.AnyNull } },
    { relevance: { path: ["explicit"], equals: false } },
  ],
};
