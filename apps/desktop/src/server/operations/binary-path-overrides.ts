import { AsyncLocalStorage } from "node:async_hooks";
import type { BinaryPaths } from "../../shared/cli-binary-tools.js";
import {
  resetShellPathCache,
  resolveBinaryFromLoginShell,
  resolveBinaryFromLoginShellSync,
} from "../shell-path.js";

export type BinaryPathsResolver = () => BinaryPaths;

let overrideGetBinaryPaths: BinaryPathsResolver | null = null;
const binaryPathsResolverContext = new AsyncLocalStorage<BinaryPathsResolver>();

export function getActiveBinaryPathsResolver(): BinaryPathsResolver | null {
  return binaryPathsResolverContext.getStore() ?? overrideGetBinaryPaths;
}

export function configureBinaryPathsResolver(
  resolver: BinaryPathsResolver | null
): void {
  overrideGetBinaryPaths = resolver;
}

export function getOverrideBinaryPaths(): BinaryPaths | null {
  return getActiveBinaryPathsResolver()?.() ?? null;
}

export async function getResolvedGitPathAsync(): Promise<string> {
  const override = getOverrideBinaryPaths()?.git;
  const resolved = await resolveBinaryFromLoginShell("git", override);
  if (resolved.source !== "override_invalid") {
    return resolved.path;
  }
  refuseUnusableOverrideInTests("git", resolved.path);
  return (await resolveBinaryFromLoginShell("git")).path;
}

export function resetResolvedClaudePath(): void {
  resetShellPathCache();
}

export function getResolvedClaudePath(): string {
  return resolveBinaryFromLoginShellSync(
    "claude",
    getOverrideBinaryPaths()?.claude
  ).path;
}

export async function getResolvedClaudePathAsync(): Promise<string> {
  return (
    await resolveBinaryFromLoginShell(
      "claude",
      getOverrideBinaryPaths()?.claude
    )
  ).path;
}

export function runWithBinaryPathsResolver<T>(
  resolver: BinaryPathsResolver,
  fn: () => T
): T {
  return binaryPathsResolverContext.run(resolver, fn);
}

export const STRICT_BINARY_OVERRIDES_ENV_VAR =
  "CLOSEDLOOP_DESKTOP_STRICT_BINARY_OVERRIDES";

function refuseUnusableOverrideInTests(
  logicalName: string,
  override: string
): void {
  if (process.env[STRICT_BINARY_OVERRIDES_ENV_VAR] !== "1") {
    return;
  }
  throw new Error(
    `Binary override for "${logicalName}" is configured but not executable: ${override}. ` +
      `Refusing to fall back to the host ${logicalName} because ${STRICT_BINARY_OVERRIDES_ENV_VAR}=1. ` +
      "Fix the override path (ISS-10194): a test whose fake binary did not install must fail here, not run the real one."
  );
}
