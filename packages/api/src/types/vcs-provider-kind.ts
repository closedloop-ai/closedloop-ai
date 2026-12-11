export const VcsProviderKind = {
  GitHub: "github",
  GitLab: "gitlab",
} as const;
export type VcsProviderKind =
  (typeof VcsProviderKind)[keyof typeof VcsProviderKind];
