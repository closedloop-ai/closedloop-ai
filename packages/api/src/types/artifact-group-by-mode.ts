export const ArtifactGroupByMode = {
  None: "none",
  Status: "status",
  Assignee: "assignee",
  Priority: "priority",
} as const;
export type ArtifactGroupByMode =
  (typeof ArtifactGroupByMode)[keyof typeof ArtifactGroupByMode];

export const ArtifactSectionOrdering = {
  Vocabulary: "vocabulary",
  RootFirst: "root_first",
  Retained: "retained",
} as const;
export type ArtifactSectionOrdering =
  (typeof ArtifactSectionOrdering)[keyof typeof ArtifactSectionOrdering];
