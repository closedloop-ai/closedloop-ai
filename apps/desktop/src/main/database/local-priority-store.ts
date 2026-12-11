import { decodeBranchId } from "@repo/api/src/types/branch";
import { Priority } from "@repo/api/src/types/common";
import { isStaleExpectation } from "@repo/api/src/types/optimistic-write-guard";
import { z } from "zod";
import {
  type LocalPriorityWriteResult,
  LocalPriorityWriteStatus,
} from "../../shared/local-priority-write-contract.js";
import { ArtifactKind } from "../enrichment/identity-key.js";
import { MAX_DB_ID_LENGTH } from "./ipc-validation.js";
import type { DesktopPrisma } from "./prisma-client.js";
import {
  allOrNothingCanonicalSortSql,
  canonicalRankingKeySql,
} from "./session-timestamp-form.js";

export const LOCAL_SESSION_PRIORITY_WRITE_STORE_OP = "localPriority.setSession";
export const LOCAL_BRANCH_PRIORITY_WRITE_STORE_OP = "localPriority.setBranch";

const MAX_LOCAL_BRANCH_ID_LENGTH = 2048;
const MAX_WRITTEN_AT_CHARS = 40;

const priorityValueSchema = z.enum(Priority).nullable();

export function localPriorityWriteRequestSchema(maxIdLength: number) {
  return z
    .object({
      id: z.string().min(1).max(maxIdLength),
      priority: priorityValueSchema,
      expectedPriority: priorityValueSchema.optional(),
      surface: z.string().max(64).optional(),
    })
    .strict();
}

export const localSessionPriorityWriteRequestSchema =
  localPriorityWriteRequestSchema(MAX_DB_ID_LENGTH);
export const localBranchPriorityWriteRequestSchema =
  localPriorityWriteRequestSchema(MAX_LOCAL_BRANCH_ID_LENGTH);

export type LocalPriorityWriteArgs = z.infer<
  typeof localSessionPriorityWriteRequestSchema
>;

export const localPriorityWriteResultSchema = z.discriminatedUnion("status", [
  z.object({
    status: z.literal(LocalPriorityWriteStatus.Written),
    priority: priorityValueSchema,
  }),
  z.object({ status: z.literal(LocalPriorityWriteStatus.Stale) }),
  z.object({ status: z.literal(LocalPriorityWriteStatus.NotFound) }),
]) satisfies z.ZodType<LocalPriorityWriteResult>;

export const localSessionPriorityWriteArgsSchema = z.tuple([
  localSessionPriorityWriteRequestSchema,
  z.string().min(1).max(MAX_WRITTEN_AT_CHARS),
]);
export const localBranchPriorityWriteArgsSchema = z.tuple([
  localBranchPriorityWriteRequestSchema,
  z.string().min(1).max(MAX_WRITTEN_AT_CHARS),
]);

export function writeLocalSessionPriority(
  prisma: DesktopPrisma,
  request: LocalPriorityWriteArgs,
  writtenAt: string
): Promise<LocalPriorityWriteResult> {
  return prisma.write(async (client) => {
    const row = await client.session.findUnique({
      where: { id: request.id },
      select: { priority: true, updatedAt: true },
    });
    if (!row) {
      return { status: LocalPriorityWriteStatus.NotFound };
    }
    if (
      isStaleExpectation(
        row.priority,
        request.priority,
        request.expectedPriority
      )
    ) {
      return { status: LocalPriorityWriteStatus.Stale };
    }
    if (row.priority !== request.priority) {
      await client.session.update({
        where: { id: request.id },
        data: {
          priority: request.priority,
          priorityUploadPending: 1,
          updatedAt: advancedUpdatedAt(row.updatedAt, writtenAt),
        },
        select: { id: true },
      });
    }
    return {
      status: LocalPriorityWriteStatus.Written,
      priority: request.priority,
    };
  });
}

export function writeLocalBranchPriority(
  prisma: DesktopPrisma,
  request: LocalPriorityWriteArgs,
  writtenAt: string
): Promise<LocalPriorityWriteResult> {
  const { repoFullName, branchName } = decodeBranchId(request.id);
  const identity = { kind: ArtifactKind.Branch, branchName, repoFullName };
  return prisma.write((writer) =>
    writer.$transaction(async (client) => {
      const rows = await client.artifact.findMany({
        where: identity,
        select: { priority: true },
        orderBy: [{ lastSeenAt: "desc" }, { id: "asc" }],
      });
      if (rows.length === 0) {
        return { status: LocalPriorityWriteStatus.NotFound };
      }
      const stored =
        rows.find((row) => row.priority !== null)?.priority ?? null;
      if (
        isStaleExpectation(stored, request.priority, request.expectedPriority)
      ) {
        return { status: LocalPriorityWriteStatus.Stale };
      }
      if (rows.some((row) => row.priority !== request.priority)) {
        await client.artifact.updateMany({
          where: identity,
          data: { priority: request.priority, priorityUploadPending: 1 },
        });
        const [newest] = await client.$queryRawUnsafe<
          { id: string; updated_at: string | null }[]
        >(
          `SELECT ranked.id AS id, ranked.updated_at AS updated_at
           FROM (
             SELECT
               s.id AS id,
               s.updated_at AS updated_at,
               ${NEWEST_SESSION_SORT_SQL} AS session_sort
             FROM session_artifact_links sal
             JOIN artifacts a ON a.id = sal.artifact_id AND a.kind = 'branch'
             JOIN sessions s ON s.id = sal.session_id
             WHERE a.branch_name = $1 AND a.repo_full_name IS $2
           ) ranked
           ORDER BY ranked.session_sort DESC, ranked.id ASC
           LIMIT 1`,
          branchName,
          repoFullName
        );
        if (newest) {
          await client.session.update({
            where: { id: newest.id },
            data: {
              updatedAt: advancedUpdatedAt(newest.updated_at, writtenAt),
            },
            select: { id: true },
          });
        }
      }
      return {
        status: LocalPriorityWriteStatus.Written,
        priority: request.priority,
      };
    })
  );
}

const NEWEST_SESSION_SORT_SQL = allOrNothingCanonicalSortSql(
  canonicalRankingKeySql("s.updated_at"),
  "s.updated_at",
  ""
);

function advancedUpdatedAt(stored: string | null, writtenAt: string): string {
  const storedMs = stored === null ? Number.NaN : Date.parse(stored);
  if (!(storedMs >= Date.parse(writtenAt))) {
    return writtenAt;
  }
  return new Date(storedMs + 1).toISOString();
}
