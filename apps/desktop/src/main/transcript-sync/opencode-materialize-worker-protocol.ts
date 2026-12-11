import { z } from "zod";

export const OpencodeMaterializeWorkerRequestType = {
  Run: "run",
} as const;

export const OpencodeMaterializeWorkerResponseType = {
  Materialized: "materialized",
  Failed: "failed",
} as const;

export const MAX_WORKER_LOG_LINES = 200;
export const MAX_WORKER_LOG_LINE_CHARS = 500;

export const WORKER_INVALID_REQUEST_MESSAGE =
  "invalid opencode materialize request";
export const WORKER_INVALID_RESPONSE_MESSAGE =
  "opencode materialize worker sent an invalid response";

export const opencodeMaterializeWorkerRequestSchema = z.object({
  type: z.literal(OpencodeMaterializeWorkerRequestType.Run),
  stateDir: z.string().min(1),
});

export type OpencodeMaterializeWorkerRequest = z.infer<
  typeof opencodeMaterializeWorkerRequestSchema
>;

const workerLogsSchema = z
  .array(z.string().max(MAX_WORKER_LOG_LINE_CHARS))
  .max(MAX_WORKER_LOG_LINES);

export const opencodeMaterializeWorkerResponseSchema = z.discriminatedUnion(
  "type",
  [
    z.object({
      type: z.literal(OpencodeMaterializeWorkerResponseType.Materialized),
      logs: workerLogsSchema,
    }),
    z.object({
      type: z.literal(OpencodeMaterializeWorkerResponseType.Failed),
      message: z.string(),
      logs: workerLogsSchema,
    }),
  ]
);

export type OpencodeMaterializeWorkerResponse = z.infer<
  typeof opencodeMaterializeWorkerResponseSchema
>;

export function createMaterializedResponse(
  logs: string[]
): OpencodeMaterializeWorkerResponse {
  return {
    type: OpencodeMaterializeWorkerResponseType.Materialized,
    logs,
  };
}

export function createMaterializeFailedResponse(
  message: string,
  logs: string[]
): OpencodeMaterializeWorkerResponse {
  return {
    type: OpencodeMaterializeWorkerResponseType.Failed,
    message,
    logs,
  };
}

export function createBoundedWorkerLogBuffer(): {
  push: (message: string) => void;
  drain: () => string[];
} {
  const kept: string[] = [];
  let suppressed = 0;
  return {
    push: (message: string) => {
      if (kept.length < MAX_WORKER_LOG_LINES - 1) {
        kept.push(clipWorkerLogLine(message));
        return;
      }
      suppressed += 1;
    },
    drain: () =>
      suppressed === 0
        ? [...kept]
        : [
            ...kept,
            `opencode materialize suppressed ${suppressed} further log line(s)`,
          ],
  };
}

export function summarizeMaterializeResponseIssues(error: z.ZodError): string {
  return error.issues
    .slice(0, 5)
    .map((issue) => {
      const path = issue.path.join(".");
      const where = path ? `${path}: ` : "";
      return `${where}${issue.message.slice(0, 160)}`;
    })
    .join("; ");
}

function clipWorkerLogLine(message: string): string {
  return message.length > MAX_WORKER_LOG_LINE_CHARS
    ? `${message.slice(0, MAX_WORKER_LOG_LINE_CHARS - 1)}…`
    : message;
}
