import { randomUUID } from "node:crypto";
import {
  lstat,
  mkdir,
  open,
  readFile,
  realpath,
  rename,
  stat,
  unlink,
} from "node:fs/promises";
import path from "node:path";
import { z } from "zod";

export const McpConfigMergeOutcome = {
  Added: "added",
  /** An entry under our name was already there; the file was not written. */
  AlreadyPresent: "already_present",
} as const;
export type McpConfigMergeOutcome =
  (typeof McpConfigMergeOutcome)[keyof typeof McpConfigMergeOutcome];

const NEW_FILE_MODE = 0o600;
const NEW_DIR_MODE = 0o700;

const jsonObject = z.record(z.string(), z.unknown());

/**
 * Adds `entry` under `serversKey.serverName` in the JSON config at `filePath`,
 * creating the file when it is absent. An existing entry under that name is
 * left exactly as it is, and every other key survives the write. Throws on a
 * file that is not a JSON object, or whose servers map is not one, rather than
 * replacing what the user wrote.
 */
export async function mergeMcpServerIntoJsonConfig(input: {
  filePath: string;
  serversKey: string;
  serverName: string;
  entry: Record<string, unknown>;
}): Promise<McpConfigMergeOutcome> {
  const target = await resolveWriteTarget(input.filePath);
  const { config, servers } = await readServers(target, input.serversKey);
  if (Object.hasOwn(servers, input.serverName)) {
    return McpConfigMergeOutcome.AlreadyPresent;
  }
  const next = {
    ...config,
    [input.serversKey]: { ...servers, [input.serverName]: input.entry },
  };
  await writeAtomically(target, `${JSON.stringify(next, null, 2)}\n`);
  return McpConfigMergeOutcome.Added;
}

/**
 * Whether the JSON config at `filePath` has an entry under
 * `serversKey.serverName`; an absent file has none. Throws on a file
 * `mergeMcpServerIntoJsonConfig` would refuse.
 */
export async function hasMcpServerInJsonConfig(input: {
  filePath: string;
  serversKey: string;
  serverName: string;
}): Promise<boolean> {
  const { servers } = await readServers(input.filePath, input.serversKey);
  return Object.hasOwn(servers, input.serverName);
}

async function readServers(
  filePath: string,
  serversKey: string
): Promise<{
  config: Record<string, unknown>;
  servers: Record<string, unknown>;
}> {
  const text = await readIfPresent(filePath);
  const config = text === null ? {} : jsonObject.parse(JSON.parse(text));
  const existingServers = config[serversKey];
  const servers =
    existingServers === undefined ? {} : jsonObject.parse(existingServers);
  return { config, servers };
}

/**
 * The file the bytes land in. A config symlinked from a dotfiles repo is
 * written at its target, so the link survives the rename.
 */
async function resolveWriteTarget(filePath: string): Promise<string> {
  const link = await lstat(filePath).catch(() => null);
  return link?.isSymbolicLink() ? realpath(filePath) : filePath;
}

async function readIfPresent(filePath: string): Promise<string | null> {
  try {
    return await readFile(filePath, "utf8");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") {
      return null;
    }
    throw error;
  }
}

/**
 * The harness reads its config while we write it, so it sees the old file or
 * the new one, never a partial: a sibling temp file is fsynced, then renamed
 * over the target, keeping the target's permissions.
 */
async function writeAtomically(filePath: string, content: string) {
  const dir = path.dirname(filePath);
  await mkdir(dir, { recursive: true, mode: NEW_DIR_MODE });
  const existing = await stat(filePath).catch(() => null);
  // biome-ignore lint/suspicious/noBitwiseOperators: a POSIX mode mask
  const mode = existing ? existing.mode & 0o777 : NEW_FILE_MODE;
  const tempPath = path.join(
    dir,
    `.${path.basename(filePath)}.${randomUUID()}.tmp`
  );
  try {
    const handle = await open(tempPath, "wx", mode);
    try {
      await handle.writeFile(content, "utf8");
      await handle.sync();
    } finally {
      await handle.close();
    }
    await rename(tempPath, filePath);
  } catch (error) {
    await unlink(tempPath).catch(() => undefined);
    throw error;
  }
}
