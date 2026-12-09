export const WorkspaceExperience = {
  Legacy: "legacy",
  V2: "v2",
} as const;
export type WorkspaceExperience =
  (typeof WorkspaceExperience)[keyof typeof WorkspaceExperience];
