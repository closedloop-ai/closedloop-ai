import { normalizePreviewSchemaName } from "../schema-utils";

export const vibeBranchPrefix = "vibe/" as const;

const vibeSchemaPrefix = schemaPrefixOf(vibeBranchPrefix);

export function isVibeEnvironmentBranch(
  branch: string | null | undefined
): boolean {
  return branch?.startsWith(vibeBranchPrefix) === true;
}

export function isVibeEnvironmentSchema(
  schemaName: string,
  branch: string | null | undefined
): boolean {
  return matchesEnvironmentSchema(
    schemaName,
    branch,
    vibeBranchPrefix,
    vibeSchemaPrefix
  );
}

export const PrototypeBranchPrefix = {
  Prototype: "prototype/",
  FunctionalPrototype: "functional-prototype/",
} as const;

const prototypeBranchPrefixes = Object.values(PrototypeBranchPrefix);

const prototypeSchemaPrefixes = prototypeBranchPrefixes.map(
  (branchPrefix) => [branchPrefix, schemaPrefixOf(branchPrefix)] as const
);

export function isPrototypeEnvironmentBranch(
  branch: string | null | undefined
): boolean {
  return prototypeBranchPrefixes.some(
    (branchPrefix) => branch?.startsWith(branchPrefix) === true
  );
}

export function isPrototypeEnvironmentSchema(
  schemaName: string,
  branch: string | null | undefined
): boolean {
  return prototypeSchemaPrefixes.some(([branchPrefix, schemaPrefix]) =>
    matchesEnvironmentSchema(schemaName, branch, branchPrefix, schemaPrefix)
  );
}

function schemaPrefixOf(branchPrefix: string): string {
  const normalizedRoot = normalizePreviewSchemaName(branchPrefix);
  return normalizedRoot.slice(0, normalizedRoot.lastIndexOf("_") + 1);
}

function matchesEnvironmentSchema(
  schemaName: string,
  branch: string | null | undefined,
  branchPrefix: string,
  schemaPrefix: string
): boolean {
  return branch === null || branch === undefined
    ? schemaName.startsWith(schemaPrefix)
    : branch.startsWith(branchPrefix);
}

export function isRetainedEnvironmentSchema(
  schemaName: string,
  branch: string | null | undefined
): boolean {
  return (
    isVibeEnvironmentSchema(schemaName, branch) ||
    isPrototypeEnvironmentSchema(schemaName, branch)
  );
}
