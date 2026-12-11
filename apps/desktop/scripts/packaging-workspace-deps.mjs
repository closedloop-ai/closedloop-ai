export const DESKTOP_RUNTIME_CLOSURE = [
  {
    packageName: "@closedloop-ai/telemetry-contract",
    packageDir: "telemetry-contract",
  },
];

const WORKSPACE_PLAIN_RANGE_PATTERN = /^[*^~\d]/;

/**
 * Resolve the real package name a `workspace:`/`link:` dependency installs.
 *
 * Plain ranges (`workspace:*`, `workspace:^1.2.3`, `link:../x`) install under the
 * dependency key. An aliased spec (`workspace:@scope/name@range` or
 * `workspace:name@range`) installs the named target package under the key — e.g.
 * `"@repo/shared-platform": "workspace:@repo/shared-platform@*"` installs
 * the `@repo/shared-platform` package, imported as `@repo/shared-platform`.
 *
 * @param {string} dependencyKey The package.json dependency key.
 * @param {string} sourceSpec The declared `workspace:`/`link:` spec.
 * @returns {string} The target package name to look up among packed members.
 */
export function resolveWorkspaceDependencyTarget(dependencyKey, sourceSpec) {
  if (sourceSpec.startsWith("link:")) {
    return dependencyKey;
  }
  const rangeOrAlias = sourceSpec.slice("workspace:".length);
  if (rangeOrAlias === "" || WORKSPACE_PLAIN_RANGE_PATTERN.test(rangeOrAlias)) {
    return dependencyKey;
  }
  const versionSeparatorIndex = rangeOrAlias.lastIndexOf("@");
  return versionSeparatorIndex > 0
    ? rangeOrAlias.slice(0, versionSeparatorIndex)
    : rangeOrAlias;
}

/**
 * Whether a dependency spec resolves through the workspace (and so cannot be
 * fetched from a registry once `pnpm pack` rewrites it inside a tarball).
 *
 * @param {unknown} spec
 * @returns {boolean}
 */
export function isWorkspaceProtocolSpec(spec) {
  return (
    typeof spec === "string" &&
    (spec.startsWith("workspace:") || spec.startsWith("link:"))
  );
}
