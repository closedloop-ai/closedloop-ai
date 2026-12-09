import { spawn } from "node:child_process";
import type { SessionMeshHarness } from "@repo/api/src/types/session-mesh-harness";
import { z } from "zod";

const MAX_STDOUT_BYTES = 2 * 1024 * 1024;

const handlerSuccess = z.object({
  ok: z.literal(true),
  commandResult: z.unknown().optional(),
});
const handlerFailure = z.object({
  ok: z.literal(false),
  error: z.string().optional(),
});

export type HandlerOutcome =
  | { kind: "result"; commandResult: unknown }
  | { kind: "refused"; error: string | undefined }
  | { kind: "unavailable"; spawned: boolean };

export type HandlerRequest = {
  execPath: string;
  handler: string;
  harness: SessionMeshHarness;
  command: Record<string, unknown>;
  env: NodeJS.ProcessEnv;
  cwd: string;
};

export function runHandler(request: HandlerRequest): Promise<HandlerOutcome> {
  return new Promise((resolve) => {
    const child = spawn(
      request.execPath,
      [request.handler, "MeshCommand", request.harness],
      { env: request.env, cwd: request.cwd, stdio: ["pipe", "pipe", "ignore"] }
    );
    const chunks: Buffer[] = [];
    let bytes = 0;
    let settled = false;
    let spawned = false;
    const settle = (outcome: HandlerOutcome) => {
      if (!settled) {
        settled = true;
        resolve(outcome);
      }
    };
    child.on("spawn", () => {
      spawned = true;
    });
    child.on("error", () => settle({ kind: "unavailable", spawned }));
    child.stdin.on("error", () => undefined);
    child.stdout.on("data", (chunk: Buffer) => {
      bytes += chunk.length;
      if (bytes > MAX_STDOUT_BYTES) {
        child.kill();
        settle({ kind: "unavailable", spawned: true });
        return;
      }
      chunks.push(chunk);
    });
    child.on("close", () =>
      settle(parseHandlerOutput(Buffer.concat(chunks).toString("utf8")))
    );
    child.stdin.end(JSON.stringify(request.command));
  });
}

function parseHandlerOutput(stdout: string): HandlerOutcome {
  let parsed: unknown;
  try {
    parsed = JSON.parse(stdout);
  } catch {
    return { kind: "unavailable", spawned: true };
  }
  const success = handlerSuccess.safeParse(parsed);
  if (success.success) {
    return { kind: "result", commandResult: success.data.commandResult };
  }
  const failure = handlerFailure.safeParse(parsed);
  if (failure.success) {
    return { kind: "refused", error: failure.data.error };
  }
  return { kind: "unavailable", spawned: true };
}
