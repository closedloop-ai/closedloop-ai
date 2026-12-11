export const MovePosition = {
  Top: "top",
  Bottom: "bottom",
  Before: "before",
  After: "after",
} as const;
export type MovePosition = (typeof MovePosition)[keyof typeof MovePosition];

export type MoveArtifactRequest = {
  artifactId: string;
  position: MovePosition;
  referenceArtifactId?: string;
  expectedOrder?: string[];
};

export const MOVE_ARTIFACT_EXPECTED_ORDER_LIMIT = 500;

export const MOVE_ARTIFACT_CONFLICT =
  "Project ordering changed since it was read" as const;

export type MoveArtifactResponse = {
  moved: true;
  newSortOrder: number;
};
