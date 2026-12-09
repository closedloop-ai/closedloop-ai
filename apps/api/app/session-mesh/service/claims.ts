import type { SessionMeshClaimWithdrawalInput } from "@repo/api/src/types/session-mesh";
import { withDb } from "@repo/database";
import { z } from "zod";
import { boundedMeshPage } from "./bounded-page";

const CLAIM_KIND = "claim";
const MAX_CLAIMS = 200;
const UNREAD_DELIVERY_STATUSES = ["queued", "attempted", "held"];

type ClaimAuthor = {
  organizationId: string;
  userId: string;
  agentId: string;
};

function liveAuthoredClaims(input: ClaimAuthor, now: Date) {
  return {
    organizationId: input.organizationId,
    authorUserId: input.userId,
    authorAgentId: input.agentId,
    kind: CLAIM_KIND,
    expiresAt: { gt: now },
  };
}

export async function readAuthoredClaims(
  input: ClaimAuthor & { cursor?: SessionMeshClaimsCursor }
) {
  const { cursor } = input;
  const rows = await withDb((db) =>
    db.sessionMeshMessage.findMany({
      where: {
        ...liveAuthoredClaims(input, new Date()),
        ...(cursor
          ? {
              OR: [
                { createdAt: { lt: cursor.createdAt } },
                { createdAt: cursor.createdAt, id: { lt: cursor.id } },
              ],
            }
          : {}),
      },
      select: {
        id: true,
        summary: true,
        paths: true,
        symbols: true,
        lineage: true,
        context: true,
        createdAt: true,
        expiresAt: true,
      },
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      take: MAX_CLAIMS + 1,
    })
  );
  const claims = boundedMeshPage(rows, MAX_CLAIMS);
  const last = claims.at(-1);
  return {
    claims,
    ...(rows.length > claims.length && last
      ? { nextCursor: formatClaimsCursor(last) }
      : {}),
  };
}

export type SessionMeshClaimsCursor = { createdAt: Date; id: string };

function formatClaimsCursor(row: { createdAt: Date; id: string }): string {
  return `${row.createdAt.toISOString()}_${row.id}`;
}

export function parseClaimsCursor(
  value: string
): SessionMeshClaimsCursor | null {
  const parsed = claimsCursorValidator.safeParse(value.split("_"));
  return parsed.success
    ? { createdAt: new Date(parsed.data[0]), id: parsed.data[1] }
    : null;
}

const claimsCursorValidator = z.tuple([z.iso.datetime(), z.string().uuid()]);

export function withdrawAuthoredClaims(
  input: {
    organizationId: string;
    userId: string;
  } & SessionMeshClaimWithdrawalInput
) {
  const now = new Date();
  const owned = {
    ...liveAuthoredClaims(input, now),
    id: { in: input.messageIds },
  };
  return withDb.tx(async (db) => {
    await db.sessionMeshDelivery.updateMany({
      where: {
        organizationId: input.organizationId,
        status: { in: UNREAD_DELIVERY_STATUSES },
        message: owned,
      },
      data: { status: "expired" },
    });
    return db.sessionMeshMessage.updateMany({
      where: owned,
      data: { expiresAt: now },
    });
  });
}
