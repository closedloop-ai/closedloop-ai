import { execFile } from "node:child_process";
import { realpath } from "node:fs/promises";
import path from "node:path";
import { promisify } from "node:util";
import {
  SESSION_MESH_NO_REPOSITORY,
  type SessionMeshWorkspace,
} from "@repo/api/src/types/session-mesh";
import { getShellPath } from "../../server/shell-path.js";
import { isTccProtectedPath } from "../../shared/sandbox-policy.js";
import { extractSessionMeshTicketSlugs } from "./session-mesh-send-message-relevance.js";

const run = promisify(execFile);
const SSH_ORIGIN_PATTERN = /^git@([^:]+):/;
const HTTP_ORIGIN_PATTERN = /^https?:\/\/(?:[^@/]+@)?/;
const GIT_SUFFIX_PATTERN = /\.git$/;
const ORIGIN_REF_PREFIX = "origin/";
const NOT_A_REPOSITORY_EXIT_CODES: readonly number[] = [2, 128];
export type ResolvedSessionMeshWorkspace = SessionMeshWorkspace & {
  branch?: string;
  defaultBranch?: string;
  root?: string;
};

export async function resolveSessionMeshWorkspace(
  cwd: string,
  file?: string,
  files?: string[]
): Promise<ResolvedSessionMeshWorkspace> {
  if (isTccProtectedPath(cwd)) {
    throw new Error("Session Mesh does not resolve a TCC-protected cwd");
  }
  const env = { ...process.env, PATH: await getShellPath() };
  const canonicalCwd = await realpath(cwd);
  const inputCwd = path.resolve(cwd);
  const git = async (args: string[]) =>
    (
      await run("git", ["-C", cwd, ...args], {
        env,
        timeout: 2000,
        maxBuffer: 2 * 1024 * 1024,
      })
    ).stdout.trim();
  let identity: Awaited<ReturnType<typeof readGitIdentity>>;
  try {
    identity = await readGitIdentity(git);
  } catch (error) {
    if (isNotARepositoryWithOrigin(error)) {
      return {
        repository: SESSION_MESH_NO_REPOSITORY,
        revision: SESSION_MESH_NO_REPOSITORY,
        paths: [],
        symbols: [],
      };
    }
    throw error;
  }
  const { root, origin, revision, branch, originHead } = identity;
  const defaultBranch = originHead?.startsWith(ORIGIN_REF_PREFIX)
    ? originHead.slice(ORIGIN_REF_PREFIX.length)
    : undefined;
  const repository = origin
    .replace(SSH_ORIGIN_PATTERN, "$1/")
    .replace(HTTP_ORIGIN_PATTERN, "")
    .replace(GIT_SUFFIX_PATTERN, "");
  const candidates = files ?? (file ? [file] : []);
  const paths = candidates
    .map((candidate) => {
      const absolute = path.resolve(cwd, candidate);
      const canonical = absolute.startsWith(`${root}${path.sep}`)
        ? absolute
        : path.resolve(canonicalCwd, path.relative(inputCwd, absolute));
      return path.relative(root, canonical).split(path.sep).join("/");
    })
    .filter(
      (relative) => relative && !relative.startsWith("../") && relative !== ".."
    );
  return {
    repository,
    revision,
    paths: [...new Set(paths)].slice(0, 200),
    symbols: branch ? extractSessionMeshTicketSlugs(branch) : [],
    ...(branch ? { branch } : {}),
    ...(defaultBranch ? { defaultBranch } : {}),
    root,
  };
}

async function readGitIdentity(git: (args: string[]) => Promise<string>) {
  const [root, origin, revision, branch, originHead] = await Promise.all([
    git(["rev-parse", "--show-toplevel"]),
    git(["remote", "get-url", "origin"]),
    git(["rev-parse", "HEAD"]),
    git(["symbolic-ref", "--short", "-q", "HEAD"]).catch(() => undefined),
    git(["symbolic-ref", "--short", "-q", "refs/remotes/origin/HEAD"]).catch(
      () => undefined
    ),
  ]);
  return { root, origin, revision, branch, originHead };
}

function isNotARepositoryWithOrigin(error: unknown): boolean {
  return (
    error !== null &&
    typeof error === "object" &&
    "code" in error &&
    typeof error.code === "number" &&
    NOT_A_REPOSITORY_EXIT_CODES.includes(error.code)
  );
}
