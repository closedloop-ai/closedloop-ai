/**
 * Type declarations for `assert-supported-node.mjs` (ISS-7074 — the desktop
 * preflight Node guard). The guard is plain ESM JavaScript, so this sidecar is
 * what lets the typechecked `test/` project consume it without `allowJs`. Keep
 * the signatures in step with the `@ts-check` JSDoc on the implementation.
 */

export type NodeSupportVerdict = "supported" | "unsupported" | "undecidable";

export function evaluateNodeSupport(
  nodeVersion: string,
  range: string
): NodeSupportVerdict;

export function findDependencyCruiserManifest(
  fromDirectory: string
): string | null;

export function formatUnsupportedNodeMessage(input: {
  nodeVersion: string;
  range: string;
  pinnedVersion: string | null;
}): string;

export function checkPreflightNode(input: {
  nodeVersion: string;
  scriptDirectory: string;
  repoRoot: string;
}): { verdict: NodeSupportVerdict; message: string | null };

export function resolveRepoRootFrom(fromScriptDirectory: string): string;

export function isCliInvocation(importMetaUrl: string): boolean;
