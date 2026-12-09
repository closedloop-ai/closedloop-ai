import { randomUUID } from "node:crypto";
import { constants as fsConstants, type Stats } from "node:fs";
import { lstat, mkdir, open, realpath, rename, unlink } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import {
  AgentComponentInstallDiskState,
  AgentComponentInstallFailure,
} from "../../shared/agent-component-install-contract.js";
import { isTccProtectedPath } from "../../shared/sandbox-policy.js";
import { sha256Hex } from "../packs/definition-variant-fold.js";
import {
  isCanonicalAbsolutePath,
  isStrictlyInside,
  type PlannedInstallTarget,
} from "./install-targets.js";

const NEW_FILE_MODE = 0o644;
const NEW_DIR_MODE = 0o755;
const MAX_DISK_READ_BYTES = 32 * 1024 * 1024;
// biome-ignore lint/suspicious/noBitwiseOperators: file open flags require bitwise OR
const READ_NO_FOLLOW = fsConstants.O_RDONLY | fsConstants.O_NOFOLLOW;

export type ResolvedInstallFile =
  | { ok: true; filePath: string }
  | { ok: false; reason: typeof AgentComponentInstallFailure.UnsafeTarget };

export type InstallDiskRead = {
  disk: AgentComponentInstallDiskState;
  diskHash: string | null;
  diskContent?: string;
};

export async function resolveInstallFile(
  target: PlannedInstallTarget
): Promise<ResolvedInstallFile> {
  const unsafe = {
    ok: false,
    reason: AgentComponentInstallFailure.UnsafeTarget,
  } as const;
  if (
    !(
      isCanonicalAbsolutePath(target.path) &&
      isCanonicalAbsolutePath(target.root) &&
      isStrictlyInside(target.path, target.root)
    ) ||
    isTccProtectedPath(target.path)
  ) {
    return unsafe;
  }
  if (target.projectPath && !(await isLiveProjectDir(target.projectPath))) {
    return unsafe;
  }
  const real = await resolveRealRoot(target.root);
  if (!real) {
    return unsafe;
  }
  const filePath = path.join(
    real.realRoot,
    path.relative(target.root, target.path)
  );
  if (
    !isStrictlyInside(filePath, real.realRoot) ||
    isTccProtectedPath(filePath) ||
    !(await ancestorsArePlainDirectories(real.anchor, filePath))
  ) {
    return unsafe;
  }
  const existing = await lstatOrNull(filePath);
  if (existing && !existing.isFile()) {
    return unsafe;
  }
  return { ok: true, filePath };
}

export async function readInstallDisk(
  filePath: string,
  revisionHash: string
): Promise<InstallDiskRead | null> {
  const text = await readNoFollow(filePath);
  if (text === undefined) {
    return null;
  }
  if (text === null) {
    return { disk: AgentComponentInstallDiskState.Missing, diskHash: null };
  }
  const diskHash = sha256Hex(text);
  if (diskHash === revisionHash) {
    return { disk: AgentComponentInstallDiskState.Same, diskHash };
  }
  return {
    disk: AgentComponentInstallDiskState.Differs,
    diskHash,
    diskContent: text,
  };
}

export async function writeInstallFileAtomically(
  target: PlannedInstallTarget,
  filePath: string,
  content: string
): Promise<boolean> {
  const real = await resolveRealRoot(target.root);
  if (!(real && isStrictlyInside(filePath, real.realRoot))) {
    return false;
  }
  const dir = path.dirname(filePath);
  await mkdir(dir, { recursive: true, mode: NEW_DIR_MODE });
  if (
    !(await ancestorsArePlainDirectories(real.anchor, filePath)) ||
    (await realpath(dir)) !== dir
  ) {
    return false;
  }
  const existing = await lstatOrNull(filePath);
  if (existing && !existing.isFile()) {
    return false;
  }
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
    return true;
  } catch (error) {
    await unlink(tempPath).catch(() => undefined);
    throw error;
  }
}

async function isLiveProjectDir(projectPath: string): Promise<boolean> {
  try {
    const real = await realpath(projectPath);
    const stat = await lstat(real);
    return (
      stat.isDirectory() &&
      real !== path.parse(real).root &&
      real !== (await realpath(os.homedir()).catch(() => os.homedir()))
    );
  } catch {
    return false;
  }
}

async function resolveRealRoot(
  root: string
): Promise<{ anchor: string; realRoot: string } | null> {
  let existing = root;
  for (;;) {
    try {
      const anchor = await realpath(existing);
      return {
        anchor,
        realRoot: path.join(anchor, path.relative(existing, root)),
      };
    } catch (error) {
      const parent = path.dirname(existing);
      if (!isMissing(error) || parent === existing) {
        return null;
      }
      existing = parent;
    }
  }
}

async function ancestorsArePlainDirectories(
  realRoot: string,
  filePath: string
): Promise<boolean> {
  const segments = path
    .relative(realRoot, path.dirname(filePath))
    .split(path.sep)
    .filter((segment) => segment.length > 0);
  let current = realRoot;
  for (const segment of segments) {
    current = path.join(current, segment);
    const stat = await lstatOrNull(current);
    if (!stat) {
      return true;
    }
    if (stat.isSymbolicLink() || !stat.isDirectory()) {
      return false;
    }
  }
  return true;
}

async function readNoFollow(
  filePath: string
): Promise<string | null | undefined> {
  let handle: Awaited<ReturnType<typeof open>> | null = null;
  try {
    handle = await open(filePath, READ_NO_FOLLOW);
    const stat = await handle.stat();
    if (!stat.isFile() || stat.size > MAX_DISK_READ_BYTES) {
      return;
    }
    return await handle.readFile("utf8");
  } catch (error) {
    return isMissing(error) ? null : undefined;
  } finally {
    await handle?.close();
  }
}

async function lstatOrNull(target: string): Promise<Stats | null> {
  try {
    return await lstat(target);
  } catch (error) {
    if (isMissing(error)) {
      return null;
    }
    throw error;
  }
}

function isMissing(error: unknown): boolean {
  return (
    typeof error === "object" &&
    error !== null &&
    "code" in error &&
    (error.code === "ENOENT" || error.code === "ENOTDIR")
  );
}
