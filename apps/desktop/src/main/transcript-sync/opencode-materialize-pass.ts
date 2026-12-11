import {
  createBoundedWorkerLogBuffer,
  createMaterializedResponse,
  createMaterializeFailedResponse,
  type OpencodeMaterializeWorkerResponse,
  opencodeMaterializeWorkerRequestSchema,
  WORKER_INVALID_REQUEST_MESSAGE,
} from "./opencode-materialize-worker-protocol.js";
import {
  materializeOpencodeTranscripts,
  type OpencodeMaterializerDeps,
} from "./opencode-materializer.js";

export type MaterializeFn = (
  stateDir: string,
  deps: OpencodeMaterializerDeps
) => void;

export function runOpencodeMaterializePass(
  message: unknown,
  materialize: MaterializeFn = materializeOpencodeTranscripts
): OpencodeMaterializeWorkerResponse {
  const parsedRequest =
    opencodeMaterializeWorkerRequestSchema.safeParse(message);
  if (!parsedRequest.success) {
    return createMaterializeFailedResponse(WORKER_INVALID_REQUEST_MESSAGE, []);
  }
  const logs = createBoundedWorkerLogBuffer();
  try {
    materialize(parsedRequest.data.stateDir, {
      log: (line) => logs.push(line),
    });
  } catch (error) {
    return createMaterializeFailedResponse(
      error instanceof Error ? error.message : String(error),
      logs.drain()
    );
  }
  return createMaterializedResponse(logs.drain());
}
