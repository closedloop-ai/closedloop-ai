import { type Prisma, withDb } from "@repo/database";
import type { SessionListParityWrite } from "@repo/lib/sessions/__tests__/session-list-parity-concurrency";
import {
  SESSION_LIST_PARITY_OWNER_NAMES,
  SessionListParityOwner,
  SessionListParityPullRequest,
  type SessionListParityRead,
  type SessionListParityRow,
} from "@repo/lib/sessions/__tests__/session-list-parity-model";
import { z } from "zod";
import {
  type createCommittedTestOrganizationTracker,
  createTestSessionDetail,
  createTestUser,
} from "@/__tests__/utils/db-helpers";
import { listQueryRefusalMetadata } from "@/app/agent-sessions/list-query-param";
import { agentSessionsService } from "@/app/agent-sessions/service";
import { agentSessionListQuerySchema } from "@/app/agent-sessions/validators";
import { parseQueryParams } from "@/lib/route-utils";
import { allowAppStampedUpdatedAt } from "./session-detail-updated-at.test-helpers";

type OrganizationTracker = ReturnType<
  typeof createCommittedTestOrganizationTracker
>;

export type ParityCloudHost = {
  organizationId: string;
  ownerIds: Record<SessionListParityOwner, string>;
  artifactIds: Map<string, string>;
};

export type ParityQueryParams = Readonly<
  Record<string, string | number | readonly string[]>
>;

const refusalBodySchema = z.object({ code: z.string() });

export async function seedParityHost(
  organizations: OrganizationTracker,
  rows: readonly SessionListParityRow[]
): Promise<ParityCloudHost> {
  const organizationId = await organizations.create();
  const ownerIds: Record<SessionListParityOwner, string> = {
    [SessionListParityOwner.A]: "",
    [SessionListParityOwner.B]: "",
  };
  for (const owner of Object.values(SessionListParityOwner)) {
    const user = await createTestUser(
      organizationId,
      SESSION_LIST_PARITY_OWNER_NAMES[owner]
    );
    ownerIds[owner] = user.id;
  }
  const artifactIds = new Map<string, string>();
  for (const row of rows) {
    artifactIds.set(
      row.key,
      await seedParityRow(organizationId, ownerIds[row.owner], row)
    );
  }
  return { organizationId, ownerIds, artifactIds };
}

export async function seedParityDecoy(
  organizations: OrganizationTracker,
  template: SessionListParityRow,
  key: string
): Promise<string> {
  const organizationId = await organizations.create();
  const user = await createTestUser(organizationId);
  await seedParityRow(organizationId, user.id, { ...template, key });
  return user.id;
}

export async function readParityParams(
  organizationId: string,
  params: ParityQueryParams
): Promise<SessionListParityRead> {
  const response = await readParityResponse(organizationId, params);
  return {
    keys: response.items.map((item) => item.externalSessionId),
    total: response.total,
  };
}

export async function readParityRefusal(
  params: ParityQueryParams
): Promise<string | null> {
  const { errorResponse } = parseListParams(params);
  if (!errorResponse) {
    return null;
  }
  const body = refusalBodySchema.safeParse(await errorResponse.json());
  return body.success ? body.data.code : null;
}

export async function applyParityWrite(
  host: ParityCloudHost,
  write: SessionListParityWrite
): Promise<void> {
  const artifactId = host.artifactIds.get(write.key);
  if (!artifactId) {
    throw new Error(`no artifact seeded for ${write.key}`);
  }
  const updatedAt = new Date(write.updatedAt);
  await withDb((db) =>
    db.sessionDetail.update({
      where: { artifactId },
      data: {
        ...(write.lastActivityAt === undefined
          ? {}
          : { lastActivityAt: new Date(write.lastActivityAt) }),
        ...(write.endedAt === undefined
          ? {}
          : {
              sessionEndedAt:
                write.endedAt === null ? null : new Date(write.endedAt),
            }),
        updatedAt,
      },
      select: { artifactId: true },
    })
  );
  await withDb((db) =>
    db.artifact.update({
      where: { id: artifactId },
      data: {
        ...(write.status === undefined ? {} : { status: write.status }),
        updatedAt,
      },
      select: { id: true },
    })
  );
}

function parseListParams(params: ParityQueryParams) {
  const searchParams = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    for (const entry of typeof value === "object" ? value : [value]) {
      searchParams.append(key, String(entry));
    }
  }
  return parseQueryParams(
    { nextUrl: { searchParams } },
    agentSessionListQuerySchema,
    { errorMetadata: listQueryRefusalMetadata }
  );
}

async function seedParityRow(
  organizationId: string,
  userId: string,
  row: SessionListParityRow
): Promise<string> {
  const artifactId = await createTestSessionDetail({
    organizationId,
    userId,
    label: row.key,
    status: row.status,
    sessionTimestamp: new Date(row.startedAt),
    lastActivityAt: new Date(row.lastActivityAt),
    sessionEndedAt: row.endedAt === null ? null : new Date(row.endedAt),
    cost: {
      estimatedCost: row.sessionTotalCostUsd ?? row.costUsd,
      billingMode: "api",
    },
  });
  const updatedAt = new Date(row.updatedAt);
  await withDb.tx(async (tx) => {
    await allowAppStampedUpdatedAt(tx);
    await tx.sessionDetail.update({
      where: { artifactId },
      data: {
        externalSessionId: row.key,
        harness: row.harness,
        model: row.model,
        repositoryFullName: row.repositoryFullName,
        autonomy: row.autonomy,
        turns: row.turns,
        linesAdded: row.linesAdded,
        pullRequests:
          row.pullRequest === SessionListParityPullRequest.None
            ? undefined
            : ([
                { number: 9584, url: "https://example.com/pull/9584" },
              ] satisfies Prisma.InputJsonValue),
        updatedAt,
      },
      select: { artifactId: true },
    });
    await tx.artifact.update({
      where: { id: artifactId },
      data: { priority: row.priority, updatedAt },
      select: { id: true },
    });
  });
  return artifactId;
}

export async function readParityResponse(
  organizationId: string,
  params: ParityQueryParams
) {
  const { params: filters, errorResponse } = parseListParams(params);
  if (errorResponse) {
    throw new Error(
      `the cloud refused a parity query: ${JSON.stringify(await errorResponse.json())}`
    );
  }
  return await agentSessionsService.findSessions({ organizationId, filters });
}
