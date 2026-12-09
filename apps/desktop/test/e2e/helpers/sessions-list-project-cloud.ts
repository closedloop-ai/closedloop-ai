import type { IncomingMessage, ServerResponse } from "node:http";
import { ArtifactType } from "@repo/api/src/types/artifact.ts";
import {
  batchItemApplied,
  batchItemProjectClearResult,
} from "@repo/api/src/types/batch-mutation-result.ts";
import { BatchMutationRoute } from "@repo/api/src/types/batch-mutation-routes.ts";
import { z } from "zod";
import {
  BATCH_PRIORITY_PATH,
  batchPriorityAppliedAnswer,
  sessionPriorityWriteRefused,
} from "../../../../../e2e/helpers/artifact-priority-route-rules.ts";
import {
  AUTHENTICATED_ACCESS_TOKEN,
  AUTHENTICATED_USER_ID,
  rejectUnauthorized,
  writeApiResult,
} from "./branch-details-authenticated-cloud";
import { sessionsListStubBodyFor } from "./sessions-list-cloud-stub";
import {
  assignedProject,
  FILED_PROJECT,
  isProjectClearAssignment,
  LIST_SESSION_ID,
  listProjectSessionRow,
  movedProject,
  type Project,
  SECOND_SESSION_ID,
  secondListSessionRow,
  TARGET_PROJECT,
} from "./sessions-list-project-writes";

const REQUEST_ORIGIN = "http://127.0.0.1";

export type SessionsListProjectWrite = { body: unknown; authorized: boolean };

export function sessionsListProjectCloudRoutes() {
  const writes: SessionsListProjectWrite[] = [];
  const bulkWrites: SessionsListProjectWrite[] = [];
  const priorityWrites: { id: string; body: unknown; status: number }[] = [];
  const batchPriorityWrites: SessionsListProjectWrite[] = [];
  let projectsReads = 0;
  let listReads = 0;
  const listReadTimes: number[] = [];
  const createdAtMs = Date.now();
  let unauthorized = 0;
  let filedProject: Project | null = FILED_PROJECT;

  const route = (
    request: IncomingMessage,
    response: ServerResponse
  ): boolean => {
    const pathname = URL.parse(
      `${REQUEST_ORIGIN}${request.url ?? "/"}`
    )?.pathname;
    const isList = request.method === "GET" && pathname === "/agent-sessions";
    const isProjects = request.method === "GET" && pathname === "/projects";
    const isMove =
      request.method === "POST" && pathname === "/artifact-links/batch-move";
    const isBulkAssign =
      request.method === "POST" && pathname === BULK_ASSIGN_PATH;
    const prioritySessionId = [LIST_SESSION_ID, SECOND_SESSION_ID].find(
      (id) => pathname === `/agent-sessions/${id}`
    );
    const isPriority =
      request.method === "PATCH" && prioritySessionId !== undefined;
    const isBatchPriority =
      request.method === "POST" && pathname === BATCH_PRIORITY_PATH;
    if (
      !(
        isList ||
        isProjects ||
        isMove ||
        isBulkAssign ||
        isPriority ||
        isBatchPriority
      )
    ) {
      return false;
    }
    if (
      request.headers.authorization !== `Bearer ${AUTHENTICATED_ACCESS_TOKEN}`
    ) {
      unauthorized += 1;
      rejectUnauthorized(response);
      return true;
    }
    if (isProjects) {
      projectsReads += 1;
      writeApiResult(response, [FILED_PROJECT, TARGET_PROJECT]);
      return true;
    }
    if (isList) {
      listReads += 1;
      listReadTimes.push(Date.now());
      writeApiResult(
        response,
        sessionsListStubBodyFor(
          URL.parse(`${REQUEST_ORIGIN}${request.url ?? "/"}`)?.searchParams ??
            new URLSearchParams(),
          servedRows(),
          new Date(createdAtMs)
        )
      );
      return true;
    }
    const chunks: Buffer[] = [];
    request.on("data", (chunk: Buffer) => chunks.push(chunk));
    request.on("end", () => {
      const raw = Buffer.concat(chunks).toString("utf8");
      const body: unknown = raw.trim() === "" ? null : JSON.parse(raw);
      if (isPriority) {
        answerPriorityWrite(
          prioritySessionId ?? LIST_SESSION_ID,
          body,
          response
        );
        return;
      }
      if (isBulkAssign) {
        answerBulkAssign(body, response);
        return;
      }
      if (isBatchPriority) {
        answerBatchPriority(body, response);
        return;
      }
      writes.push({ authorized: true, body });
      const moved = movedProject(body);
      filedProject = moved === undefined ? filedProject : moved;
      writeApiResult(response, {
        movedArtifacts: [{ id: LIST_SESSION_ID, type: ArtifactType.Session }],
      });
    });
    return true;
  };

  function answerPriorityWrite(
    id: string,
    body: unknown,
    response: ServerResponse
  ): void {
    const status = sessionPriorityWriteRefused(body) ? 400 : 200;
    priorityWrites.push({ id, body, status });
    response.statusCode = status;
    writeApiResult(response, { id });
  }

  function answerBatchPriority(body: unknown, response: ServerResponse): void {
    batchPriorityWrites.push({ authorized: true, body });
    writeApiResult(response, batchPriorityAppliedAnswer(body));
  }

  function answerBulkAssign(body: unknown, response: ServerResponse): void {
    bulkWrites.push({ authorized: true, body });
    const assigned = assignedProject(body);
    const priorProjectId = filedProject?.id ?? null;
    const clearsProject = isProjectClearAssignment(body);
    filedProject = assigned === undefined ? filedProject : assigned;
    writeApiResult(response, {
      results: bulkAssignedIds(body).map((id) =>
        clearsProject
          ? batchItemProjectClearResult(
              id,
              id === LIST_SESSION_ID ? priorProjectId : null
            )
          : batchItemApplied(id)
      ),
      transactionId: "iss-13570-bulk-assign",
    });
  }

  function servedRows(): Record<string, unknown>[] {
    return [
      listProjectSessionRow(filedProject, AUTHENTICATED_USER_ID, createdAtMs),
      secondListSessionRow(AUTHENTICATED_USER_ID, createdAtMs),
    ];
  }

  return {
    route,
    writes,
    bulkWrites,
    priorityWrites,
    batchPriorityWrites,
    projectsReadCount: () => projectsReads,
    listReadCount: () => listReads,
    listReadTimes: (): readonly number[] => [...listReadTimes],
    servedRows,
    unauthorizedCount: () => unauthorized,
  };
}

const BULK_ASSIGN_PATH = `${BatchMutationRoute.AgentSessionsAssign}/v2`;

function bulkAssignedIds(body: unknown): string[] {
  const parsed = BULK_ASSIGN_IDS_SCHEMA.safeParse(body);
  return parsed.success ? parsed.data.sessionIds : [];
}

const BULK_ASSIGN_IDS_SCHEMA = z.object({ sessionIds: z.array(z.string()) });
