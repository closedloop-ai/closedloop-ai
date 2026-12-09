import { AgentSessionBulkAssignField } from "@repo/api/src/types/agent-session-bulk-assign.ts";
import { z } from "zod";
import { cloudStubRow } from "./sessions-list-cloud-stub";

export const LIST_SESSION_ID = "2f9d6a7e-4c21-4a8b-9b3e-1d5c8f0a7e42";
export const LIST_SESSION_NAME = "iss-12454 list row";
export const SECOND_SESSION_ID = "6b1d3f8e-2a47-4c95-8e10-3f7a9c2d5b61";
const SECOND_SESSION_NAME = "iss-13570 second list row";
export type Project = Readonly<{ id: string; name: string; slug: string }>;

export const FILED_PROJECT: Project = {
  id: "7c1e5b9a-3d48-4f26-8a70-6e2b4c9d1f33",
  name: "Platform Core",
  slug: "PRO-1",
};
export const TARGET_PROJECT: Project = {
  id: "9a4f2c6d-8b13-4e59-a27c-5f0d3b8e6a14",
  name: "Developer Tooling",
  slug: "PRO-2",
};

const MOVE_BODY_SCHEMA = z.object({
  artifactId: z.string(),
  targetProjectId: z.string().nullable(),
});

const BULK_ASSIGN_BODY_SCHEMA = z.object({
  sessionIds: z.array(z.string()),
  field: z.string(),
  value: z.string().nullable(),
});

export function movedProject(body: unknown): Project | null | undefined {
  const parsed = MOVE_BODY_SCHEMA.safeParse(body);
  if (!parsed.success || parsed.data.artifactId !== LIST_SESSION_ID) {
    return;
  }
  return knownProject(parsed.data.targetProjectId);
}

export function assignedProject(body: unknown): Project | null | undefined {
  const projectWrite = parseProjectWrite(body);
  if (!projectWrite?.sessionIds.includes(LIST_SESSION_ID)) {
    return;
  }
  return knownProject(projectWrite.value);
}

export function isProjectClearAssignment(body: unknown): boolean {
  return parseProjectWrite(body)?.value === null;
}

function parseProjectWrite(body: unknown) {
  const parsed = BULK_ASSIGN_BODY_SCHEMA.safeParse(body);
  if (
    parsed.success &&
    parsed.data.field === AgentSessionBulkAssignField.Project
  ) {
    return parsed.data;
  }
}

function knownProject(id: string | null): Project | null | undefined {
  if (id === null) {
    return null;
  }
  return [FILED_PROJECT, TARGET_PROJECT].find((project) => project.id === id);
}

export function listProjectSessionRow(
  project: Project | null,
  userId: string,
  nowMs: number = Date.now()
): Record<string, unknown> {
  return {
    ...cloudStubRow(0, userId, nowMs),
    id: LIST_SESSION_ID,
    name: LIST_SESSION_NAME,
    project,
    linkedArtifacts: [],
    startedAt: new Date(nowMs - HOUR_MS).toISOString(),
    lastActivityAt: new Date(nowMs - HOUR_MS / 2).toISOString(),
  };
}

const HOUR_MS = 60 * 60 * 1000;

export function secondListSessionRow(
  userId: string,
  nowMs: number = Date.now()
): Record<string, unknown> {
  return {
    ...cloudStubRow(1, userId, nowMs),
    id: SECOND_SESSION_ID,
    name: SECOND_SESSION_NAME,
    project: null,
    linkedArtifacts: [],
    startedAt: new Date(nowMs - HOUR_MS).toISOString(),
    lastActivityAt: new Date(nowMs - HOUR_MS / 3).toISOString(),
  };
}
