import type { AgentSessionProjectSummary } from "@repo/api/src/types/agent-session";
import { AgentSessionBulkAssignField } from "@repo/api/src/types/agent-session-bulk-assign.ts";
import {
  batchItemApplied,
  batchItemProjectClearResult,
} from "@repo/api/src/types/batch-mutation-result.ts";
import { BatchMutationRoute } from "@repo/api/src/types/batch-mutation-routes.ts";
import { z } from "zod";
import { success } from "./mock-users";

export const BULK_ASSIGN_PATH = `${BatchMutationRoute.AgentSessionsAssign}/v2`;

export type FileableSessionRow = {
  id: string;
  project?: AgentSessionProjectSummary | null;
};

export function platformPath(pathname: string): string {
  return pathname.startsWith("/api/")
    ? pathname.slice("/api".length)
    : pathname;
}

type BulkAssignRoute = {
  request(): { method(): string; url(): string; postDataJSON(): unknown };
  fallback(): Promise<void>;
  fulfill(response: {
    body: string;
    contentType: string;
    status: number;
  }): Promise<void>;
};

const BULK_ASSIGN_BODY_SCHEMA = z.object({
  sessionIds: z.array(z.string()),
  field: z.string(),
  value: z.string().nullable(),
});

export async function fulfillBulkAssignRoute(
  route: BulkAssignRoute,
  options: {
    assigns?: unknown[];
    projects: readonly AgentSessionProjectSummary[];
    rows?: FileableSessionRow[];
  }
): Promise<void> {
  const request = route.request();
  if (
    request.method() !== "POST" ||
    platformPath(new URL(request.url()).pathname) !== BULK_ASSIGN_PATH
  ) {
    await route.fallback();
    return;
  }
  const body: unknown = request.postDataJSON();
  options.assigns?.push(body);
  const assigned = BULK_ASSIGN_BODY_SCHEMA.safeParse(body);
  const sessionIds = assigned.success
    ? [...new Set(assigned.data.sessionIds)]
    : [];
  let results = sessionIds.map(batchItemApplied);
  if (
    assigned.success &&
    assigned.data.field === AgentSessionBulkAssignField.Project
  ) {
    if (assigned.data.value === null) {
      const priorProjects = new Map(
        options.rows?.map((row) => [row.id, row.project?.id])
      );
      results = sessionIds.map((id) =>
        batchItemProjectClearResult(id, priorProjects.get(id) ?? null)
      );
    }
    fileRows(options.rows, sessionIds, assigned.data.value, options.projects);
  }
  await route.fulfill({
    body: JSON.stringify(success({ results })),
    contentType: "application/json",
    status: 200,
  });
}

export function fileRows(
  rows: FileableSessionRow[] | undefined,
  ids: readonly string[],
  projectId: string | null,
  projects: readonly AgentSessionProjectSummary[]
): void {
  const project =
    projectId === null
      ? null
      : projects.find((candidate) => candidate.id === projectId);
  if (project === undefined) {
    return;
  }
  for (const row of rows ?? []) {
    if (ids.includes(row.id)) {
      row.project = project;
    }
  }
}
