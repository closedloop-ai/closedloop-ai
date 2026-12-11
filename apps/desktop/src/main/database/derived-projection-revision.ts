const REVISION_COMPONENT_SEPARATOR = ";";

const REVISION_NAME_VALUE_SEPARATOR = "=";

const REVISION_COMPONENT_NAME_PATTERN = /^[a-z][a-z0-9_]*$/;

export const ProjectionTarget = {
  Sessions: "sessions",
  Branches: "branches",
  Owner: "owner",
  Aggregate: "aggregate",
} as const;
export type ProjectionTarget =
  (typeof ProjectionTarget)[keyof typeof ProjectionTarget];

export type DerivedProjectionRevisionComponent = {
  readonly name: string;
  readonly version: number;
};

export function formatDerivedProjectionRevision(
  components: readonly DerivedProjectionRevisionComponent[]
): string | null {
  if (components.length === 0) {
    return null;
  }
  const seen = new Set<string>();
  const encoded: string[] = [];
  for (const component of components) {
    if (!REVISION_COMPONENT_NAME_PATTERN.test(component.name)) {
      return null;
    }
    if (seen.has(component.name)) {
      return null;
    }
    if (
      !Number.isSafeInteger(component.version) ||
      component.version < 0 ||
      component.version > MAX_REVISION_COMPONENT_VERSION
    ) {
      return null;
    }
    seen.add(component.name);
    encoded.push(
      `${component.name}${REVISION_NAME_VALUE_SEPARATOR}${component.version}`
    );
  }
  encoded.sort();
  return encoded.join(REVISION_COMPONENT_SEPARATOR);
}

const MAX_REVISION_COMPONENT_VERSION = 1_000_000;
