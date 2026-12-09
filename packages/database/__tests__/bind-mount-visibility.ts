import { execFile as execFileWithCallback } from "node:child_process";
import { randomUUID } from "node:crypto";
import { mkdir, mkdtemp, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import path from "node:path";
import { promisify } from "node:util";

const execFile = promisify(execFileWithCallback);

export const BIND_MOUNT_PROBE_FILE = "bind-mount-probe";

export class BindMountNotVisibleError extends Error {
  constructor(hostPath: string, symptom: string) {
    super(
      [
        `the Docker daemon cannot see the bind-mount source ${hostPath} (${symptom}).`,
        "The daemon runs in a VM that shares only selected host directories (Dory, colima, Docker Desktop) and this path is not one of them.",
        `Remedy: share ${path.dirname(hostPath)}, or a parent of it such as your home directory, with the Docker VM, then re-run.`,
      ].join("\n")
    );
    this.name = "BindMountNotVisibleError";
  }
}

export async function makeVisibleBindSource(prefix: string): Promise<string> {
  const parent = path.join(homedir(), ".cache");
  await mkdir(parent, { recursive: true });
  return await mkdtemp(path.join(parent, prefix));
}

export async function assertBindMountVisible(args: {
  readonly hostPath: string;
  readonly image: string;
  readonly readProbe?: (hostPath: string, image: string) => Promise<string>;
}): Promise<void> {
  const token = randomUUID();
  await writeFile(path.join(args.hostPath, BIND_MOUNT_PROBE_FILE), token);
  const readProbe = args.readProbe ?? readProbeThroughDaemon;
  const readBack = await readProbe(args.hostPath, args.image);
  if (!readBack.includes(token)) {
    throw new BindMountNotVisibleError(
      args.hostPath,
      describeProbeMiss(readBack)
    );
  }
}

async function readProbeThroughDaemon(
  hostPath: string,
  image: string
): Promise<string> {
  const { stdout } = await execFile("docker", [
    "run",
    "--rm",
    "--volume",
    `${hostPath}:/bind-mount-probe-dir:ro`,
    "--entrypoint",
    "sh",
    image,
    "-c",
    `cat /bind-mount-probe-dir/${BIND_MOUNT_PROBE_FILE} 2>/dev/null || true`,
  ]);
  return stdout;
}

const PROBE_SNIPPET_LIMIT = 80;

function describeProbeMiss(readBack: string): string {
  const found = readBack.trim();
  if (found === "") {
    return `${BIND_MOUNT_PROBE_FILE} came back empty from inside the container, so the daemon mounted an empty directory in its place`;
  }
  return `${BIND_MOUNT_PROBE_FILE} came back holding ${JSON.stringify(found.slice(0, PROBE_SNIPPET_LIMIT))} instead of this run's token, so the daemon mounted a different or stale directory in its place`;
}
