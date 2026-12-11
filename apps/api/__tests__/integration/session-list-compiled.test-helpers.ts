import { randomUUID } from "node:crypto";
import { ArtifactType, LinkType } from "@repo/api/src/types/artifact";
import type { Priority } from "@repo/api/src/types/common";
import { DocumentStatus } from "@repo/api/src/types/document";
import { SESSION_STATUS } from "@repo/api/src/types/session-status";
import { withDb } from "@repo/database";
import { createComputeTarget } from "@/__tests__/utils/chunked-sync-test-helpers";
import {
  createTestOrganization,
  createTestProject,
  createTestUser,
} from "@/__tests__/utils/db-helpers";
import { agentSessionsService } from "@/app/agent-sessions/service";
import type { SessionListInput } from "@/app/agent-sessions/service/records";
import type { AgentSessionListQuery } from "@/app/agent-sessions/validators";

export const HOUR_MS = 3_600_000;
export const DAY_MS = 24 * HOUR_MS;

export type SessionWorld = {
  organizationId: string;
  computeTargetId: string;
  ownerIds: [string, string, string];
  projectIds: [string, string];
};

export type SessionSpec = {
  id?: string;
  computeTargetId?: string;
  name?: string;
  nameOverride?: string | null;
  externalSessionId?: string;
  status?: string;
  assigneeId?: string | null;
  createdById?: string;
  projectId?: string | null;
  priority?: Priority | null;
  startedAt: Date;
  endedAt?: Date | null;
  lastActivityAt: Date;
  harness?: string;
  model?: string | null;
  repo?: string | null;
  autonomy?: number | null;
  cost?: number | null;
  billingMode?: string | null;
  turns?: number | null;
  inputTokens?: number;
  filesChanged?: number | null;
  wallClock?: string | null;
  pullRequests?: { number: number }[];
  linkedProjectIds?: string[];
};

export async function seedSessionWorld(): Promise<SessionWorld> {
  const organizationId = await createTestOrganization();
  const [ann, bob, cy] = await Promise.all([
    createTestUser(organizationId, { firstName: "ann", lastName: "able" }),
    createTestUser(organizationId, { firstName: "bob", lastName: "baker" }),
    createTestUser(organizationId, { firstName: "cy", lastName: "" }),
  ]);
  const computeTargetId = await createComputeTarget(
    organizationId,
    ann.id,
    `iss13034-c7-${randomUUID()}`
  );
  const [projectOne, projectTwo] = await Promise.all([
    createTestProject(organizationId, ann.id),
    createTestProject(organizationId, ann.id),
  ]);
  return {
    organizationId,
    computeTargetId,
    ownerIds: [ann.id, bob.id, cy.id],
    projectIds: [projectOne, projectTwo],
  };
}

export async function seedSessions(
  world: SessionWorld,
  specs: readonly SessionSpec[]
): Promise<string[]> {
  const ids: string[] = [];
  for (const spec of specs) {
    ids.push(await seedSession(world, spec));
  }
  return ids;
}

async function seedSession(
  world: SessionWorld,
  spec: SessionSpec
): Promise<string> {
  const artifact = await withDb((db) =>
    db.artifact.create({
      data: {
        ...(spec.id ? { id: spec.id } : {}),
        organizationId: world.organizationId,
        type: ArtifactType.Session,
        name: spec.name ?? `session${randomUUID().slice(0, 8)}`,
        status: spec.status ?? SESSION_STATUS.INACTIVE,
        assigneeId: spec.assigneeId ?? null,
        createdById: spec.createdById ?? world.ownerIds[0],
        projectId: spec.projectId ?? null,
        priority: spec.priority ?? null,
      },
      select: { id: true },
    })
  );
  await withDb((db) =>
    db.sessionDetail.create({
      data: {
        artifactId: artifact.id,
        organizationId: world.organizationId,
        computeTargetId: spec.computeTargetId ?? world.computeTargetId,
        externalSessionId: spec.externalSessionId ?? `ext${randomUUID()}`,
        nameOverride: spec.nameOverride ?? null,
        sessionStartedAt: spec.startedAt,
        sessionUpdatedAt: spec.lastActivityAt,
        lastActivityAt: spec.lastActivityAt,
        sessionEndedAt: spec.endedAt ?? null,
        harness: spec.harness ?? "claude",
        model: spec.model ?? null,
        repositoryFullName: spec.repo ?? null,
        autonomy: spec.autonomy ?? null,
        estimatedCost: spec.cost ?? null,
        billingMode: spec.billingMode ?? null,
        turns: spec.turns ?? null,
        inputTokens: spec.inputTokens ?? 0,
        filesChanged: spec.filesChanged ?? null,
        wallClock: spec.wallClock ?? null,
        ...(spec.pullRequests ? { pullRequests: spec.pullRequests } : {}),
      },
      select: { artifactId: true },
    })
  );
  for (const projectId of spec.linkedProjectIds ?? []) {
    const document = await withDb((db) =>
      db.artifact.create({
        data: {
          organizationId: world.organizationId,
          type: ArtifactType.Document,
          name: `doc${randomUUID().slice(0, 8)}`,
          status: DocumentStatus.Draft,
          projectId,
        },
        select: { id: true },
      })
    );
    await withDb((db) =>
      db.artifactLink.create({
        data: {
          organizationId: world.organizationId,
          sourceId: artifact.id,
          targetId: document.id,
          linkType: LinkType.RelatesTo,
        },
      })
    );
  }
  return artifact.id;
}

export function pick<T>(random: () => number, values: readonly T[]): T {
  const value = values[Math.floor(random() * values.length)];
  if (value === undefined) {
    throw new Error("pick: empty values");
  }
  return value;
}

export function subset<T>(random: () => number, values: readonly T[]): T[] {
  return values.filter(() => random() < 0.4);
}

export async function seedKeyedSessions(
  world: SessionWorld,
  specs: Record<string, Omit<SessionSpec, "id">>
): Promise<Map<string, string>> {
  const prefix = randomUUID().slice(0, 24);
  const ids = new Map(
    Object.keys(specs)
      .sort()
      .map((key, index) => [key, `${prefix}${String(index).padStart(12, "0")}`])
  );
  await seedSessions(
    world,
    Object.entries(specs).map(([key, spec]) => ({ ...spec, id: ids.get(key) }))
  );
  return ids;
}

export function keysOf(
  ids: ReadonlyMap<string, string>,
  artifactIds: readonly string[]
): string[] {
  const keyById = new Map([...ids].map(([key, id]) => [id, key]));
  return artifactIds.map((id) => keyById.get(id) ?? id);
}

export async function readSessionKeys(
  world: SessionWorld,
  ids: ReadonlyMap<string, string>,
  filters: AgentSessionListQuery,
  input: Omit<SessionListInput, "organizationId" | "filters"> = {}
): Promise<string[]> {
  const page = await agentSessionsService.findSessions({
    organizationId: world.organizationId,
    filters: { quality: "all", ...filters },
    ...input,
  });
  return keysOf(
    ids,
    page.items.map((item) => item.id)
  );
}

export function endedSessionSpec(
  startedAt: Date,
  durationMs: number | null,
  spec: Partial<SessionSpec> = {}
): Omit<SessionSpec, "id"> {
  const endedAt =
    durationMs === null ? null : new Date(startedAt.getTime() + durationMs);
  return {
    status: SESSION_STATUS.INACTIVE,
    startedAt,
    endedAt,
    lastActivityAt: endedAt ?? startedAt,
    ...spec,
  };
}
