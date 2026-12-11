export const ArtifactFlag = {
  Branches: "branches-nav",
  BranchDetail: "branch-detail-page",
} as const;
export type ArtifactFlag = (typeof ArtifactFlag)[keyof typeof ArtifactFlag];
