import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import {
  DaemonHomeCandidateKind,
  type DaemonPathsInput,
  daemonHomeCandidate,
  desktopUserDataDirs,
  SESSION_MESH_CAPABILITIES_FILENAME,
  SESSION_MESH_DIRECTORY_NAME,
  SESSION_MESH_HANDLER_FILENAME,
  SESSION_MESH_RUNTIME_MARKER,
  type SessionMeshCapabilities,
  sessionMeshCapabilitiesValidator,
} from "@repo/api/src/types/session-mesh-local";

type MeshHomeInput = DaemonPathsInput & {
  explicitHandler?: string;
  toolDirectory: string;
  isAlive?: (pid: number) => boolean;
};

export type MeshHome = {
  handler: string;
  directory: string;
  live: boolean;
  capabilities: Pick<
    SessionMeshCapabilities,
    "operations" | "principals"
  > | null;
};

export function resolveMeshHome(input: MeshHomeInput): MeshHome | null {
  const isAlive = input.isAlive ?? processIsAlive;
  if (input.explicitHandler !== undefined) {
    const handler = path.resolve(input.explicitHandler);
    return existsSync(handler) ? describe(handler, isAlive) : null;
  }
  const sibling = path.join(input.toolDirectory, SESSION_MESH_HANDLER_FILENAME);
  if (existsSync(sibling)) {
    return describe(sibling, isAlive);
  }
  const found = meshDataDirectories(input)
    .map((directory) => path.join(directory, SESSION_MESH_HANDLER_FILENAME))
    .filter((handler) => existsSync(handler))
    .map((handler) => describe(handler, isAlive));
  return found.find((home) => home.live) ?? found[0] ?? null;
}

function meshDataDirectories(input: DaemonPathsInput): string[] {
  const daemon = daemonHomeCandidate(input);
  return [
    ...desktopUserDataDirs(input),
    ...(daemon.kind === DaemonHomeCandidateKind.Home ? [daemon.home] : []),
  ].map((directory) => path.join(directory, SESSION_MESH_DIRECTORY_NAME));
}

function describe(
  handler: string,
  isAlive: (pid: number) => boolean
): MeshHome {
  const directory = path.dirname(handler);
  return {
    handler,
    directory,
    live: runtimeIsLive(directory, isAlive),
    capabilities: readCapabilities(directory),
  };
}

function runtimeIsLive(
  directory: string,
  isAlive: (pid: number) => boolean
): boolean {
  let firstLine: string;
  try {
    firstLine =
      readFileSync(
        path.join(directory, SESSION_MESH_RUNTIME_MARKER),
        "utf8"
      ).split("\n")[0] ?? "";
  } catch {
    return false;
  }
  const pid = Number(firstLine);
  return Number.isSafeInteger(pid) && pid > 1 && isAlive(pid);
}

function readCapabilities(directory: string): MeshHome["capabilities"] {
  try {
    const parsed = sessionMeshCapabilitiesValidator.safeParse(
      JSON.parse(
        readFileSync(
          path.join(directory, SESSION_MESH_CAPABILITIES_FILENAME),
          "utf8"
        )
      )
    );
    return parsed.success
      ? {
          operations: parsed.data.operations,
          principals: parsed.data.principals,
        }
      : null;
  } catch {
    return null;
  }
}

function processIsAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return error instanceof Error && "code" in error && error.code === "EPERM";
  }
}
